import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { distance } from '../src/data/area.ts'
import {
  boundsAroundPoint,
  boundsFromCoordinates,
  computeMapPadding,
  computeListedSitesFraming,
  computeParkFraming,
  computeSiteFraming,
  estimateZoomForBounds,
  inferPlaceScale,
  LISTED_SITES_MAX_ZOOM,
} from '../src/map/framing.ts'
import { resolveFullscreenMode } from '../src/map/fullscreen.ts'
import {
  formatDistance,
  measurementToGeoJSON,
  summarizeMeasurement,
} from '../src/map/measurement.ts'
import {
  buildAtlasStyle,
  getBaseStyle,
  listBaseStyles,
  registerBaseStyle,
} from '../src/map/styles.ts'
import {
  classifySiteSymbol,
  formatClusterBreakdown,
  summarizeCluster,
  symbolIconId,
} from '../src/map/symbols.ts'
import { LOCAL_FEATURE_POINT_MINZOOM } from '../src/map/overlays.ts'
import {
  createBoundaryProvider,
  normalizeBoundaryRecords,
} from '../src/data/boundaries.ts'

const sites = JSON.parse(
  fs.readFileSync(new URL('../public/data/sites.core.json', import.meta.url), 'utf8'),
)

function findSite(pattern) {
  const match = sites.find((site) => pattern.test(site.name))
  assert.ok(match, `Expected site matching ${pattern}`)
  return match
}

test('selecting Palace and Park of Versailles frames the estate itself rather than Greater Paris', () => {
  const versailles = findSite(/Palace and Park of Versailles/i)
  const target = computeSiteFraming(versailles)
  assert.ok(target)
  assert.equal(target.source, 'place-fallback')
  assert.equal(target.placeScale, 'estate')
  assert.ok(target.maxZoom >= 14, `Expected maxZoom >= 14, got ${target.maxZoom}`)

  // Estate bounds span roughly 3 km around the Château, nowhere near Greater Paris (~17 km east)
  const widthKm = distance(
    { lat: versailles.representative.lat, lon: target.bounds.west },
    { lat: versailles.representative.lat, lon: target.bounds.east },
  )
  const heightKm = distance(
    { lat: target.bounds.south, lon: versailles.representative.lon },
    { lat: target.bounds.north, lon: versailles.representative.lon },
  )
  assert.ok(widthKm > 2 && widthKm < 5, `Expected ~3 km estate width, got ${widthKm.toFixed(2)} km`)
  assert.ok(heightKm > 2 && heightKm < 5, `Expected ~3 km estate height, got ${heightKm.toFixed(2)} km`)

  const centralParis = { lat: 48.8566, lon: 2.3522 }
  const includesParis =
    centralParis.lon >= target.bounds.west &&
    centralParis.lon <= target.bounds.east &&
    centralParis.lat >= target.bounds.south &&
    centralParis.lat <= target.bounds.north
  assert.equal(includesParis, false, 'Versailles estate framing must exclude central Paris')

  // Verify zoom exceeds the removed universal zoom-8 ceiling on both desktop and mobile sheet viewports
  const desktopPadding = computeMapPadding({ width: 960, height: 760, isMobile: false, hasPanel: true })
  const desktopZoom = estimateZoomForBounds(target.bounds, { width: 960, height: 760 }, desktopPadding, target.maxZoom)
  assert.ok(desktopZoom >= 12.5, `Expected desktop estate zoom >= 12.5, got ${desktopZoom.toFixed(2)}`)

  const mobileSheetPadding = computeMapPadding({ width: 390, height: 240, isMobile: true, hasPanel: true })
  const mobileZoom = estimateZoomForBounds(target.bounds, { width: 390, height: 240 }, mobileSheetPadding, target.maxZoom)
  assert.ok(mobileZoom >= 10.5, `Expected mobile estate zoom >= 10.5, got ${mobileZoom.toFixed(2)}`)
})

test('Versailles framed zoom shows listed entrance markers on desktop and phone', () => {
  const versailles = findSite(/Palace and Park of Versailles/i)
  const boundaryDataset = JSON.parse(
    fs.readFileSync(new URL('../public/data/heritage-boundaries.json', import.meta.url), 'utf8'),
  )
  const provider = createBoundaryProvider(normalizeBoundaryRecords(boundaryDataset.records))
  const target = computeSiteFraming(versailles, { verifiedGeometries: provider, view: 'europe' })
  assert.ok(target)

  const desktopPadding = computeMapPadding({ width: 979, height: 824, isMobile: false, hasPanel: true })
  const desktopZoom = estimateZoomForBounds(target.bounds, { width: 979, height: 824 }, desktopPadding, target.maxZoom)
  assert.ok(
    desktopZoom >= LOCAL_FEATURE_POINT_MINZOOM,
    `Expected desktop Versailles zoom ${desktopZoom.toFixed(2)} to reach entrance minzoom ${LOCAL_FEATURE_POINT_MINZOOM}`,
  )

  const phonePadding = computeMapPadding({ width: 390, height: 392, isMobile: true, hasPanel: true })
  const phoneZoom = estimateZoomForBounds(target.bounds, { width: 390, height: 392 }, phonePadding, target.maxZoom)
  assert.ok(
    phoneZoom >= LOCAL_FEATURE_POINT_MINZOOM,
    `Expected phone Versailles zoom ${phoneZoom.toFixed(2)} to reach entrance minzoom ${LOCAL_FEATURE_POINT_MINZOOM}`,
  )

  assert.ok(
    LOCAL_FEATURE_POINT_MINZOOM > 6,
    'Europe overview stays below the entrance marker zoom',
  )
})

test('destination framing prioritizes verified property geometry, then component bounds, then place-specific fallback', () => {
  const versailles = findSite(/Palace and Park of Versailles/i)
  const verifiedPolygon = {
    siteId: versailles.id,
    precision: 'property-boundary',
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [2.088, 48.796],
        [2.126, 48.796],
        [2.126, 48.821],
        [2.088, 48.821],
        [2.088, 48.796],
      ]],
    },
  }

  // Tier 1: Verified geometry via map
  const fromMap = computeSiteFraming(versailles, {
    verifiedGeometries: { [versailles.id]: verifiedPolygon },
  })
  assert.equal(fromMap.source, 'verified-geometry')
  assert.equal(fromMap.bounds.west, 2.088)
  assert.equal(fromMap.bounds.east, 2.126)
  assert.equal(fromMap.maxZoom, 16)

  // Tier 1: Verified geometry via provider (and ignores locator-point precision)
  const fromProvider = computeSiteFraming(versailles, {
    verifiedGeometries: {
      getSiteGeometry: (id) => (id === versailles.id ? verifiedPolygon : null),
    },
  })
  assert.equal(fromProvider.source, 'verified-geometry')

  const ignoredLocator = computeSiteFraming(versailles, {
    verifiedGeometries: {
      [versailles.id]: { siteId: versailles.id, precision: 'locator-point', bounds: fromMap.bounds },
    },
  })
  assert.equal(ignoredLocator.source, 'place-fallback')

  // Tier 2: Multi-component bounds without zoom-8 ceiling
  const prague = findSite(/Historic Centre of Prague/i)
  const pragueFrame = computeSiteFraming(prague)
  assert.equal(pragueFrame.source, 'component-bounds')
  assert.ok(pragueFrame.maxZoom >= 15, `Expected serial urban maxZoom >= 15, got ${pragueFrame.maxZoom}`)

  // Focusing a selected component on a multi-component site preserves that component focus
  const pragueComponent = computeSiteFraming(prague, { selectedComponentIndex: 1 })
  assert.equal(pragueComponent.source, 'component-focus')
  assert.ok(
    prague.components[1].lon > pragueComponent.bounds.west &&
    prague.components[1].lon < pragueComponent.bounds.east,
  )

  // Active area filters serial site components to those inside the area
  const stonehenge = findSite(/Stonehenge, Avebury/i)
  const first = stonehenge.components[0]
  const areaFramed = computeSiteFraming(stonehenge, {
    activeArea: { lat: first.lat, lon: first.lon, km: 5, name: 'Local base' },
  })
  assert.equal(areaFramed.source, 'place-fallback')
  assert.ok(first.lon > areaFramed.bounds.west && first.lon < areaFramed.bounds.east)

  // Transcontinental serial site (Moravian Church Settlements) scopes framing to the active region view
  const moravian = findSite(/Moravian Church Settlements/i)
  const moravianEu = computeSiteFraming(moravian, { view: 'europe' })
  const moravianNa = computeSiteFraming(moravian, { view: 'north-america' })
  assert.equal(moravianEu.source, 'component-bounds')
  assert.ok(moravianEu.bounds.west > -10 && moravianEu.bounds.east < 20, 'Europe view frames only European settlements')
  assert.equal(moravianNa.source, 'place-fallback')
  assert.ok(moravianNa.bounds.west < -70 && moravianNa.bounds.east < -70, 'North America view frames Bethlehem, PA')

  const bethlehem = moravian.components[1]
  const bethlehemFrame = computeSiteFraming(moravian, {
    view: 'europe',
    selectedOriginalComponentIndex: 1,
    selectedComponentPoint: bethlehem,
    verifiedGeometries: {
      getSiteGeometry(siteId, componentIndex) {
        if (siteId !== moravian.id) return null
        if (componentIndex === 3 || componentIndex == null) {
          return {
            siteId,
            componentIndex: 3,
            precision: 'property-boundary',
            bounds: { west: 9.47762, south: 55.35384, east: 9.48595, north: 55.35881 },
          }
        }
        return null
      },
    },
  })
  assert.equal(bethlehemFrame.source, 'component-focus')
  assert.ok(bethlehem.lon > bethlehemFrame.bounds.west && bethlehem.lon < bethlehemFrame.bounds.east)
})

test('place-specific fallback scales appropriately by monument, estate, landscape, and natural park', () => {
  const acropolis = findSite(/Acropolis, Athens/i)
  const versailles = findSite(/Palace and Park of Versailles/i)
  const loire = findSite(/Loire Valley/i)
  const yosemite = findSite(/Yosemite National Park/i)

  assert.equal(inferPlaceScale(acropolis), 'monument')
  assert.equal(inferPlaceScale(versailles), 'estate')
  assert.equal(inferPlaceScale(loire), 'landscape')
  assert.equal(inferPlaceScale(yosemite), 'natural-park')

  const spanKm = (site) => {
    const f = computeSiteFraming(site)
    return distance(
      { lat: f.bounds.south, lon: site.representative.lon },
      { lat: f.bounds.north, lon: site.representative.lon },
    )
  }

  assert.ok(spanKm(acropolis) < spanKm(versailles))
  assert.ok(spanKm(versailles) < spanKm(loire))
  assert.ok(spanKm(loire) < spanKm(yosemite))
})

test('a one-site collection such as Loire weekend stays at a readable zoom', () => {
  const loire = findSite(/Loire Valley/i)
  const target = computeListedSitesFraming([loire.representative])
  assert.ok(target)
  assert.equal(target.maxZoom, LISTED_SITES_MAX_ZOOM)
  assert.ok(target.maxZoom < 18, 'collection framing must not open at zoom 18')

  const widthKm = distance(
    { lat: loire.representative.lat, lon: target.bounds.west },
    { lat: loire.representative.lat, lon: target.bounds.east },
  )
  const heightKm = distance(
    { lat: target.bounds.south, lon: loire.representative.lon },
    { lat: target.bounds.north, lon: loire.representative.lon },
  )
  assert.ok(widthKm > 10, `Expected nearby land in view, got width ${widthKm.toFixed(2)} km`)
  assert.ok(heightKm > 10, `Expected the river corridor in view, got height ${heightKm.toFixed(2)} km`)

  const desktopPadding = computeMapPadding({ width: 960, height: 760, isMobile: false, hasPanel: true })
  const desktopZoom = estimateZoomForBounds(target.bounds, { width: 960, height: 760 }, desktopPadding, target.maxZoom)
  assert.ok(desktopZoom <= LISTED_SITES_MAX_ZOOM, `Expected desktop collection zoom <= ${LISTED_SITES_MAX_ZOOM}, got ${desktopZoom.toFixed(2)}`)
  assert.ok(desktopZoom < 16, `Expected desktop collection zoom well below 18, got ${desktopZoom.toFixed(2)}`)
})

test('a multi-site collection keeps every listed point inside the framed bounds', () => {
  const rome = findSite(/Historic Centre of Rome/i)
  const este = findSite(/Villa d'Este/i)
  const adriana = findSite(/Villa Adriana/i)
  const target = computeListedSitesFraming([
    rome.representative,
    este.representative,
    adriana.representative,
  ])
  assert.ok(target)
  assert.equal(target.maxZoom, LISTED_SITES_MAX_ZOOM)
  for (const site of [rome, este, adriana]) {
    assert.ok(site.representative.lon >= target.bounds.west && site.representative.lon <= target.bounds.east)
    assert.ok(site.representative.lat >= target.bounds.south && site.representative.lat <= target.bounds.north)
  }
})

test('park framing fits polygons/OSM outlines up to zoom 14 and falls back to representative point', () => {
  const polygonPark = {
    id: 'p1',
    hasPolygon: true,
    bounds: { west: 5.0, south: 45.0, east: 5.4, north: 45.3 },
    representative: { lat: 45.15, lon: 5.2 },
  }
  const polyTarget = computeParkFraming(polygonPark, { type: 'FeatureCollection', features: [] })
  assert.equal(polyTarget.source, 'park-bounds')
  assert.equal(polyTarget.maxZoom, 14)

  const pointOnlyPark = {
    id: 'p2',
    hasPolygon: false,
    bounds: null,
    representative: { lat: 46.5, lon: 7.9 },
  }
  const outlineTarget = computeParkFraming(pointOnlyPark, {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { id: 'p2' },
      geometry: { type: 'Polygon', coordinates: [[[7.8, 46.4], [8.0, 46.4], [8.0, 46.6], [7.8, 46.6], [7.8, 46.4]]] },
    }],
  })
  assert.equal(outlineTarget.source, 'park-bounds')
  assert.equal(outlineTarget.bounds.west, 7.8)

  const fallbackTarget = computeParkFraming(pointOnlyPark, { type: 'FeatureCollection', features: [] })
  assert.equal(fallbackTarget.source, 'park-fallback')
  assert.ok(fallbackTarget.bounds.east > fallbackTarget.bounds.west)
})

test('responsive MapLibre padding accounts for mobile sheets, panels, fullscreen, and clamps safely', () => {
  const desktop = computeMapPadding({ width: 1000, height: 800, isMobile: false, hasPanel: true })
  assert.ok(desktop.top >= 60 && desktop.bottom >= 80)

  const mobileFull = computeMapPadding({ width: 390, height: 700, isMobile: true, hasPanel: false })
  const mobileSheet = computeMapPadding({ width: 390, height: 240, isMobile: true, hasPanel: true })
  assert.ok(mobileFull.bottom > mobileSheet.bottom, 'Full mobile map reserves space for floating legend + list bar')

  const withInset = computeMapPadding({
    width: 400,
    height: 300,
    isMobile: true,
    hasPanel: true,
    panelInset: { bottom: 260, left: 260 },
  })
  assert.ok(withInset.left + withInset.right <= Math.floor(400 * 0.65))
  assert.ok(withInset.top + withInset.bottom <= Math.floor(300 * 0.65))

  const tiny = computeMapPadding({ width: 140, height: 120, isMobile: true, hasPanel: true })
  assert.ok(tiny.left + tiny.right <= Math.floor(140 * 0.65))
  assert.ok(tiny.top + tiny.bottom <= Math.floor(120 * 0.65))

  const box = boundsFromCoordinates([[[1, 2], [3, 4], [2, 5]]])
  assert.deepEqual(box, { west: 1, south: 2, east: 3, north: 5 })
  assert.ok(boundsAroundPoint({ lat: 48.8, lon: 2.1 }, 1).north > 48.8)
})

test('symbol classification distinguishes architectural, archaeological, natural, and neutral fallback', () => {
  assert.equal(classifySiteSymbol(findSite(/Palace and Park of Versailles/i)), 'architectural')
  assert.equal(classifySiteSymbol(findSite(/Historic Centre of Prague/i)), 'architectural')
  assert.equal(classifySiteSymbol(findSite(/Acropolis, Athens/i)), 'archaeological')
  assert.equal(classifySiteSymbol(findSite(/Stonehenge, Avebury/i)), 'archaeological')
  assert.equal(classifySiteSymbol(findSite(/Prehistoric Pile Dwellings/i)), 'archaeological')
  assert.equal(classifySiteSymbol(findSite(/Yosemite National Park/i)), 'natural')
  assert.equal(classifySiteSymbol(findSite(/The Dolomites/i)), 'natural')
  assert.equal(classifySiteSymbol(findSite(/Struve Geodetic Arc/i)), 'neutral')
  assert.equal(classifySiteSymbol(findSite(/Colonies of Benevolence/i)), 'neutral')

  // Unknown/empty metadata falls back cleanly to neutral
  assert.equal(classifySiteSymbol({ name: '', category: 'Cultural', shortDescription: '' }), 'neutral')
  assert.equal(classifySiteSymbol({ name: 'Unclassified Site', category: 'Unknown' }), 'neutral')

  // Icon IDs are deterministic and distinguish kind, category, danger, and selection
  assert.equal(
    symbolIconId('architectural', 'Cultural', false, true),
    'site-architectural-cultural-std-sel',
  )
  assert.equal(
    symbolIconId('archaeological', 'Cultural', true, false),
    'site-archaeological-cultural-danger-base',
  )

  // Category-aware cluster summary
  const pureNatural = summarizeCluster({ point_count: 12, culturalCount: 1, naturalCount: 11, mixedCount: 0, dangerCount: 0 })
  assert.equal(pureNatural.dominant, 'Natural')
  assert.equal(formatClusterBreakdown(pureNatural), '12 sites · 1 Cultural · 11 Natural')

  const mixedCluster = summarizeCluster({ point_count: 10, culturalCount: 5, naturalCount: 4, mixedCount: 1, dangerCount: 2 })
  assert.equal(mixedCluster.dominant, 'multi')
  assert.match(formatClusterBreakdown(mixedCluster), /2 in danger/)
})

test('distance measurement computes segment distances, total distance, formatting, and GeoJSON features', () => {
  assert.equal(formatDistance(0), '0 m')
  assert.equal(formatDistance(0.425), '425 m')
  assert.equal(formatDistance(2.345), '2.35 km')
  assert.equal(formatDistance(18.74), '18.7 km')
  assert.equal(formatDistance(214.6), '215 km')

  const empty = summarizeMeasurement([])
  assert.equal(empty.totalKm, 0)
  assert.equal(empty.segments.length, 0)
  assert.equal(measurementToGeoJSON(empty).features.length, 0)

  const versailles = { lat: 48.805, lon: 2.119444 }
  const eiffel = { lat: 48.8584, lon: 2.2945 }
  const notreDame = { lat: 48.853, lon: 2.3499 }

  const single = summarizeMeasurement([versailles])
  assert.equal(single.totalKm, 0)
  assert.equal(measurementToGeoJSON(single).features.length, 1)

  const multi = summarizeMeasurement([versailles, eiffel, notreDame])
  assert.equal(multi.segments.length, 2)
  assert.ok(Math.abs(multi.segments[0].km - distance(versailles, eiffel)) < 1e-9)
  assert.ok(Math.abs(multi.segments[1].km - distance(eiffel, notreDame)) < 1e-9)
  assert.ok(Math.abs(multi.totalKm - (multi.segments[0].km + multi.segments[1].km)) < 1e-9)
  assert.ok(multi.totalKm > 17 && multi.totalKm < 20)

  const geojson = measurementToGeoJSON(multi)
  const kinds = geojson.features.map((f) => f.properties?.kind)
  assert.equal(kinds.filter((k) => k === 'line').length, 1)
  assert.equal(kinds.filter((k) => k === 'vertex').length, 3)
  assert.equal(kinds.filter((k) => k === 'segment-label').length, 2)
})

test('progressive Atlas style enforces scale hierarchy and base style registry supports Stage 2 plugins', () => {
  const mockLiberty = {
    version: 8,
    sources: {},
    layers: [
      { id: 'background', type: 'background', paint: {} },
      { id: 'natural_earth', type: 'raster', source: 'ne2_shaded', paint: {} },
      { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water', paint: {} },
      { id: 'landcover_wood', type: 'fill', source: 'openmaptiles', 'source-layer': 'landcover', paint: {} },
      { id: 'boundary_2', type: 'line', source: 'openmaptiles', 'source-layer': 'boundary', paint: {} },
      { id: 'boundary_3', type: 'line', source: 'openmaptiles', 'source-layer': 'boundary', paint: {} },
      { id: 'road_motorway', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', paint: {} },
      { id: 'road_secondary_tertiary', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', paint: {} },
      { id: 'road_minor', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', paint: {} },
      { id: 'road_path_pedestrian', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', paint: {} },
      { id: 'building', type: 'fill', source: 'openmaptiles', 'source-layer': 'building', minzoom: 13, maxzoom: 14, paint: {} },
      { id: 'building-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14, paint: {} },
      { id: 'poi_r1', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', layout: {}, paint: {} },
      { id: 'label_country_1', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', layout: {}, paint: {} },
      { id: 'label_city', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', layout: {}, paint: {} },
    ],
  }

  const styled = buildAtlasStyle(mockLiberty)
  const byId = new Map(styled.layers.map((layer) => [layer.id, layer]))

  // Continental muted relief kept visible, and never requests missing z7 tiles
  assert.equal(byId.get('natural_earth').layout.visibility, 'visible')
  assert.equal(byId.get('natural_earth').maxzoom, 6)
  // Regional forests and fine borders introduced at regional scale
  assert.ok(byId.get('landcover_wood').minzoom >= 5)
  assert.ok(byId.get('boundary_3').minzoom >= 6)
  // Roads progress monotonically across scales
  assert.ok(byId.get('road_motorway').minzoom < byId.get('road_secondary_tertiary').minzoom)
  assert.ok(byId.get('road_secondary_tertiary').minzoom < byId.get('road_minor').minzoom)
  assert.ok(byId.get('road_minor').minzoom < byId.get('road_path_pedestrian').minzoom)
  // Town-scale 2D building footprints stay visible beyond zoom 14; 3D disabled in 2D Atlas
  assert.equal(byId.get('building').maxzoom, undefined)
  assert.equal(byId.get('building-3d').layout.visibility, 'none')
  // Label collision handling & hierarchy
  assert.equal(byId.get('label_country_1').layout['text-transform'], 'uppercase')
  assert.equal(byId.get('label_country_1').layout['text-allow-overlap'], false)
  assert.equal(byId.get('label_city').layout['text-allow-overlap'], false)
  assert.equal(byId.get('poi_r1').layout['text-allow-overlap'], false)

  // Stage 2 base style registry: 4 built-in styles + safe fallback for unknown IDs
  assert.equal(getBaseStyle('atlas').id, 'atlas')
  assert.equal(getBaseStyle('satellite').id, 'satellite')
  assert.equal(getBaseStyle('terrain').id, 'terrain')
  assert.equal(getBaseStyle('historical').id, 'historical')
  assert.equal(getBaseStyle('nonexistent-style').id, 'atlas')
  const registeredIds = listBaseStyles().map((entry) => entry.id)
  assert.deepEqual(registeredIds, ['atlas', 'satellite', 'terrain', 'historical'])
  // registerBaseStyle updates an entry cleanly and restores it
  const originalTerrain = getBaseStyle('terrain')
  registerBaseStyle({
    ...originalTerrain,
    description: 'Custom terrain override test',
  })
  assert.equal(getBaseStyle('terrain').description, 'Custom terrain override test')
  registerBaseStyle(originalTerrain)
})

test('fullscreen helper uses native Fullscreen API when available and expanded-map fallback on phones', () => {
  const nativeEl = { requestFullscreen: async () => {} }
  const nativeDoc = { fullscreenEnabled: true }
  assert.equal(resolveFullscreenMode(nativeEl, nativeDoc), 'native')

  const webkitEl = { webkitRequestFullscreen: async () => {} }
  const webkitDoc = { fullscreenEnabled: false, webkitFullscreenEnabled: true }
  assert.equal(resolveFullscreenMode(webkitEl, webkitDoc), 'native')

  // iOS Safari mobile: fullscreenEnabled false/absent and no requestFullscreen
  const iosEl = {}
  const iosDoc = { fullscreenEnabled: false }
  assert.equal(resolveFullscreenMode(iosEl, iosDoc), 'expanded-fallback')
  assert.equal(resolveFullscreenMode(null, null), 'expanded-fallback')
})
