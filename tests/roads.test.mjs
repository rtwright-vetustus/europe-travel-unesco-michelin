import assert from 'node:assert/strict'
import test from 'node:test'
import { createVercelRoadsEndpoint } from '../api/roads/[route].mjs'
import { createRoadsHandler } from '../server/roads-handler.mjs'
import { createMemoryPrivateStore } from '../server/private-storage.mjs'
import {
  activeDataset,
  DEFAULT_FILTERS,
  filtersFromSearch,
  roadsVisible,
  searchFromFilters,
} from '../src/data/filters.ts'
import { loadRoads, MISSING_ROADS_MESSAGE, RESTRICTED_ROADS_MESSAGE } from '../src/data/loadRoads.ts'
import { applyRoadFilters, uniqueRoadCountries } from '../src/data/roadFilters.ts'
import { matchUniqueRoadName, roadDirectionsUrl, sortRoadsByRank } from '../src/data/roadMatch.ts'
import { parseSeasonFlag, parseStartEndRoute, splitRoadCountries } from '../src/data/roadParse.ts'
import { mapClickPriority } from '../src/map/clickPriority.ts'
import { computeRoadFraming } from '../src/map/framing.ts'
import { typedSearch } from '../src/data/typedSearch.ts'
import { roadLineCollection, roadPointCollection, selectedLabelCollection } from '../src/map/overlays.ts'
import { ROAD_COLOR } from '../src/map/symbols.ts'

function makeReq({ method = 'GET', url = '/', headers = {}, query } = {}) {
  return {
    method,
    url,
    headers,
    query,
    socket: { remoteAddress: '203.0.113.10' },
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
    text() {
      return body
    },
  }
}

const sampleRoad = {
  id: 'susten-pass',
  rank: 1,
  name: 'Susten Pass',
  country: 'Switzerland',
  countries: ['Switzerland'],
  region: 'Alps',
  score: 9.1,
  seasons: { spring: 'care', summer: 'best', autumn: 'best', winter: 'avoid' },
  startName: 'Innertkirchen',
  endName: 'Wassen',
  viaNames: [],
  start: { name: 'Innertkirchen', lat: 46.7, lon: 8.23 },
  end: { name: 'Wassen', lat: 46.7, lon: 8.6 },
  via: [],
  routePoints: [],
  representative: { lat: 46.73, lon: 8.45 },
  miles: 28,
  km: 46,
  lengthEstimated: false,
  character: 'High alpine pass',
  surface: 'Good',
  timeOfDay: 'Morning',
  cost: 'Free',
  drawback: 'Traffic',
  nearbyAlternative: '',
  pairsWith: '',
  drivingScore: 9,
  trafficScore: 8,
  surfaceScore: 9,
  sceneryScore: 10,
  evidence: 'Source-checked',
  sourceChecked: true,
  sourceUrl: 'https://example.test/susten',
  mapped: true,
  loop: false,
  list: 'top100',
}

test('sortRoadsByRank puts unranked extras after ranks 1 to 113', () => {
  const extra = {
    ...sampleRoad,
    id: 'stelvio-pass',
    name: 'Stelvio Pass',
    rank: null,
    score: null,
    list: 'extra',
  }
  const justMissed = { ...sampleRoad, id: 'just-missed', name: 'Just missed road', rank: 113, list: 'justMissed' }
  const sorted = sortRoadsByRank([extra, justMissed, sampleRoad])
  assert.deepEqual(sorted.map((road) => road.id), ['susten-pass', 'just-missed', 'stelvio-pass'])
})

test('season filter still shows extras that have best or care flags', () => {
  const extra = {
    ...sampleRoad,
    id: 'sa-calobra',
    name: 'Sa Calobra',
    rank: null,
    score: null,
    list: 'extra',
    seasons: { spring: 'best', summer: 'care', autumn: 'best', winter: 'care' },
  }
  const closedWinter = {
    ...sampleRoad,
    id: 'stelvio-pass',
    name: 'Stelvio Pass',
    rank: null,
    score: null,
    list: 'extra',
    seasons: { spring: 'care', summer: 'best', autumn: 'care', winter: 'avoid' },
  }
  assert.deepEqual(
    applyRoadFilters([sampleRoad, extra, closedWinter], { ...DEFAULT_FILTERS, roadSeason: 'winter' }).map((road) => road.id),
    ['sa-calobra'],
  )
})

test('nearby advice links only when the whole text matches one road name', () => {
  const roads = [
    sampleRoad,
    { ...sampleRoad, id: 'nufenen-pass', name: 'Nufenen Pass' },
    { ...sampleRoad, id: 'susten-pass-2', name: 'Susten Pass' },
  ]
  assert.equal(matchUniqueRoadName('Nufenen Pass', roads)?.id, 'nufenen-pass')
  assert.equal(matchUniqueRoadName('  nufenen pass  ', roads)?.id, 'nufenen-pass')
  assert.equal(matchUniqueRoadName('Run it early on a weekday', roads), null)
  assert.equal(matchUniqueRoadName('Go in May or late September', roads), null)
  assert.equal(matchUniqueRoadName('Bernina, Nufenen or Susten Pass', roads), null)
  assert.equal(matchUniqueRoadName('Susten Pass', roads), null)
  assert.equal(matchUniqueRoadName('', roads), null)
  assert.match(roadDirectionsUrl(sampleRoad) ?? '', /google.com\/maps\/dir/)
})

test('paired countries, Start → end routes, loops, and season codes parse for later ingest', () => {
  assert.deepEqual(splitRoadCountries('France / Spain'), ['France', 'Spain'])
  assert.deepEqual(splitRoadCountries('UK'), ['UK'])
  assert.deepEqual(parseStartEndRoute('Innertkirchen → Wassen'), {
    startName: 'Innertkirchen',
    endName: 'Wassen',
    viaNames: [],
    loop: false,
    names: ['Innertkirchen', 'Wassen'],
  })
  assert.deepEqual(parseStartEndRoute('Realp → Gletsch → Innertkirchen').viaNames, ['Gletsch'])
  assert.equal(parseStartEndRoute('Sella Ronda → Sella Ronda').loop, true)
  assert.equal(parseSeasonFlag('best'), 'best')
  assert.equal(parseSeasonFlag('care'), 'care')
  assert.equal(parseSeasonFlag('avoid'), 'avoid')
  assert.equal(parseSeasonFlag(''), null)
})

test('road filters match search, split countries, region, season, and evidence', () => {
  const paired = {
    ...sampleRoad,
    id: 'pyrenees',
    name: 'N-260 central',
    country: 'France / Spain',
    countries: ['France', 'Spain'],
    region: 'Pyrenees',
    seasons: { spring: 'best', summer: 'care', autumn: 'best', winter: 'avoid' },
    evidence: 'Not source-checked',
    sourceChecked: false,
  }
  const roads = [sampleRoad, paired]
  assert.deepEqual(
    applyRoadFilters(roads, { ...DEFAULT_FILTERS, roadQ: 'susten' }).map((road) => road.id),
    ['susten-pass'],
  )
  assert.deepEqual(
    applyRoadFilters(roads, { ...DEFAULT_FILTERS, roadCountry: 'Spain' }).map((road) => road.id),
    ['pyrenees'],
  )
  assert.deepEqual(
    applyRoadFilters(roads, { ...DEFAULT_FILTERS, roadRegion: 'Alps' }).map((road) => road.id),
    ['susten-pass'],
  )
  assert.deepEqual(
    applyRoadFilters(roads, { ...DEFAULT_FILTERS, roadSeason: 'winter' }).map((road) => road.id),
    [],
  )
  assert.deepEqual(
    applyRoadFilters(roads, { ...DEFAULT_FILTERS, roadSeason: 'summer' }).map((road) => road.id),
    ['susten-pass', 'pyrenees'],
  )
  assert.deepEqual(
    applyRoadFilters(roads, { ...DEFAULT_FILTERS, roadEvidence: 'unchecked' }).map((road) => road.id),
    ['pyrenees'],
  )
  assert.deepEqual(uniqueRoadCountries(roads), ['France', 'Spain', 'Switzerland'])
})

test('URL state keeps roads as a fourth dataset, defaults roadLayer off, and hides roads in North America', () => {
  const defaults = filtersFromSearch('')
  assert.equal(defaults.dataset, 'sites')
  assert.equal(defaults.roadLayer, false)
  assert.equal(defaults.roadSeason, 'all')
  assert.equal(roadsVisible(defaults), false)
  assert.equal(searchFromFilters(defaults), '')

  const roadsDataset = filtersFromSearch('?dataset=roads')
  assert.equal(roadsDataset.dataset, 'roads')
  assert.equal(roadsDataset.roadLayer, true)
  assert.equal(roadsVisible(roadsDataset), true)

  const roadsHidden = filtersFromSearch('?dataset=roads&roadLayer=0')
  assert.equal(roadsHidden.roadLayer, false)
  assert.equal(roadsVisible(roadsHidden), false)

  const roads = filtersFromSearch(
    '?dataset=roads&road=susten-pass&roadQ=pass&roadCountry=Switzerland&roadRegion=Alps&roadSeason=summer&roadEvidence=checked&roadLayer=1',
  )
  assert.equal(roads.dataset, 'roads')
  assert.equal(activeDataset(roads), 'roads')
  assert.equal(roads.road, 'susten-pass')
  assert.equal(roads.roadQ, 'pass')
  assert.equal(roads.roadCountry, 'Switzerland')
  assert.equal(roads.roadRegion, 'Alps')
  assert.equal(roads.roadSeason, 'summer')
  assert.equal(roads.roadEvidence, 'checked')
  assert.equal(roads.roadLayer, true)
  assert.equal(roadsVisible(roads), true)
  assert.deepEqual(filtersFromSearch(searchFromFilters(roads)), roads)

  const naRoads = filtersFromSearch('?view=north-america&dataset=roads&road=susten-pass')
  assert.equal(naRoads.dataset, 'sites')
  assert.equal(naRoads.road, '')
  assert.equal(activeDataset({ ...DEFAULT_FILTERS, view: 'north-america', dataset: 'roads' }), 'sites')
  assert.equal(roadsVisible(naRoads), false)

  const naArch = filtersFromSearch('?view=north-america&dataset=archaeology&arch=Q1')
  assert.equal(naArch.dataset, 'archaeology')
  assert.equal(activeDataset(naArch), 'archaeology')
})

test('loadRoads treats missing, unauthorized, and invalid private files as an empty dataset', async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => new Response('Not found', { status: 404 })
    const missing404 = await loadRoads()
    assert.equal(missing404.missing, true)
    assert.deepEqual(missing404.roads, [])
    assert.equal(missing404.restricted, false)

    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'no' }), { status: 401 })
    const unauthorized = await loadRoads()
    assert.equal(unauthorized.missing, true)
    assert.equal(unauthorized.restricted, true)
    assert.deepEqual(unauthorized.roads, [])

    globalThis.fetch = async () => new Response(JSON.stringify({ missing: true, roads: [] }), { status: 200 })
    const missingBody = await loadRoads()
    assert.equal(missingBody.missing, true)
    assert.deepEqual(missingBody.roads, [])

    globalThis.fetch = async () => {
      throw new TypeError('Network unreachable')
    }
    const networkFail = await loadRoads()
    assert.equal(networkFail.missing, true)
    assert.deepEqual(networkFail.roads, [])

    globalThis.fetch = async (_url, init) => {
      assert.equal(init?.credentials, 'same-origin')
      if (String(_url) === '/api/roads/navigation') {
        return new Response(JSON.stringify({
          missing: false,
          roads: [{
            id: 'susten-pass',
            name: 'Susten Pass',
            mapped: true,
            loop: false,
            mapsUrl: 'https://www.google.com/maps/dir/?api=1&travelmode=driving',
            mapsUrlMobile: 'https://www.google.com/maps/dir/?api=1&travelmode=driving',
            mobileSafe: false,
            gpxKind: 'track',
          }],
        }), { status: 200 })
      }
      assert.equal(String(_url), '/api/roads/dataset')
      return new Response(JSON.stringify({
        roads: [sampleRoad],
        lines: { type: 'FeatureCollection', features: [] },
        points: { type: 'FeatureCollection', features: [] },
        report: { roadCount: 1 },
        notes: null,
        missing: false,
      }), { status: 200 })
    }
    const ok = await loadRoads()
    assert.equal(ok.missing, false)
    assert.equal(ok.roads.length, 1)
    assert.equal(ok.roads[0].id, 'susten-pass')
    assert.equal(ok.navigation[0].gpxKind, 'track')
    assert.equal(ok.navigationFailed, false)

    globalThis.fetch = async (_url) => {
      if (String(_url) === '/api/roads/navigation') {
        return new Response(JSON.stringify({ error: 'unavailable' }), { status: 502 })
      }
      return new Response(JSON.stringify({
        roads: [sampleRoad],
        lines: { type: 'FeatureCollection', features: [] },
        points: { type: 'FeatureCollection', features: [] },
        report: { roadCount: 1 },
        notes: null,
        missing: false,
      }), { status: 200 })
    }
    const navigationFail = await loadRoads()
    assert.equal(navigationFail.missing, false)
    assert.equal(navigationFail.roads.length, 1)
    assert.deepEqual(navigationFail.navigation, [])
    assert.equal(navigationFail.navigationFailed, true)
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.match(MISSING_ROADS_MESSAGE, /ingest:roads/)
  assert.match(RESTRICTED_ROADS_MESSAGE, /unavailable/)
})

test('roads API handler returns missing private files without failing closed for the rest of the atlas', async () => {
  const emptyStore = createMemoryPrivateStore()
  const env = { PRIVATE_API_TOKEN: 'roads-token' }
  const handler = createRoadsHandler({ env, store: emptyStore, allowLocalDev: false })

  const unauthRes = makeRes()
  await handler(makeReq({ url: '/api/roads/dataset' }), unauthRes)
  assert.equal(unauthRes.statusCode, 200)
  assert.equal(unauthRes.json().missing, true)
  assert.equal(unauthRes.getHeader('cache-control'), 'private, no-store, max-age=0')

  const missingRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/dataset', headers: { authorization: 'Bearer roads-token' } }),
    missingRes,
  )
  assert.equal(missingRes.statusCode, 200)
  assert.equal(missingRes.json().missing, true)
  assert.deepEqual(missingRes.json().roads, [])

  const filled = createMemoryPrivateStore({
    'roads/core.json': [sampleRoad],
    'roads/lines.geojson': {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { id: 'susten-pass', name: 'Susten Pass', rank: 1 },
        geometry: { type: 'LineString', coordinates: [[8.23, 46.7], [8.6, 46.7]] },
      }],
    },
    'roads/points.geojson': {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { id: 'susten-pass', name: 'Susten Pass', rank: 1, role: 'start' },
        geometry: { type: 'Point', coordinates: [8.23, 46.7] },
      }],
    },
    'roads/report.json': { roadCount: 1 },
    'roads/notes.json': { method: [], overhyped: [], notes: [] },
  })
  const filledHandler = createRoadsHandler({ env, store: filled, allowLocalDev: false })
  const publicRes = makeRes()
  await filledHandler(makeReq({ url: '/api/roads/dataset' }), publicRes)
  assert.equal(publicRes.statusCode, 200)
  assert.equal(publicRes.json().missing, false)
  assert.equal(publicRes.json().roads[0].id, 'susten-pass')
  assert.equal(publicRes.json().roads[0].name, 'Susten Pass')
  assert.equal(publicRes.json().roads[0].rank, null)
  assert.equal(publicRes.json().roads[0].score, null)
  assert.equal(publicRes.json().roads[0].drivingScore, null)
  assert.equal(publicRes.json().notes, null)
  assert.equal(publicRes.json().lines.features[0].properties.rank, undefined)
  assert.equal(publicRes.json().points.features[0].properties.rank, undefined)
  assert.equal(publicRes.json().lines.features[0].properties.id, 'susten-pass')

  const okRes = makeRes()
  await filledHandler(
    makeReq({ url: '/api/roads/dataset', headers: { authorization: 'Bearer roads-token' } }),
    okRes,
  )
  assert.equal(okRes.statusCode, 200)
  assert.equal(okRes.json().missing, false)
  assert.equal(okRes.json().roads[0].id, 'susten-pass')
  assert.equal(okRes.json().roads[0].rank, 1)
  assert.equal(okRes.json().roads[0].score, 9.1)
  assert.equal(okRes.json().lines.features[0].properties.rank, 1)
  assert.equal(okRes.json().points.features[0].properties.rank, 1)

  const ingestShaped = createMemoryPrivateStore({
    'roads.core.json': [{
      id: 'furka-grimsel',
      rank: 11,
      name: 'Furka + Grimsel',
      country: 'Switzerland',
      countries: ['Switzerland'],
      region: 'Alps (central)',
      viaNames: ['Gletsch'],
      vias: [{ name: 'Gletsch', lat: 46.56, lon: 8.36 }],
      start: { name: 'Realp', lat: 46.6, lon: 8.5 },
      end: { name: 'Innertkirchen', lat: 46.7, lon: 8.23 },
      bestTimeOfDay: 'Morning',
      subScores: { driving: 9, lowTraffic: 8, surface: 8, scenery: 10 },
      evidence: 'Not source-checked',
      lengthBasis: 'Estimate',
      sheet: 'Top 100',
      mapped: true,
      km: 62,
    }],
    'roads.geojson': {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { id: 'furka-grimsel' },
        geometry: { type: 'LineString', coordinates: [[8.5, 46.6], [8.36, 46.56], [8.23, 46.7]] },
      }],
    },
    'roads.points.geojson': { type: 'FeatureCollection', features: [] },
    'roads-report.json': { roadCount: 1, mappedCount: 1, unmappedCount: 0, mismatches: [] },
    'roads.notes.json': {
      method: [{ values: ['Driving', '40%'] }],
      overhyped: [{ name: 'Stelvio', reason: 'Queues', substitute: 'Susten Pass' }],
      notes: [{ area: 'Fuel', note: 'Fill up.' }],
    },
  })
  const ingestHandler = createRoadsHandler({ env, store: ingestShaped, allowLocalDev: false })
  const ingestRes = makeRes()
  await ingestHandler(
    makeReq({ url: '/api/roads/dataset', headers: { authorization: 'Bearer roads-token' } }),
    ingestRes,
  )
  assert.equal(ingestRes.statusCode, 200)
  assert.equal(ingestRes.json().missing, false)
  assert.equal(ingestRes.json().roads[0].id, 'furka-grimsel')
  assert.equal(ingestRes.json().roads[0].via[0].name, 'Gletsch')
  assert.equal(ingestRes.json().roads[0].timeOfDay, 'Morning')
  assert.equal(ingestRes.json().roads[0].sourceChecked, false)
  assert.equal(ingestRes.json().lines.features.length, 1)
  assert.deepEqual(ingestRes.json().notes.notes, ['Fuel: Fill up.'])

  const vercelEndpoint = createVercelRoadsEndpoint({ env: { VERCEL: '1' }, store: filled })
  const vercelRes = makeRes()
  await vercelEndpoint(makeReq({ url: '/dataset', query: { route: 'dataset' } }), vercelRes)
  assert.equal(vercelRes.statusCode, 200)
  assert.equal(vercelRes.json().roads[0].id, 'susten-pass')
  assert.equal(vercelRes.json().roads[0].score, null)
})

test('map click priority keeps site then park then road, and roads win in the roads dataset', () => {
  assert.deepEqual(mapClickPriority('sites'), ['sites', 'archaeology', 'parks', 'roads', 'tracks', 'gravel', 'garages'])
  assert.deepEqual(mapClickPriority('parks'), ['parks', 'sites', 'archaeology', 'roads', 'tracks', 'gravel', 'garages'])
  assert.deepEqual(mapClickPriority('archaeology'), ['archaeology', 'sites', 'parks', 'roads', 'tracks', 'gravel', 'garages'])
  assert.deepEqual(mapClickPriority('roads'), ['roads', 'sites', 'archaeology', 'parks', 'tracks', 'gravel', 'garages'])
  assert.deepEqual(mapClickPriority('garages'), ['garages', 'sites', 'archaeology', 'parks', 'roads', 'tracks', 'gravel'])
  assert.deepEqual(mapClickPriority('tracks'), ['tracks', 'sites', 'archaeology', 'parks', 'roads', 'gravel', 'garages'])
})

test('road overlay draws mapped lines, keeps unmapped roads as points, and uses the --road colour', () => {
  assert.equal(ROAD_COLOR, '#2a5f8a')
  const mapped = {
    ...sampleRoad,
    routePoints: [
      { lat: 46.705, lon: 8.227 },
      { lat: 46.729, lon: 8.448 },
      { lat: 46.707, lon: 8.599 },
    ],
  }
  const unmapped = {
    ...sampleRoad,
    id: 'unmapped-pass',
    name: 'Unmapped Pass',
    mapped: false,
    start: { name: 'A', lat: 46.1, lon: 8.1 },
    end: { name: 'B', lat: 46.2, lon: 8.2 },
  }
  const lines = roadLineCollection(
    [mapped, unmapped],
    {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { id: 'susten-pass' },
        geometry: {
          type: 'LineString',
          coordinates: [[8.227, 46.705], [8.448, 46.729], [8.599, 46.707]],
        },
      }],
    },
    'susten-pass',
  )
  assert.equal(lines.features.length, 1)
  assert.equal(lines.features[0].properties?.selected, 1)
  const points = roadPointCollection([mapped, unmapped], { type: 'FeatureCollection', features: [] }, 'susten-pass')
  assert.ok(points.features.some((feature) => feature.properties?.id === 'unmapped-pass'))
  const framing = computeRoadFraming(mapped, lines)
  assert.equal(framing?.source, 'road-bounds')
  assert.ok((framing?.bounds.east ?? 0) > (framing?.bounds.west ?? 0))
})

test('roads dataset search returns road hits and not garage or UNESCO hits', () => {
  const sites = [{
    id: 'berlin-site',
    name: 'Palaces and Parks of Potsdam and Berlin',
    states: ['Germany'],
    components: [{ name: 'Berlin component' }],
  }]
  const garages = [{
    id: 'porsche-zentrum-berlin',
    name: 'Porsche Zentrum Berlin',
    city: 'Berlin',
    country: 'Germany',
  }]
  const roads = [{
    id: 'berlin-ring',
    name: 'Berlin Ring Road',
    country: 'Germany',
    region: 'Brandenburg',
  }]
  const roadHits = typedSearch('Berlin', sites, [], [], garages, 12, ['Germany'], roads, 'roads')
  assert.equal(roadHits.some((hit) => hit.type === 'road' && hit.id === 'berlin-ring'), true)
  assert.equal(roadHits.some((hit) => hit.type === 'garage'), false)
  assert.equal(roadHits.some((hit) => hit.type === 'UNESCO site' || hit.type === 'component'), false)

  const mixedHits = typedSearch('Berlin', sites, [], [], garages, 12, ['Germany'], roads)
  assert.equal(mixedHits.some((hit) => hit.type === 'garage' && hit.id === 'porsche-zentrum-berlin'), true)
  assert.equal(mixedHits.some((hit) => hit.type === 'UNESCO site'), true)
  assert.equal(mixedHits.some((hit) => hit.type === 'road'), false)
})

test('unmapped road framing skips a null start and uses a finite end or via', () => {
  const framing = computeRoadFraming({
    id: 'null-pass',
    mapped: false,
    representative: null,
    start: { name: 'A', lat: null, lon: 8.1 },
    end: { name: 'B', lat: 46.2, lon: 9.1 },
    via: [{ name: 'C', lat: 46.3, lon: 8.4 }],
    routePoints: [],
  }, { type: 'FeatureCollection', features: [] })
  assert.equal(framing?.source, 'road-fallback')
  assert.ok(framing)
  assert.ok(framing.bounds.west < 9.1 && framing.bounds.east > 9.1)
  assert.ok(framing.bounds.south < 46.2 && framing.bounds.north > 46.2)

  const viaOnly = computeRoadFraming({
    id: 'null-pass',
    mapped: false,
    representative: { lat: null, lon: null },
    start: { name: 'A', lat: null, lon: null },
    end: { name: 'B', lat: null, lon: 9.1 },
    via: [{ name: 'C', lat: 46.3, lon: 8.4 }],
    routePoints: [],
  }, { type: 'FeatureCollection', features: [] })
  assert.equal(viaOnly?.source, 'road-fallback')
  assert.ok(viaOnly)
  assert.ok(viaOnly.bounds.west < 8.4 && viaOnly.bounds.east > 8.4)
  assert.ok(viaOnly.bounds.south < 46.3 && viaOnly.bounds.north > 46.3)
})

test('unmapped extra with null start and end still plots the representative marker', () => {
  const extra = {
    ...sampleRoad,
    id: 'stelvio-pass',
    name: 'Stelvio Pass',
    rank: null,
    score: null,
    list: 'extra',
    mapped: false,
    start: { name: 'Prato allo Stelvio', lat: null, lon: null },
    end: { name: 'Bormio', lat: null, lon: null },
    via: [],
    representative: { lat: 46.5286, lon: 10.453 },
  }
  const points = roadPointCollection([extra], { type: 'FeatureCollection', features: [] }, '')
  assert.equal(points.features.length, 1)
  assert.equal(points.features[0].properties?.id, 'stelvio-pass')
  assert.equal(points.features[0].properties?.kind, 'representative')
  assert.deepEqual(points.features[0].geometry, {
    type: 'Point',
    coordinates: [10.453, 46.5286],
  })

  const unlabeled = selectedLabelCollection(
    [],
    '',
    null,
    [],
    '',
    [],
    '',
    [{ ...extra, representative: null }],
    'stelvio-pass',
  )
  assert.equal(unlabeled.features.length, 0)

  const labeled = selectedLabelCollection([], '', null, [], '', [], '', [extra], 'stelvio-pass')
  assert.equal(labeled.features.length, 1)
  assert.equal(labeled.features[0].properties?.id, 'stelvio-pass')
  assert.deepEqual(labeled.features[0].geometry, {
    type: 'Point',
    coordinates: [10.453, 46.5286],
  })
})

test('unmapped road with a finite via still frames around that via', () => {
  const via = { name: 'Passo dello Stelvio', lat: 46.5286, lon: 10.453 }
  const road = {
    ...sampleRoad,
    id: 'stelvio-pass',
    name: 'Stelvio Pass',
    mapped: false,
    start: { name: 'Prato allo Stelvio', lat: null, lon: null },
    end: { name: 'Bormio', lat: null, lon: null },
    via: [via],
    routePoints: [],
    representative: null,
  }
  const framing = computeRoadFraming(road, { type: 'FeatureCollection', features: [] })
  assert.ok(framing)
  assert.equal(framing.source, 'road-fallback')
  assert.ok(framing.bounds.west < via.lon && via.lon < framing.bounds.east)
  assert.ok(framing.bounds.south < via.lat && via.lat < framing.bounds.north)
})

test('selected label uses a finite via when start, end, and representative are missing', () => {
  const via = { name: 'Passo dello Stelvio', lat: 46.5286, lon: 10.453 }
  const road = {
    ...sampleRoad,
    id: 'stelvio-pass',
    name: 'Stelvio Pass',
    mapped: false,
    start: { name: 'Prato allo Stelvio', lat: null, lon: null },
    end: { name: 'Bormio', lat: null, lon: null },
    via: [via],
    routePoints: [],
    representative: null,
  }
  const labeled = selectedLabelCollection([], '', null, [], '', [], '', [road], 'stelvio-pass')
  assert.equal(labeled.features.length, 1)
  assert.equal(labeled.features[0].properties?.id, 'stelvio-pass')
  assert.deepEqual(labeled.features[0].geometry, {
    type: 'Point',
    coordinates: [10.453, 46.5286],
  })
})

test('missing road overlay collections stay empty and do not throw', () => {
  assert.deepEqual(roadLineCollection([], { type: 'FeatureCollection', features: [] }, ''), {
    type: 'FeatureCollection',
    features: [],
  })
  assert.deepEqual(roadPointCollection([], { type: 'FeatureCollection', features: [] }, ''), {
    type: 'FeatureCollection',
    features: [],
  })
})
