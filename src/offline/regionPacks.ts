import { circle, countLocations, distance, parksInArea, sitesInArea, type Area } from '../data/area.ts'
import type { VerifiedBoundaryRecord } from '../data/boundaries.ts'
import type { FeatureCollection, Park } from '../data/loadParks.ts'
import { localFeaturesNearPoint, type LocalFeature } from '../data/localFeatures.ts'
import type { SavedRoute } from '../data/routing.ts'
import { exportUserTravelBundle, type PersonalTravelState } from '../data/trips.ts'
import type { StorageLike } from '../data/auth.ts'
import type { Site } from '../data/types.ts'
import type { BaseStyleId } from '../map/styles.ts'
import {
  clearPmtilesArchiveCache,
  parsePmtilesHeader,
} from './pmtilesProtocol.ts'
import {
  buildOfflineProtomapsStyle,
  PROTOMAPS_BASEMAP_SCHEMA_VERSION,
  type OfflineStyleBuildResult,
} from './protomapsStyle.ts'
import {
  buildRequiredAttributions,
  filterClearedParksForOfflinePack,
  filterClearedSavedRoutes,
  isClearedPublicAssetUrl,
  sanitizeSiteForOfflinePack,
} from './rightsFilter.ts'
import {
  isQuotaExceededError,
  measureSnapshotBytes,
  userSnapshotKey,
  type OfflinePackStorageAdapter,
  type PublicRegionPack,
  type StorageQuotaInfo,
  type UserRegionSnapshot,
} from './packStore.ts'

export type RemotePackCatalogEntry = {
  id: string
  name: string
  version: string
  hash: string
  bounds: [number, number, number, number]
  maxZoom: number
  sizeBytes: number
  pmtilesUrl: string
  protomapsSchemaVersion: '4'
  license: string
  updatedAt: string
}

export type RemotePackCatalog = {
  schemaVersion: number
  generatedAt: string
  packs: RemotePackCatalogEntry[]
}

export type DownloadProgress = {
  phase:
    | 'quota-check'
    | 'slicing-data'
    | 'downloading-map'
    | 'staging-user-snapshot'
    | 'committing'
    | 'complete'
  percent: number
  loadedBytes: number
  totalBytes: number
  message: string
}

export type PackSizeEstimate = {
  dataBytes: number
  archiveBytes: number
  totalBytes: number
  archiveMode: 'protomaps-pmtiles' | 'local-data-fallback'
  matchedCatalogEntry: RemotePackCatalogEntry | null
  counts: {
    sites: number
    locations: number
    boundaries: number
    localFeatures: number
    entrances: number
    parks: number
  }
}

export type PackUpdateCheck = {
  packId: string
  hasUpdate: boolean
  reasons: string[]
  currentDataVersion: string
  latestDataVersion: string
  currentArchiveVersion: string | null
  latestArchiveVersion: string | null
}

export type OfflineBootHydration = {
  offlineActive: boolean
  activePack: PublicRegionPack | null
  styleResult: OfflineStyleBuildResult
  sites: Site[]
  boundaries: VerifiedBoundaryRecord[]
  localFeatures: LocalFeature[]
  parks: Park[]
  parkPolygons: FeatureCollection
  userSnapshot: UserRegionSnapshot | null
  userTravelState: PersonalTravelState | null
  userSavedRoutes: SavedRoute[]
  onlineOnlyNotices: {
    newRouting: string
    liveListings: string
    privateMichelin: string
  }
}

export class InsufficientStorageError extends Error {
  readonly code = 'INSUFFICIENT_STORAGE'
  readonly requiredBytes: number
  readonly availableBytes: number
  constructor(requiredBytes: number, availableBytes: number, message?: string) {
    super(
      message ??
        `Not enough storage space for this offline region (needs ${formatBytes(requiredBytes)}, only ${formatBytes(availableBytes)} available). Free up space or remove an older region pack.`,
    )
    this.name = 'InsufficientStorageError'
    this.requiredBytes = requiredBytes
    this.availableBytes = availableBytes
  }
}

export const QUOTA_SAFETY_HEADROOM_BYTES = 5 * 1024 * 1024

export const ONLINE_ONLY_NOTICES = Object.freeze({
  newRouting:
    'New route calculation is online-only. Previously saved routes and turn-by-turn steps remain available offline.',
  liveListings:
    'Live OpenStreetMap searches (food, hotels, and live 2 km lookups) require an internet connection.',
  privateMichelin:
    'MICHELIN Guide lookups require an internet connection.',
})

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

export function areaToBounds(area: Area): [number, number, number, number] {
  const ring = circle(area)
  const lons = ring.map(([lon]) => lon)
  const lats = ring.map(([, lat]) => lat)
  return [
    Number(Math.min(...lons).toFixed(5)),
    Number(Math.min(...lats).toFixed(5)),
    Number(Math.max(...lons).toFixed(5)),
    Number(Math.max(...lats).toFixed(5)),
  ]
}

export function areaToRegionPolygon(area: Area): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { name: area.name, km: area.km },
        geometry: {
          type: 'Polygon',
          coordinates: [circle(area)],
        },
      },
    ],
  }
}

export function boundsIntersect(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3])
}

export function pointInBounds(
  point: { lat: number; lon: number },
  bounds: readonly [number, number, number, number],
): boolean {
  return (
    point.lon >= bounds[0] &&
    point.lon <= bounds[2] &&
    point.lat >= bounds[1] &&
    point.lat <= bounds[3]
  )
}

export function makeRegionPackId(area: Area): string {
  const slug = area.name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'region'
  const latTag = area.lat.toFixed(2).replace('-', 's').replace('.', '_')
  const lonTag = area.lon.toFixed(2).replace('-', 'w').replace('.', '_')
  return `pack-${slug}-${latTag}-${lonTag}-${area.km}km`
}

function deterministicHash(input: string): string {
  // Fast deterministic FNV-1a 64-bit pair for synchronous cross-runtime content versioning
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i)
    h1 ^= ch
    h1 = Math.imul(h1, 0x01000193) >>> 0
    h2 ^= ch ^ (i & 0xff)
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0
  }
  return `v1-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}

export function computeRegionalDataVersion(slice: {
  sites: readonly Site[]
  boundaries: readonly VerifiedBoundaryRecord[]
  localFeatures: readonly LocalFeature[]
  parks: readonly Park[]
}): string {
  const signature = JSON.stringify({
    sites: slice.sites.map((s) => `${s.id}:${s.year ?? ''}:${s.components.length}:${s.image?.value.fileUrl ?? ''}`).sort(),
    boundaries: slice.boundaries.map((b) => `${b.siteId}:${b.precision}:${b.lastVerified}`).sort(),
    features: slice.localFeatures.map((f) => `${f.id}:${f.kind}`).sort(),
    parks: slice.parks.map((p) => `${p.id}:${p.hasPolygon ? 1 : 0}`).sort(),
  })
  return deterministicHash(signature)
}

export type RegionalSourceDatasets = {
  sites: readonly Site[]
  boundaries: readonly VerifiedBoundaryRecord[]
  localFeatures: readonly LocalFeature[]
  parks: readonly Park[]
  parkPolygons: FeatureCollection
}

export function sliceClearedRegionalData(area: Area, datasets: RegionalSourceDatasets) {
  const bounds = areaToBounds(area)
  const matchedSites = sitesInArea([...datasets.sites], area).map((site) =>
    sanitizeSiteForOfflinePack(site),
  )
  const siteIds = new Set(matchedSites.map((s) => s.id))

  const matchedBoundaries = datasets.boundaries.filter((record) => {
    if (siteIds.has(record.siteId)) return true
    return boundsIntersect(
      [record.bounds.west, record.bounds.south, record.bounds.east, record.bounds.north],
      bounds,
    )
  })

  const matchedFeatures = localFeaturesNearPoint(area, datasets.localFeatures, area.km)
  const nearbyParksRaw = parksInArea([...datasets.parks], area)
  const clearedParksResult = filterClearedParksForOfflinePack(nearbyParksRaw, datasets.parkPolygons)
  const regionPolygon = areaToRegionPolygon(area)

  return {
    bounds,
    sites: matchedSites,
    boundaries: matchedBoundaries,
    localFeatures: matchedFeatures,
    parks: clearedParksResult.parks,
    parkPolygons: clearedParksResult.polygons,
    excludedRestrictedParks: clearedParksResult.excludedCount,
    regionPolygon,
  }
}

/** Bind the platform fetch so catalog and archive downloads keep the Window/global receiver. */
export function resolveBoundFetch(fetchImpl?: typeof fetch): typeof fetch {
  if (fetchImpl) return fetchImpl
  return fetch.bind(globalThis) as typeof fetch
}

export function readOfflinePacksCatalogUrl(env?: Record<string, string | undefined>): string {
  if (env) {
    return String(env.VITE_OFFLINE_PACKS_URL ?? '').trim()
  }
  try {
    const metaEnv = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
    if (metaEnv?.VITE_OFFLINE_PACKS_URL) return String(metaEnv.VITE_OFFLINE_PACKS_URL).trim()
  } catch {
    // Running outside Vite
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  return String(proc?.env?.VITE_OFFLINE_PACKS_URL ?? '').trim()
}

export async function fetchRemotePackCatalog(options: {
  catalogUrl?: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
  env?: Record<string, string | undefined>
} = {}): Promise<RemotePackCatalog | null> {
  const catalogUrl = options.catalogUrl ?? readOfflinePacksCatalogUrl(options.env)
  if (!catalogUrl || !isClearedPublicAssetUrl(catalogUrl, options.env)) return null
  const fetchImpl = resolveBoundFetch(options.fetchImpl)
  try {
    const response = await fetchImpl(catalogUrl, {
      method: 'GET',
      signal: options.signal,
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return null
    const body = (await response.json()) as Partial<RemotePackCatalog>
    if (!Array.isArray(body.packs)) return null
    const clearedPacks = body.packs.filter(
      (entry): entry is RemotePackCatalogEntry =>
        Boolean(
          entry &&
            entry.id &&
            entry.pmtilesUrl &&
            Array.isArray(entry.bounds) &&
            entry.bounds.length === 4 &&
            isClearedPublicAssetUrl(entry.pmtilesUrl, options.env),
        ),
    )
    return {
      schemaVersion: Number(body.schemaVersion ?? 1),
      generatedAt: String(body.generatedAt ?? ''),
      packs: clearedPacks,
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    return null
  }
}

export function matchCatalogEntryForArea(
  area: Area,
  catalog: RemotePackCatalog | null | undefined,
): RemotePackCatalogEntry | null {
  if (!catalog?.packs?.length) return null
  const targetBounds = areaToBounds(area)
  const candidates = catalog.packs.filter(
    (entry) =>
      pointInBounds(area, entry.bounds) || boundsIntersect(targetBounds, entry.bounds),
  )
  if (!candidates.length) return null
  // Prefer smallest bounding box covering the requested centre point
  candidates.sort((a, b) => {
    const aContains = pointInBounds(area, a.bounds) ? 0 : 1
    const bContains = pointInBounds(area, b.bounds) ? 0 : 1
    if (aContains !== bContains) return aContains - bContains
    const areaA = Math.abs((a.bounds[2] - a.bounds[0]) * (a.bounds[3] - a.bounds[1]))
    const areaB = Math.abs((b.bounds[2] - b.bounds[0]) * (b.bounds[3] - b.bounds[1]))
    return areaA - areaB
  })
  return candidates[0]
}

export function estimateRegionPackSize(
  area: Area,
  datasets: RegionalSourceDatasets,
  catalog?: RemotePackCatalog | null,
): PackSizeEstimate {
  const sliced = sliceClearedRegionalData(area, datasets)
  const dataBytes = new TextEncoder().encode(
    JSON.stringify({
      sites: sliced.sites,
      boundaries: sliced.boundaries,
      localFeatures: sliced.localFeatures,
      parks: sliced.parks,
      parkPolygons: sliced.parkPolygons,
      regionPolygon: sliced.regionPolygon,
    }),
  ).byteLength

  const matched = matchCatalogEntryForArea(area, catalog)
  const archiveBytes = matched ? Math.max(0, Number(matched.sizeBytes) || 0) : 0
  return {
    dataBytes,
    archiveBytes,
    totalBytes: dataBytes + archiveBytes,
    archiveMode: matched ? 'protomaps-pmtiles' : 'local-data-fallback',
    matchedCatalogEntry: matched,
    counts: {
      sites: sliced.sites.length,
      locations: countLocations(sliced.sites),
      boundaries: sliced.boundaries.length,
      localFeatures: sliced.localFeatures.length,
      entrances: sliced.localFeatures.filter((f) => f.kind === 'entrance').length,
      parks: sliced.parks.length,
    },
  }
}

export async function checkStorageQuota(
  storage: OfflinePackStorageAdapter,
  requiredBytes: number,
  options: { headroomBytes?: number } = {},
): Promise<{ ok: boolean; quota: StorageQuotaInfo; requiredBytes: number; error: string | null }> {
  const quota = await storage.getQuotaInfo()
  const headroom = options.headroomBytes ?? QUOTA_SAFETY_HEADROOM_BYTES
  if (!quota.supported) {
    return { ok: true, quota, requiredBytes, error: null }
  }
  const neededWithHeadroom = requiredBytes + Math.min(headroom, Math.floor(quota.quotaBytes * 0.1))
  if (quota.availableBytes < neededWithHeadroom) {
    return {
      ok: false,
      quota,
      requiredBytes,
      error: `Not enough storage space for this offline region (needs ${formatBytes(requiredBytes)}, ${formatBytes(quota.availableBytes)} available).`,
    }
  }
  return { ok: true, quota, requiredBytes, error: null }
}

function createAbortError(): Error {
  const err = new Error('Offline region download cancelled.')
  err.name = 'AbortError'
  return err
}

function assertNotAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw createAbortError()
}

async function fetchArchiveWithProgress(
  url: string,
  options: {
    fetchImpl: typeof fetch
    signal?: AbortSignal
    expectedBytes?: number
    onChunk?: (loadedBytes: number, totalBytes: number) => void
  },
): Promise<Uint8Array> {
  assertNotAborted(options.signal)
  const response = await options.fetchImpl(url, {
    method: 'GET',
    signal: options.signal,
  })
  if (!response.ok) {
    throw new Error(`Could not download Protomaps regional archive (HTTP ${response.status}).`)
  }

  const headerLen = Number(response.headers.get('content-length') || 0)
  const totalBytes = headerLen > 0 ? headerLen : (options.expectedBytes ?? 0)

  if (!response.body || typeof response.body.getReader !== 'function') {
    assertNotAborted(options.signal)
    const buf = new Uint8Array(await response.arrayBuffer())
    options.onChunk?.(buf.byteLength, Math.max(totalBytes, buf.byteLength))
    return buf
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  try {
    while (true) {
      assertNotAborted(options.signal)
      const { value, done } = await reader.read()
      if (done) break
      if (value && value.byteLength) {
        chunks.push(value)
        loaded += value.byteLength
        options.onChunk?.(loaded, Math.max(totalBytes, loaded))
      }
    }
  } catch (error) {
    try {
      await reader.cancel()
    } catch {
      // Ignore cancel errors
    }
    throw error
  }

  const out = new Uint8Array(loaded)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

export function buildUserRegionSnapshot(options: {
  userId: string
  packId: string
  browserStorage?: StorageLike | null
  stateOverride?: PersonalTravelState | null
  routesOverride?: readonly SavedRoute[] | null
}): UserRegionSnapshot {
  const bundle = exportUserTravelBundle(options.userId, options.browserStorage)
  const state = options.stateOverride ?? bundle.state
  const rawRoutes = (options.routesOverride ?? bundle.savedRoutes) as SavedRoute[]
  const clearedRoutes = filterClearedSavedRoutes(rawRoutes)

  const savedStopsCount = state.trips.reduce((sum, trip) => sum + trip.stops.length, 0)
  const draft: Omit<UserRegionSnapshot, 'storedBytes'> = {
    key: userSnapshotKey(options.userId, options.packId),
    userId: options.userId,
    packId: options.packId,
    exportedAt: bundle.exportedAt,
    state: structuredClone(state),
    savedRoutes: structuredClone(clearedRoutes),
    savedStopsCount,
    savedRoutesCount: clearedRoutes.length,
  }
  return {
    ...draft,
    storedBytes: measureSnapshotBytes(draft),
  }
}

/**
 * Atomically downloads and commits a rights-cleared offline region pack.
 *
 * - Runs storage quota pre-check before downloading.
 * - Strictly excludes Protected Planet, MICHELIN, `unescoImageUrl`, and online-only satellite tiles.
 * - Writes all artifacts to staging first and rolls back completely if cancelled,
 *   interrupted, or if `QuotaExceededError` occurs during persistence.
 * - Stores user-scoped saved places, visited dates, and saved routes strictly under
 *   the signed-in user's isolated snapshot namespace (never inside shared public packs).
 */
export async function downloadRegionPack(options: {
  area: Area
  datasets: RegionalSourceDatasets
  storage: OfflinePackStorageAdapter
  userId?: string | null
  browserStorage?: StorageLike | null
  userStateOverride?: PersonalTravelState | null
  userRoutesOverride?: readonly SavedRoute[] | null
  catalog?: RemotePackCatalog | null
  fetchImpl?: typeof fetch
  signal?: AbortSignal
  onProgress?: (progress: DownloadProgress) => void
  headroomBytes?: number
  env?: Record<string, string | undefined>
  /** Testing hook to simulate an abrupt interruption mid-download before atomic commit */
  onBeforeCommit?: (stageId: string) => void | Promise<void>
}): Promise<{ pack: PublicRegionPack; userSnapshot: UserRegionSnapshot | null }> {
  const { area, datasets, storage, signal, onProgress } = options
  const fetchImpl = resolveBoundFetch(options.fetchImpl)
  const packId = makeRegionPackId(area)
  const stageId = `stage-${packId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

  const estimate = estimateRegionPackSize(area, datasets, options.catalog)
  const totalEstBytes = Math.max(1, estimate.totalBytes)

  onProgress?.({
    phase: 'quota-check',
    percent: 5,
    loadedBytes: 0,
    totalBytes: totalEstBytes,
    message: 'Checking available device storage…',
  })
  assertNotAborted(signal)

  const quotaCheck = await checkStorageQuota(storage, estimate.totalBytes, {
    headroomBytes: options.headroomBytes,
  })
  if (!quotaCheck.ok) {
    throw new InsufficientStorageError(estimate.totalBytes, quotaCheck.quota.availableBytes, quotaCheck.error ?? undefined)
  }

  try {
    onProgress?.({
      phase: 'slicing-data',
      percent: 20,
      loadedBytes: Math.round(estimate.dataBytes * 0.5),
      totalBytes: totalEstBytes,
      message: 'Preparing cleared UNESCO sites, boundaries, entrances, and open parks…',
    })
    assertNotAborted(signal)

    const sliced = sliceClearedRegionalData(area, datasets)
    const dataVersion = computeRegionalDataVersion(sliced)

    let archiveBytes: Uint8Array | null = null
    let archiveMode: PublicRegionPack['archiveMode'] = 'local-data-fallback'
    let archiveVersion: string | null = null
    let catalogId: string | null = null

    if (estimate.matchedCatalogEntry) {
      const entry = estimate.matchedCatalogEntry
      if (!isClearedPublicAssetUrl(entry.pmtilesUrl, options.env)) {
        throw new Error('Matched map archive URL failed offline rights-clearance check.')
      }
      onProgress?.({
        phase: 'downloading-map',
        percent: 30,
        loadedBytes: estimate.dataBytes,
        totalBytes: totalEstBytes,
        message: `Downloading Protomaps regional extract (${entry.name})…`,
      })

      const downloaded = await fetchArchiveWithProgress(entry.pmtilesUrl, {
        fetchImpl,
        signal,
        expectedBytes: entry.sizeBytes,
        onChunk: (loaded, total) => {
          const frac = total > 0 ? Math.min(1, loaded / total) : 0.5
          onProgress?.({
            phase: 'downloading-map',
            percent: Math.round(30 + frac * 50),
            loadedBytes: estimate.dataBytes + loaded,
            totalBytes: Math.max(totalEstBytes, estimate.dataBytes + total),
            message: `Downloading map tiles (${formatBytes(loaded)} / ${formatBytes(total)})…`,
          })
        },
      })
      assertNotAborted(signal)
      // Validate PMTiles v3 header before accepting the archive
      parsePmtilesHeader(downloaded)
      archiveBytes = downloaded
      archiveMode = 'protomaps-pmtiles'
      archiveVersion = entry.hash || entry.version
      catalogId = entry.id
    }

    onProgress?.({
      phase: 'staging-user-snapshot',
      percent: 85,
      loadedBytes: estimate.dataBytes + (archiveBytes?.byteLength ?? 0),
      totalBytes: Math.max(totalEstBytes, estimate.dataBytes + (archiveBytes?.byteLength ?? 0)),
      message: options.userId
        ? 'Packaging your private trips and saved routes into user-isolated storage…'
        : 'Finalizing regional attribution records…',
    })
    assertNotAborted(signal)

    const userSnapshot = options.userId
      ? buildUserRegionSnapshot({
          userId: options.userId,
          packId,
          browserStorage: options.browserStorage,
          stateOverride: options.userStateOverride,
          routesOverride: options.userRoutesOverride,
        })
      : null

    const attributions = buildRequiredAttributions({
      sites: sliced.sites,
      hasPmtilesArchive: Boolean(archiveBytes),
      hasOpenParks: sliced.parks.length > 0,
      hasBoundariesOrFeatures: sliced.boundaries.length > 0 || sliced.localFeatures.length > 0,
      // Keep route provider credits in user snapshot; public pack keeps base public credits only
      savedRoutes: [],
    })

    const nowIso = new Date().toISOString()
    const existing = await storage.getPublicPack(packId)
    const publicData = {
      sites: sliced.sites,
      boundaries: sliced.boundaries,
      localFeatures: sliced.localFeatures,
      parks: sliced.parks,
      parkPolygons: sliced.parkPolygons,
      regionPolygon: sliced.regionPolygon,
    }
    const serializedDataBytes = new TextEncoder().encode(
      JSON.stringify({ publicData, attributions }),
    ).byteLength
    const storedBytes = serializedDataBytes + (archiveBytes?.byteLength ?? 0)

    const pack: PublicRegionPack = {
      id: packId,
      name: area.name,
      area: { ...area },
      bounds: sliced.bounds,
      schemaVersion: 1,
      protomapsSchemaVersion: PROTOMAPS_BASEMAP_SCHEMA_VERSION,
      dataVersion,
      archiveVersion,
      catalogId,
      archiveMode,
      archiveBytes: archiveBytes?.byteLength ?? 0,
      storedBytes,
      downloadedAt: existing?.downloadedAt ?? nowIso,
      updatedAt: nowIso,
      counts: {
        sites: sliced.sites.length,
        locations: countLocations(sliced.sites),
        boundaries: sliced.boundaries.length,
        localFeatures: sliced.localFeatures.length,
        entrances: sliced.localFeatures.filter((f) => f.kind === 'entrance').length,
        parks: sliced.parks.length,
        wikimediaImages: attributions.wikimediaImages.length,
      },
      attributions,
      data: publicData,
    }

    await storage.putStagedPack({
      stageId,
      pack,
      archiveBytes,
      userSnapshot,
      createdAt: nowIso,
    })

    assertNotAborted(signal)
    if (options.onBeforeCommit) {
      await options.onBeforeCommit(stageId)
    }
    assertNotAborted(signal)

    onProgress?.({
      phase: 'committing',
      percent: 95,
      loadedBytes: storedBytes,
      totalBytes: storedBytes,
      message: 'Committing offline region pack…',
    })

    const committed = await storage.commitStagedPack(stageId)
    clearPmtilesArchiveCache(committed.id)

    onProgress?.({
      phase: 'complete',
      percent: 100,
      loadedBytes: storedBytes,
      totalBytes: storedBytes,
      message: `Saved "${committed.name}" for offline use (${formatBytes(storedBytes)}).`,
    })

    return { pack: committed, userSnapshot }
  } catch (error) {
    // Atomic rollback: interrupted, cancelled, or quota-failed downloads never leave corrupt packs
    try {
      await storage.rollbackStagedPack(stageId)
    } catch {
      // Ignore secondary cleanup error
    }
    if (isQuotaExceededError(error)) {
      const latestQuota = await storage.getQuotaInfo()
      throw new InsufficientStorageError(
        estimate.totalBytes,
        latestQuota.availableBytes,
        'Device storage quota was exceeded while saving this region. Partial data was cleaned up automatically.',
      )
    }
    throw error
  }
}

export function checkRegionPackUpdate(
  pack: PublicRegionPack,
  datasets: RegionalSourceDatasets,
  catalog?: RemotePackCatalog | null,
): PackUpdateCheck {
  const sliced = sliceClearedRegionalData(pack.area, datasets)
  const latestDataVersion = computeRegionalDataVersion(sliced)
  const catalogEntry = matchCatalogEntryForArea(pack.area, catalog)
  const latestArchiveVersion = catalogEntry ? catalogEntry.hash || catalogEntry.version : null

  const reasons: string[] = []
  if (latestDataVersion !== pack.dataVersion) {
    reasons.push('Updated UNESCO sites, boundaries, entrances, or open national parks available.')
  }
  if (latestArchiveVersion && latestArchiveVersion !== pack.archiveVersion) {
    reasons.push('Newer Protomaps regional vector basemap extract available.')
  }

  return {
    packId: pack.id,
    hasUpdate: reasons.length > 0,
    reasons,
    currentDataVersion: pack.dataVersion,
    latestDataVersion,
    currentArchiveVersion: pack.archiveVersion,
    latestArchiveVersion,
  }
}

export async function removeRegionPack(
  packId: string,
  storage: OfflinePackStorageAdapter,
): Promise<void> {
  await storage.deletePublicPack(packId)
  clearPmtilesArchiveCache(packId)
}

export async function refreshUserSnapshotsForPacks(options: {
  userId: string
  storage: OfflinePackStorageAdapter
  browserStorage?: StorageLike | null
  stateOverride?: PersonalTravelState | null
  routesOverride?: readonly SavedRoute[] | null
}): Promise<UserRegionSnapshot[]> {
  const packs = await options.storage.listPublicPacks()
  const updated: UserRegionSnapshot[] = []
  for (const pack of packs) {
    const snap = buildUserRegionSnapshot({
      userId: options.userId,
      packId: pack.id,
      browserStorage: options.browserStorage,
      stateOverride: options.stateOverride,
      routesOverride: options.routesOverride,
    })
    await options.storage.putUserSnapshot(snap)
    updated.push(snap)
  }
  return updated
}

export function selectPackForLocation(
  packs: readonly PublicRegionPack[],
  target?: { lat: number; lon: number } | null,
): PublicRegionPack | null {
  if (!packs.length) return null
  if (!target) return packs[0]
  const covering = packs
    .filter((pack) => distance(target, pack.area) <= pack.area.km * 1.15 || pointInBounds(target, pack.bounds))
    .sort((a, b) => distance(target, a.area) - distance(target, b.area))
  return covering[0] ?? packs[0]
}

/**
 * Cold-start offline boot hydration:
 * Resolves the best downloaded region pack, builds a validated Protomaps v4 offline style,
 * merges cleared public pack data, and loads user-scoped saved stops/routes ONLY for the
 * matching signed-in userId (strict two-account isolation).
 */
export async function hydrateOfflineBoot(options: {
  online: boolean
  storage: OfflinePackStorageAdapter
  activeArea?: Area | null
  selectedPackId?: string | null
  userId?: string | null
  baseStyle?: BaseStyleId
  env?: Record<string, string | undefined>
}): Promise<OfflineBootHydration> {
  const packs = await options.storage.listPublicPacks()
  const activePack =
    (options.selectedPackId ? packs.find((p) => p.id === options.selectedPackId) : null) ??
    selectPackForLocation(packs, options.activeArea ?? null)

  const hasArchive = activePack?.archiveMode === 'protomaps-pmtiles' && activePack.archiveBytes > 0
  const styleResult = buildOfflineProtomapsStyle({
    styleId: options.baseStyle ?? 'atlas',
    pmtilesUrl: hasArchive && activePack ? `pmtiles://local-pack/${activePack.id}` : null,
    regionPolygon: activePack?.data.regionPolygon ?? null,
    env: options.env,
  })

  // Merge cleared public datasets across downloaded packs so cold-start offline boot has full coverage
  const sitesById = new Map<string, Site>()
  const boundariesByKey = new Map<string, VerifiedBoundaryRecord>()
  const featuresById = new Map<string, LocalFeature>()
  const parksById = new Map<string, Park>()
  const parkFeaturesById = new Map<string, FeatureCollection['features'][number]>()

  for (const pack of packs) {
    for (const site of pack.data.sites) {
      if (!sitesById.has(site.id)) sitesById.set(site.id, site)
    }
    for (const boundary of pack.data.boundaries) {
      const bKey = `${boundary.siteId}:${boundary.componentIndex ?? 'all'}:${boundary.precision}:${boundary.osmId ?? ''}`
      if (!boundariesByKey.has(bKey)) boundariesByKey.set(bKey, boundary)
    }
    for (const feature of pack.data.localFeatures) {
      if (!featuresById.has(feature.id)) featuresById.set(feature.id, feature)
    }
    for (const park of pack.data.parks) {
      if (!parksById.has(park.id)) parksById.set(park.id, park)
    }
    for (const feat of pack.data.parkPolygons.features) {
      const pId = String(feat.properties?.id ?? '')
      if (pId && !parkFeaturesById.has(pId)) parkFeaturesById.set(pId, feat)
    }
  }

  let userSnapshot: UserRegionSnapshot | null = null
  if (options.userId && activePack) {
    userSnapshot = await options.storage.getUserSnapshot(options.userId, activePack.id)
    if (!userSnapshot) {
      const allSnaps = await options.storage.listUserSnapshots(options.userId)
      userSnapshot = allSnaps[0] ?? null
    }
  }

  return {
    offlineActive: !options.online,
    activePack,
    styleResult,
    sites: [...sitesById.values()],
    boundaries: [...boundariesByKey.values()],
    localFeatures: [...featuresById.values()],
    parks: [...parksById.values()],
    parkPolygons: {
      type: 'FeatureCollection',
      features: [...parkFeaturesById.values()],
    },
    userSnapshot,
    userTravelState: userSnapshot?.state ?? null,
    userSavedRoutes: userSnapshot ? filterClearedSavedRoutes(userSnapshot.savedRoutes) : [],
    onlineOnlyNotices: ONLINE_ONLY_NOTICES,
  }
}
