import assert from 'node:assert/strict'
import test from 'node:test'
import { pickGarageNominatimHit, garageHitMatchesBusiness, photonFeatureToHit } from '../scripts/sources/garage-nominatim.mjs'
import { pickNominatimHit } from '../scripts/sources/nominatim.mjs'
import { garagesInArea } from '../src/data/area.ts'
import { applyGarageFilters, isGarageInView } from '../src/data/garageFilters.ts'
import {
  DEFAULT_FILTERS,
  activeDataset,
  filtersFromSearch,
  garagesVisible,
  searchFromFilters,
} from '../src/data/filters.ts'
import { garagePlaceKey } from '../src/data/placeKeys.ts'
import { mapClickPriority } from '../src/map/clickPriority.ts'
import { garageCollection } from '../src/map/overlays.ts'
import { GARAGE_COLOR } from '../src/map/symbols.ts'
import { sanitizeTravelState } from '../server/trips-handler.mjs'

const brusselsBusiness = {
  display_name: 'Porsche Centre Brussels, Drogenbos, Belgium',
  name: 'Porsche Centre Brussels',
  class: 'shop',
  type: 'car',
  addresstype: 'shop',
  importance: 0.4,
  lat: '50.787',
  lon: '4.314',
  address: { country: 'Belgium', country_code: 'be', shop: 'Porsche Centre Brussels' },
}

const drogenbosTown = {
  display_name: 'Drogenbos, Belgium',
  name: 'Drogenbos',
  class: 'place',
  type: 'town',
  addresstype: 'town',
  importance: 0.55,
  lat: '50.7875',
  lon: '4.3148',
  address: { country: 'Belgium', country_code: 'be', town: 'Drogenbos' },
}

const parisHit = {
  display_name: 'Porsche Centre Brussels, Paris, France',
  name: 'Porsche Centre Brussels',
  class: 'shop',
  type: 'car',
  addresstype: 'shop',
  importance: 0.9,
  lat: '48.85',
  lon: '2.35',
  address: { country: 'France', country_code: 'fr' },
}

const sampleGarages = [
  {
    id: 'porsche-centre-brussels',
    name: 'Porsche Centre Brussels',
    kind: 'official',
    city: 'Drogenbos',
    country: 'Belgium',
    region: 'europe',
    lat: 50.787,
    lon: 4.314,
    mapped: true,
    coordinatePrecision: 'confirmed',
    note: 'Official Porsche Centre in Drogenbos.',
  },
  {
    id: 'porsche-beverly-hills',
    name: 'Porsche Beverly Hills',
    kind: 'official',
    city: 'Los Angeles',
    country: 'United States',
    region: 'north-america',
    lat: 34.07,
    lon: -118.4,
    mapped: true,
    coordinatePrecision: 'confirmed',
    note: 'Official Porsche dealer in Los Angeles.',
  },
  {
    id: 'porsche-center-minatomirai',
    name: 'Porsche Center Minatomirai',
    kind: 'official',
    city: 'Yokohama',
    country: 'Japan',
    region: 'asia-middle-east',
    lat: 35.457,
    lon: 139.632,
    mapped: true,
    coordinatePrecision: 'confirmed',
    note: 'Official Porsche Center in Yokohama.',
  },
  {
    id: 'unmapped-specialist',
    name: 'Unmapped Specialist',
    kind: 'specialist',
    city: 'Leeds',
    country: 'United Kingdom',
    region: 'europe',
    lat: null,
    lon: null,
    mapped: false,
    coordinatePrecision: 'city-only',
    note: 'Independent workshop with no map location.',
  },
]

test('garage picker prefers a business-name amenity or shop hit over the town centroid', () => {
  const expected = {
    countryCodes: ['be'],
    countryNames: ['Belgium'],
    businessName: 'Porsche Centre Brussels',
    city: 'Drogenbos',
    preferCountryCode: 'be',
  }
  const picked = pickGarageNominatimHit([drogenbosTown, brusselsBusiness], expected)
  assert.equal(picked.name, 'Porsche Centre Brussels')
  assert.equal(garageHitMatchesBusiness(picked, 'Porsche Centre Brussels'), true)
  const roadPicker = pickNominatimHit([drogenbosTown, brusselsBusiness], expected)
  assert.equal(roadPicker.name, 'Drogenbos')
})

test('Photon features convert to picker hits and keep a shop match over a town centroid', () => {
  const shop = photonFeatureToHit({
    geometry: { coordinates: [4.3103831, 50.7911472] },
    properties: {
      name: 'Porsche Centre Brussels',
      osm_key: 'shop',
      osm_value: 'car',
      type: 'house',
      city: 'Drogenbos',
      country: 'Belgium',
      countrycode: 'BE',
    },
  })
  const town = photonFeatureToHit({
    geometry: { coordinates: [4.3148, 50.7875] },
    properties: {
      name: 'Drogenbos',
      osm_key: 'place',
      osm_value: 'town',
      type: 'city',
      city: 'Drogenbos',
      country: 'Belgium',
      countrycode: 'BE',
    },
  })
  const picked = pickGarageNominatimHit([town, shop], {
    countryCodes: ['be'],
    countryNames: ['Belgium'],
    businessName: 'Porsche Centre Brussels',
    city: 'Drogenbos',
    preferCountryCode: 'be',
  })
  assert.equal(shop.class, 'shop')
  assert.equal(picked.name, 'Porsche Centre Brussels')
  assert.equal(garageHitMatchesBusiness(picked, 'Porsche Centre Brussels'), true)
})

test('garage picker drops hits whose country does not match', () => {
  const picked = pickGarageNominatimHit([parisHit], {
    countryCodes: ['be'],
    countryNames: ['Belgium'],
    businessName: 'Porsche Centre Brussels',
    city: 'Drogenbos',
    preferCountryCode: 'be',
  })
  assert.equal(picked, null)
})

test('garage view filtering keeps North America and All sites, and All sites keeps Japan', () => {
  assert.equal(isGarageInView(sampleGarages[0], 'europe'), true)
  assert.equal(isGarageInView(sampleGarages[1], 'europe'), false)
  assert.equal(isGarageInView(sampleGarages[1], 'north-america'), true)
  assert.equal(isGarageInView(sampleGarages[2], 'all'), true)
  assert.equal(isGarageInView(sampleGarages[2], 'europe'), false)
  const europe = applyGarageFilters(sampleGarages, { ...DEFAULT_FILTERS, view: 'europe' })
  assert.deepEqual(europe.map((row) => row.id), ['porsche-centre-brussels', 'unmapped-specialist'])
  const northAmerica = applyGarageFilters(sampleGarages, { ...DEFAULT_FILTERS, view: 'north-america' })
  assert.deepEqual(northAmerica.map((row) => row.id), ['porsche-beverly-hills'])
  const specialists = applyGarageFilters(sampleGarages, {
    ...DEFAULT_FILTERS,
    view: 'all',
    garageKind: 'specialist',
  })
  assert.deepEqual(specialists.map((row) => row.id), ['unmapped-specialist'])
})

test('garage URL round-trip keeps Garages available in North America', () => {
  const parsed = filtersFromSearch(
    '?view=north-america&dataset=garages&garage=porsche-beverly-hills&garageQ=beverly&garageCountry=United%20States&garageKind=official',
  )
  assert.equal(parsed.dataset, 'garages')
  assert.equal(activeDataset(parsed), 'garages')
  assert.equal(parsed.garage, 'porsche-beverly-hills')
  assert.equal(parsed.garageQ, 'beverly')
  assert.equal(parsed.garageCountry, 'United States')
  assert.equal(parsed.garageKind, 'official')
  assert.equal(parsed.garageLayer, true)
  assert.equal(garagesVisible(parsed), true)
  assert.deepEqual(filtersFromSearch(searchFromFilters(parsed)), parsed)

  const hidden = filtersFromSearch('?dataset=garages&garageLayer=0')
  assert.equal(hidden.garageLayer, false)
  assert.equal(garagesVisible(hidden), false)

  const naParks = filtersFromSearch('?view=north-america&dataset=parks')
  assert.equal(naParks.dataset, 'sites')
  assert.equal(activeDataset({ ...DEFAULT_FILTERS, view: 'north-america', dataset: 'garages' }), 'garages')
})

test('garage click priority wins in the Garages dataset and stays last otherwise', () => {
  assert.deepEqual(mapClickPriority('garages'), ['garages', 'sites', 'archaeology', 'parks', 'roads'])
  assert.equal(mapClickPriority('sites').at(-1), 'garages')
})

test('garagesInArea uses mapped points only and orders by distance', () => {
  const area = { lat: 50.787, lon: 4.314, name: 'Brussels', km: 20 }
  const result = garagesInArea(sampleGarages, area)
  assert.deepEqual(result.map((row) => row.id), ['porsche-centre-brussels'])
  const overlay = garageCollection(sampleGarages, 'porsche-centre-brussels')
  assert.equal(overlay.features.length, 3)
  assert.equal(overlay.features.some((feature) => feature.properties.id === 'unmapped-specialist'), false)
  assert.equal(GARAGE_COLOR, '#8a3d2f')
})

test('trip keys and server sanitizer keep Garage stops', () => {
  assert.equal(garagePlaceKey('porsche-centre-brussels'), 'garage:porsche-centre-brussels')
  const cleaned = sanitizeTravelState({
    trips: [
      {
        id: 'trip-1',
        name: 'Garage run',
        stops: [
          {
            key: 'garage:porsche-centre-brussels',
            name: 'Porsche Centre Brussels',
            kind: 'Garage',
            url: '',
          },
        ],
      },
    ],
  })
  assert.equal(cleaned.trips[0].stops[0].kind, 'Garage')
})
