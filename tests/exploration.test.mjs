import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import {
  DEFAULT_BASE_STYLE,
  EOX_SENTINEL2_2016_TILE_URL,
  MAPTERHORN_HILLSHADE_SOURCE_ID,
  MAPTERHORN_TILE_URL,
  MAPTERHORN_UNDERLAY_MAXZOOM,
  MAPTERHORN_UNDERLAY_SOURCE_ID,
  SATELLITE_SOURCE_ID,
  SATELLITE_UNDERLAY_MAXZOOM,
  SATELLITE_UNDERLAY_SOURCE_ID,
  buildAtlasStyle,
  buildHistoricalStyle,
  buildSatelliteStyle,
  buildTerrainStyle,
  createBaseStyleRegistry,
  getBaseStyle,
  listBaseStyles,
  resolveSatelliteConfig,
} from '../src/map/styles.ts'
import {
  isAbortedTileError,
  isExpectedEmptyDemTile,
  isProviderMetadataFailure,
  shouldCountTileFailure,
  shouldShowTileNotice,
  tileUnavailableNotice,
} from '../src/map/tileNotice.ts'
import {
  apply3DViewState,
  detect3DCapability,
  resolveEffective3DState,
} from '../src/map/terrain3d.ts'
import {
  createBoundaryProvider,
  isValidBoundaryRecord,
  normalizeBoundaryRecords,
  resolveSiteBoundarySummary,
} from '../src/data/boundaries.ts'
import { computeSiteFraming } from '../src/map/framing.ts'
import { verifiedBoundariesCollection } from '../src/map/overlays.ts'
import {
  getConfirmedEntrances,
  getPreferredRoutingPoint,
  localFeaturesNearPoint,
  localFeaturesToGeoJSON,
} from '../src/data/localFeatures.ts'
import {
  classifyListingPrecision,
  guideListings,
  splitListingsByPrecision,
} from '../src/data/area.ts'
import { localFeaturesFromElements, localListings } from '../src/data/areaGuide.ts'
import { findRestrictedPublicPaths, isRestrictedPublicPath } from '../server/boundary.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')

function makeMockBaseStyle() {
  return {
    version: 8,
    sources: {
      openmaptiles: {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
      },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#f5f2eb' } },
      { id: 'natural_earth', type: 'raster', layout: { visibility: 'none' }, paint: {} },
      { id: 'landcover_wood', type: 'fill', paint: { 'fill-color': '#d9ead3' } },
      { id: 'landcover_grass', type: 'fill', paint: { 'fill-color': '#e8f1df' } },
      { id: 'water', type: 'fill', paint: { 'fill-color': '#a8d1e7' } },
      { id: 'waterway_river', type: 'line', paint: { 'line-color': '#93c3dd' } },
      { id: 'boundary_2', type: 'line', paint: { 'line-color': '#888' } },
      { id: 'boundary_3', type: 'line', paint: { 'line-color': '#999' } },
      { id: 'road_motorway', type: 'line', 'source-layer': 'transportation', paint: { 'line-color': '#e5b382' } },
      { id: 'road_secondary_tertiary', type: 'line', 'source-layer': 'transportation', paint: { 'line-color': '#e8d7b6' } },
      { id: 'road_minor', type: 'line', 'source-layer': 'transportation', paint: { 'line-color': '#e2ddd4' } },
      { id: 'road_path_pedestrian', type: 'line', 'source-layer': 'transportation', paint: { 'line-color': '#ccc' } },
      { id: 'building', type: 'fill', 'source-layer': 'building', maxzoom: 14, paint: { 'fill-color': '#ddd' } },
      { id: 'building-3d', type: 'fill-extrusion', 'source-layer': 'building', paint: { 'fill-extrusion-color': '#ccc' } },
      { id: 'label_country_1', type: 'symbol', 'source-layer': 'place', layout: {}, paint: { 'text-color': '#333' } },
      { id: 'label_city_capital', type: 'symbol', 'source-layer': 'place', layout: {}, paint: { 'text-color': '#333' } },
      { id: 'label_city', type: 'symbol', 'source-layer': 'place', layout: {}, paint: { 'text-color': '#333' } },
      { id: 'label_town', type: 'symbol', 'source-layer': 'place', layout: {}, paint: { 'text-color': '#333' } },
      { id: 'poi_r1', type: 'symbol', 'source-layer': 'poi', layout: {}, paint: { 'text-color': '#555' } },
    ],
  }
}

test('Stage 2 registers all 4 map styles with offline-eligibility, licences, and optional high-res satellite hook', () => {
  const styles = listBaseStyles()
  assert.deepEqual(
    styles.map((s) => s.id),
    ['atlas', 'satellite', 'terrain', 'historical'],
  )
  assert.equal(DEFAULT_BASE_STYLE, 'atlas')
  assert.equal(getBaseStyle('unknown-id').id, 'atlas')

  // Default Satellite uses open EOX Sentinel-2 Cloudless 2016 (CC BY 4.0, offline-eligible)
  const defaultSat = resolveSatelliteConfig({})
  assert.equal(defaultSat.imagerySource, 'eox-sentinel2-2016')
  assert.equal(defaultSat.tileUrl, EOX_SENTINEL2_2016_TILE_URL)
  assert.equal(defaultSat.license, 'CC BY 4.0')
  assert.equal(defaultSat.offlineEligible, true)
  assert.equal(defaultSat.onlineOnly, false)

  const defaultRegistry = new Map(createBaseStyleRegistry({}).map((item) => [item.id, item]))
  assert.equal(defaultRegistry.get('atlas').offlineEligible, true)
  assert.equal(defaultRegistry.get('atlas').onlineOnly, false)
  assert.equal(defaultRegistry.get('satellite').offlineEligible, true)
  assert.equal(defaultRegistry.get('satellite').onlineOnly, false)
  assert.equal(defaultRegistry.get('terrain').offlineEligible, true)
  assert.equal(defaultRegistry.get('terrain').onlineOnly, false)
  assert.equal(defaultRegistry.get('historical').offlineEligible, true)
  assert.equal(defaultRegistry.get('historical').onlineOnly, false)

  // Optional env-configured high-resolution imagery is flagged online-only & excluded from offline packs
  const highResEnv = {
    VITE_SATELLITE_TILE_URL: 'https://tiles.example.org/imagery/{z}/{x}/{y}.jpg',
    VITE_SATELLITE_ATTRIBUTION: '© Example Imagery',
    VITE_SATELLITE_MAX_ZOOM: '19',
  }
  const highResSat = resolveSatelliteConfig(highResEnv)
  assert.equal(highResSat.imagerySource, 'custom-highres')
  assert.equal(highResSat.tileUrl, highResEnv.VITE_SATELLITE_TILE_URL)
  assert.equal(highResSat.maxZoom, 19)
  assert.equal(highResSat.onlineOnly, true)
  assert.equal(highResSat.offlineEligible, false)

  const customRegistry = new Map(createBaseStyleRegistry(highResEnv).map((item) => [item.id, item]))
  assert.equal(customRegistry.get('satellite').onlineOnly, true)
  assert.equal(customRegistry.get('satellite').offlineEligible, false)
  // Other styles remain offline-eligible
  assert.equal(customRegistry.get('atlas').offlineEligible, true)
  assert.equal(customRegistry.get('terrain').offlineEligible, true)
  assert.equal(customRegistry.get('historical').offlineEligible, true)
})

test('Satellite, Terrain (Mapterhorn), and Historical style transforms produce valid zoom-gated MapLibre specs', () => {
  const input = makeMockBaseStyle()

  // Satellite: EOX Sentinel-2 raster below legible white-halo labels and roads
  const sat = buildSatelliteStyle(input, resolveSatelliteConfig({}))
  assert.ok(sat.sources[SATELLITE_SOURCE_ID], 'EOX Sentinel-2 raster source added')
  assert.equal(sat.sources[SATELLITE_SOURCE_ID].tiles[0], EOX_SENTINEL2_2016_TILE_URL)
  assert.equal(sat.sources[SATELLITE_UNDERLAY_SOURCE_ID].maxzoom, SATELLITE_UNDERLAY_MAXZOOM)
  const underlayIdx = sat.layers.findIndex((l) => l.id === 'satellite-imagery-underlay-layer')
  const satLayerIdx = sat.layers.findIndex((l) => l.id === 'satellite-imagery-layer')
  const naturalEarthIdx = sat.layers.findIndex((l) => l.id === 'natural_earth')
  const cityLabelIdx = sat.layers.findIndex((l) => l.id === 'label_city')
  assert.ok(naturalEarthIdx >= 0 && underlayIdx > naturalEarthIdx, 'Natural Earth sits under satellite imagery')
  assert.ok(underlayIdx >= 0 && satLayerIdx > underlayIdx, 'low-zoom underlay sits under full satellite imagery')
  assert.equal(sat.layers[naturalEarthIdx].layout.visibility, 'visible')
  assert.ok(satLayerIdx >= 0 && cityLabelIdx > satLayerIdx, 'labels render above satellite raster')
  const cityLabel = sat.layers[cityLabelIdx]
  assert.equal(cityLabel.paint['text-color'], '#ffffff')
  // Landcover fills hidden so raster shows cleanly
  assert.equal(sat.layers.find((l) => l.id === 'landcover_wood').layout.visibility, 'none')
  // Original input not mutated
  assert.equal(input.sources[SATELLITE_SOURCE_ID], undefined)

  // Terrain: Mapterhorn DEM + multidirectional hillshade + hypsometric relief + zoom-gated contours & trails
  const terrain = buildTerrainStyle(input)
  const dem = terrain.sources[MAPTERHORN_HILLSHADE_SOURCE_ID]
  assert.ok(dem, 'Mapterhorn DEM source added')
  assert.equal(terrain.sources[MAPTERHORN_UNDERLAY_SOURCE_ID].maxzoom, MAPTERHORN_UNDERLAY_MAXZOOM)
  assert.ok(terrain.layers.find((layer) => layer.id === 'terrain-hillshade-underlay'))
  assert.equal(
    terrain.layers.find((layer) => layer.id === 'terrain-hillshade-underlay')?.maxzoom,
    MAPTERHORN_UNDERLAY_MAXZOOM,
  )
  assert.equal(
    sat.layers.find((layer) => layer.id === 'satellite-imagery-underlay-layer')?.maxzoom,
    SATELLITE_UNDERLAY_MAXZOOM,
  )
  assert.equal(dem.type, 'raster-dem')
  assert.equal(dem.encoding, 'terrarium')
  assert.equal(dem.tileSize, 512)
  assert.equal(dem.tiles[0], MAPTERHORN_TILE_URL)
  assert.match(MAPTERHORN_TILE_URL, /^mapterhorn:\/\//)
  const cityLabelTerrain = terrain.layers.find((layer) => layer.id === 'label_city')
  const capitalLabelTerrain = terrain.layers.find((layer) => layer.id === 'label_city_capital')
  const townLabelTerrain = terrain.layers.find((layer) => layer.id === 'label_town')
  assert.equal(cityLabelTerrain.minzoom, 3)
  assert.equal(capitalLabelTerrain.minzoom, 3)
  assert.equal(townLabelTerrain.minzoom, 6)
  const hillshade = terrain.layers.find((l) => l.id === 'terrain-hillshade')
  const contours = terrain.layers.find((l) => l.id === 'terrain-contours')
  const trails = terrain.layers.find((l) => l.id === 'road_path_pedestrian')
  assert.equal(hillshade.type, 'hillshade')
  assert.equal(hillshade.paint['hillshade-method'], 'multidirectional')
  assert.equal(contours.type, 'color-relief')
  assert.ok(contours.minzoom >= 9, 'contours gated by zoom')
  assert.ok(trails && trails.minzoom >= 10, 'walking trails gated by zoom')
  assert.equal(trails.paint['line-color'], '#7b4322')

  // Historical: muted parchment reference + zoom-gated historic landmarks layer
  const historical = buildHistoricalStyle(input)
  assert.equal(historical.layers.find((l) => l.id === 'background').paint['background-color'], '#f2ead9')
  const histPoi = historical.layers.find((l) => l.id === 'historical-poi-landmarks')
  assert.ok(histPoi, 'historical POI landmark layer injected')
  assert.ok(histPoi.minzoom >= 11, 'historical landmarks zoom-gated')

  const atlas = buildAtlasStyle({
    ...input,
    sources: {
      ...input.sources,
      ne2_shaded: {
        type: 'raster',
        tiles: ['https://tiles.openfreemap.org/natural_earth/ne2sr/{z}/{x}/{y}.png'],
        maxzoom: 8,
      },
    },
  })
  assert.equal(atlas.sources.ne2_shaded.maxzoom, 6)
  assert.equal(atlas.layers.find((layer) => layer.id === 'natural_earth').maxzoom, 6)
})

test('tile failure notice ignores aborted requests and waits for repeated basemap errors', () => {
  assert.equal(isAbortedTileError(Object.assign(new Error('AbortError'), { name: 'AbortError' })), true)
  assert.equal(
    shouldCountTileFailure({
      sourceId: 'openmaptiles',
      error: Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' }),
      styleId: 'terrain',
    }),
    false,
  )
  assert.equal(
    shouldCountTileFailure({
      sourceId: 'satellite-imagery',
      error: new Error('AJAXError: Failed to fetch'),
      styleId: 'satellite',
    }),
    true,
  )
  assert.equal(
    shouldCountTileFailure({
      sourceId: 'satellite-imagery',
      error: new Error('AJAXError: Failed to fetch'),
      styleId: 'historical',
    }),
    false,
  )
  assert.equal(
    isExpectedEmptyDemTile(
      'mapterhorn-hillshade',
      new Error('AJAXError: 404: https://tiles.mapterhorn.com/6/29/24.webp'),
    ),
    true,
  )
  assert.equal(
    shouldCountTileFailure({
      sourceId: 'mapterhorn-hillshade',
      error: new Error('AJAXError: 404: https://tiles.mapterhorn.com/6/29/24.webp'),
      styleId: 'terrain',
    }),
    false,
  )
  assert.equal(
    shouldCountTileFailure({
      sourceId: 'mapterhorn-terrain',
      error: new Error('AJAXError: 404 Tile not found'),
      styleId: 'terrain',
    }),
    false,
  )
  assert.equal(
    shouldCountTileFailure({
      sourceId: 'mapterhorn-hillshade',
      error: new Error('AJAXError: 503: https://tiles.mapterhorn.com/6/30/24.webp'),
      styleId: 'terrain',
    }),
    true,
  )
  assert.equal(
    isProviderMetadataFailure('', new Error('AJAXError: Failed to fetch (0): https://tiles.openfreemap.org/styles/liberty')),
    true,
  )
  assert.equal(shouldShowTileNotice(1), false)
  assert.equal(shouldShowTileNotice(1, true), true)
  assert.equal(shouldShowTileNotice(3), true)
  assert.match(tileUnavailableNotice('Historical'), /Historical map tiles are temporarily unavailable/)
})

test('Optional 3D terrain and 3D buildings capability detection and reliable 2D fallback', () => {
  // Capable desktop browser
  const capable = detect3DCapability({
    prefersReducedMotion: false,
    hasWebGL: true,
    deviceMemoryGb: 8,
    hardwareConcurrency: 8,
    saveData: false,
    effectiveConnectionType: '4g',
  })
  assert.equal(capable.supported, true)
  assert.equal(capable.reason, null)

  // Reduced motion disables 3D cleanly
  const reducedMotion = detect3DCapability({
    prefersReducedMotion: true,
    hasWebGL: true,
    deviceMemoryGb: 8,
    hardwareConcurrency: 8,
  })
  assert.equal(reducedMotion.supported, false)
  assert.match(reducedMotion.reason, /reduced motion/i)

  // Missing WebGL disables 3D cleanly
  const noWebgl = detect3DCapability({ prefersReducedMotion: false, hasWebGL: false })
  assert.equal(noWebgl.supported, false)
  assert.match(noWebgl.reason, /WebGL/i)

  // Slower / low-memory phone falls back to 2D
  const slowPhone = detect3DCapability({
    prefersReducedMotion: false,
    hasWebGL: true,
    deviceMemoryGb: 2,
    hardwareConcurrency: 4,
  })
  assert.equal(slowPhone.supported, false)
  assert.match(slowPhone.reason, /2D|device/i)

  // Save-data / 2G network falls back to 2D
  const saveData = detect3DCapability({
    prefersReducedMotion: false,
    hasWebGL: true,
    deviceMemoryGb: 8,
    hardwareConcurrency: 8,
    saveData: true,
  })
  assert.equal(saveData.supported, false)
  assert.match(saveData.reason, /2D|saver|network/i)

  // Effective state resolves off by default, honors toggles when capable, falls back on runtime failure
  assert.deepEqual(
    resolveEffective3DState({ terrain: false, buildings: false }, capable),
    { terrain: false, buildings: false, fallbackActive: false, reason: null },
  )
  assert.deepEqual(
    resolveEffective3DState({ terrain: true, buildings: true }, capable),
    { terrain: true, buildings: true, fallbackActive: false, reason: null },
  )
  const runtimeFallback = resolveEffective3DState({ terrain: true, buildings: true }, capable, true)
  assert.equal(runtimeFallback.terrain, false)
  assert.equal(runtimeFallback.buildings, false)
  assert.equal(runtimeFallback.fallbackActive, true)
  assert.ok(runtimeFallback.reason)

  // apply3DViewState mounts DEM source lazily, toggles 3D buildings, and resets cleanly to 2D
  const sources = new Map()
  const layers = new Map([['building-3d', { id: 'building-3d', visibility: 'none', minzoom: 14.5 }]])
  let terrainConfig = null
  let maxPitch = 0
  let pitch = 0
  let bearing = 0
  const mockMap = {
    isStyleLoaded: () => true,
    getSource: (id) => sources.get(id),
    addSource: (id, def) => sources.set(id, def),
    getLayer: (id) => layers.get(id),
    setLayoutProperty: (id, key, val) => { layers.get(id)[key] = val },
    getTerrain: () => terrainConfig,
    setTerrain: (val) => { terrainConfig = val },
    setMaxPitch: (val) => { maxPitch = val },
    getPitch: () => pitch,
    getBearing: () => bearing,
    easeTo: ({ pitch: nextPitch, bearing: nextBearing }) => {
      if (nextPitch != null) pitch = nextPitch
      if (nextBearing != null) bearing = nextBearing
    },
    jumpTo: ({ pitch: nextPitch, bearing: nextBearing }) => {
      if (nextPitch != null) pitch = nextPitch
      if (nextBearing != null) bearing = nextBearing
    },
  }

  apply3DViewState(
    mockMap,
    { terrain: true, buildings: true, fallbackActive: false, reason: null },
    { reducedMotion: true },
  )
  assert.ok(sources.has('mapterhorn-terrain'))
  assert.equal(sources.get('mapterhorn-terrain').tiles[0], MAPTERHORN_TILE_URL)
  assert.equal(terrainConfig.source, 'mapterhorn-terrain')
  assert.equal(layers.get('building-3d').visibility, 'visible')
  assert.ok(maxPitch > 0 && pitch > 0)

  // Switch back to 2D
  apply3DViewState(
    mockMap,
    { terrain: false, buildings: false, fallbackActive: false, reason: null },
    { reducedMotion: true },
  )
  assert.equal(terrainConfig, null)
  assert.equal(layers.get('building-3d').visibility, 'none')
  assert.equal(maxPitch, 0)
  assert.equal(pitch, 0)

  // Runtime throw triggers safe 2D fallback callback and resets pitch to 0
  let fallbackReason = ''
  const failingMap = {
    ...mockMap,
    setTerrain: () => {
      throw new Error('WebGL terrain unsupported')
    },
  }
  apply3DViewState(
    failingMap,
    { terrain: true, buildings: false, fallbackActive: false, reason: null },
    { onError: (reason) => { fallbackReason = reason } },
  )
  assert.match(fallbackReason, /WebGL|2D|terrain/i)
  assert.equal(maxPitch, 0)
  assert.equal(pitch, 0)
})

test('Verified heritage boundary schema strictly separates boundary types and NEVER infers official boundaries from locator points', () => {
  const validPolygon = {
    type: 'Polygon',
    coordinates: [
      [
        [2.08, 48.79],
        [2.13, 48.79],
        [2.13, 48.82],
        [2.08, 48.82],
        [2.08, 48.79],
      ],
    ],
  }

  // locator-point is strictly rejected as a boundary record
  assert.equal(
    isValidBoundaryRecord({
      id: 'fake-locator',
      siteId: '999',
      precision: 'locator-point',
      source: 'UNESCO',
      license: 'CC BY-SA 4.0',
      lastVerified: '2026-12-28',
      bounds: { west: 2.08, south: 48.79, east: 2.13, north: 48.82 },
      geometry: validPolygon,
    }),
    false,
  )

  // Point geometry is strictly rejected even if labeled property-boundary
  assert.equal(
    isValidBoundaryRecord({
      id: 'fake-point-boundary',
      siteId: '999',
      precision: 'property-boundary',
      source: 'UNESCO',
      license: 'CC BY-SA 4.0',
      lastVerified: '2026-12-28',
      bounds: { west: 2.12, south: 48.8, east: 2.12, north: 48.8 },
      geometry: { type: 'Point', coordinates: [2.12, 48.8] },
    }),
    false,
  )

  // Valid property-boundary, buffer-zone, and approximate-outline are kept strictly distinct
  const normalized = normalizeBoundaryRecords([
    {
      id: 'p1',
      siteId: '91',
      precision: 'property-boundary',
      source: 'OpenStreetMap',
      license: 'ODbL 1.0',
      lastVerified: '2026-12-28',
      bounds: { west: 12.46, south: 41.87, east: 12.51, north: 41.91 },
      geometry: validPolygon,
    },
    {
      id: 'b1',
      siteId: '91',
      precision: 'buffer-zone',
      source: 'OpenStreetMap',
      license: 'ODbL 1.0',
      lastVerified: '2026-12-28',
      bounds: { west: 12.45, south: 41.86, east: 12.52, north: 41.92 },
      geometry: validPolygon,
    },
    {
      id: 'a1',
      siteId: '91',
      precision: 'approximate-outline',
      source: 'OpenStreetMap',
      license: 'ODbL 1.0',
      lastVerified: '2026-12-28',
      bounds: { west: 12.44, south: 41.85, east: 12.53, north: 41.93 },
      geometry: validPolygon,
    },
    {
      id: 'bad-locator',
      siteId: '91',
      precision: 'locator-point',
      source: 'UNESCO',
      license: 'CC BY-SA 4.0',
      lastVerified: '2026-12-28',
      bounds: { west: 12.48, south: 41.89, east: 12.49, north: 41.9 },
      geometry: validPolygon,
    },
  ])
  assert.equal(normalized.length, 3)

  // Overlay builder excludes locator-point and preserves distinct precision properties
  const overlayGeo = verifiedBoundariesCollection(
    [
      ...normalized,
      {
        siteId: '91',
        precision: 'locator-point',
        bounds: { west: 12.48, south: 41.89, east: 12.49, north: 41.9 },
        geometry: validPolygon,
      },
    ],
    '91',
  )
  assert.equal(overlayGeo.features.length, 3)
  assert.deepEqual(
    overlayGeo.features.map((f) => f.properties.precision).sort(),
    ['approximate-outline', 'buffer-zone', 'property-boundary'],
  )
})

test('Acceptance destinations: Versailles, dense historic centres (Rome/Prague), serial sites (Dolomites/Moravian), and mountain parks (Jungfrau/Vatnajökull)', async () => {
  const sites = JSON.parse(await readFile(path.join(ROOT, 'public/data/sites.core.json'), 'utf8'))
  const boundaryDataset = JSON.parse(
    await readFile(path.join(ROOT, 'public/data/heritage-boundaries.json'), 'utf8'),
  )
  const records = normalizeBoundaryRecords(boundaryDataset.records)
  const provider = createBoundaryProvider(records)
  const siteById = new Map(sites.map((s) => [s.id, s]))

  // 1. Palace and Park of Versailles (83): full estate boundary framed cleanly (not just a locator marker)
  const versailles = siteById.get('83')
  assert.ok(versailles, 'Versailles site exists in sites.core.json')
  const versaillesSummary = resolveSiteBoundarySummary(versailles, records)
  assert.notEqual(versaillesSummary.status, 'missing')
  assert.ok(versaillesSummary.records.length >= 1)
  const versaillesBounds = versaillesSummary.records[0].bounds
  assert.ok(
    versaillesBounds.east - versaillesBounds.west > 0.03 &&
      versaillesBounds.north - versaillesBounds.south > 0.02,
    'Versailles polygon covers the palace & park grounds',
  )
  const versaillesFraming = computeSiteFraming(versailles, { verifiedGeometries: provider })
  assert.equal(versaillesFraming.source, 'verified-geometry')
  assert.ok(versaillesFraming.bounds.east - versaillesFraming.bounds.west > 0.03)

  // 2. Dense historic centres: Rome (91) & Prague (616)
  const rome = siteById.get('91')
  const prague = siteById.get('616')
  assert.ok(rome && prague)
  const romeSummary = resolveSiteBoundarySummary(rome, records)
  assert.equal(romeSummary.status, 'verified', 'Rome has verified Aurelian Walls property boundary')
  assert.equal(romeSummary.primaryPrecision, 'property-boundary')
  assert.equal(computeSiteFraming(rome, { verifiedGeometries: provider }).source, 'verified-geometry')

  const pragueSummary = resolveSiteBoundarySummary(prague, records)
  assert.notEqual(pragueSummary.status, 'missing')
  assert.equal(computeSiteFraming(prague, { verifiedGeometries: provider }).source, 'verified-geometry')

  // 3. Multi-location serial properties: The Dolomites (1237) & Moravian Church Settlements (1468)
  const dolomites = siteById.get('1237')
  assert.ok(dolomites && dolomites.components.length > 1)
  const dolomitesSummary = resolveSiteBoundarySummary(dolomites, records)
  assert.ok(dolomitesSummary.records.length >= 4, 'Dolomites includes multiple alpine park component polygons')
  const dolomitesWholeFrame = computeSiteFraming(dolomites, { verifiedGeometries: provider })
  assert.equal(dolomitesWholeFrame.source, 'verified-geometry')

  const moravian = siteById.get('1468')
  assert.ok(moravian && moravian.components.length > 1)
  const moravianSummary = resolveSiteBoundarySummary(moravian, records)
  assert.equal(moravianSummary.isPartialSerialCoverage, true)
  assert.match(moravianSummary.missingNotice, /of \d+ serial locations/i)

  // 4. Mountain parks: Swiss Alps Jungfrau-Aletsch (1037) honest missing-coverage notice & Vatnajökull (1604) verified park polygon
  const jungfrau = siteById.get('1037')
  assert.ok(jungfrau)
  const jungfrauSummary = resolveSiteBoundarySummary(jungfrau, records)
  assert.equal(jungfrauSummary.status, 'missing')
  assert.equal(jungfrauSummary.primaryPrecision, 'locator-point')
  assert.match(jungfrauSummary.missingNotice, /never infers an official boundary/i)
  const jungfrauFraming = computeSiteFraming(jungfrau, { verifiedGeometries: provider })
  assert.notEqual(jungfrauFraming.source, 'verified-geometry')

  const vatnajokull = siteById.get('1604')
  assert.ok(vatnajokull)
  const vatnajokullSummary = resolveSiteBoundarySummary(vatnajokull, records)
  assert.equal(vatnajokullSummary.status, 'verified')
  assert.equal(computeSiteFraming(vatnajokull, { verifiedGeometries: provider }).source, 'verified-geometry')
})

test('Public OpenStreetMap national park boundaries exist, carry ODbL 1.0 attribution, and pass public-boundary-guard', async () => {
  const restricted = await findRestrictedPublicPaths(path.join(ROOT, 'public'))
  assert.deepEqual(restricted, [], 'no restricted Protected Planet or MICHELIN files exist in public/')
  // Verify Protected Planet patterns remain strictly blocked
  assert.equal(isRestrictedPublicPath('data/parks.polygons.geojson'), true)
  assert.equal(isRestrictedPublicPath('data/parks-report.json'), true)
  assert.equal(isRestrictedPublicPath('data/open-national-parks.json'), false)
  assert.equal(isRestrictedPublicPath('data/open-national-parks.geojson'), false)
  assert.equal(isRestrictedPublicPath('data/heritage-boundaries.json'), false)
  assert.equal(isRestrictedPublicPath('data/local-features.json'), false)

  const openParksIndex = JSON.parse(
    await readFile(path.join(ROOT, 'public/data/open-national-parks.json'), 'utf8'),
  )
  const openParksGeo = JSON.parse(
    await readFile(path.join(ROOT, 'public/data/open-national-parks.geojson'), 'utf8'),
  )

  assert.equal(openParksIndex.license, 'ODbL 1.0')
  assert.match(openParksIndex.attribution, /OpenStreetMap contributors/i)
  assert.ok(openParksIndex.parks.length >= 50, 'broad European public OSM national park coverage')
  assert.equal(openParksGeo.type, 'FeatureCollection')
  assert.ok(openParksGeo.features.length >= 50)

  // Every public park record is explicitly tagged with OSM ID/URL & ODbL 1.0 (never Protected Planet)
  for (const park of openParksIndex.parks) {
    assert.ok(park.id.startsWith('osm-'))
    assert.ok(park.osmId)
    assert.equal(park.license, 'ODbL 1.0')
    assert.match(park.osmUrl, /^https:\/\/www\.openstreetmap\.org\//)
  }

  // Includes real Alpine / mountain parks
  const names = openParksIndex.parks.map((p) => `${p.name} ${p.nameEnglish}`).join(' | ')
  assert.match(names, /Dolomiti|Gran Paradiso|Schweizerischer|Triglav|Vatnaj|Jotunheimen|Écrins/i)
})

test('Local features expose confirmed entrances for Stage 3 routing and areaGuide strictly separates confirmed coordinates from city-only suggestions', async () => {
  const sites = JSON.parse(await readFile(path.join(ROOT, 'public/data/sites.core.json'), 'utf8'))
  const localDataset = JSON.parse(
    await readFile(path.join(ROOT, 'public/data/local-features.json'), 'utf8'),
  )
  assert.equal(localDataset.license, 'ODbL 1.0')
  assert.ok(localDataset.features.length >= 40)

  const versailles = sites.find((s) => s.id === '83')
  const versaillesEntrances = getConfirmedEntrances('83', localDataset.features)
  assert.ok(versaillesEntrances.length >= 1, 'Versailles has confirmed OSM visitor entrances')
  for (const entrance of versaillesEntrances) {
    assert.equal(entrance.coordinatePrecision, 'confirmed')
    assert.equal(entrance.kind, 'entrance')
  }

  // Stage 3 routing helper prefers confirmed entrance over UNESCO locator coordinate
  const versaillesRouting = getPreferredRoutingPoint(versailles, localDataset.features)
  assert.equal(versaillesRouting.precision, 'verified-entrance')
  assert.ok(versaillesRouting.entranceId)

  // Site without confirmed entrances falls back honestly to site-component
  const jungfrau = sites.find((s) => s.id === '1037')
  const jungfrauRouting = getPreferredRoutingPoint(jungfrau, localDataset.features)
  assert.equal(jungfrauRouting.precision, 'site-component')

  // GeoJSON conversion produces Points and LineStrings for accessible paths
  const fc = localFeaturesToGeoJSON(localDataset.features)
  assert.equal(fc.type, 'FeatureCollection')
  assert.equal(fc.features.length, localDataset.features.length)
  assert.ok(localFeaturesNearPoint({ lat: 48.8049, lon: 2.1204 }, localDataset.features, 3).length > 0)

  // Live Overpass parser classifies entrances, accessible paths, parking, viewpoints, and landmarks
  const center = { lat: 48.8049, lon: 2.1204 }
  const parsed = localFeaturesFromElements(
    [
      {
        type: 'node',
        id: 101,
        lat: 48.8045,
        lon: 2.121,
        tags: { entrance: 'main', name: "Grille d'Honneur", wheelchair: 'yes' },
      },
      {
        type: 'way',
        id: 102,
        geometry: [
          { lat: 48.8045, lon: 2.121 },
          { lat: 48.8048, lon: 2.1205 },
        ],
        tags: { highway: 'footway', wheelchair: 'yes', name: 'Cour Royale path', surface: 'paved' },
      },
      {
        type: 'node',
        id: 103,
        lat: 48.803,
        lon: 2.124,
        tags: { amenity: 'parking', name: "Parking Place d'Armes" },
      },
      {
        type: 'node',
        id: 104,
        lat: 49.5,
        lon: 3.5,
        tags: { tourism: 'viewpoint', name: 'Too far away' },
      },
    ],
    center,
    2,
  )
  assert.equal(parsed.length, 3)
  assert.equal(parsed.find((f) => f.id === 'osm:node:101').isPrimaryEntrance, true)
  assert.equal(parsed.find((f) => f.id === 'osm:way:102').geometry.type, 'LineString')
  assert.equal(parsed.find((f) => f.id === 'osm:way:102').geometry.coordinates.length, 2)
  assert.equal(parsed.every((f) => f.coordinatePrecision === 'confirmed'), true)

  // Strict separation between confirmed-coordinate places and city-only MICHELIN suggestions
  const area = { name: 'Versailles', lat: 48.8049, lon: 2.1204, km: 25 }
  const guideItems = guideListings(
    [
      {
        siteId: '83',
        place: { city: 'Versailles', country: 'France' },
        restaurants: [
          {
            id: 'r1',
            name: 'Confirmed Bistro',
            city: 'Versailles',
            lat: 48.805,
            lon: 2.122,
            distinction: '1 Star',
            cuisine: 'French',
            price: '€€€',
            url: 'https://guide.michelin.com/r1',
          },
          {
            id: 'r2',
            name: 'City-Only Brasserie',
            city: 'Versailles',
            distinction: 'Bib Gourmand',
            cuisine: 'French',
            url: 'https://guide.michelin.com/r2',
          },
        ],
        hotels: [
          {
            id: 'h1',
            name: 'City-Only Palace Hotel',
            city: 'Versailles',
            distinction: '2 Keys',
            url: 'https://guide.michelin.com/h1',
          },
        ],
      },
    ],
    area,
  )
  const osmItems = localListings(
    [
      {
        type: 'node',
        id: 201,
        lat: 48.804,
        lon: 2.123,
        tags: { name: 'Café de la Cour', amenity: 'restaurant', cuisine: 'french' },
      },
    ],
    area,
  )
  const split = splitListingsByPrecision([...guideItems, ...osmItems])
  assert.deepEqual(
    split.confirmed.map((item) => item.name),
    ['Confirmed Bistro', 'Café de la Cour'],
  )
  assert.deepEqual(
    split.cityOnly.map((item) => item.name),
    ['City-Only Brasserie', 'City-Only Palace Hotel'],
  )
  assert.equal(classifyListingPrecision(split.confirmed[0]), 'confirmed')
  assert.equal(classifyListingPrecision(split.cityOnly[0]), 'city-only')
  assert.equal(split.cityOnly[0].point, undefined)
})
