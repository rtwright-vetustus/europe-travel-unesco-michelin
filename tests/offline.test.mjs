import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createVercelMichelinEndpoint } from '../api/michelin/[route].mjs'
import { createVercelParksEndpoint } from '../api/parks/[route].mjs'
import { createVercelRoutesEndpoint } from '../api/routes/[route].mjs'
import { createVercelTripsEndpoint } from '../api/trips/[route].mjs'
import { buildRegionalPackFiles } from '../scripts/build-region-pack.mjs'
import { isRestrictedPublicPath } from '../server/boundary.mjs'
import { createMemoryPrivateStore } from '../server/private-storage.mjs'
import {
  ensureIsolatedUserStorage,
  signOut,
  userStorageKey,
} from '../src/data/auth.ts'
import {
  addStopToTrip,
  createEmptyPersonalState,
  createTrip,
  markPlaceVisited,
  USER_ROUTES_NAMESPACE,
  writeCachedPersonalState,
} from '../src/data/trips.ts'
import {
  bindPackStorageSignOutCleanup,
  createMemoryPackStorage,
  QuotaExceededStorageError,
} from '../src/offline/packStore.ts'
import {
  clearPmtilesArchiveCache,
  createMinimalPmtilesV3Archive,
  handlePmtilesProtocolRequest,
  parsePmtilesHeader,
  registerPmtilesMapLibreProtocol,
  setLocalPmtilesArchiveResolver,
} from '../src/offline/pmtilesProtocol.ts'
import {
  buildOfflineProtomapsStyle,
  OFFLINE_NO_AREA_DOWNLOADED,
  OFFLINE_STREET_MAP_NOT_STORED,
  PROTOMAPS_BASEMAP_LAYERS,
  PROTOMAPS_BASEMAP_SCHEMA_VERSION,
  validateProtomapsOfflineStyle,
} from '../src/offline/protomapsStyle.ts'
import {
  checkRegionPackUpdate,
  downloadRegionPack,
  estimateRegionPackSize,
  fetchRemotePackCatalog,
  hydrateOfflineBoot,
  InsufficientStorageError,
  ONLINE_ONLY_NOTICES,
  removeRegionPack,
  resolveBoundFetch,
} from '../src/offline/regionPacks.ts'
import {
  buildRequiredAttributions,
  filterClearedParksForOfflinePack,
  filterClearedSavedRoutes,
  isClearedPublicAssetUrl,
  sanitizeSiteForOfflinePack,
} from '../src/offline/rightsFilter.ts'
import { evaluateSwCachePolicy } from '../src/offline/swPolicy.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function createMockStorage() {
  const map = new Map()
  return {
    get length() {
      return map.size
    },
    key(index) {
      return [...map.keys()][index] ?? null
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    },
  }
}

function makeReq({ method = 'GET', url = '/', headers = {}, query } = {}) {
  return {
    method,
    url,
    headers,
    query,
    socket: { remoteAddress: '203.0.113.42' },
  }
}

function makeRes() {
  const headers = new Map()
  let body = ''
  return {
    statusCode: 200,
    setHeader(name, value) {
      headers.set(name.toLowerCase(), String(value))
    },
    getHeader(name) {
      return headers.get(name.toLowerCase())
    },
    end(chunk = '') {
      body += String(chunk)
    },
    json() {
      return JSON.parse(body || 'null')
    },
  }
}

async function loadRealClearedDatasets() {
  const dataDir = join(root, 'public', 'data')
  const [core, enrichment, boundariesDoc, localFeaturesDoc, openParksDoc, openParksGeo] =
    await Promise.all([
      readFile(join(dataDir, 'sites.core.json'), 'utf8').then(JSON.parse),
      readFile(join(dataDir, 'sites.enrichment.json'), 'utf8').then(JSON.parse),
      readFile(join(dataDir, 'heritage-boundaries.json'), 'utf8').then(JSON.parse),
      readFile(join(dataDir, 'local-features.json'), 'utf8').then(JSON.parse),
      readFile(join(dataDir, 'open-national-parks.json'), 'utf8').then(JSON.parse),
      readFile(join(dataDir, 'open-national-parks.geojson'), 'utf8').then(JSON.parse),
    ])
  const extraById = new Map(enrichment.map((item) => [item.id, item]))
  const sites = core.map((site) => {
    const more = extraById.get(site.id)
    return {
      ...site,
      image: more?.image ?? null,
      extract: more?.extract ?? null,
      wikidataId: more?.wikidataId ?? null,
    }
  })
  return {
    sites,
    boundaries: boundariesDoc.records,
    localFeatures: localFeaturesDoc.features,
    parks: openParksDoc.parks,
    parkPolygons: openParksGeo,
  }
}

function makeSampleSavedRoute(overrides = {}) {
  return {
    id: 'route_ors_1',
    tripId: 'trip_paris',
    name: 'Versailles Walk',
    mode: 'walking',
    stopFingerprint: 'fp-1',
    stops: [
      {
        key: 'site:83',
        name: 'Palace and Park of Versailles',
        lat: 48.8048,
        lon: 2.1203,
        source: 'verified-entrance',
        entranceLabel: 'Cour d’Honneur',
      },
      {
        key: 'site:600',
        name: 'Paris, Banks of the Seine',
        lat: 48.8566,
        lon: 2.3522,
        source: 'confirmed-location',
      },
    ],
    geometry: {
      type: 'LineString',
      coordinates: [
        [2.1203, 48.8048],
        [2.3522, 48.8566],
      ],
    },
    legs: [
      {
        fromStopKey: 'site:83',
        toStopKey: 'site:600',
        fromName: 'Palace and Park of Versailles',
        toName: 'Paris, Banks of the Seine',
        fromSource: 'verified-entrance',
        toSource: 'confirmed-location',
        routedDistanceKm: 19.4,
        routedDurationMin: 240,
        straightLineDistanceKm: 17.9,
        steps: [{ instruction: 'Head east via Avenue de Paris', distanceM: 1200, durationS: 900 }],
      },
    ],
    totalRoutedDistanceKm: 19.4,
    totalRoutedDurationMin: 240,
    totalStraightLineDistanceKm: 17.9,
    attribution: {
      provider: 'openrouteservice',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      text: '© openrouteservice.org by HeiGIT | Map data © OpenStreetMap contributors',
      osmUrl: 'https://www.openstreetmap.org/copyright',
      savePermitted: true,
    },
    calculatedAt: '2026-12-28T10:00:00.000Z',
    savedAt: '2026-12-28T10:05:00.000Z',
    ...overrides,
  }
}

test('PWA manifest, index.html meta tags, Service Worker, and dist/ precache manifest exclude restricted files and .pmtiles', async () => {
  const manifest = JSON.parse(
    await readFile(join(root, 'public', 'manifest.webmanifest'), 'utf8'),
  )
  assert.equal(manifest.name, 'Wright Travel Guide')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.theme_color, '#112e43')
  assert.equal(manifest.background_color, '#fffefa')
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3)
  for (const icon of manifest.icons) {
    const iconPath = join(root, 'public', icon.src.replace(/^\/+/, ''))
    const info = await stat(iconPath)
    assert.ok(info.size > 100 && info.size < 50_000, `Icon ${icon.src} should exist and stay lean`)
  }

  const indexHtml = await readFile(join(root, 'index.html'), 'utf8')
  assert.ok(indexHtml.includes('href="/manifest.webmanifest"'))
  assert.ok(indexHtml.includes('name="theme-color" content="#112e43"'))
  assert.ok(indexHtml.includes('apple-mobile-web-app-capable'))
  assert.ok(indexHtml.includes('apple-touch-icon'))

  const swSource = await readFile(join(root, 'public', 'sw.js'), 'utf8')
  assert.ok(swSource.includes("url.pathname.startsWith('/api/')"))
  assert.ok(swSource.includes('/offline-shell-manifest.json'))
  assert.equal(swSource.includes('status: 504'), false)
  assert.match(swSource, /throw error/)
  assert.match(swSource, /wtg-shell-v1/)
  assert.match(swSource, /wtg-public-assets-v1/)
  const swRegister = await readFile(join(root, 'src', 'offline', 'swRegister.ts'), 'utf8')
  assert.equal(/controllerchange|location\.reload|setInterval/.test(swRegister), false)

  // Build boundary must reject .pmtiles and .mbtiles in public/ or dist/
  assert.equal(isRestrictedPublicPath('data/europe-west.pmtiles'), true)
  assert.equal(isRestrictedPublicPath('packs/paris.pmtiles.gz'), true)
  assert.equal(isRestrictedPublicPath('tiles/region.mbtiles'), true)
  assert.equal(isRestrictedPublicPath('manifest.webmanifest'), false)
  assert.equal(isRestrictedPublicPath('sw.js'), false)

  // Verify built dist/ if present
  try {
    const distEntries = await readdir(join(root, 'dist'))
    assert.ok(distEntries.includes('manifest.webmanifest'))
    assert.ok(distEntries.includes('sw.js'))
    assert.ok(distEntries.includes('offline-shell-manifest.json'))
    const shellManifest = JSON.parse(
      await readFile(join(root, 'dist', 'offline-shell-manifest.json'), 'utf8'),
    )
    assert.ok(shellManifest.shell.some((p) => /dm-sans.*\.woff2$/i.test(p)))
    assert.ok(shellManifest.shell.some((p) => /fraunces.*\.woff2$/i.test(p)))
    assert.ok(shellManifest.shell.every((p) => !p.endsWith('.pmtiles') && !p.startsWith('/api/')))
    assert.ok(shellManifest.publicData.every((p) => !/michelin|wdpa|protected/i.test(p)))
  } catch (err) {
    if (!(err && err.code === 'ENOENT')) throw err
  }
})

test('Protomaps offline style validator enforces official Protomaps Basemaps v4 layer schema and rejects online-only/invalid styles', () => {
  assert.equal(PROTOMAPS_BASEMAP_SCHEMA_VERSION, '4')
  assert.deepEqual(Object.keys(PROTOMAPS_BASEMAP_LAYERS).sort(), [
    'boundaries',
    'buildings',
    'earth',
    'landcover',
    'landuse',
    'places',
    'pois',
    'roads',
    'transit',
    'water',
  ])

  // Every app style produces a valid Protomaps v4 offline style with local PMTiles
  for (const styleId of ['atlas', 'terrain', 'historical', 'satellite']) {
    const built = buildOfflineProtomapsStyle({
      styleId,
      pmtilesUrl: 'pmtiles://local-pack/pack-paris-50km',
    })
    assert.equal(built.mode, 'protomaps-pmtiles')
    assert.equal(built.validation.valid, true, `Expected ${styleId} offline style to validate: ${JSON.stringify(built.validation.errors)}`)
    assert.ok(built.validation.checkedLayers >= 15)
    assert.ok(built.validation.sourceLayersUsed.includes('roads'))
    assert.ok(built.validation.sourceLayersUsed.includes('buildings'))
    assert.ok(built.validation.sourceLayersUsed.includes('places'))
    assert.ok(built.validation.sourceLayersUsed.includes('pois'))
  }

  // Online-only high-res satellite env URL is NEVER embedded in offline styles
  const customSatEnv = {
    VITE_SATELLITE_TILE_URL: 'https://tiles.highres-provider.example/sat/{z}/{x}/{y}.jpg',
    VITE_SATELLITE_ATTRIBUTION: 'High-Res Provider',
  }
  const satOffline = buildOfflineProtomapsStyle({
    styleId: 'satellite',
    pmtilesUrl: 'pmtiles://local-pack/pack-paris-50km',
    env: customSatEnv,
  })
  assert.equal(satOffline.effectiveStyleId, 'atlas')
  assert.match(satOffline.fallbackNotice || '', /online-only/i)
  assert.ok(!JSON.stringify(satOffline.style).includes('highres-provider.example'))
  assert.equal(satOffline.validation.valid, true)

  // Validator rejects OpenMapTiles singular source-layers, wrong geometry types, invalid kinds, and proprietary URLs
  const brokenStyle = {
    version: 8,
    sources: {
      protomaps: {
        type: 'vector',
        url: 'pmtiles://local-pack/test',
        attribution: 'Missing OSM credit',
      },
      esri: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      },
    },
    layers: [
      { id: 'bad-omt-layer', type: 'line', source: 'protomaps', 'source-layer': 'transportation' },
      { id: 'bad-geom', type: 'fill', source: 'protomaps', 'source-layer': 'roads' },
      {
        id: 'bad-kind',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['==', ['get', 'kind'], 'autobahn_nonexistent'],
      },
    ],
  }
  const invalid = validateProtomapsOfflineStyle(brokenStyle)
  assert.equal(invalid.valid, false)
  assert.ok(invalid.errors.some((e) => e.message.includes('unknown Protomaps v4 source-layer "transportation"')))
  assert.ok(invalid.errors.some((e) => e.message.includes('incompatible with Protomaps v4 source-layer "roads"')))
  assert.ok(invalid.errors.some((e) => e.message.includes('unknown kind "autobahn_nonexistent"')))
  assert.ok(invalid.errors.some((e) => e.message.includes('restricted or online-only URL')))
  assert.ok(invalid.errors.some((e) => e.message.includes('OpenStreetMap ODbL attribution')))
})

test('PMTiles v3 archive reader and MapLibre pmtiles:// protocol resolve TileJSON and local tiles offline', async () => {
  const sampleMvt = new Uint8Array([0x1a, 0x05, 0x65, 0x61, 0x72, 0x74, 0x68])
  const archiveBytes = createMinimalPmtilesV3Archive({
    bounds: [1.5, 48.4, 3.1, 49.3],
    minZoom: 0,
    maxZoom: 12,
    tiles: [{ z: 8, x: 129, y: 88, data: sampleMvt }],
  })

  const header = parsePmtilesHeader(archiveBytes)
  assert.equal(header.specVersion, 3)
  assert.equal(header.minZoom, 0)
  assert.equal(header.maxZoom, 12)
  assert.ok(Math.abs(header.minLon - 1.5) < 1e-5)

  setLocalPmtilesArchiveResolver(async (packId) =>
    packId === 'pack-paris' ? archiveBytes : null,
  )

  const registered = new Map()
  await registerPmtilesMapLibreProtocol((name, handler) => registered.set(name, handler))

  const tileJsonRes = await handlePmtilesProtocolRequest('pmtiles://local-pack/pack-paris')
  assert.equal(tileJsonRes.data.tilejson, '3.0.0')
  assert.deepEqual(tileJsonRes.data.tiles, ['pmtiles://local-pack/pack-paris/{z}/{x}/{y}'])

  const tileRes = await handlePmtilesProtocolRequest('pmtiles://local-pack/pack-paris/8/129/88')
  assert.deepEqual(tileRes.data, sampleMvt)

  const missingTile = await handlePmtilesProtocolRequest('pmtiles://local-pack/pack-paris/8/1/1')
  assert.equal(missingTile.data.byteLength, 0)

  clearPmtilesArchiveCache()
  setLocalPmtilesArchiveResolver(null)
})

test('Rights-cleared asset filtering strictly excludes Protected Planet, MICHELIN, unescoImageUrl, online-only satellite, and /api/* routes', () => {
  // Service Worker cache policy
  const privateRoutes = [
    '/api/parks/dataset',
    '/api/parks/europeana?id=101',
    '/api/roads/dataset',
    '/api/gravel/dataset',
    '/api/michelin/cached?ids=600',
    '/api/michelin/nearby?id=600',
    '/api/auth/session',
    '/api/trips/state',
    '/api/routes/saved',
  ]
  for (const route of privateRoutes) {
    const decision = evaluateSwCachePolicy({ url: route })
    assert.equal(decision.cacheable, false, `${route} must NEVER be cached in shared CacheStorage`)
    assert.equal(decision.bucket, 'bypass')
  }

  // Auth headers and private Cache-Control must bypass cache
  assert.equal(
    evaluateSwCachePolicy({
      url: '/data/sites.core.json',
      headers: { Authorization: 'Bearer secret' },
    }).cacheable,
    false,
  )
  assert.equal(
    evaluateSwCachePolicy({
      url: '/data/sites.core.json',
      responseCacheControl: 'private, no-store, max-age=0',
    }).cacheable,
    false,
  )

  // Online-only satellite & restricted third-party hosts blocked
  assert.equal(
    evaluateSwCachePolicy({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/10/512/340',
    }).cacheable,
    false,
  )
  assert.equal(
    evaluateSwCachePolicy({
      url: 'https://api.maptiler.com/tiles/satellite-v2/10/512/340.jpg',
    }).cacheable,
    false,
  )
  assert.equal(
    evaluateSwCachePolicy({
      url: 'https://whc.unesco.org/uploads/sites/site_0083.jpg',
    }).cacheable,
    false,
  )
  assert.equal(
    evaluateSwCachePolicy({
      url: 'https://custom-sat.example.com/10/1/1.jpg',
      customOnlineOnlySatelliteUrl: 'https://custom-sat.example.com/{z}/{x}/{y}.jpg',
    }).cacheable,
    false,
  )

  // Allowed public app shell & cleared public assets
  assert.equal(evaluateSwCachePolicy({ url: '/assets/dm-sans-latin-wght-normal.woff2' }).cacheable, true)
  assert.equal(evaluateSwCachePolicy({ url: '/data/sites.core.json' }).cacheable, true)
  assert.equal(evaluateSwCachePolicy({ url: '/data/open-national-parks.geojson' }).cacheable, true)
  assert.equal(
    evaluateSwCachePolicy({ url: 'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf' }).cacheable,
    true,
  )

  // isClearedPublicAssetUrl checks
  assert.equal(isClearedPublicAssetUrl('/api/parks/dataset'), false)
  assert.equal(isClearedPublicAssetUrl('/api/gravel/dataset'), false)
  assert.equal(isClearedPublicAssetUrl('/data/gravel.core.json'), false)
  assert.equal(isClearedPublicAssetUrl('/data/roads.core.json'), false)
  assert.equal(isClearedPublicAssetUrl('https://api.protectedplanet.net/v3/protected_areas'), false)
  assert.equal(isClearedPublicAssetUrl('https://guide.michelin.com/en/restaurant'), false)
  assert.equal(isClearedPublicAssetUrl('https://whc.unesco.org/uploads/sites/site_0083.jpg'), false)
  assert.equal(isClearedPublicAssetUrl('https://cdn.example.com/packs/paris.pmtiles'), true)

  // sanitizeSiteForOfflinePack strips unescoImageUrl and non-open Wikimedia images
  const dirtySite = {
    id: '83',
    name: 'Versailles',
    states: ['France'],
    isoCodes: ['fr'],
    regions: ['Europe'],
    category: 'Cultural',
    criteria: '(i)(ii)(vi)',
    danger: false,
    year: 1979,
    unescoUrl: 'https://whc.unesco.org/en/list/83',
    unescoImageUrl: 'https://whc.unesco.org/uploads/sites/site_0083.jpg',
    shortDescription: 'Palace',
    components: [{ name: null, lat: 48.8048, lon: 2.1203, iso2: 'fr', inRegion: true }],
    representative: { lat: 48.8048, lon: 2.1203 },
    coordinateSource: 'unesco-datahub',
    mapped: true,
    wikidataId: 'Q2946',
    extract: null,
    image: {
      value: {
        thumbUrl: 'https://upload.wikimedia.org/example-nc.jpg',
        fileUrl: 'https://commons.wikimedia.org/wiki/File:Example.jpg',
        author: 'Photographer',
        license: 'CC BY-NC 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by-nc/4.0/',
      },
      source: 'Wikimedia Commons',
      retrievedAt: '2026-12-28',
      license: 'CC BY-NC 4.0',
    },
  }
  const cleanSite = sanitizeSiteForOfflinePack(dirtySite)
  assert.equal('unescoImageUrl' in cleanSite, false)
  assert.equal(cleanSite.image, null)

  // filterClearedParksForOfflinePack keeps open OSM parks and excludes Protected Planet (WDPCA)
  const mixedParks = [
    {
      id: 'osm-rel-123',
      osmId: 'relation/123',
      name: 'Parc National des Écrins',
      nameEnglish: 'Écrins National Park',
      parentIso3: 'FRA',
      countries: ['France'],
      iso3s: ['FRA'],
      iso2Codes: ['fr'],
      designation: 'National Park',
      iucnCategory: 'II',
      legalStatus: 'Designated',
      legalStatusUpdatedAt: '2026',
      reportedArea: 918,
      gisArea: 918,
      protectedPlanetUrl: 'https://www.openstreetmap.org/relation/123',
      osmUrl: 'https://www.openstreetmap.org/relation/123',
      realm: 'Terrestrial',
      representative: { lat: 44.92, lon: 6.24 },
      bounds: null,
      hasPolygon: true,
      geometrySource: 'OpenStreetMap',
      license: 'ODbL 1.0',
      boundaryAvailable: true,
    },
    {
      id: 'wdpa-55551234',
      name: 'Protected Planet Private Park',
      nameEnglish: 'Protected Planet Private Park',
      parentIso3: 'FRA',
      countries: ['France'],
      iso3s: ['FRA'],
      iso2Codes: ['fr'],
      designation: 'National Park',
      iucnCategory: 'II',
      legalStatus: 'Designated',
      legalStatusUpdatedAt: '2026',
      reportedArea: 500,
      gisArea: 500,
      protectedPlanetUrl: 'https://www.protectedplanet.net/55551234',
      realm: 'Terrestrial',
      representative: { lat: 45.0, lon: 6.0 },
      bounds: null,
      hasPolygon: true,
      geometrySource: 'Protected Planet (WDPCA)',
      boundaryAvailable: true,
    },
  ]
  const parkPolys = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { id: 'osm-rel-123' }, geometry: { type: 'Polygon', coordinates: [] } },
      { type: 'Feature', properties: { id: 'wdpa-55551234' }, geometry: { type: 'Polygon', coordinates: [] } },
    ],
  }
  const filteredParks = filterClearedParksForOfflinePack(mixedParks, parkPolys)
  assert.equal(filteredParks.parks.length, 1)
  assert.equal(filteredParks.parks[0].id, 'osm-rel-123')
  assert.equal(filteredParks.polygons.features.length, 1)
  assert.equal(filteredParks.excludedCount, 1)

  // filterClearedSavedRoutes drops routes without savePermitted
  const permittedRoute = makeSampleSavedRoute()
  const disallowedRoute = makeSampleSavedRoute({
    id: 'route_blocked',
    attribution: { ...permittedRoute.attribution, savePermitted: false },
  })
  const keptRoutes = filterClearedSavedRoutes([permittedRoute, disallowedRoute])
  assert.deepEqual(keptRoutes.map((r) => r.id), ['route_ors_1'])

  const attrs = buildRequiredAttributions({
    sites: [cleanSite],
    hasPmtilesArchive: true,
    hasOpenParks: true,
    hasBoundariesOrFeatures: true,
    savedRoutes: keptRoutes,
  })
  assert.ok(attrs.required.some((a) => a.id === 'unesco-whc001' && a.license === 'CC BY-SA 4.0'))
  assert.ok(attrs.required.some((a) => a.id === 'openstreetmap' && a.license === 'ODbL 1.0'))
  assert.ok(attrs.required.some((a) => a.id === 'protomaps'))
  assert.ok(attrs.routeProviders.some((a) => a.license === 'CC BY 4.0'))
})

test('Atomic pack download, interrupted download rollback/cleanup, and insufficient storage / QuotaExceededError handling', async () => {
  const datasets = await loadRealClearedDatasets()
  const parisArea = { name: 'Paris & Versailles', lat: 48.8566, lon: 2.3522, km: 50 }
  const archiveBytes = createMinimalPmtilesV3Archive({
    bounds: [1.6, 48.4, 3.1, 49.3],
    minZoom: 0,
    maxZoom: 14,
    tiles: [{ z: 10, x: 518, y: 352, data: new Uint8Array([1, 2, 3, 4]) }],
  })
  const catalog = {
    schemaVersion: 1,
    generatedAt: '2026-12-28T00:00:00.000Z',
    packs: [
      {
        id: 'ile-de-france-v1',
        name: 'Île-de-France',
        version: '2026.12.28',
        hash: 'sha256-idf-v1',
        bounds: [1.5, 48.3, 3.2, 49.4],
        maxZoom: 14,
        sizeBytes: archiveBytes.byteLength,
        pmtilesUrl: 'https://cdn.example.com/packs/ile-de-france.pmtiles',
        protomapsSchemaVersion: '4',
        license: 'ODbL 1.0 Produced Work',
        updatedAt: '2026-12-28T00:00:00.000Z',
      },
    ],
  }

  const mockFetch = async () =>
    new Response(archiveBytes, {
      status: 200,
      headers: { 'content-length': String(archiveBytes.byteLength) },
    })

  // 1) Successful atomic download with progress reporting
  const storage = createMemoryPackStorage({ quotaBytes: 50 * 1024 * 1024 })
  const phases = []
  const { pack } = await downloadRegionPack({
    area: parisArea,
    datasets,
    storage,
    catalog,
    fetchImpl: mockFetch,
    headroomBytes: 1024,
    onProgress: (p) => phases.push(p.phase),
  })
  assert.equal(pack.archiveMode, 'protomaps-pmtiles')
  assert.equal(pack.archiveBytes, archiveBytes.byteLength)
  assert.ok(pack.counts.sites >= 3, 'Paris 50km area should include Paris, Versailles, Fontainebleau, etc.')
  assert.ok(pack.counts.boundaries >= 1)
  assert.ok(pack.counts.entrances >= 1)
  assert.ok(phases.includes('quota-check'))
  assert.ok(phases.includes('downloading-map'))
  assert.ok(phases.includes('committing'))
  assert.equal(phases[phases.length - 1], 'complete')
  assert.deepEqual(await storage.listStagedIds(), [])

  // 2) Interrupted download mid-commit rolls back cleanly without corrupting storage
  const storageInterrupt = createMemoryPackStorage({ quotaBytes: 50 * 1024 * 1024 })
  const controller = new AbortController()
  await assert.rejects(
    () =>
      downloadRegionPack({
        area: parisArea,
        datasets,
        storage: storageInterrupt,
        catalog,
        fetchImpl: mockFetch,
        signal: controller.signal,
        headroomBytes: 1024,
        onBeforeCommit: async (stageId) => {
          // Staged entry exists prior to abort
          assert.ok((await storageInterrupt.listStagedIds()).includes(stageId))
          controller.abort()
        },
      }),
    (err) => err && err.name === 'AbortError',
  )
  assert.deepEqual(await storageInterrupt.listPublicPacks(), [])
  assert.deepEqual(await storageInterrupt.listStagedIds(), [])

  // 3) Insufficient storage quota pre-check fails cleanly before writing
  const est = estimateRegionPackSize(parisArea, datasets, catalog)
  const tinyStorage = createMemoryPackStorage({ quotaBytes: Math.max(512, Math.floor(est.totalBytes / 4)) })
  await assert.rejects(
    () =>
      downloadRegionPack({
        area: parisArea,
        datasets,
        storage: tinyStorage,
        catalog,
        fetchImpl: mockFetch,
        headroomBytes: 0,
      }),
    (err) => err instanceof InsufficientStorageError && err.code === 'INSUFFICIENT_STORAGE',
  )
  assert.deepEqual(await tinyStorage.listPublicPacks(), [])

  // 4) Runtime QuotaExceededError during putStagedPack is caught and rolled back cleanly
  const throwingStorage = {
    ...createMemoryPackStorage({ quotaBytes: 50 * 1024 * 1024 }),
    async putStagedPack() {
      throw new QuotaExceededStorageError('Simulated IndexedDB QuotaExceededError')
    },
  }
  await assert.rejects(
    () =>
      downloadRegionPack({
        area: parisArea,
        datasets,
        storage: throwingStorage,
        catalog,
        fetchImpl: mockFetch,
        headroomBytes: 0,
      }),
    (err) => err instanceof InsufficientStorageError && /quota/i.test(err.message),
  )
  assert.deepEqual(await throwingStorage.listPublicPacks(), [])
  assert.deepEqual(await throwingStorage.listStagedIds(), [])
})

test('Cold-start offline boot hydration, pack updates, and one-click removal', async () => {
  const datasets = await loadRealClearedDatasets()
  const parisArea = { name: 'Paris', lat: 48.8566, lon: 2.3522, km: 50 }
  const browserStorage = createMockStorage()
  const packStorage = createMemoryPackStorage({ quotaBytes: 50 * 1024 * 1024 })
  const userId = 'u_offline_alice'

  // Seed signed-in user trips, visited dates, and CC BY 4.0 saved route
  let state = createEmptyPersonalState('2026-12-28T08:00:00.000Z')
  const created = createTrip(state, 'Ile-de-France Heritage', 'Offline itinerary', '2026-12-28T08:00:00.000Z')
  state = addStopToTrip(
    created.state,
    created.trip.id,
    {
      key: 'site:83',
      name: 'Palace and Park of Versailles',
      kind: 'UNESCO',
      point: { lat: 48.8048, lon: 2.1203 },
      url: 'https://whc.unesco.org/en/list/83',
    },
    '2026-12-28T08:01:00.000Z',
  )
  state = markPlaceVisited(
    state,
    {
      placeKey: 'site:83',
      name: 'Palace and Park of Versailles',
      kind: 'UNESCO',
      visitedDate: '2026-12-20',
      notes: 'Hall of Mirrors early entry',
    },
    '2026-12-28T08:02:00.000Z',
  )
  writeCachedPersonalState(userId, state, browserStorage)
  const route = makeSampleSavedRoute({ tripId: created.trip.id })
  browserStorage.setItem(userStorageKey(userId, USER_ROUTES_NAMESPACE), JSON.stringify([route]))

  // Download region pack in fallback mode (no PMTiles mirror configured yet)
  const { pack } = await downloadRegionPack({
    area: parisArea,
    datasets,
    storage: packStorage,
    userId,
    browserStorage,
    headroomBytes: 1024,
  })
  assert.equal(pack.archiveMode, 'local-data-fallback')

  // Cold-start offline boot hydration
  const hydrated = await hydrateOfflineBoot({
    online: false,
    storage: packStorage,
    activeArea: parisArea,
    userId,
    baseStyle: 'atlas',
  })
  assert.equal(hydrated.offlineActive, true)
  assert.equal(hydrated.activePack?.id, pack.id)
  assert.equal(hydrated.styleResult.validation.valid, true)
  assert.ok(hydrated.sites.some((s) => s.id === '83'))
  assert.ok(hydrated.boundaries.length > 0)
  assert.ok(hydrated.localFeatures.length > 0)
  assert.equal(hydrated.userTravelState?.trips[0].name, 'Ile-de-France Heritage')
  assert.equal(hydrated.userTravelState?.visitedPlaces['site:83']?.visitedDate, '2026-12-20')
  assert.equal(hydrated.userSavedRoutes.length, 1)
  assert.equal(hydrated.userSavedRoutes[0].attribution.license, 'CC BY 4.0')
  assert.equal(hydrated.onlineOnlyNotices.newRouting, ONLINE_ONLY_NOTICES.newRouting)
  assert.equal(hydrated.onlineOnlyNotices.liveListings, ONLINE_ONLY_NOTICES.liveListings)
  assert.equal(hydrated.styleResult.mode, 'local-data-fallback')
  assert.equal(hydrated.styleResult.fallbackNotice, OFFLINE_STREET_MAP_NOT_STORED)
  assert.equal(/VITE_OFFLINE_PACKS_URL/.test(hydrated.styleResult.fallbackNotice || ''), false)
  assert.equal(/pack active/i.test(hydrated.styleResult.fallbackNotice || ''), false)

  // Pack update detection: unchanged datasets -> up to date
  const noUpdate = checkRegionPackUpdate(pack, datasets, null)
  assert.equal(noUpdate.hasUpdate, false)

  // Catalog publishes a new Protomaps v4 extract -> update detected
  const newCatalog = {
    schemaVersion: 1,
    generatedAt: '2026-12-29T00:00:00.000Z',
    packs: [
      {
        id: 'idf-v2',
        name: 'Île-de-France',
        version: '2026.12.29',
        hash: 'sha256-idf-v2',
        bounds: [1.5, 48.3, 3.2, 49.4],
        maxZoom: 14,
        sizeBytes: 256,
        pmtilesUrl: 'https://cdn.example.com/packs/idf-v2.pmtiles',
        protomapsSchemaVersion: '4',
        license: 'ODbL 1.0',
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ],
  }
  const hasUpdate = checkRegionPackUpdate(pack, datasets, newCatalog)
  assert.equal(hasUpdate.hasUpdate, true)
  assert.ok(hasUpdate.reasons.some((r) => /Protomaps/i.test(r)))

  // One-click removal deletes public pack and associated user snapshots
  await removeRegionPack(pack.id, packStorage)
  assert.deepEqual(await packStorage.listPublicPacks(), [])
  assert.deepEqual(await packStorage.listUserSnapshots(userId), [])
})

test('Two-account isolation on sign-out and anonymous access blocked on private endpoints', async () => {
  const datasets = await loadRealClearedDatasets()
  const browserStorage = createMockStorage()
  const packStorage = createMemoryPackStorage({ quotaBytes: 50 * 1024 * 1024 })
  const unbindCleanup = bindPackStorageSignOutCleanup(packStorage)

  try {
    const userA = 'u_account_alpha01'
    const userB = 'u_account_bravo02'
    const romeArea = { name: 'Rome', lat: 41.9028, lon: 12.4964, km: 50 }

    await ensureIsolatedUserStorage(userA, browserStorage)
    let stateA = createEmptyPersonalState('2026-12-28T09:00:00.000Z')
    const tripA = createTrip(stateA, 'Alice Secret Roman Holiday', 'Private note', '2026-12-28T09:00:00.000Z')
    stateA = addStopToTrip(
      tripA.state,
      tripA.trip.id,
      {
        key: 'site:91',
        name: 'Historic Centre of Rome',
        kind: 'UNESCO',
        point: { lat: 41.9028, lon: 12.4964 },
        url: 'https://whc.unesco.org/en/list/91',
      },
      '2026-12-28T09:01:00.000Z',
    )
    writeCachedPersonalState(userA, stateA, browserStorage)
    browserStorage.setItem(
      userStorageKey(userA, USER_ROUTES_NAMESPACE),
      JSON.stringify([makeSampleSavedRoute({ tripId: tripA.trip.id, name: 'Alice Private Route' })]),
    )

    const { pack } = await downloadRegionPack({
      area: romeArea,
      datasets,
      storage: packStorage,
      userId: userA,
      browserStorage,
      headroomBytes: 1024,
    })

    // Shared public pack must NEVER contain User A's private trip name or route
    const serializedPublic = JSON.stringify(pack)
    assert.ok(!serializedPublic.includes('Alice Secret Roman Holiday'))
    assert.ok(!serializedPublic.includes('Alice Private Route'))
    assert.ok(await packStorage.getUserSnapshot(userA, pack.id))

    // User A signs out -> private offline snapshot is immediately purged; public cleared pack stays intact
    await signOut({
      userId: userA,
      storage: browserStorage,
      fetchImpl: async () => new Response('{"ok":true}', { status: 200 }),
    })
    assert.equal(await packStorage.getUserSnapshot(userA, pack.id), null)
    assert.equal((await packStorage.listPublicPacks()).length, 1)

    // User B signs in -> receives zero data from User A on cold-start offline boot
    await ensureIsolatedUserStorage(userB, browserStorage)
    const hydratedB = await hydrateOfflineBoot({
      online: false,
      storage: packStorage,
      activeArea: romeArea,
      userId: userB,
    })
    assert.equal(hydratedB.userSnapshot, null)
    assert.equal(hydratedB.userTravelState, null)
    assert.deepEqual(hydratedB.userSavedRoutes, [])
    // Public UNESCO sites in Rome remain available
    assert.ok(hydratedB.sites.some((s) => s.id === '91'))

    // Even if User B saves data and User A signs in directly without explicit signOut, User B's offline snapshots purge automatically
    await downloadRegionPack({
      area: romeArea,
      datasets,
      storage: packStorage,
      userId: userB,
      browserStorage,
      userStateOverride: createTrip(createEmptyPersonalState(), 'Bob Trip').state,
      headroomBytes: 1024,
    })
    assert.ok(await packStorage.getUserSnapshot(userB, pack.id))
    await ensureIsolatedUserStorage(userA, browserStorage)
    assert.equal(await packStorage.getUserSnapshot(userB, pack.id), null)
  } finally {
    unbindCleanup()
  }

  // Personal trip and route APIs stay blocked without a session. Park records load signed out.
  const env = {
    VERCEL: '1',
    PRIVATE_SESSION_SECRET: 'test-session-secret-offline-3b',
    PRIVATE_API_TOKEN: 'test-api-token-offline-3b',
  }
  const store = createMemoryPrivateStore()
  const parksPublic = makeRes()
  await createVercelParksEndpoint({ env, store })(
    makeReq({ url: '/dataset', query: { route: 'dataset' } }),
    parksPublic,
  )
  assert.equal(parksPublic.statusCode, 200)
  assert.equal(parksPublic.json().missing, true)
  assert.equal(parksPublic.getHeader('cache-control'), 'private, no-store, max-age=0')

  const endpoints = [
    {
      name: '/api/trips/state',
      fn: createVercelTripsEndpoint({ env, store }),
      req: makeReq({ url: '/state', query: { route: 'state' } }),
    },
    {
      name: '/api/routes/saved',
      fn: createVercelRoutesEndpoint({ env, store }),
      req: makeReq({ url: '/saved', query: { route: 'saved' } }),
    },
  ]

  for (const ep of endpoints) {
    const res = makeRes()
    await ep.fn(ep.req, res)
    assert.equal(res.statusCode, 401, `Anonymous access to ${ep.name} must return 401`)
    assert.equal(res.getHeader('cache-control'), 'private, no-store, max-age=0')
  }

  const publicMichelin = makeRes()
  await createVercelMichelinEndpoint({ env, store })(
    makeReq({ url: '/cached?ids=600', query: { route: 'cached' } }),
    publicMichelin,
  )
  assert.equal(publicMichelin.statusCode, 200)
  assert.equal(publicMichelin.getHeader('cache-control'), 'private, no-store, max-age=0')
})

test('Offline data-pack notices tell visitors the street map is not stored and never name an environment variable', () => {
  const downloaded = buildOfflineProtomapsStyle({
    styleId: 'atlas',
    pmtilesUrl: null,
    regionPolygon: {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { name: 'Paris' }, geometry: { type: 'Polygon', coordinates: [] } }],
    },
  })
  assert.equal(downloaded.mode, 'local-data-fallback')
  assert.equal(downloaded.fallbackNotice, OFFLINE_STREET_MAP_NOT_STORED)
  assert.match(downloaded.fallbackNotice || '', /street map is not stored/i)
  assert.equal(/VITE_OFFLINE_PACKS_URL/.test(downloaded.fallbackNotice || ''), false)
  assert.equal(/pack active/i.test(downloaded.fallbackNotice || ''), false)

  const noneDownloaded = buildOfflineProtomapsStyle({
    styleId: 'atlas',
    pmtilesUrl: null,
    regionPolygon: null,
  })
  assert.equal(noneDownloaded.fallbackNotice, OFFLINE_NO_AREA_DOWNLOADED)
  assert.match(noneDownloaded.fallbackNotice || '', /street map is not stored/i)
  assert.equal(/VITE_OFFLINE_PACKS_URL/.test(noneDownloaded.fallbackNotice || ''), false)
  assert.equal(/pack active/i.test(noneDownloaded.fallbackNotice || ''), false)

  const satellite = buildOfflineProtomapsStyle({
    styleId: 'satellite',
    pmtilesUrl: null,
    regionPolygon: {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [] } }],
    },
  })
  assert.match(satellite.fallbackNotice || '', /street map is not stored/i)
  assert.equal(/VITE_OFFLINE_PACKS_URL/.test(satellite.fallbackNotice || ''), false)
})

test('Default pack fetch is bound so catalog and archive downloads do not throw Illegal invocation', async () => {
  const originalFetch = globalThis.fetch
  const receiverChecks = []
  function trackingFetch(input, init) {
    if (this !== globalThis) {
      throw new TypeError('Illegal invocation')
    }
    receiverChecks.push(String(input))
    return originalFetch.call(globalThis, input, init)
  }
  globalThis.fetch = trackingFetch

  try {
    const bound = resolveBoundFetch()
    assert.notEqual(bound, trackingFetch)
    assert.throws(() => trackingFetch('https://example.invalid/packs/catalog.json'), /Illegal invocation/)

    const catalog = {
      schemaVersion: 1,
      generatedAt: '2027-01-01T00:00:00.000Z',
      packs: [
        {
          id: 'ile-de-france-v1',
          name: 'Île-de-France',
          version: '2027.01.01',
          hash: 'sha256-idf-v1',
          bounds: [1.5, 48.3, 3.2, 49.4],
          maxZoom: 14,
          sizeBytes: 32,
          pmtilesUrl: 'https://cdn.example.com/packs/ile-de-france.pmtiles',
          protomapsSchemaVersion: '4',
          license: 'ODbL 1.0',
          updatedAt: '2027-01-01T00:00:00.000Z',
        },
      ],
    }

    const loaded = await fetchRemotePackCatalog({
      catalogUrl: 'data:application/json,' + encodeURIComponent(JSON.stringify(catalog)),
    })
    assert.equal(loaded?.packs[0]?.id, 'ile-de-france-v1')
    assert.ok(receiverChecks.length >= 1)

    const datasets = await loadRealClearedDatasets()
    const archiveBytes = createMinimalPmtilesV3Archive({
      bounds: [1.6, 48.4, 3.1, 49.3],
      minZoom: 0,
      maxZoom: 14,
      tiles: [{ z: 10, x: 518, y: 352, data: new Uint8Array([1, 2, 3, 4]) }],
    })
    globalThis.fetch = function archiveFetch(input) {
      if (this !== globalThis) {
        throw new TypeError('Illegal invocation')
      }
      receiverChecks.push(String(input))
      return Promise.resolve(
        new Response(archiveBytes, {
          status: 200,
          headers: { 'content-length': String(archiveBytes.byteLength) },
        }),
      )
    }

    const storage = createMemoryPackStorage({ quotaBytes: 50 * 1024 * 1024 })
    const { pack } = await downloadRegionPack({
      area: { name: 'Paris', lat: 48.8566, lon: 2.3522, km: 50 },
      datasets,
      storage,
      catalog,
      headroomBytes: 1024,
    })
    assert.equal(pack.archiveMode, 'protomaps-pmtiles')
    assert.ok(receiverChecks.some((url) => url.includes('ile-de-france.pmtiles')))
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('build-region-pack.mjs generates cleared regional manifests outside public/ and refuses writing into public/ or dist/', async () => {
  await assert.rejects(
    () =>
      buildRegionalPackFiles({
        name: 'Forbidden',
        lat: 48.8566,
        lon: 2.3522,
        km: 50,
        outDir: join(root, 'public', 'packs'),
      }),
    /must stay outside public\/ and dist\//i,
  )
  await assert.rejects(
    () =>
      buildRegionalPackFiles({
        name: 'Forbidden Dist',
        lat: 48.8566,
        lon: 2.3522,
        km: 50,
        outDir: join(root, 'dist', 'packs'),
      }),
    /must stay outside public\/ and dist\//i,
  )

  const tempOut = await mkdtemp(join(tmpdir(), 'wtg-region-pack-'))
  try {
    const result = await buildRegionalPackFiles({
      name: 'Paris & Versailles',
      lat: 48.8566,
      lon: 2.3522,
      km: 50,
      outDir: tempOut,
      publicBaseUrl: 'https://cdn.example.com/packs',
    })
    assert.ok(result.counts.sites >= 3)
    const packDoc = JSON.parse(await readFile(result.packManifestPath, 'utf8'))
    assert.equal(packDoc.protomapsSchemaVersion, '4')
    assert.ok(packDoc.data.sites.every((s) => !('unescoImageUrl' in s)))

    const catalog = JSON.parse(await readFile(result.catalogPath, 'utf8'))
    assert.equal(catalog.packs.length, 1)
    assert.equal(catalog.packs[0].protomapsSchemaVersion, '4')
    assert.ok(catalog.packs[0].pmtilesUrl.startsWith('https://cdn.example.com/packs/'))
  } finally {
    await rm(tempOut, { recursive: true, force: true })
  }
})
