import assert from 'node:assert/strict'
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createVercelGravelEndpoint } from '../api/gravel/[route].mjs'
import {
  EXPECTED_GRAVEL_COUNT,
  EXPECTED_GRAVEL_LINE_COUNT,
  catalogueFromJoin,
  csvRecords,
  countryHintsFromText,
  geocodeQueries,
  geocodeQuery,
  isMembersOnlyRank,
  joinCatalogue,
  latLonToLonLat,
  lineFromDataJs,
  parseDataJs,
  zipGpxRanks,
} from '../scripts/gravel-parse.mjs'
import { isRestrictedPublicPath } from '../server/boundary.mjs'
import { createGravelHandler } from '../server/gravel-handler.mjs'
import { createMemoryPrivateStore } from '../server/private-storage.mjs'
import { gravelInArea } from '../src/data/area.ts'
import {
  activeDataset,
  countrySuggestionPatch,
  DEFAULT_FILTERS,
  filtersFromSearch,
  gravelVisible,
  searchFromFilters,
} from '../src/data/filters.ts'
import { applyGravelFilters, uniqueGravelCountries } from '../src/data/gravelFilters.ts'
import { loadGravel, MISSING_GRAVEL_MESSAGE, RESTRICTED_GRAVEL_MESSAGE } from '../src/data/loadGravel.ts'
import { typedSearch } from '../src/data/typedSearch.ts'
import { mapClickPriority } from '../src/map/clickPriority.ts'
import { computeGravelFraming } from '../src/map/framing.ts'
import { GRAVEL_HIT_LAYERS, gravelLineCollection, gravelPointCollection, ROAD_HIT_LAYERS } from '../src/map/overlays.ts'
import { GRAVEL_COLOR } from '../src/map/symbols.ts'
import { evaluateSwCachePolicy } from '../src/offline/swPolicy.ts'
import { fetchWithRetry } from '../scripts/sources/http.mjs'
import { gravelGeocodeHitAccepted } from '../scripts/ingest-gravel.mjs'
import { photonFeatureToHit, resetGravelNominatimBlock, searchGravelPlace } from '../scripts/sources/gravel-geocode.mjs'
import { isNominatimBlockError, readNominatimSearchHits, searchPlace } from '../scripts/sources/nominatim.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE_DIR = 'C:\\Users\\rtwri\\OneDrive - Vetustus\\Documents\\Travel\\Gravel routes'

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

async function fileExists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function readSource(name, relative = name) {
  const local = join(root, 'data', 'raw', 'gravel', relative)
  if (await fileExists(local)) return readFile(local, 'utf8')
  const source = join(SOURCE_DIR, relative)
  if (await fileExists(source)) return readFile(source, 'utf8')
  return null
}

const sampleRoute = {
  id: 'gravel-2',
  rank: 2,
  name: 'Slovenia West Loop',
  country: 'Slovenia',
  region: 'Julian Alps',
  startName: 'Bovec',
  finishName: 'Bovec',
  shape: 'Loop',
  loop: true,
  km: 84,
  band: '60-120 km',
  ascentM: 1400,
  unpavedPct: 70,
  surface: 'Gravel',
  technical: 3,
  fitness: 3,
  days: '2',
  months: 'May-Sep',
  tyre: '40 mm',
  gaps: 'Short',
  hazard: 'Weather',
  publisherUrl: 'https://example.test/route',
  publisherGpxUrl: 'https://example.test/route.gpx',
  dateChecked: '2026-01-01',
  confidence: 'High',
  score: 82,
  reason: 'Quiet gravel',
  ridingQuality: 36,
  scenery: 22,
  lowTraffic: 13,
  reliability: 11,
  unpavedPublished: 'Yes',
  gravelCheck: 'Confirmed',
  unconfirmed: false,
  membersOnly: false,
  flags: [],
  osmUnpavedPct: 68,
  maxEle: 1200,
  minEle: 400,
  climate: null,
  profile: [400, 800, 1200],
  start: { name: 'Bovec', lat: 46.338, lon: 13.552 },
  end: { name: 'Bovec', lat: 46.338, lon: 13.552 },
  representative: { name: 'Bovec', lat: 46.338, lon: 13.552 },
  mapped: true,
  lineDrawn: true,
  bounds: { south: 46.3, west: 13.5, north: 46.4, east: 13.6 },
  geometrySource: 'publisher-track',
}

test('CSV catalogue, data.js join, and GeoJSON conversion keep 490 records and 190 lines', async (t) => {
  const csvText = await readSource('European gravel routes.csv')
  const dataText = await readSource('data.js', join('Route site', 'data.js'))
  if (!csvText || !dataText) {
    t.skip('Gravel source files are not available on this machine.')
    return
  }

  const csv = csvRecords(csvText)
  const data = parseDataJs(dataText)
  assert.equal(csv.length, EXPECTED_GRAVEL_COUNT)
  assert.equal(Object.keys(csv[0]).length, 42)
  assert.equal(data.length, EXPECTED_GRAVEL_COUNT)
  assert.equal(data.filter((row) => Array.isArray(row.line) && row.line.length >= 2).length, EXPECTED_GRAVEL_LINE_COUNT)

  const joined = joinCatalogue(csv, data)
  const records = joined.map(catalogueFromJoin)
  assert.equal(records.length, EXPECTED_GRAVEL_COUNT)
  assert.equal(records.filter((row) => row.lineDrawn).length, EXPECTED_GRAVEL_LINE_COUNT)

  for (const rank of [1, 6, 32, 34]) {
    const row = records.find((item) => item.rank === rank)
    assert.ok(row, `members-only rank ${rank} must stay in the catalogue`)
    assert.equal(row.membersOnly, true)
    assert.equal(row.lineDrawn, false)
    assert.equal(isMembersOnlyRank(rank), true)
  }

  const sample = data.find((row) => row.rank === 2)
  assert.deepEqual(sample.line[0], [46.0514, 14.5061])
  assert.deepEqual(latLonToLonLat(sample.line[0]), [14.5061, 46.0514])
  const converted = lineFromDataJs(sample.line)
  assert.deepEqual(converted[0], [14.5061, 46.0514])
})

test('Nominatim HTTP 629 backs off like 429 and HTML bodies are not cached as misses', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  try {
    globalThis.fetch = async () => {
      calls += 1
      if (calls === 1) {
        return {
          status: 629,
          ok: false,
          headers: { get: (name) => (String(name).toLowerCase() === 'retry-after' ? '0' : 'text/html') },
          text: async () => '<html>blocked</html>',
        }
      }
      return new Response(JSON.stringify([{ lat: '46.3', lon: '13.5' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    const response = await fetchWithRetry('https://nominatim.example/search', {}, 2)
    assert.equal(response.status, 200)
    assert.equal(calls, 2)
  } finally {
    globalThis.fetch = originalFetch
  }

  const originalFetchMissing = globalThis.fetch
  let missingCalls = 0
  const started = Date.now()
  try {
    globalThis.fetch = async () => {
      missingCalls += 1
      if (missingCalls === 1) {
        return {
          status: 629,
          ok: false,
          headers: { get: () => null },
          text: async () => '<html>blocked</html>',
        }
      }
      return new Response(JSON.stringify([{ lat: '46.3', lon: '13.5' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    const response = await fetchWithRetry('https://nominatim.example/search', {}, 2)
    assert.equal(response.status, 200)
    assert.equal(missingCalls, 2)
    assert.ok(Date.now() - started >= 900)
  } finally {
    globalThis.fetch = originalFetchMissing
  }

  await assert.rejects(
    () => readNominatimSearchHits(new Response('<html>blocked</html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    })),
    /blocked|non-JSON/,
  )
  assert.equal(isNominatimBlockError(new Error('HTTP 629 for https://nominatim.openstreetmap.org/search')), true)
  assert.equal(isNominatimBlockError(new Error('no Nominatim hits')), false)
})

test('simplified gravel geocode hits stay accepted before a later fallback query', () => {
  const queries = geocodeQueries('Innichen (San Candido)', 'Dolomites', 'Italy')
  assert.equal(queries.at(-1)?.startsWith('San Candido'), true)
  assert.equal(
    gravelGeocodeHitAccepted(
      { ok: true, name: 'Innichen', displayName: 'Innichen, Italy' },
      'Innichen (San Candido)',
      queries.find((query) => query.startsWith('Innichen,')),
    ),
    true,
  )
  assert.equal(
    gravelGeocodeHitAccepted(
      { ok: true, name: 'Lodge', displayName: 'Lodge, Other Town, Italy' },
      'Innichen (San Candido)',
      queries[0],
    ),
    false,
  )
  assert.equal(
    gravelGeocodeHitAccepted(
      { ok: true, name: 'Unrelated Town', displayName: 'Unrelated Town, Italy' },
      'Innichen (San Candido)',
      queries.at(-1),
    ),
    false,
  )
})

test('Nominatim object payloads become a geocode miss instead of aborting searchPlace', async () => {
  const originalFetch = globalThis.fetch
  const cacheDir = await mkdtemp(join(tmpdir(), 'nominatim-object-'))
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Unable to geocode' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
    const hit = await searchPlace({
      query: 'Bovec, Slovenia',
      countryCodes: ['si'],
      countryNames: ['Slovenia'],
      cacheDir,
    })
    assert.equal(hit.ok, false)
  } finally {
    globalThis.fetch = originalFetch
    await rm(cacheDir, { recursive: true, force: true })
  }
})

test('Photon features convert to country-matched gravel hits', () => {
  const hit = photonFeatureToHit({
    geometry: { coordinates: [13.552, 46.369] },
    properties: {
      name: 'Bovec',
      city: 'Bovec',
      country: 'Slovenia',
      countrycode: 'SI',
      osm_key: 'place',
      osm_value: 'town',
      type: 'city',
    },
  })
  assert.equal(hit.address.country_code, 'si')
  assert.equal(Number(hit.lat), 46.369)
  assert.equal(Number(hit.lon), 13.552)
})

test('blocked Nominatim falls back to Photon and is not cached as a miss', async () => {
  const originalFetch = globalThis.fetch
  const cacheDir = await mkdtemp(join(tmpdir(), 'gravel-geocode-'))
  resetGravelNominatimBlock()
  const urls = []
  try {
    globalThis.fetch = async (url) => {
      urls.push(String(url))
      if (String(url).includes('nominatim.openstreetmap.org')) {
        return {
          status: 629,
          ok: false,
          headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? 'text/html' : null) },
          text: async () => '<html>blocked</html>',
        }
      }
      return new Response(JSON.stringify({
        features: [{
          geometry: { coordinates: [13.552, 46.369] },
          properties: {
            name: 'Bovec',
            city: 'Bovec',
            country: 'Slovenia',
            countrycode: 'SI',
            osm_key: 'place',
            osm_value: 'town',
            type: 'city',
          },
        }],
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    const hit = await searchGravelPlace({
      query: 'Bovec, Julian Alps, Slovenia',
      countryCodes: ['si'],
      countryNames: ['Slovenia'],
      cacheDir,
      preferCountryCode: 'si',
    })
    assert.equal(hit.ok, true)
    assert.equal(hit.source, 'photon')
    assert.equal(hit.name, 'Bovec')
    assert.equal(hit.countryCode, 'si')
    assert.equal(urls.some((url) => url.includes('photon.komoot.io')), true)
    const cache = JSON.parse(await readFile(join(cacheDir, 'geocode-search.json'), 'utf8'))
    const cached = Object.values(cache)[0]
    assert.equal(cached.ok, true)
    assert.equal(cached.source, 'photon')
  } finally {
    globalThis.fetch = originalFetch
    resetGravelNominatimBlock()
    await rm(cacheDir, { recursive: true, force: true })
  }
})

test('geocode queries stay country-qualified and zip GPX names parse ranks', () => {
  assert.equal(geocodeQuery('Bovec', 'Julian Alps', 'Slovenia'), 'Bovec, Julian Alps, Slovenia')
  assert.equal(geocodeQuery('Aberfoyle', '', 'Scotland'), 'Aberfoyle, Scotland')
  assert.deepEqual(geocodeQueries('Bovec', 'Julian Alps', 'Slovenia'), [
    'Bovec, Julian Alps, Slovenia',
    'Bovec, Slovenia',
  ])
  assert.deepEqual(geocodeQueries('Aberfoyle', '', 'Scotland'), ['Aberfoyle, Scotland'])
  assert.equal(geocodeQuery('Ljubljana', 'Slovenia, Croatia and Italy', 'Multi-country'), 'Ljubljana, Slovenia, Croatia and Italy')
  assert.deepEqual(geocodeQueries('Ljubljana', '', 'Multi-country'), ['Ljubljana'])
  assert.deepEqual(countryHintsFromText('Girona and Vallespir, Spain and France').iso2.sort(), ['es', 'fr'])
  assert.deepEqual(countryHintsFromText('Fermanagh, Northern Ireland').iso2, ['gb'])
  assert.equal(countryHintsFromText('Fermanagh, Northern Ireland').iso2.includes('ie'), false)
  assert.deepEqual(geocodeQueries('Semois valley (Laiche or Chassepierre)', 'Semois Valley and Gaume', 'Belgium'), [
    'Semois valley (Laiche or Chassepierre), Semois Valley and Gaume, Belgium',
    'Semois valley (Laiche or Chassepierre), Belgium',
    'Semois, Belgium',
    'Laiche, Belgium',
    'Chassepierre, Belgium',
  ])
  const ranks = zipGpxRanks(['008 Maestrazgo Loop.gpx', 'folder/001 Hidden.gpx', 'notes.txt'])
  assert.equal(ranks.has(8), true)
  assert.equal(ranks.has(1), true)
  assert.equal(ranks.has(6), false)
})

test('URL state keeps gravel as a fifth dataset, defaults gravelLayer off, and hides gravel in North America', () => {
  const defaults = filtersFromSearch('')
  assert.equal(defaults.dataset, 'sites')
  assert.equal(defaults.gravelLayer, false)
  assert.equal(gravelVisible(defaults), false)

  const gravelDataset = filtersFromSearch('?dataset=gravel')
  assert.equal(gravelDataset.dataset, 'gravel')
  assert.equal(gravelDataset.gravelLayer, true)
  assert.equal(gravelVisible(gravelDataset), true)

  const gravelHidden = filtersFromSearch('?dataset=gravel&gravelLayer=0')
  assert.equal(gravelHidden.gravelLayer, false)
  assert.equal(gravelVisible(gravelHidden), false)

  const gravel = filtersFromSearch(
    '?dataset=gravel&gravel=gravel-2&gravelQ=loop&gravelCountry=Slovenia&gravelBand=60-120%20km&gravelLayer=1',
  )
  assert.equal(gravel.dataset, 'gravel')
  assert.equal(activeDataset(gravel), 'gravel')
  assert.equal(gravel.gravel, 'gravel-2')
  assert.equal(gravel.gravelQ, 'loop')
  assert.equal(gravel.gravelCountry, 'Slovenia')
  assert.equal(gravel.gravelBand, '60-120 km')
  assert.equal(gravel.gravelLayer, true)
  assert.deepEqual(filtersFromSearch(searchFromFilters(gravel)), gravel)

  const naGravel = filtersFromSearch('?view=north-america&dataset=gravel&gravel=gravel-2')
  assert.equal(naGravel.dataset, 'sites')
  assert.equal(naGravel.gravel, '')
  assert.equal(activeDataset({ ...DEFAULT_FILTERS, view: 'north-america', dataset: 'gravel' }), 'sites')
  assert.equal(gravelVisible(naGravel), false)
})

test('gravel filters, search hits, and area matches stay on the private catalogue', () => {
  const other = {
    ...sampleRoute,
    id: 'gravel-9',
    rank: 9,
    name: 'Badger Divide',
    country: 'Scotland',
    band: '120-250 km',
    start: { name: 'Kincraig', lat: 57.13, lon: -3.93 },
    end: { name: 'Tyndrum', lat: 56.43, lon: -4.71 },
    representative: { name: 'Kincraig', lat: 57.13, lon: -3.93 },
  }
  const routes = [sampleRoute, other]
  assert.deepEqual(
    applyGravelFilters(routes, { ...DEFAULT_FILTERS, gravelQ: 'slovenia' }).map((route) => route.id),
    ['gravel-2'],
  )
  assert.deepEqual(
    applyGravelFilters(routes, { ...DEFAULT_FILTERS, gravelCountry: 'Scotland' }).map((route) => route.id),
    ['gravel-9'],
  )
  assert.deepEqual(
    applyGravelFilters(routes, { ...DEFAULT_FILTERS, gravelBand: '60-120 km' }).map((route) => route.id),
    ['gravel-2'],
  )
  assert.deepEqual(uniqueGravelCountries(routes), ['Scotland', 'Slovenia'])

  const hits = typedSearch('Slovenia', [], [], [], [], 12, undefined, [], undefined, routes)
  assert.equal(hits.some((hit) => hit.type === 'Gravel' && hit.id === 'gravel-2'), true)
  const withoutPrivate = typedSearch('Slovenia', [], [], [])
  assert.equal(withoutPrivate.some((hit) => hit.type === 'Gravel'), false)

  const nearby = gravelInArea(routes, { lat: 46.338, lon: 13.552, km: 20, name: 'Bovec' }, {
    features: [{
      properties: { id: 'gravel-2' },
      geometry: { type: 'LineString', coordinates: [[13.552, 46.338], [13.6, 46.4]] },
    }],
  })
  assert.equal(nearby.length, 1)
  assert.equal(nearby[0].id, 'gravel-2')
})

test('loadGravel fetches /api/gravel/dataset with same-origin credentials and never /data/gravel.*', async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => new Response('nope', { status: 401 })
    const restricted = await loadGravel()
    assert.equal(restricted.missing, true)
    assert.equal(restricted.restricted, true)
    assert.deepEqual(restricted.routes, [])

    globalThis.fetch = async () => {
      throw new TypeError('Network unreachable')
    }
    const networkFail = await loadGravel()
    assert.equal(networkFail.missing, true)
    assert.deepEqual(networkFail.routes, [])

    globalThis.fetch = async (_url, init) => {
      assert.equal(init?.credentials, 'same-origin')
      assert.equal(String(_url), '/api/gravel/dataset')
      return new Response(JSON.stringify({
        routes: [sampleRoute],
        lines: { type: 'FeatureCollection', features: [] },
        points: { type: 'FeatureCollection', features: [] },
        report: { recordCount: 1 },
        missing: false,
      }), { status: 200 })
    }
    const ok = await loadGravel()
    assert.equal(ok.missing, false)
    assert.equal(ok.routes.length, 1)
    assert.equal(ok.routes[0].id, 'gravel-2')
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.match(MISSING_GRAVEL_MESSAGE, /ingest:gravel/)
  assert.match(RESTRICTED_GRAVEL_MESSAGE, /unavailable/)
})

test('gravel API handler serves public route data without a session and keeps scores private', async () => {
  const emptyStore = createMemoryPrivateStore()
  const env = { PRIVATE_API_TOKEN: 'gravel-token' }
  const handler = createGravelHandler({ env, store: emptyStore, allowLocalDev: false })

  const unauthRes = makeRes()
  await handler(makeReq({ url: '/api/gravel/dataset' }), unauthRes)
  assert.equal(unauthRes.statusCode, 200)
  assert.equal(unauthRes.json().missing, true)
  assert.equal(unauthRes.getHeader('cache-control'), 'private, no-store, max-age=0')

  const missingRes = makeRes()
  await handler(
    makeReq({ url: '/api/gravel/dataset', headers: { authorization: 'Bearer gravel-token' } }),
    missingRes,
  )
  assert.equal(missingRes.statusCode, 200)
  assert.equal(missingRes.json().missing, true)
  assert.deepEqual(missingRes.json().routes, [])

  const filled = createMemoryPrivateStore({
    'gravel/core.json': [sampleRoute],
    'gravel/lines.geojson': {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { id: 'gravel-2', name: 'Slovenia West Loop', rank: 2 },
        geometry: { type: 'LineString', coordinates: [[13.552, 46.338], [13.6, 46.4]] },
      }],
    },
    'gravel/points.geojson': {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { id: 'gravel-2', name: 'Slovenia West Loop', rank: 2, role: 'start' },
        geometry: { type: 'Point', coordinates: [13.552, 46.338] },
      }],
    },
    'gravel/report.json': { recordCount: 1, lineCount: 1 },
  })
  const filledHandler = createGravelHandler({ env, store: filled, allowLocalDev: false })
  const publicRes = makeRes()
  await filledHandler(makeReq({ url: '/api/gravel/dataset' }), publicRes)
  assert.equal(publicRes.statusCode, 200)
  assert.equal(publicRes.json().missing, false)
  assert.equal(publicRes.json().routes[0].id, 'gravel-2')
  assert.equal(publicRes.json().routes[0].name, 'Slovenia West Loop')
  assert.equal(publicRes.json().routes[0].rank, null)
  assert.equal(publicRes.json().routes[0].score, null)
  assert.equal(publicRes.json().routes[0].reason, '')
  assert.equal(publicRes.json().lines.features.length, 1)
  assert.equal(publicRes.json().lines.features[0].properties.rank, undefined)
  assert.equal(publicRes.json().points.features[0].properties.rank, undefined)
  assert.equal(publicRes.json().lines.features[0].properties.id, 'gravel-2')

  const okRes = makeRes()
  await filledHandler(
    makeReq({ url: '/api/gravel/dataset', headers: { authorization: 'Bearer gravel-token' } }),
    okRes,
  )
  assert.equal(okRes.statusCode, 200)
  assert.equal(okRes.json().missing, false)
  assert.equal(okRes.json().routes[0].id, 'gravel-2')
  assert.equal(okRes.json().routes[0].rank, 2)
  assert.equal(okRes.json().routes[0].score, 82)
  assert.equal(okRes.json().lines.features.length, 1)
  assert.equal(okRes.json().lines.features[0].properties.rank, 2)
  assert.equal(okRes.json().points.features[0].properties.rank, 2)

  const vercelEndpoint = createVercelGravelEndpoint({ env: { VERCEL: '1' }, store: filled })
  const vercelRes = makeRes()
  await vercelEndpoint(makeReq({ url: '/dataset', query: { route: 'dataset' } }), vercelRes)
  assert.equal(vercelRes.statusCode, 200)
  assert.equal(vercelRes.json().routes[0].id, 'gravel-2')
  assert.equal(vercelRes.json().routes[0].score, null)

  const unconfigured = createGravelHandler({ env: { VERCEL: '1' }, allowLocalDev: false })
  const unconfiguredRes = makeRes()
  await unconfigured(makeReq({ url: '/api/gravel/dataset' }), unconfiguredRes)
  assert.equal(unconfiguredRes.statusCode, 503)
})

test('map click priority keeps road hit order and lets gravel win in the gravel dataset', () => {
  assert.deepEqual([...ROAD_HIT_LAYERS], ['road-points', 'road-lines-hit', 'road-lines', 'road-lines-selected'])
  assert.deepEqual([...GRAVEL_HIT_LAYERS], ['gravel-points', 'gravel-lines-hit', 'gravel-lines', 'gravel-lines-selected'])
  assert.deepEqual(mapClickPriority('gravel'), ['gravel', 'sites', 'archaeology', 'parks', 'roads', 'tracks', 'garages'])
  assert.deepEqual(mapClickPriority('roads'), ['roads', 'sites', 'archaeology', 'parks', 'tracks', 'gravel', 'garages'])
})

test('gravel overlay draws mapped lines, keeps members-only routes without a line, and uses the --gravel colour', () => {
  assert.equal(GRAVEL_COLOR, '#8a5a2a')
  const members = {
    ...sampleRoute,
    id: 'gravel-1',
    rank: 1,
    membersOnly: true,
    lineDrawn: false,
    publisherGpxUrl: '',
  }
  const lines = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { id: 'gravel-2' },
        geometry: { type: 'LineString', coordinates: [[13.552, 46.338], [13.6, 46.4]] },
      },
      {
        type: 'Feature',
        properties: { id: 'gravel-1' },
        geometry: { type: 'LineString', coordinates: [[10, 60], [10.1, 60.1]] },
      },
    ],
  }
  const drawn = gravelLineCollection([sampleRoute, members], lines, 'gravel-2')
  assert.equal(drawn.features.length, 1)
  assert.equal(drawn.features[0].properties.id, 'gravel-2')
  const points = gravelPointCollection([sampleRoute, members], {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { id: 'gravel-2' },
      geometry: { type: 'Point', coordinates: [13.552, 46.338] },
    }],
  }, '')
  assert.equal(points.features.some((feature) => feature.properties.id === 'gravel-2'), true)
  assert.equal(points.features.some((feature) => feature.properties.id === 'gravel-1'), false)
  assert.equal(drawn.features.some((feature) => feature.properties.id === 'gravel-1'), false)
  assert.equal(computeGravelFraming(members, lines), null)

  const framed = computeGravelFraming(sampleRoute, lines)
  assert.equal(framed?.source, 'gravel-bounds')
})

test('service worker policy excludes /api/gravel and gravel JSON from shared caches and region packs', () => {
  for (const url of ['/api/gravel/dataset', '/data/gravel.core.json', '/data/gravel.geojson', '/data/gravel/core.json']) {
    const decision = evaluateSwCachePolicy({ url })
    assert.equal(decision.cacheable, false, `${url} must never enter shared CacheStorage`)
  }
  assert.equal(isRestrictedPublicPath('data/gravel.core.json'), true)
  assert.equal(isRestrictedPublicPath('gravel/lines.geojson'), true)
  assert.equal(isRestrictedPublicPath('img.js'), true)
  assert.equal(isRestrictedPublicPath('sample.gpx'), true)
  assert.equal(isRestrictedPublicPath('gravel.zip'), true)
})

test('private gravel files stay out of public/ and dist/, and ingested private storage has 490 records and 190 lines', async (t) => {
  const publicHits = []
  async function walk(dir) {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch (error) {
      if (error && error.code === 'ENOENT') return
      throw error
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
        continue
      }
      if (/gravel/i.test(entry.name) || /\.(gpx|zip)$/i.test(entry.name) || /^img\.js$/i.test(entry.name)) {
        publicHits.push(full)
      }
    }
  }
  await walk(join(root, 'public'))
  await walk(join(root, 'dist'))
  assert.deepEqual(publicHits, [])

  const corePath = join(root, 'data', 'private', 'gravel', 'core.json')
  const linesPath = join(root, 'data', 'private', 'gravel', 'lines.geojson')
  if (!(await fileExists(corePath)) || !(await fileExists(linesPath))) {
    t.skip('Private gravel ingest output is not present yet.')
    return
  }

  const routes = JSON.parse(await readFile(corePath, 'utf8'))
  const lines = JSON.parse(await readFile(linesPath, 'utf8'))
  assert.equal(routes.length, EXPECTED_GRAVEL_COUNT)
  assert.equal(lines.features.length, EXPECTED_GRAVEL_LINE_COUNT)
  for (const rank of [1, 6, 32, 34]) {
    const row = routes.find((item) => item.rank === rank)
    assert.equal(row.membersOnly, true)
    assert.equal(row.lineDrawn, false)
    assert.equal(row.mapped, false)
    assert.equal(row.start, null)
    assert.equal(lines.features.some((feature) => feature.properties?.id === row.id), false)
  }
  assert.equal(routes.every((row) => row.displayLine == null), true)
})

test('a country suggestion in the gravel dataset sets the gravel country filter', () => {
  assert.deepEqual(countrySuggestionPatch('gravel', 'Slovenia'), { gravelCountry: 'Slovenia', gravelQ: '' })
})
