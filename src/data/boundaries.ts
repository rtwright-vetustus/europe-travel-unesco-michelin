import {
  boundsFromCoordinates,
  isNonDegenerateBounds,
  type GeometryPrecision,
  type LngLatBoundsBox,
  type VerifiedGeometryProvider,
  type VerifiedPropertyGeometry,
} from '../map/framing.ts'
import type { Site } from './types'

export type StoredBoundaryPrecision = Exclude<GeometryPrecision, 'locator-point'>

export type PolygonGeometry = {
  type: 'Polygon' | 'MultiPolygon'
  coordinates: unknown
}

export type VerifiedBoundaryRecord = {
  siteId: string
  componentIndex?: number | null
  componentName?: string | null
  precision: StoredBoundaryPrecision
  source: string
  sourceUrl?: string | null
  license: string
  licenseUrl?: string | null
  lastVerified: string
  osmId?: string | null
  note?: string | null
  areaKm2?: number | null
  bounds: LngLatBoundsBox
  geometry: PolygonGeometry
}

export type VerifiedBoundaryDataset = {
  schemaVersion: number
  generatedAt: string
  attribution: string
  license: string
  licenseUrl?: string
  records: VerifiedBoundaryRecord[]
}

export type SiteBoundarySummary = {
  siteId: string
  status: 'verified' | 'approximate' | 'buffer-only' | 'missing'
  primaryPrecision: GeometryPrecision
  records: VerifiedBoundaryRecord[]
  propertyBoundaryCount: number
  bufferZoneCount: number
  approximateOutlineCount: number
  coveredComponents: number
  totalComponents: number
  isPartialSerialCoverage: boolean
  missingNotice: string | null
}

const VALID_STORED_PRECISIONS = new Set<string>([
  'property-boundary',
  'buffer-zone',
  'approximate-outline',
])

export const PRECISION_LABEL: Record<GeometryPrecision, string> = {
  'property-boundary': 'Verified property boundary',
  'buffer-zone': 'Buffer zone',
  'approximate-outline': 'Approximate heritage outline',
  'locator-point': 'UNESCO locator point only',
}

/**
 * Strictly validates a boundary record.
 * Locator points are NEVER accepted as polygon boundary records and official
 * boundaries are never inferred from marker coordinates.
 */
export function isValidBoundaryRecord(raw: unknown): raw is VerifiedBoundaryRecord {
  if (!raw || typeof raw !== 'object') return false
  const candidate = raw as Partial<VerifiedBoundaryRecord>
  if (!candidate.siteId || typeof candidate.siteId !== 'string') return false
  if (!candidate.precision || !VALID_STORED_PRECISIONS.has(candidate.precision)) return false
  if (!candidate.source || typeof candidate.source !== 'string') return false
  if (!candidate.license || typeof candidate.license !== 'string') return false
  if (!candidate.lastVerified || typeof candidate.lastVerified !== 'string') return false
  const geom = candidate.geometry
  if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) return false
  const bounds = candidate.bounds ?? boundsFromCoordinates(geom.coordinates)
  if (!isNonDegenerateBounds(bounds)) return false
  return true
}

export function normalizeBoundaryRecords(rawRecords: unknown): VerifiedBoundaryRecord[] {
  if (!Array.isArray(rawRecords)) return []
  const valid: VerifiedBoundaryRecord[] = []
  for (const item of rawRecords) {
    if (!isValidBoundaryRecord(item)) continue
    const bounds = item.bounds ?? boundsFromCoordinates(item.geometry.coordinates)
    if (!bounds) continue
    valid.push({ ...item, bounds })
  }
  return valid
}

const EMPTY_DATASET: VerifiedBoundaryDataset = {
  schemaVersion: 1,
  generatedAt: '',
  attribution: '',
  license: 'ODbL 1.0',
  records: [],
}

export async function loadVerifiedBoundaries(signal?: AbortSignal): Promise<VerifiedBoundaryDataset> {
  try {
    const response = await fetch('/data/heritage-boundaries.json', { signal })
    if (!response.ok) return EMPTY_DATASET
    const body = (await response.json()) as Partial<VerifiedBoundaryDataset>
    return {
      schemaVersion: Number(body.schemaVersion ?? 1),
      generatedAt: String(body.generatedAt ?? ''),
      attribution: String(body.attribution ?? ''),
      license: String(body.license ?? 'ODbL 1.0'),
      licenseUrl: body.licenseUrl,
      records: normalizeBoundaryRecords(body.records),
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    return EMPTY_DATASET
  }
}

function mergeBounds(items: readonly VerifiedBoundaryRecord[]): LngLatBoundsBox | null {
  if (!items.length) return null
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  for (const item of items) {
    if (item.bounds.west < west) west = item.bounds.west
    if (item.bounds.south < south) south = item.bounds.south
    if (item.bounds.east > east) east = item.bounds.east
    if (item.bounds.north > north) north = item.bounds.north
  }
  const merged = { west, south, east, north }
  return isNonDegenerateBounds(merged) ? merged : null
}

function rankPrecision(precision: StoredBoundaryPrecision): number {
  if (precision === 'property-boundary') return 3
  if (precision === 'approximate-outline') return 2
  return 1
}

/**
 * Builds a Stage 1 `VerifiedGeometryProvider` backed by validated boundary records.
 * - Strictly excludes `locator-point`
 * - Prefers component-specific verified polygon when `componentIndex` is focused
 * - Prefers `property-boundary` over `approximate-outline`, and merges multi-component
 *   verified boundaries (e.g. The Dolomites) when framing the whole site
 */
export function createBoundaryProvider(
  records: readonly VerifiedBoundaryRecord[],
): VerifiedGeometryProvider & { getAllGeometries: () => VerifiedPropertyGeometry[] } {
  const bySite = new Map<string, VerifiedBoundaryRecord[]>()
  for (const record of records) {
    if (!isValidBoundaryRecord(record)) continue
    const list = bySite.get(record.siteId) ?? []
    list.push(record)
    bySite.set(record.siteId, list)
  }

  return {
    getSiteGeometry(siteId: string, componentIndex?: number | null): VerifiedPropertyGeometry | null {
      const siteRecords = bySite.get(siteId)
      if (!siteRecords?.length) return null

      if (componentIndex != null) {
        const compMatches = siteRecords
          .filter((item) => item.componentIndex === componentIndex && item.precision !== 'buffer-zone')
          .sort((a, b) => rankPrecision(b.precision) - rankPrecision(a.precision))
        if (compMatches.length) {
          const best = compMatches[0]
          return {
            siteId: best.siteId,
            componentIndex: best.componentIndex,
            precision: best.precision,
            bounds: best.bounds,
            geometry: best.geometry,
            source: best.source,
          }
        }
        return null
      }

      const primaryRecords = siteRecords.filter((item) => item.precision !== 'buffer-zone')
      const candidates = primaryRecords.length ? primaryRecords : siteRecords

      if (candidates.length === 1) {
        const only = candidates[0]
        return {
          siteId: only.siteId,
          componentIndex: only.componentIndex,
          precision: only.precision,
          bounds: only.bounds,
          geometry: only.geometry,
          source: only.source,
        }
      }

      // Multiple verified polygons for the same site (e.g. serial mountain components or core + approximate outline):
      // Prefer framing the combined extent of distinct component polygons; if site-level records share componentIndex null,
      // prefer highest precision (`property-boundary`).
      const distinctComponents = new Set(
        candidates.map((item) => item.componentIndex).filter((idx) => idx != null),
      )
      if (distinctComponents.size > 1) {
        const combinedBounds = mergeBounds(candidates)
        if (!combinedBounds) return null
        const bestPrecision = candidates.some((item) => item.precision === 'property-boundary')
          ? 'property-boundary'
          : 'approximate-outline'
        return {
          siteId,
          precision: bestPrecision,
          bounds: combinedBounds,
          geometry: null,
          source: candidates[0].source,
        }
      }

      const sorted = [...candidates].sort((a, b) => rankPrecision(b.precision) - rankPrecision(a.precision))
      const top = sorted[0]
      return {
        siteId: top.siteId,
        componentIndex: top.componentIndex,
        precision: top.precision,
        bounds: top.bounds,
        geometry: top.geometry,
        source: top.source,
      }
    },

    getAllGeometries(): VerifiedPropertyGeometry[] {
      const all: VerifiedPropertyGeometry[] = []
      for (const list of bySite.values()) {
        for (const item of list) {
          all.push({
            siteId: item.siteId,
            componentIndex: item.componentIndex,
            precision: item.precision,
            bounds: item.bounds,
            geometry: item.geometry,
            source: item.source,
          })
        }
      }
      return all
    },
  }
}

/**
 * Produces an explicit provenance and missing-coverage summary for SiteDetail.tsx.
 */
export function resolveSiteBoundarySummary(
  site: Pick<Site, 'id' | 'components'>,
  records: readonly VerifiedBoundaryRecord[],
): SiteBoundarySummary {
  const siteRecords = records.filter((item) => item.siteId === site.id && isValidBoundaryRecord(item))
  const totalComponents = site.components.length

  if (!siteRecords.length) {
    return {
      siteId: site.id,
      status: 'missing',
      primaryPrecision: 'locator-point',
      records: [],
      propertyBoundaryCount: 0,
      bufferZoneCount: 0,
      approximateOutlineCount: 0,
      coveredComponents: 0,
      totalComponents,
      isPartialSerialCoverage: false,
      missingNotice:
        'No verified heritage boundary is available yet for this site. The map displays UNESCO locator coordinates only and never infers an official boundary from a marker.',
    }
  }

  const propertyBoundaryCount = siteRecords.filter((r) => r.precision === 'property-boundary').length
  const bufferZoneCount = siteRecords.filter((r) => r.precision === 'buffer-zone').length
  const approximateOutlineCount = siteRecords.filter((r) => r.precision === 'approximate-outline').length

  const coveredCompIndices = new Set(
    siteRecords
      .filter((r) => r.precision !== 'buffer-zone' && r.componentIndex != null)
      .map((r) => r.componentIndex),
  )
  const hasWholeSiteOutline = siteRecords.some(
    (r) => r.precision !== 'buffer-zone' && r.componentIndex == null,
  )
  const coveredComponents =
    totalComponents <= 1
      ? 1
      : coveredCompIndices.size > 0
        ? coveredCompIndices.size
        : hasWholeSiteOutline
          ? totalComponents
          : 0

  const isPartialSerialCoverage = totalComponents > 1 && coveredComponents > 0 && coveredComponents < totalComponents

  const status: SiteBoundarySummary['status'] =
    propertyBoundaryCount > 0
      ? 'verified'
      : approximateOutlineCount > 0
        ? 'approximate'
        : 'buffer-only'

  const primaryPrecision: GeometryPrecision =
    propertyBoundaryCount > 0
      ? 'property-boundary'
      : approximateOutlineCount > 0
        ? 'approximate-outline'
        : 'buffer-zone'

  let missingNotice: string | null = null
  if (isPartialSerialCoverage) {
    missingNotice = `Verified boundary coverage is available for ${coveredComponents} of ${totalComponents} serial locations. Remaining locations are shown as UNESCO locator points only.`
  } else if (status === 'approximate') {
    missingNotice =
      'Only an approximate OpenStreetMap heritage outline is available; official UNESCO cadastral boundaries are not bundled without redistribution permission.'
  } else if (status === 'buffer-only') {
    missingNotice =
      'Only a buffer zone polygon is available. The inscribed property boundary is not yet mapped.'
  }

  return {
    siteId: site.id,
    status,
    primaryPrecision,
    records: siteRecords,
    propertyBoundaryCount,
    bufferZoneCount,
    approximateOutlineCount,
    coveredComponents,
    totalComponents,
    isPartialSerialCoverage,
    missingNotice,
  }
}
