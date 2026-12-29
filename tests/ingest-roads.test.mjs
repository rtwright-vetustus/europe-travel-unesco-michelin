import assert from 'node:assert/strict'
import test from 'node:test'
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
import { namedPassVia, routePlanForRoad } from '../scripts/roads-route-config.mjs'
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
