import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  anchorComponent,
  archaeologyInArea,
  circle,
  countLocations,
  distance,
  guideListings,
  guideSites,
  nearestLocation,
  parksInArea,
  roadsInArea,
  radii,
  sitesInArea,
  sphericalCentroid,
} from '../src/data/area.ts'
import { localListings } from '../src/data/areaGuide.ts'
import {
  clearUserLocalData,
  readOfflineActiveUser,
  writeCachedUserProfile,
  ensureIsolatedUserStorage,
} from '../src/data/auth.ts'
import { createBoundaryProvider } from '../src/data/boundaries.ts'
import { applyFilters, summarizeSites } from '../src/data/filters.ts'
import { componentRegion } from '../src/data/geography.ts'
import {
  createLocalFeaturesEntranceProvider,
  findUnconfirmedStops,
  resolveStopRoutingPoint,
} from '../src/data/routing.ts'
import { migrateLegacyStops } from '../src/data/trips.ts'
import { computeSiteFraming } from '../src/map/framing.ts'
import { buildOfflineProtomapsStyle, validateProtomapsOfflineStyle } from '../src/offline/protomapsStyle.ts'
import { makeRegionPackId, sliceClearedRegionalData } from '../src/offline/regionPacks.ts'

const base = { lat: 0, lon: 0, name: 'Base', km: 10 }
const near = { lat: 0.01, lon: 0 }
const far = { lat: 2, lon: 0 }

test('the displayed ring matches the search distance, including at high latitudes', () => {
  for (const km of radii) {
    for (const lat of [0, 50, 74]) {
      const area = { ...base, lat, km }
      const ring = circle(area)
      assert.deepEqual(ring.at(-1), ring[0])
      for (const [lon, y] of ring) assert.ok(Math.abs(distance(area, { lon, lat: y }) - km) < 1e-6)
    }
  }
  assert.ok(Math.abs(distance(base, { lat: 1, lon: 0 }) - 111.195) < 0.001)
})

test('a site counts once by nearest component, not centroid, and source records remain intact', () => {
  const serial = { id: '1', representative: far, components: [far, { lat: 0.02, lon: 0 }, near] }
  const sites = [serial, { id: '2', representative: base, components: [far] }, { id: '3', components: [base] }]
  const result = sitesInArea(sites, base)
  assert.deepEqual(result.map((x) => x.id), ['3', '1'])
  assert.equal(result[1].representative, near)
  assert.equal(result[1].components.length, 2)
  assert.equal(serial.components.length, 3)
  assert.deepEqual(guideSites(sites, base), [])
})

test('park marker inclusion is inclusive at the edge, excluding missing and distant markers', () => {
  const area = { ...base, km: distance(base, near) }
  const parks = [near, far, null].map((representative) => ({ representative }))
  assert.deepEqual(parksInArea(parks, area).map((item) => item.representative), [near])
})

test('roadsInArea matches start, end, via, or sampled route points and skips unmapped roads', () => {
  const area = { ...base, km: 5 }
  const mappedNearStart = {
    id: 'susten',
    mapped: true,
    start: { lat: 0.01, lon: 0 },
    end: { lat: 2, lon: 0 },
    via: [],
    routePoints: [],
  }
  const mappedNearVia = {
    id: 'furka-grimsel',
    mapped: true,
    start: { lat: 3, lon: 0 },
    end: { lat: 4, lon: 0 },
    via: [{ lat: 0.02, lon: 0 }],
    routePoints: [],
  }
  const mappedNearSample = {
    id: 'transfagarasan',
    mapped: true,
    start: { lat: 5, lon: 0 },
    end: { lat: 6, lon: 0 },
    via: [],
    routePoints: [{ lat: 0.03, lon: 0 }],
  }
  const unmappedNear = {
    id: 'unmapped',
    mapped: false,
    start: { lat: 0.005, lon: 0 },
    end: { lat: 0.006, lon: 0 },
    via: [],
    routePoints: [],
  }
  const mappedFar = {
    id: 'far',
    mapped: true,
    start: far,
    end: { lat: 3, lon: 0 },
    via: [],
    routePoints: [],
  }
  const result = roadsInArea(
    [mappedNearSample, unmappedNear, mappedNearVia, mappedFar, mappedNearStart],
    area,
  )
  assert.deepEqual(result.map((road) => road.id), ['susten', 'furka-grimsel', 'transfagarasan'])
  assert.ok(result[0].distance < result[1].distance)
})

test('archaeologyInArea filters by radius and orders by tier descending then distance ascending', () => {
  const area = { ...base, km: 5 }
  const sites = [
    { id: 'Q1', name: 'Near Tier 2', lat: 0.005, lon: 0, tier: 2 },
    { id: 'Q2', name: 'Farther Tier 5', lat: 0.03, lon: 0, tier: 5 },
    { id: 'Q3', name: 'Nearer Tier 4', lat: 0.01, lon: 0, tier: 4 },
    { id: 'Q4', name: 'Farther Tier 4', lat: 0.02, lon: 0, tier: 4 },
    { id: 'Q5', name: 'Outside Radius', lat: 2, lon: 0, tier: 5 },
    { id: 'Q6', name: 'Invalid Coord', lat: Number.NaN, lon: 0, tier: 5 },
  ]
  const result = archaeologyInArea(sites, area)
  assert.deepEqual(result.map((s) => s.id), ['Q2', 'Q3', 'Q4', 'Q1'])
  assert.ok(result[1].distance < result[2].distance)
})

test('city suggestions are distinct from exact listings; distance is relative to this base', () => {
  const restaurant = { id: '1', name: 'Restaurant', ...near, distanceKm: 500 }
  const guide = {
    restaurants: [restaurant, { ...restaurant, id: '2', ...far }],
    hotels: [{ name: 'Hotel', city: 'City' }],
    tourism: [{ name: 'Paris travel guide', city: 'City', url: 'https://guide.michelin.com/en/travel-guide/paris', category: 'Travel guide' }],
  }
  const results = guideListings([guide, guide], base)
  assert.equal(results.length, 3)
  assert.equal(results.some((item) => item.kind === 'Tourism'), true)
  assert.equal(results[0].distance, distance(base, near))
  assert.equal(results[1].distance, undefined)
})

test('local listings use node or way centre coordinates, with a strict 2 km limit', () => {
  const hotel = { type: 'way', id: 1, tags: { tourism: 'hotel', name: 'Hotel' }, center: near }
  const restaurant = { type: 'node', id: 2, tags: { amenity: 'restaurant', name: 'Dining' }, ...base }
  const rows = localListings([hotel, restaurant, { ...hotel, id: 3, center: far }, hotel], base)
  assert.deepEqual(rows.map((row) => row.kind), ['Restaurant', 'Hotel'])
})

test('nearestLocation and anchorComponent always choose a real component, never an ocean centroid', () => {
  const bethlehem = { name: 'Bethlehem', lat: 40.619, lon: -75.381 }
  const gracehill = { name: 'Gracehill', lat: 54.854, lon: -6.327 }
  const christiansfeld = { name: 'Christiansfeld', lat: 55.356, lon: 9.481 }
  const herrnhut = { name: 'Herrnhut', lat: 51.016, lon: 14.744 }
  const points = [bethlehem, gracehill, christiansfeld, herrnhut]

  const center = sphericalCentroid(points)
  assert.ok(center)
  const nearest = nearestLocation(center, points)
  assert.equal(nearest?.name, 'Gracehill')

  const anchor = anchorComponent(points)
  assert.equal(anchor, gracehill)
  assert.equal(distance(anchor, gracehill), 0)
  assert.equal(anchorComponent([]), null)
  assert.equal(nearestLocation(base, []), null)

  assert.equal(countLocations([{ components: points }, { components: [near] }]), 5)
})

function loadJson(relPath) {
  return JSON.parse(readFileSync(new URL(relPath, import.meta.url), 'utf8'))
}

function createMemoryStorage() {
  const map = new Map()
  return {
    get length() {
      return map.size
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null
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

test('cross-stage geography: coordinate views reconcile totals and place Moravian on both continents', () => {
  const sites = loadJson('../public/data/sites.core.json')
  const baseFilter = {
    view: 'all',
    dataset: 'sites',
    q: '',
    country: '',
    category: '',
    danger: false,
    yearFrom: '',
    yearTo: '',
    parkQ: '',
    parkCountry: '',
    whLayer: true,
    parkLayer: true,
    insights: false,
    site: '',
    park: '',
  }

  const allSummary = summarizeSites(applyFilters(sites, { ...baseFilter, view: 'all' }))
  const euSummary = summarizeSites(applyFilters(sites, { ...baseFilter, view: 'europe' }))
  const naSummary = summarizeSites(applyFilters(sites, { ...baseFilter, view: 'north-america' }))

  assert.equal(allSummary.sites, 663)
  assert.equal(allSummary.locations, 4271)
  assert.equal(euSummary.sites, 474)
  assert.equal(naSummary.sites, 123)
  assert.equal(componentRegion({ lat: 19.4326, lon: -99.1332 }), 'north-america')

  const moravianEu = applyFilters(sites, { ...baseFilter, view: 'europe', q: 'Moravian Church Settlements' })
  const moravianNa = applyFilters(sites, { ...baseFilter, view: 'north-america', q: 'Moravian Church Settlements' })
  const moravianAll = applyFilters(sites, { ...baseFilter, view: 'all', q: 'Moravian Church Settlements' })
  assert.equal(moravianEu.length, 1)
  assert.equal(moravianEu[0].components.length, 3)
  assert.equal(moravianNa.length, 1)
  assert.equal(moravianNa[0].components.length, 1)
  assert.equal(moravianAll.length, 1)
  assert.equal(moravianAll[0].components.length, 4)
})

test('cross-stage zoom & framing: Versailles frames the estate above the legacy zoom-8 ceiling', () => {
  const sites = loadJson('../public/data/sites.core.json')
  const boundaries = loadJson('../public/data/heritage-boundaries.json')
  const versailles = sites.find((s) => s.id === '83')
  assert.ok(versailles)

  const provider = createBoundaryProvider(boundaries.records)
  const framing = computeSiteFraming(versailles, { verifiedGeometries: provider, view: 'europe' })
  assert.ok(framing)
  assert.ok(framing.maxZoom >= 12, `expected estate zoom >= 12, got ${framing.maxZoom}`)
  const lonSpan = framing.bounds.east - framing.bounds.west
  const latSpan = framing.bounds.north - framing.bounds.south
  assert.ok(lonSpan < 0.25 && latSpan < 0.25, 'Versailles bounds should frame the estate, not Greater Paris')
})

test('cross-stage migration & offline session continuity: legacy v1 stops migrate cleanly and sign-out purges offline profile', async () => {
  const legacyStops = [
    {
      key: 'site:83',
      name: 'Palace and Park of Versailles',
      kind: 'UNESCO',
      url: 'https://whc.unesco.org/en/list/83',
      point: { lat: 48.8048, lon: 2.1204 },
    },
    {
      key: 'city:paris-bistro',
      name: 'Paris City Suggestion',
      kind: 'Restaurant',
      city: 'Paris',
      url: 'https://guide.michelin.com',
    },
  ]
  const migrated = migrateLegacyStops(legacyStops)
  assert.equal(migrated.importedCount, 2)
  assert.equal(migrated.state.trips[0].stops.length, 2)
  assert.equal(migrated.state.trips[0].stops[0].locationPrecision, 'confirmed')
  assert.equal(migrated.state.trips[0].stops[1].locationPrecision, 'city-only')

  const roadBookmark = migrateLegacyStops([
    {
      key: 'road:susten-pass',
      name: 'Susten Pass',
      kind: 'Road',
      url: 'https://example.test/susten',
      point: { lat: 46.73, lon: 8.45 },
    },
  ])
  assert.equal(roadBookmark.importedCount, 1)
  assert.equal(roadBookmark.state.trips[0].stops[0].kind, 'Road')
  assert.equal(roadBookmark.state.savedPlaces[0].kind, 'Road')

  const storage = createMemoryStorage()
  const user = { id: 'user_accept_1', email: 'a@example.com', displayName: 'Account A', createdAt: '2026-12-28T00:00:00Z' }
  await ensureIsolatedUserStorage(user.id, storage)
  writeCachedUserProfile(user, storage)
  assert.equal(readOfflineActiveUser(storage)?.id, user.id)

  await clearUserLocalData(user.id, storage)
  assert.equal(readOfflineActiveUser(storage), null)
})

test('cross-stage routing: verified entrances take precedence and city-only stops require confirmation', () => {
  const sites = loadJson('../public/data/sites.core.json')
  const localFeatures = loadJson('../public/data/local-features.json')
  const entranceProvider = createLocalFeaturesEntranceProvider(localFeatures.features, sites)

  const versaillesStop = {
    id: 'stop-1',
    key: 'site:83',
    name: 'Palace and Park of Versailles',
    kind: 'UNESCO',
    url: 'https://whc.unesco.org/en/list/83',
    locationPrecision: 'confirmed',
    point: { lat: 48.8048, lon: 2.1204 },
    confirmedPoint: null,
  }
  const cityOnlyStop = {
    id: 'stop-2',
    key: 'city:versailles-dining',
    name: 'Versailles Bistro',
    kind: 'Restaurant',
    city: 'Versailles',
    url: 'https://guide.michelin.com',
    locationPrecision: 'city-only',
    point: null,
    confirmedPoint: null,
  }

  const resolvedVersailles = resolveStopRoutingPoint(versaillesStop, entranceProvider)
  assert.equal(resolvedVersailles.source, 'verified-entrance')
  assert.equal(resolvedVersailles.needsConfirmation, false)

  const unconfirmed = findUnconfirmedStops([versaillesStop, cityOnlyStop], entranceProvider)
  assert.equal(unconfirmed.length, 1)
  assert.equal(unconfirmed[0].id, 'stop-2')
})

test('cross-stage offline packs & SW cold-start: Protomaps v4 style validates and SW matches hashed assets with ignoreVary', () => {
  const sites = loadJson('../public/data/sites.core.json')
  const boundaries = loadJson('../public/data/heritage-boundaries.json')
  const localFeatures = loadJson('../public/data/local-features.json')
  const openParks = loadJson('../public/data/open-national-parks.json')
  const openParksGeo = loadJson('../public/data/open-national-parks.geojson')

  const versaillesArea = { name: 'Palace and Park of Versailles', lat: 48.8048, lon: 2.1204, km: 25 }
  const slice = sliceClearedRegionalData(versaillesArea, {
    sites,
    boundaries: boundaries.records,
    localFeatures: localFeatures.features,
    parks: openParks.parks,
    parkPolygons: openParksGeo,
  })
  assert.ok(slice.sites.some((site) => site.id === '83'))
  assert.equal(slice.sites.some((site) => 'unescoImageUrl' in site), false)

  const styleResult = buildOfflineProtomapsStyle({
    styleId: 'atlas',
    pmtilesUrl: `pmtiles://local-pack/${makeRegionPackId(versaillesArea)}`,
    regionPolygon: slice.regionPolygon,
  })
  const validation = validateProtomapsOfflineStyle(styleResult.style)
  assert.equal(validation.valid, true, validation.errors.join('; '))

  const swSource = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
  assert.match(swSource, /ignoreVary:\s*true/)
  assert.match(swSource, /url\.pathname\.startsWith\('\/api\/'\)/)
})

test('Area guide tab labels stay on whole words', () => {
  const css = readFileSync(new URL('../src/panels/area.css', import.meta.url), 'utf8')
  const planner = readFileSync(new URL('../src/panels/AreaPlanner.tsx', import.meta.url), 'utf8')
  assert.match(css, /\.categories button \{[\s\S]*white-space:\s*nowrap/)
  assert.match(css, /\.categories button \{[\s\S]*overflow-wrap:\s*normal/)
  assert.match(css, /\.categories button \{[\s\S]*min-width:\s*max-content/)
  assert.match(planner, /className="category-label"/)
})

test('Area guide saves land on the active trip', async () => {
  const { addStopToTrip, createEmptyPersonalState, createTrip } = await import('../src/data/trips.ts')
  let state = createTrip(createEmptyPersonalState(), 'Loire weekend').state
  const tripId = state.activeTripId
  state = addStopToTrip(state, tripId, {
    key: 'site:933',
    name: 'The Loire Valley between Sully-sur-Loire and Chalonnes',
    kind: 'UNESCO',
  })
  assert.equal(state.trips[0].stops[0].key, 'site:933')
  assert.equal(state.savedPlaces[0].key, 'site:933')
  const areaPlanner = readFileSync(new URL('../src/panels/AreaPlanner.tsx', import.meta.url), 'utf8')
  assert.match(areaPlanner, /addStopToTrip/)
  assert.doesNotMatch(areaPlanner, /wright\.travel\.stops\.v1/)
})
