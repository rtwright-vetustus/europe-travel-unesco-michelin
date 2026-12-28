import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { WIKI_UA } from '../scripts/sources/http.mjs'
import {
  buildOsmArchaeologyQuery,
  buildOsmAreasQuery,
  buildQidBatchRegex,
  computePolygonAreaHa,
  fetchOsmArchaeologyForCountry,
  fetchOsmAreasForCountry,
  filterOsmFillCandidates,
  isInViewBounds,
  mergeOsmAreasFromElements,
  normalizeOsmArchaeologyElement,
  normalizeOsmArchaeologyElements,
  normalizeQid,
  parseRetryAfterMs,
  postOverpass,
} from '../scripts/sources/osm-archaeology.mjs'

const EARTH_RADIUS_M = 6_371_008.8
const RAD_TO_DEG = 180 / Math.PI

function makeSquareOsmPoints(centerLat, centerLon, sideMeters, { closed = true, reverse = false } = {}) {
  const halfLatDeg = ((sideMeters / 2) / EARTH_RADIUS_M) * RAD_TO_DEG
  const halfLonDeg =
    ((sideMeters / 2) / (EARTH_RADIUS_M * Math.cos((centerLat * Math.PI) / 180))) * RAD_TO_DEG

  const corners = [
    { lat: centerLat - halfLatDeg, lon: centerLon - halfLonDeg },
    { lat: centerLat - halfLatDeg, lon: centerLon + halfLonDeg },
    { lat: centerLat + halfLatDeg, lon: centerLon + halfLonDeg },
    { lat: centerLat + halfLatDeg, lon: centerLon - halfLonDeg },
  ]
  const ordered = reverse ? [...corners].reverse() : corners
  return closed ? [...ordered, { ...ordered[0] }] : ordered
}

function makeCircleOsmPoints(centerLat, centerLon, radiusMeters, steps = 48) {
  const latRad = (centerLat * Math.PI) / 180
  const points = []
  for (let i = 0; i < steps; i += 1) {
    const theta = (2 * Math.PI * i) / steps
    const dLat = ((radiusMeters * Math.sin(theta)) / EARTH_RADIUS_M) * RAD_TO_DEG
    const dLon = ((radiusMeters * Math.cos(theta)) / (EARTH_RADIUS_M * Math.cos(latRad))) * RAD_TO_DEG
    points.push({ lat: centerLat + dLat, lon: centerLon + dLon })
  }
  points.push({ ...points[0] })
  return points
}

test('computePolygonAreaHa computes accurate geodesic area for 100m x 100m squares across latitudes', () => {
  for (const lat of [0, 51.1789, 65]) {
    const ccw = makeSquareOsmPoints(lat, -1.8262, 100, { closed: true, reverse: false })
    const cw = makeSquareOsmPoints(lat, -1.8262, 100, { closed: true, reverse: true })

    const areaCcw = computePolygonAreaHa({ type: 'way', id: 1, geometry: ccw })
    const areaCw = computePolygonAreaHa({ type: 'way', id: 2, geometry: cw })

    assert.ok(areaCcw != null && Math.abs(areaCcw - 1.0) < 0.005, `expected ~1.0 ha at lat ${lat}, got ${areaCcw}`)
    assert.ok(areaCw != null && Math.abs(areaCw - areaCcw) < 1e-9)
  }
})

test('computePolygonAreaHa matches Stonehenge circular enclosure (~0.8-1.0 ha)', () => {
  const stonehengeRing = makeCircleOsmPoints(51.178882, -1.826215, 53, 48)
  const areaHa = computePolygonAreaHa({ type: 'way', id: 37118074, geometry: stonehengeRing })
  assert.ok(areaHa != null)
  assert.ok(areaHa >= 0.8 && areaHa <= 1.0, `expected Stonehenge area in [0.8, 1.0] ha, got ${areaHa}`)
})

test('computePolygonAreaHa handles multipolygon relations with inner holes and split way segments', () => {
  const outer = makeSquareOsmPoints(40.75, 14.485, 200) // ~4.0 ha
  const inner = makeSquareOsmPoints(40.75, 14.485, 100) // ~1.0 ha

  // Split outer into two way segments, reversing the second segment to test stitching.
  const seg1 = outer.slice(0, 3)
  const seg2Reversed = outer.slice(2).reverse()

  const relation = {
    type: 'relation',
    id: 9001,
    tags: { type: 'multipolygon', historic: 'archaeological_site' },
    members: [
      { type: 'way', ref: 101, role: 'outer', geometry: seg1 },
      { type: 'way', ref: 102, role: 'outer', geometry: seg2Reversed },
      { type: 'way', ref: 103, role: 'inner', geometry: inner },
      { type: 'node', ref: 104, role: 'label', lat: 40.75, lon: 14.485 },
    ],
  }

  const areaHa = computePolygonAreaHa(relation)
  assert.ok(areaHa != null)
  assert.ok(Math.abs(areaHa - 3.0) < 0.01, `expected ~3.0 ha (4 - 1), got ${areaHa}`)
})

test('computePolygonAreaHa supports GeoJSON Polygon, MultiPolygon, Feature, and rings objects', () => {
  const outerCoords = makeSquareOsmPoints(37.9715, 23.7257, 200).map((p) => [p.lon, p.lat])
  const innerCoords = makeSquareOsmPoints(37.9715, 23.7257, 100).map((p) => [p.lon, p.lat])
  const secondCoords = makeSquareOsmPoints(37.98, 23.73, 100).map((p) => [p.lon, p.lat])

  const polyHa = computePolygonAreaHa({ type: 'Polygon', coordinates: [outerCoords, innerCoords] })
  assert.ok(polyHa != null && Math.abs(polyHa - 3.0) < 0.01)

  const multiHa = computePolygonAreaHa({
    type: 'Feature',
    geometry: {
      type: 'MultiPolygon',
      coordinates: [[outerCoords, innerCoords], [secondCoords]],
    },
  })
  assert.ok(multiHa != null && Math.abs(multiHa - 4.0) < 0.01)

  const ringsHa = computePolygonAreaHa({ outer: outerCoords, inner: [innerCoords] })
  assert.ok(ringsHa != null && Math.abs(ringsHa - 3.0) < 0.01)
})

test('computePolygonAreaHa returns null for unclosed ways, unclosed relations, and nodes', () => {
  const openWay = {
    type: 'way',
    id: 10,
    geometry: makeSquareOsmPoints(51.1789, -1.8262, 100, { closed: false }),
  }
  assert.equal(computePolygonAreaHa(openWay), null)
  assert.equal(computePolygonAreaHa(openWay.geometry), null)

  const unclosedRelation = {
    type: 'relation',
    id: 11,
    members: [{ type: 'way', ref: 1, role: 'outer', geometry: openWay.geometry }],
  }
  assert.equal(computePolygonAreaHa(unclosedRelation), null)

  const node = { type: 'node', id: 12, lat: 51.1789, lon: -1.8262 }
  assert.equal(computePolygonAreaHa(node), null)
  assert.equal(computePolygonAreaHa({ type: 'Point', coordinates: [-1.8262, 51.1789] }), null)
  assert.equal(computePolygonAreaHa({ type: 'LineString', coordinates: [[-1.8, 51.1], [-1.7, 51.2]] }), null)
  assert.equal(computePolygonAreaHa(null), null)
  assert.equal(computePolygonAreaHa([]), null)
})

test('computePolygonAreaHa handles polygons crossing the antimeridian', () => {
  const squareAt180 = [
    { lat: 0, lon: 179.9995 },
    { lat: 0, lon: -179.9995 },
    { lat: 0.001, lon: -179.9995 },
    { lat: 0.001, lon: 179.9995 },
    { lat: 0, lon: 179.9995 },
  ]
  const areaHa = computePolygonAreaHa(squareAt180)
  // 0.001 deg (~111.2m) x 0.001 deg (~111.2m) = ~1.236 ha
  assert.ok(areaHa != null && Math.abs(areaHa - 1.236) < 0.02, `unexpected antimeridian area: ${areaHa}`)
})

test('filterOsmFillCandidates enforces all five inclusion rules', () => {
  const validEurope = {
    qid: 'Q1001',
    name: 'Avebury',
    lat: 51.4286,
    lon: -1.8542,
    osmType: 'way',
    osmId: 1001,
    osmAreaHa: 11.5,
    siteType: 'megalith',
  }
  const validNorthAmerica = {
    qid: 'Q1002',
    name: 'Cahokia Mounds',
    lat: 38.655,
    lon: -90.0618,
    osmType: 'relation',
    osmId: 1002,
    osmAreaHa: 890,
    siteType: 'settlement',
  }
  const unnamed = { ...validEurope, qid: 'Q1003', name: '   ' }
  const missingQid = { ...validEurope, qid: null }
  const invalidQid = { ...validEurope, qid: 'Q1004abc' }
  const duplicateExisting = { ...validEurope, qid: 'Q39671', name: 'Stonehenge' }
  const missingMeta = { ...validEurope, qid: 'Q1005', name: 'No Metadata Barrow' }
  const missingEnwiki = { ...validEurope, qid: 'Q1006', name: 'No Enwiki Mound' }
  const frenchWikiOnly = { ...validEurope, qid: 'Q1007', name: 'French Only Dolmen' }
  const outOfBounds = { ...validEurope, qid: 'Q1008', name: 'French Guiana Site', lat: 4.922, lon: -52.313 }

  const wikidataMetaByQid = {
    Q1001: { wikipediaUrl: 'https://en.wikipedia.org/wiki/Avebury' },
    Q1002: { wikipediaUrl: 'https://en.wikipedia.org/wiki/Cahokia' },
    Q1003: { wikipediaUrl: 'https://en.wikipedia.org/wiki/Unnamed' },
    Q39671: { wikipediaUrl: 'https://en.wikipedia.org/wiki/Stonehenge' },
    Q1006: { wikipediaUrl: null },
    Q1007: { wikipediaUrl: 'https://fr.wikipedia.org/wiki/Dolmen' },
    Q1008: { wikipediaUrl: 'https://en.wikipedia.org/wiki/Cayenne' },
  }

  const kept = filterOsmFillCandidates(
    [
      validEurope,
      validNorthAmerica,
      unnamed,
      missingQid,
      invalidQid,
      duplicateExisting,
      missingMeta,
      missingEnwiki,
      frenchWikiOnly,
      outOfBounds,
    ],
    {
      existingQids: new Set(['Q39671']),
      wikidataMetaByQid,
      isInBounds: isInViewBounds,
    },
  )

  assert.deepEqual(
    kept.map((row) => row.qid),
    ['Q1001', 'Q1002'],
  )
  assert.equal(kept[0].wikipediaUrl, 'https://en.wikipedia.org/wiki/Avebury')
  assert.equal(kept[0].source, 'osm')
  assert.equal(kept[1].wikipediaUrl, 'https://en.wikipedia.org/wiki/Cahokia')
})

test('filterOsmFillCandidates deduplicates rows for the same QID preferring largest polygon area', () => {
  const nodeRow = { qid: 'Q2001', name: 'Hillfort', lat: 51.5, lon: -1.5, osmType: 'node', osmId: 1, osmAreaHa: null }
  const wayRow = { qid: 'Q2001', name: 'Hillfort', lat: 51.5, lon: -1.5, osmType: 'way', osmId: 2, osmAreaHa: 4.2 }
  const kept = filterOsmFillCandidates([nodeRow, wayRow], {
    existingQids: [],
    wikidataMetaByQid: { Q2001: { wikipediaUrl: 'https://en.wikipedia.org/wiki/Hillfort' } },
  })
  assert.equal(kept.length, 1)
  assert.equal(kept[0].osmType, 'way')
  assert.equal(kept[0].osmAreaHa, 4.2)
})

test('normalizeOsmArchaeologyElement & normalizeOsmArchaeologyElements normalize nodes, ways, relations, and deduplicate by QID', () => {
  const nodeEl = {
    type: 'node',
    id: 100,
    lat: 51.1789,
    lon: -1.8262,
    tags: { name: 'Stonehenge', wikidata: 'Q39671', site_type: 'megalith' },
  }
  const wayEl = {
    type: 'way',
    id: 37118074,
    bounds: { minlat: 51.1784, maxlat: 51.1794, minlon: -1.827, maxlon: -1.8254 },
    geometry: makeCircleOsmPoints(51.178882, -1.826215, 53, 48),
    tags: { name: 'Stonehenge', wikidata: 'Q39671' },
  }
  const invalidEl = {
    type: 'node',
    id: 101,
    lat: 51.2,
    lon: -1.8,
    tags: { name: 'Bad QID', wikidata: 'not-a-qid' },
  }
  const unnamedEl = {
    type: 'node',
    id: 102,
    lat: 51.2,
    lon: -1.8,
    tags: { wikidata: 'Q99999' },
  }

  assert.equal(normalizeQid(' Q39671 '), 'Q39671')
  assert.equal(normalizeQid('Q39671;Q1'), null)
  assert.equal(normalizeOsmArchaeologyElement(invalidEl), null)
  assert.equal(normalizeOsmArchaeologyElement(unnamedEl), null)

  const normalizedNode = normalizeOsmArchaeologyElement(nodeEl, { iso2: 'gb', country: 'United Kingdom' })
  assert.equal(normalizedNode.osmAreaHa, null)
  assert.equal(normalizedNode.iso2, 'GB')
  assert.equal(normalizedNode.siteType, 'megalith')

  const deduped = normalizeOsmArchaeologyElements([nodeEl, wayEl, invalidEl, unnamedEl], {
    iso2: 'gb',
    country: 'United Kingdom',
  })
  assert.equal(deduped.length, 1)
  assert.equal(deduped[0].qid, 'Q39671')
  assert.equal(deduped[0].osmType, 'way')
  assert.equal(deduped[0].osmId, 37118074)
  assert.ok(deduped[0].osmAreaHa >= 0.8 && deduped[0].osmAreaHa <= 1.0)
  assert.equal(deduped[0].siteType, 'megalith')
})

test('Overpass query builders and QID batch regex format valid Overpass QL', () => {
  const archQuery = buildOsmArchaeologyQuery('gb')
  assert.match(archQuery, /area\["ISO3166-1"="GB"\]\[admin_level=2\]/)
  assert.match(archQuery, /nwr\["historic"="archaeological_site"\]\["name"\]\["wikidata"~"(\^Q)"\]/)
  assert.match(archQuery, /out body geom;/)

  const regex = buildQidBatchRegex(['Q39671', 'Q43332', 'Q39671', 'invalid', '12345'])
  assert.equal(regex, '^(Q39671|Q43332)$')

  const areasQuery = buildOsmAreasQuery({ iso2: 'it', qids: ['Q43332', 'Q18222399'] })
  assert.match(areasQuery, /area\["ISO3166-1"="IT"\]\[admin_level=2\]/)
  assert.match(areasQuery, /nwr\["wikidata"~"\^\(Q43332\|Q18222399\)\$"\]\(area\.searchArea\);/)

  const bboxQuery = buildOsmAreasQuery({
    qids: ['Q43332'],
    bounds: { south: 40.7, west: 14.4, north: 40.8, east: 14.6 },
  })
  assert.match(bboxQuery, /\(40\.7,14\.4,40\.8,14\.6\)/)
})

test('mergeOsmAreasFromElements picks largest closed polygon per QID and records node with null area when only a node matches', () => {
  const smallWay = {
    type: 'way',
    id: 1,
    geometry: makeSquareOsmPoints(51.1, -1.8, 100), // 1 ha
    tags: { wikidata: 'Q10' },
  }
  const largeWay = {
    type: 'way',
    id: 2,
    geometry: makeSquareOsmPoints(51.1, -1.8, 200), // 4 ha
    tags: { wikidata: 'Q10' },
  }
  const nodeForSameQid = {
    type: 'node',
    id: 3,
    lat: 51.1,
    lon: -1.8,
    tags: { wikidata: 'Q10' },
  }
  const nodeOnly = {
    type: 'node',
    id: 4,
    lat: 51.2,
    lon: -1.7,
    tags: { wikidata: 'Q20' },
  }
  const unclosedOnly = {
    type: 'way',
    id: 5,
    geometry: makeSquareOsmPoints(51.2, -1.7, 100, { closed: false }),
    tags: { wikidata: 'Q30' },
  }

  const areas = mergeOsmAreasFromElements(
    [nodeForSameQid, smallWay, largeWay, nodeOnly, unclosedOnly],
    ['Q10', 'Q20', 'Q30'],
  )

  assert.equal(areas.Q10.osmType, 'way')
  assert.equal(areas.Q10.osmId, 2)
  assert.ok(Math.abs(areas.Q10.osmAreaHa - 4.0) < 0.01)

  assert.deepEqual(areas.Q20, { osmAreaHa: null, osmType: 'node', osmId: 4 })
  assert.deepEqual(areas.Q30, { osmAreaHa: null, osmType: 'way', osmId: 5 })
})

test('parseRetryAfterMs handles numeric seconds, HTTP-date, and fallback', () => {
  assert.equal(parseRetryAfterMs('12', 30_000, 1_000), 12_000)
  assert.equal(parseRetryAfterMs('0', 30_000, 1_000), 0)
  const now = Date.parse('Mon, 28 Dec 2026 18:00:00 GMT')
  assert.equal(parseRetryAfterMs('Mon, 28 Dec 2026 18:00:07 GMT', 30_000, now), 7_000)
  assert.equal(parseRetryAfterMs(null, 25_000, now), 25_000)
  assert.equal(parseRetryAfterMs('invalid-header', 25_000, now), 25_000)
})

test('postOverpass serializes requests, sends User-Agent, waits on 429 Retry-After, and falls back across endpoints', async () => {
  const calls = []
  const sleeps = []
  let active = 0
  let maxConcurrent = 0

  const fetchImpl = async (url, init) => {
    active += 1
    maxConcurrent = Math.max(maxConcurrent, active)
    calls.push({ url, userAgent: init.headers['User-Agent'], body: init.body })
    await Promise.resolve()
    active -= 1

    if (calls.length === 1) {
      return {
        ok: false,
        status: 429,
        headers: new Headers({ 'Retry-After': '3' }),
      }
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      async json() {
        return { elements: [{ type: 'node', id: calls.length }] }
      },
    }
  }

  const opts = {
    endpoints: ['https://ep1.example/api', 'https://ep2.example/api'],
    minIntervalMs: 0,
    fetchImpl,
    sleepImpl: async (ms) => {
      sleeps.push(ms)
    },
  }

  const [res1, res2] = await Promise.all([
    postOverpass('[out:json];out;', opts),
    postOverpass('[out:json];out;', opts),
  ])

  assert.equal(maxConcurrent, 1)
  assert.equal(calls[0].url, 'https://ep1.example/api')
  assert.equal(calls[1].url, 'https://ep2.example/api')
  assert.equal(calls[0].userAgent, WIKI_UA)
  assert.equal(sleeps[0], 3000)
  assert.equal(res1.elements[0].id, 2)
  assert.equal(res2.elements[0].id, 3)
})

test('fetchOsmArchaeologyForCountry and fetchOsmAreasForCountry batch queries and cache per country', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'osm-arch-test-'))
  try {
    let archCalls = 0
    const archOverpassOpts = {
      endpoints: ['https://mock.overpass/api'],
      minIntervalMs: 0,
      sleepImpl: async () => {},
      fetchImpl: async () => {
        archCalls += 1
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          async json() {
            return {
              elements: [
                {
                  type: 'way',
                  id: 37118074,
                  geometry: makeCircleOsmPoints(51.178882, -1.826215, 53, 48),
                  tags: { name: 'Stonehenge', wikidata: 'Q39671', site_type: 'megalith' },
                },
              ],
            }
          },
        }
      },
    }

    const first = await fetchOsmArchaeologyForCountry({
      iso2: 'GB',
      country: 'United Kingdom',
      cacheDir: tempDir,
      overpassOptions: archOverpassOpts,
    })
    const second = await fetchOsmArchaeologyForCountry({
      iso2: 'gb',
      country: 'United Kingdom',
      cacheDir: tempDir,
      overpassOptions: archOverpassOpts,
    })
    assert.equal(archCalls, 1)
    assert.equal(first.length, 1)
    assert.deepEqual(second, first)

    // Batched area lookups: 5 QIDs with batchSize=2 must make 3 calls (never 5).
    const areaQueries = []
    const areaOverpassOpts = {
      endpoints: ['https://mock.overpass/api'],
      minIntervalMs: 0,
      sleepImpl: async () => {},
      fetchImpl: async (_url, init) => {
        const decoded = decodeURIComponent(init.body.replace(/^data=/, ''))
        areaQueries.push(decoded)
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          async json() {
            if (decoded.includes('Q1')) {
              return {
                elements: [
                  {
                    type: 'way',
                    id: 501,
                    geometry: makeSquareOsmPoints(51.5, -1.5, 100),
                    tags: { wikidata: 'Q1' },
                  },
                ],
              }
            }
            if (decoded.includes('Q5')) {
              return {
                elements: [{ type: 'node', id: 505, lat: 51.6, lon: -1.4, tags: { wikidata: 'Q5' } }],
              }
            }
            return { elements: [] }
          },
        }
      },
    }

    const areas1 = await fetchOsmAreasForCountry({
      iso2: 'GB',
      country: 'United Kingdom',
      qids: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'],
      cacheDir: tempDir,
      batchSize: 2,
      overpassOptions: areaOverpassOpts,
    })
    assert.equal(areaQueries.length, 3)
    assert.ok(Math.abs(areas1.Q1.osmAreaHa - 1.0) < 0.005)
    assert.deepEqual(areas1.Q5, { osmAreaHa: null, osmType: 'node', osmId: 505 })
    assert.equal(areas1.Q2, undefined)

    // Second call with already-queried QIDs hits cache (0 new Overpass calls).
    const areas2 = await fetchOsmAreasForCountry({
      iso2: 'GB',
      country: 'United Kingdom',
      qids: ['Q1', 'Q2', 'Q5'],
      cacheDir: tempDir,
      batchSize: 2,
      overpassOptions: areaOverpassOpts,
    })
    assert.equal(areaQueries.length, 3)
    assert.deepEqual(areas2, areas1)

    // Adding one new QID queries only that missing QID (1 new call).
    await fetchOsmAreasForCountry({
      iso2: 'GB',
      country: 'United Kingdom',
      qids: ['Q1', 'Q6'],
      cacheDir: tempDir,
      batchSize: 2,
      overpassOptions: areaOverpassOpts,
    })
    assert.equal(areaQueries.length, 4)
    assert.match(areaQueries[3], /\^\(Q6\)\$/)
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
})
