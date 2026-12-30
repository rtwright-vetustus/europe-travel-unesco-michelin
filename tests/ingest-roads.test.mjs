import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ingestRoad } from '../scripts/ingest-roads.mjs'
import { buildNavigationAsset, buildRoadGpx } from '../scripts/roads-navigation.mjs'
import { roadDirectionsUrl } from '../src/data/roadMatch.ts'
import {
  countrySearchSpec,
  kmMismatch,
  parseSeasonMark,
  parseStartEnd,
  searchCountryName,
  geocodeQueries,
  slugifyRoadName,
  splitCountries,
} from '../scripts/roads-parse.mjs'
import { namedPassVia, placeQueryOverride, routePlanForRoad } from '../scripts/roads-route-config.mjs'
import { toAppNotes, toAppRoad, toAppRoads } from '../scripts/roads-app-shape.mjs'
import { normalizeExtraRoad, readExtraRoads } from '../scripts/ingest-roads.mjs'
import { pickNominatimHit } from '../scripts/sources/nominatim.mjs'

test('parses Start → end into start and end names', () => {
  const parsed = parseStartEnd('Dorgali → Arbatax')
  assert.equal(parsed.kind, 'path')
  assert.equal(parsed.startName, 'Dorgali')
  assert.equal(parsed.endName, 'Arbatax')
  assert.deepEqual(parsed.viaNames, [])
  assert.equal(parsed.loop, false)
})

test('parses multi-stop Start → via → end rows', () => {
  const parsed = parseStartEnd('Realp → Gletsch → Innertkirchen')
  assert.equal(parsed.kind, 'via')
  assert.equal(parsed.startName, 'Realp')
  assert.deepEqual(parsed.viaNames, ['Gletsch'])
  assert.equal(parsed.endName, 'Innertkirchen')
})

test('parses loop labels without inventing start and end towns', () => {
  const sella = parseStartEnd('Loop around the Sella group')
  const rossfeld = parseStartEnd('Loop above Berchtesgaden')
  assert.equal(sella.loop, true)
  assert.equal(sella.kind, 'loop')
  assert.equal(rossfeld.loop, true)
  assert.equal(sella.startName, '')
})

test('splits paired countries and maps UK to the United Kingdom', () => {
  assert.deepEqual(splitCountries('France / Spain'), ['France', 'Spain'])
  assert.deepEqual(splitCountries('UK'), ['UK'])
  assert.equal(searchCountryName('UK'), 'United Kingdom')
  const spec = countrySearchSpec('UK')
  assert.deepEqual(spec.iso2, ['gb'])
  assert.ok(spec.matchNames.includes('United Kingdom'))
  const paired = countrySearchSpec('Spain / France')
  assert.deepEqual(paired.parts, ['Spain', 'France'])
  assert.ok(paired.iso2.includes('es') && paired.iso2.includes('fr'))
})

test('converts season marks to best, care, and avoid', () => {
  assert.equal(parseSeasonMark('✅'), 'best')
  assert.equal(parseSeasonMark('⚠️'), 'care')
  assert.equal(parseSeasonMark('⛔'), 'avoid')
  assert.equal(parseSeasonMark(''), null)
})

test('builds a stable slug id from the road name, not the rank', () => {
  assert.equal(slugifyRoadName('SS125 Orientale Sarda'), 'ss125-orientale-sarda')
  assert.equal(slugifyRoadName('Furka + Grimsel'), 'furka-grimsel')
  assert.equal(slugifyRoadName('DN7C Transfăgărășan'), 'dn7c-transfagarasan')
})

test('flags km mismatches over 15 km or 20 percent', () => {
  assert.equal(kmMismatch(46, 45.8).mismatch, false)
  assert.equal(kmMismatch(60, 66.9).mismatch, false)
  assert.equal(kmMismatch(151, 106).mismatch, true)
  assert.equal(kmMismatch(62, 55.1).mismatch, false)
  assert.equal(kmMismatch(20, 25).mismatch, true)
})

test('geocode queries stay country-qualified and never use the bare place name', () => {
  const queries = geocodeQueries('Au', 'Alps (Vorarlberg)', ['Austria'])
  assert.deepEqual(queries, ['Au, Alps (Vorarlberg), Austria', 'Au, Austria'])
  assert.ok(queries.every((query) => query !== 'Au'))
})

test('Nominatim hit picker prefers the row country over a bare-name collision', () => {
  const hits = [
    { display_name: 'Au, Australia', address: { country: 'Australia', country_code: 'au' }, lat: '-32', lon: '148' },
    { display_name: 'Au, Vorarlberg, Austria', address: { country: 'Austria', country_code: 'at' }, lat: '47.3', lon: '9.98' },
  ]
  const picked = pickNominatimHit(hits, { countryCodes: ['at'], countryNames: ['Austria'] })
  assert.equal(picked.address.country, 'Austria')
  const ranked = pickNominatimHit(
    [
      { display_name: 'Beaufort, Nord, France', type: 'administrative', importance: 0.6, address: { country: 'France', country_code: 'fr' } },
      { display_name: 'Beaufort, Savoie, France', type: 'village', importance: 0.4, address: { country: 'France', country_code: 'fr' } },
    ],
    { countryCodes: ['fr'], countryNames: ['France'], region: 'Alps (north)' },
  )
  assert.equal(ranked.display_name, 'Beaufort, Savoie, France')
})

test('route config keeps Furka via Gletsch and supplies loop waypoints', () => {
  const furka = routePlanForRoad({
    id: 'furka-grimsel',
    name: 'Furka + Grimsel',
    startName: 'Realp',
    endName: 'Innertkirchen',
    viaNames: ['Gletsch'],
    loop: false,
  })
  assert.deepEqual(furka.viaNames, ['Gletsch'])
  const sella = routePlanForRoad({
    id: 'sella-ronda',
    name: 'Sella Ronda',
    startName: '',
    endName: '',
    viaNames: [],
    loop: true,
  })
  assert.equal(sella.loop, true)
  assert.equal(sella.startName, 'Canazei')
  assert.equal(sella.endName, 'Canazei')
  assert.ok(sella.viaNames.includes('Passo Sella'))
  assert.equal(namedPassVia('Susten Pass'), 'Susten Pass')
})

test('ingest records convert to the app road and notes shape', () => {
  const road = toAppRoad({
    id: 'susten-pass',
    rank: 2,
    name: 'Susten Pass',
    country: 'Switzerland',
    countries: ['Switzerland'],
    region: 'Alps (central)',
    score: 9.1,
    seasons: { spring: 'care', summer: 'best', autumn: 'best', winter: 'avoid' },
    startName: 'Innertkirchen',
    endName: 'Wassen',
    viaNames: ['Susten Pass'],
    start: { name: 'Innertkirchen', lat: 46.7, lon: 8.23, displayName: 'Innertkirchen' },
    end: { name: 'Wassen', lat: 46.71, lon: 8.6 },
    vias: [{ name: 'Susten Pass', lat: 46.73, lon: 8.45 }],
    km: 46,
    lengthBasis: 'Published',
    bestTimeOfDay: 'Morning',
    subScores: { driving: 9, lowTraffic: 8, surface: 9, scenery: 10 },
    evidence: 'Source found',
    sourceUrl: 'https://example.test/susten',
    mapped: true,
    loop: false,
    sheet: 'Top 100',
    representative: { lat: 46.73, lon: 8.45, query: 'Susten Pass' },
  }, {
    type: 'LineString',
    coordinates: [[8.23, 46.7], [8.45, 46.73], [8.6, 46.71]],
  })
  assert.equal(road.via[0].name, 'Susten Pass')
  assert.equal(road.timeOfDay, 'Morning')
  assert.equal(road.drivingScore, 9)
  assert.equal(road.trafficScore, 8)
  assert.equal(road.sourceChecked, true)
  assert.equal(road.lengthEstimated, false)
  assert.equal(road.list, 'top100')
  assert.equal(road.routePoints.length, 3)
  assert.deepEqual(road.representative, { lat: 46.73, lon: 8.45 })

  const unchecked = toAppRoad({
    id: 'unchecked',
    name: 'Unchecked',
    evidence: 'Not source-checked',
    lengthBasis: 'Estimate',
    sheet: 'Just missed',
    mapped: false,
  })
  assert.equal(unchecked.sourceChecked, false)
  assert.equal(unchecked.lengthEstimated, true)
  assert.equal(unchecked.list, 'justMissed')
  assert.deepEqual(unchecked.viaNames, [])
  assert.deepEqual(unchecked.via, [])

  const notes = toAppNotes({
    method: [{ row: 1, values: ['Scoring weights', null, 'Keep the total at 100%.'] }],
    overhyped: [{ name: 'SS38 Stelvio Pass', reason: 'Queues.', substitute: 'Susten Pass' }],
    notes: [{ area: 'Fuel', note: 'Fill up before high passes.' }],
  })
  assert.deepEqual(notes.method, ['Scoring weights — Keep the total at 100%.'])
  assert.equal(notes.overhyped[0].note, 'Queues.')
  assert.deepEqual(notes.notes, ['Fuel: Fill up before high passes.'])
  assert.equal(toAppRoads([{ id: 'susten-pass', name: 'Susten Pass', mapped: true }], {
    type: 'FeatureCollection',
    features: [{ properties: { id: 'susten-pass' }, geometry: { type: 'LineString', coordinates: [[8.2, 46.7], [8.6, 46.7]] } }],
  })[0].routePoints.length, 2)
})

function searchCacheKey(query, countryCodes) {
  const codes = [...countryCodes].map((code) => String(code).toLowerCase()).sort().join(',')
  return `${query.trim().toLowerCase()}|${codes}`
}

function geocodeQueriesForStop(place, road, role) {
  const spec = road.searchCountries
  const countryNames = [...spec.queryNames]
  if (role === 'end' && countryNames.length > 1) countryNames.reverse()
  const queries = []
  for (const countryName of countryNames) {
    const override = placeQueryOverride(place, countryName)
    if (override) queries.push(override)
    queries.push([place, road.region, countryName].map((part) => String(part || '').trim()).filter(Boolean).join(', '))
    queries.push([place, countryName].map((part) => String(part || '').trim()).filter(Boolean).join(', '))
  }
  return [...new Set(queries)]
}

async function writeGeocodeCache(cacheDir, road, results) {
  const cache = {}
  const names = [road.startName, ...(road.viaNames || []), road.endName].filter(Boolean)
  for (const [index, place] of names.entries()) {
    const role = index === 0 ? 'start' : index === names.length - 1 ? 'end' : 'via'
    const result = results[place]
    for (const query of geocodeQueriesForStop(place, road, role)) {
      cache[searchCacheKey(query, road.searchCountries.iso2)] = result.ok
        ? { ...result, query }
        : { ok: false, query, reason: 'no Nominatim hits', candidates: [] }
    }
  }
  await writeFile(join(cacheDir, 'nominatim-search.json'), JSON.stringify(cache))
}

test('a failed stop geocode keeps the named start, via, and end', async () => {
  const road = {
    id: 'susten-pass',
    rank: 1,
    name: 'Susten Pass',
    country: 'Switzerland',
    countries: ['Switzerland'],
    searchCountries: countrySearchSpec('Switzerland'),
    region: 'Alps (central)',
    startEnd: 'Innertkirchen → Wassen',
    startName: 'Innertkirchen',
    endName: 'Wassen',
    viaNames: ['Susten Pass'],
    loop: false,
    km: 46,
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'roads-geocode-'))
  await writeGeocodeCache(cacheDir, road, {
    Innertkirchen: {
      ok: true,
      lat: 46.7053798,
      lon: 8.2286304,
      displayName: 'Innertkirchen, Switzerland',
      country: 'Switzerland',
      countryCode: 'ch',
    },
    'Susten Pass': { ok: false },
    Wassen: {
      ok: true,
      lat: 46.7068488,
      lon: 8.5995804,
      displayName: 'Wassen, Switzerland',
      country: 'Switzerland',
      countryCode: 'ch',
    },
  })

  const viaMiss = await ingestRoad(road, cacheDir)
  assert.equal(viaMiss.record.start.name, 'Innertkirchen')
  assert.equal(viaMiss.record.start.lat, 46.7053798)
  assert.equal(viaMiss.record.vias.length, 1)
  assert.equal(viaMiss.record.vias[0].name, 'Susten Pass')
  assert.equal(viaMiss.record.vias[0].lat, null)
  assert.equal(viaMiss.record.end.name, 'Wassen')
  assert.equal(viaMiss.record.end.lat, 46.7068488)
  assert.equal(viaMiss.record.mapped, false)
  assert.deepEqual(viaMiss.record.stops.map((stop) => stop.name), ['Innertkirchen', 'Susten Pass', 'Wassen'])

  await writeGeocodeCache(cacheDir, road, {
    Innertkirchen: {
      ok: true,
      lat: 46.7053798,
      lon: 8.2286304,
      displayName: 'Innertkirchen, Switzerland',
      country: 'Switzerland',
      countryCode: 'ch',
    },
    'Susten Pass': {
      ok: true,
      lat: 46.7291199,
      lon: 8.4465197,
      displayName: 'Susten Pass, Switzerland',
      country: 'Switzerland',
      countryCode: 'ch',
    },
    Wassen: { ok: false },
  })
  const endMiss = await ingestRoad(road, cacheDir)
  assert.equal(endMiss.record.start.name, 'Innertkirchen')
  assert.equal(endMiss.record.vias[0].name, 'Susten Pass')
  assert.equal(endMiss.record.vias[0].lat, 46.7291199)
  assert.equal(endMiss.record.end.name, 'Wassen')
  assert.equal(endMiss.record.end.lat, null)
  assert.notEqual(endMiss.record.end.name, 'Susten Pass')

  const viaMissApp = toAppRoad(viaMiss.record)
  assert.equal(viaMissApp.startName, 'Innertkirchen')
  assert.equal(viaMissApp.endName, 'Wassen')
  assert.deepEqual(viaMissApp.viaNames, ['Susten Pass'])
  assert.equal(viaMissApp.start.lat, 46.7053798)
  assert.equal(viaMissApp.via[0].name, 'Susten Pass')
  assert.equal(viaMissApp.via[0].lat, null)
  assert.equal(viaMissApp.via[0].lon, null)
  assert.notEqual(viaMissApp.via[0].lat, 0)
  assert.notEqual(viaMissApp.via[0].lon, 0)
  assert.equal(viaMissApp.end.lat, 46.7068488)
  const viaMissNav = buildNavigationAsset([viaMissApp], { type: 'FeatureCollection', features: [] })
  assert.doesNotMatch(JSON.stringify(viaMissNav), /(?:^|[^\d.])0,0(?:[^\d.]|$)/)
  assert.doesNotMatch(viaMissNav.roads[0].mapsUrl || '', /origin=0(?:%2C|,)0/)
  assert.doesNotMatch(viaMissNav.roads[0].gpx || '', /lat="0" lon="0"/)
  assert.doesNotMatch(roadDirectionsUrl(viaMissApp) || '', /(?:^|[^\d.])0,0(?:[^\d.]|$)/)

  const endMissApp = toAppRoad(endMiss.record)
  assert.equal(endMissApp.end.name, 'Wassen')
  assert.equal(endMissApp.end.lat, null)
  assert.equal(endMissApp.end.lon, null)
  assert.notEqual(endMissApp.end.lat, 0)
  assert.equal(endMissApp.via[0].name, 'Susten Pass')
  assert.equal(endMissApp.via[0].lat, 46.7291199)
  const endMissNav = buildNavigationAsset([endMissApp], { type: 'FeatureCollection', features: [] })
  assert.equal(endMissNav.roads[0].mapsUrl, null)
  assert.doesNotMatch(endMissNav.roads[0].gpx || '', /lat="0" lon="0"/)
  assert.match(roadDirectionsUrl(endMissApp) || '', /Wassen/)
  assert.doesNotMatch(roadDirectionsUrl(endMissApp) || '', /(?:^|[^\d.])0(?:%2C|,)0(?:[^\d.]|$)/)

  await writeGeocodeCache(cacheDir, road, {
    Innertkirchen: { ok: false },
    'Susten Pass': {
      ok: true,
      lat: 46.7291199,
      lon: 8.4465197,
      displayName: 'Susten Pass, Switzerland',
      country: 'Switzerland',
      countryCode: 'ch',
    },
    Wassen: {
      ok: true,
      lat: 46.7068488,
      lon: 8.5995804,
      displayName: 'Wassen, Switzerland',
      country: 'Switzerland',
      countryCode: 'ch',
    },
  })
  const startMiss = await ingestRoad(road, cacheDir)
  const startMissApp = toAppRoad(startMiss.record)
  assert.equal(startMissApp.start.name, 'Innertkirchen')
  assert.equal(startMissApp.start.lat, null)
  assert.equal(startMissApp.start.lon, null)
  assert.notEqual(startMissApp.start.lat, 0)
  assert.equal(startMissApp.via[0].name, 'Susten Pass')
  assert.equal(startMissApp.end.name, 'Wassen')
  const startMissNav = buildNavigationAsset([startMissApp], { type: 'FeatureCollection', features: [] })
  assert.equal(startMissNav.roads[0].mapsUrl, null)
  assert.doesNotMatch(startMissNav.roads[0].gpx || '', /lat="0" lon="0"/)
  assert.equal(buildRoadGpx(startMissApp, null)?.gpx.includes('lat="0"'), false)
})

test('toAppRoad keeps extras unranked with list extra', () => {
  const extra = toAppRoad({
    id: 'stelvio-pass',
    list: 'extra',
    rank: null,
    name: 'Stelvio Pass',
    country: 'Italy',
    score: null,
    seasons: { spring: 'care', summer: 'best', autumn: 'care', winter: 'avoid' },
    highPoint: '2758 m',
    drivingTime: '1.5-2 hours',
    bestTimeOfDay: '',
    toll: 'Free',
    officialUrl: 'https://example.test/stelvio',
    porscheTrailsUrl: 'https://porschetrails.com/trails/stelvio-pass/',
    mapped: false,
  })
  assert.equal(extra.rank, null)
  assert.equal(extra.list, 'extra')
  assert.equal(extra.score, null)
  assert.equal(extra.highPoint, '2758 m')
  assert.equal(extra.drivingTime, '1.5-2 hours')
  assert.equal(extra.timeOfDay, '')
  assert.equal(extra.porscheTrailsUrl, 'https://porschetrails.com/trails/stelvio-pass/')
  const separated = toAppRoad({
    id: 'stelvio-pass',
    list: 'extra',
    rank: null,
    name: 'Stelvio Pass',
    drivingTime: '1.5-2 hours',
    bestTimeOfDay: '',
    mapped: false,
  })
  assert.equal(separated.drivingTime, '1.5-2 hours')
  assert.equal(separated.timeOfDay, '')
  const missingRank = toAppRoad({ id: 'missing-rank', name: 'Missing rank', sheet: 'Top 100' })
  assert.equal(missingRank.rank, 0)
  assert.equal(missingRank.list, 'top100')
  const viaOnly = toAppRoad({
    id: 'via-only-pass',
    name: 'Via-only Pass',
    start: { name: 'Start', lat: null, lon: null },
    end: { name: 'End', lat: null, lon: null },
    via: [{ name: 'Pass', lat: 46.5286, lon: 10.453 }],
    mapped: false,
  })
  assert.deepEqual(viaOnly.representative, { lat: 46.5286, lon: 10.453 })
})

test('extras file stores unranked Europe coverage roads with season flags', async () => {
  const extras = await readExtraRoads()
  assert.equal(extras.length, 16)
  for (const extra of extras) {
    assert.equal(extra.list, 'extra')
    assert.equal(extra.rank, null)
    assert.equal(extra.score, null)
    for (const season of ['spring', 'summer', 'autumn', 'winter']) {
      assert.ok(['best', 'care', 'avoid'].includes(extra.seasons[season]))
    }
  }
  const saCalobra = extras.find((road) => road.id === 'sa-calobra')
  assert.equal(saCalobra.km, 13)
  assert.equal(saCalobra.loop, false)
  const stelvio = extras.find((road) => road.id === 'stelvio-pass')
  assert.equal(stelvio.drivingTime, '1.5-2 hours')
  assert.equal(stelvio.bestTimeOfDay, '')
  assert.equal(stelvio.seasons.winter, 'avoid')
  const normalized = normalizeExtraRoad({
    id: 'demo-extra',
    name: 'Demo Extra',
    country: 'Italy',
    start: 'A',
    end: 'B',
    km: 10,
    seasons: { spring: 'best', summer: 'best', autumn: 'care', winter: 'care' },
    list: 'extra',
    rank: null,
  })
  assert.equal(normalized.list, 'extra')
  assert.equal(normalized.rank, null)
})

test('route config stores Stelvio hairpin vias and a one-way Sa Calobra plan', () => {
  const stelvio = routePlanForRoad({
    id: 'stelvio-pass',
    name: 'Stelvio Pass',
    startName: 'Prato allo Stelvio',
    endName: 'Bormio',
    viaNames: [],
    loop: false,
  })
  assert.ok(stelvio.viaPoints.length >= 3)
  const saCalobra = routePlanForRoad({
    id: 'sa-calobra',
    name: 'Sa Calobra',
    startName: 'Coll dels Reis',
    endName: 'Sa Calobra',
    viaNames: [],
    loop: false,
  })
  assert.equal(saCalobra.loop, false)
  assert.equal(saCalobra.endName, 'Sa Calobra')
  assert.ok(saCalobra.startPoint)
  assert.ok(saCalobra.endPoint)
  assert.ok(saCalobra.viaPoints.length >= 1)
})

test('Black Mountain Pass keeps Llangadog and puts Tro Gwcw on the A4069 hairpin', () => {
  const plan = routePlanForRoad({
    id: 'black-mountain-pass',
    name: 'Black Mountain Pass',
    startName: 'Llandovery',
    endName: 'Brynamman',
    viaNames: ['Llangadog', 'Black Mountain'],
    loop: false,
  })
  assert.equal(plan.startName, 'Llandovery')
  assert.equal(plan.endName, 'Brynamman')
  assert.ok(plan.viaNames.includes('Llangadog'))
  assert.ok(plan.viaPoints.some((point) => point.name === 'Llangadog'))
  const hairpin = plan.viaPoints.find((point) => point.name === 'Tro Gwcw')
  assert.ok(hairpin)
  assert.equal(hairpin.lat, 51.8578726)
  assert.equal(hairpin.lon, -3.8544694)
  for (const point of plan.viaPoints) {
    assert.notEqual(point.lat, 51.8686)
    assert.notEqual(point.lon, -3.7934)
  }
})

test('extra roads reuse the workbook evidence values and keep corrected waypoints', async () => {
  const extras = await readExtraRoads()
  for (const road of extras) {
    assert.ok(['Source found', 'Not source-checked'].includes(road.evidence), road.id)
  }
  const plan = (id) => routePlanForRoad(extras.find((road) => road.id === id))

  const dolomites = plan('great-dolomites-road')
  assert.ok(Math.abs(dolomites.startPoint.lon - 11.355) < 0.02)
  assert.ok(Math.abs(dolomites.endPoint.lat - 46.54) < 0.01)

  const [, a543, b4501] = plan('evo-triangle').viaPoints
  assert.ok(a543.lon < b4501.lon)
  assert.ok(b4501.lat > 53.03 && b4501.lat < 53.12)
})
