import assert from 'node:assert/strict'
import test from 'node:test'
import { queryCatalogue } from '../scripts/michelin-catalogue.mjs'
import {
  attachVenueCoordinates,
  coordsFromOfficialHtml,
  isTownCentreHit,
  unpinStackedTownCentres,
  VENUE_COORDS_KEY,
} from '../scripts/michelin-venue-geocode.mjs'
import { createMichelinHandler } from '../server/michelin-handler.mjs'
import { createMemoryPrivateStore } from '../server/private-storage.mjs'
import { CATALOGUE_KEY } from '../scripts/michelin-catalogue.mjs'

const restaurantHtml = `
<script type="application/ld+json">
{"@type":"Restaurant","name":"En la Parra","latitude":40.9606615,"longitude":-5.6642767,
 "address":{"streetAddress":"San Pablo 80","addressLocality":"Salamanca"}}
</script>`

const hotelHtml = `
<script type="application/ld+json">
{"@type":"Hotel","name":"Hotel Rector","geo":{"latitude":40.958919,"longitude":-5.665855},
 "address":{"streetAddress":"Paseo Rector Esperabe, 10","addressLocality":"Salamanca"}}
</script>`

test('official Guide pages yield venue coordinates, not a town centre', () => {
  const restaurant = coordsFromOfficialHtml(restaurantHtml)
  const hotel = coordsFromOfficialHtml(hotelHtml)
  assert.equal(restaurant.lat, 40.960662)
  assert.equal(restaurant.lon, -5.664277)
  assert.equal(restaurant.street, 'San Pablo 80')
  assert.equal(hotel.lat, 40.958919)
  assert.equal(hotel.lon, -5.665855)
  assert.equal(coordsFromOfficialHtml('<html></html>'), null)
})

test('town and city geocoder hits are rejected as venue pins', () => {
  const town = { lat: 40.96, lon: -5.66 }
  assert.equal(isTownCentreHit({ lat: 40.96, lon: -5.66, type: 'city', class: 'place' }, town), true)
  assert.equal(isTownCentreHit({ lat: 40.9606, lon: -5.6643, type: 'restaurant', class: 'amenity' }, town), false)
})

test('identical town-centre pins are removed so listings stay unpinned', () => {
  const town = { lat: 40.96, lon: -5.66 }
  const listings = [
    { name: 'A', lat: 40.96, lon: -5.66 },
    { name: 'B', lat: 40.96, lon: -5.66 },
  ]
  unpinStackedTownCentres(listings, town)
  assert.equal(listings[0].lat, null)
  assert.equal(listings[1].lon, null)
})

function callHandler(handler, url) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, setHeader() {}, end(body) { resolve({ status: this.statusCode, body: JSON.parse(body) }) } }
    handler({ method: 'GET', url, headers: {}, socket: { remoteAddress: '203.0.113.9' } }, res)
  })
}

function slowGeocode() {
  return new Promise((_, reject) => {
    setTimeout(() => reject(new Error('live geocode should not run')), 60_000)
  })
}

test('nearby, area, and cached lookups return stored pins without a live geocode', async () => {
  const catalogue = {
    version: 1,
    retrievedAt: '2026-12-30T00:00:00.000Z',
    places: [[
      'Salamanca', 'Spain', 'es', 40.96, -5.66, 'castilla-y-leon/salamanca',
      [
        ['1', 'En la Parra', '1 Star', 'Contemporary', 'Special occasion', 'en-la-parra', 40.960662, -5.664277],
        ['2', 'Unknown Venue', 'Selected', 'Modern', 'Moderate', 'unknown-venue'],
        ['3', 'Cached Venue', 'Selected', 'Modern', 'Moderate', 'cached-venue'],
      ],
      [['h-1', 'Hotel Rector', 'One MICHELIN Key', 'salamanca-hotels/hotel-rector', 40.958919, -5.665855]],
    ]],
  }
  const cache = {
    'restaurant:3': { lat: 40.96494, lon: -5.665145, source: 'official' },
  }
  let geocodeCalls = 0
  const store = createMemoryPrivateStore({
    [CATALOGUE_KEY]: catalogue,
    [VENUE_COORDS_KEY]: cache,
  })
  const handler = createMichelinHandler({
    env: {},
    store,
    readSites: async () => [{ id: '381', representative: { lat: 40.96, lon: -5.66 }, components: [] }],
    loadNearbyMichelinImpl: async () => assert.fail('live lookup should not run'),
    geocodeVenueImpl: async () => {
      geocodeCalls += 1
      return slowGeocode()
    },
  })

  const nearby = await callHandler(handler, '/api/michelin/nearby?id=381')
  assert.equal(nearby.status, 200)
  const pinned = nearby.body.restaurants.find((item) => item.name === 'En la Parra')
  const cached = nearby.body.restaurants.find((item) => item.name === 'Cached Venue')
  const unpinned = nearby.body.restaurants.find((item) => item.name === 'Unknown Venue')
  assert.equal(pinned.lat, 40.960662)
  assert.equal(pinned.lon, -5.664277)
  assert.equal(cached.lat, 40.96494)
  assert.equal(cached.lon, -5.665145)
  assert.equal(unpinned.lat, null)
  assert.equal(unpinned.lon, null)
  assert.equal(nearby.body.hotels[0].lat, 40.958919)
  assert.notEqual(pinned.lat, 40.96)
  assert.notEqual(nearby.body.hotels[0].lat, pinned.lat)

  const area = await callHandler(handler, '/api/michelin/area?lat=40.96&lon=-5.66&km=15')
  assert.equal(area.status, 200)
  assert.equal(area.body.restaurants.find((item) => item.name === 'En la Parra').lat, 40.960662)
  assert.equal(area.body.restaurants.find((item) => item.name === 'Cached Venue').lat, 40.96494)
  assert.equal(area.body.restaurants.find((item) => item.name === 'Unknown Venue').lat, null)

  const cachedLookup = await callHandler(handler, '/api/michelin/cached?ids=381')
  assert.equal(cachedLookup.status, 200)
  assert.equal(cachedLookup.body[0].restaurants.find((item) => item.name === 'En la Parra').lat, 40.960662)
  assert.equal(cachedLookup.body[0].restaurants.find((item) => item.name === 'Unknown Venue').lat, null)

  assert.equal(geocodeCalls, 0)
  assert.deepEqual(await store.getJson(VENUE_COORDS_KEY), cache)
})

test('a slow geocode cannot delay or fail listing lookups', async () => {
  const catalogue = {
    version: 1,
    retrievedAt: '2026-12-30T00:00:00.000Z',
    places: [[
      'Salamanca', 'Spain', 'es', 40.96, -5.66, 'castilla-y-leon/salamanca',
      [['1', 'En la Parra', '1 Star', 'Contemporary', 'Special occasion', 'en-la-parra']],
      [['h-1', 'Hotel Rector', 'One MICHELIN Key', 'salamanca-hotels/hotel-rector']],
    ]],
  }
  const hanging = async () => slowGeocode()
  const catalogueHandler = createMichelinHandler({
    env: {},
    store: createMemoryPrivateStore({ [CATALOGUE_KEY]: catalogue }),
    readSites: async () => [{ id: '381', representative: { lat: 40.96, lon: -5.66 }, components: [] }],
    loadNearbyMichelinImpl: async () => assert.fail('live lookup should not run'),
    geocodeVenueImpl: hanging,
  })

  const started = Date.now()
  const nearby = await callHandler(catalogueHandler, '/api/michelin/nearby?id=381')
  const area = await callHandler(catalogueHandler, '/api/michelin/area?lat=40.96&lon=-5.66&km=15')
  const cached = await callHandler(catalogueHandler, '/api/michelin/cached?ids=381')
  assert.equal(nearby.status, 200)
  assert.equal(area.status, 200)
  assert.equal(cached.status, 200)
  assert.equal(nearby.body.restaurants[0].name, 'En la Parra')
  assert.equal(nearby.body.restaurants[0].lat, null)
  assert.ok(Date.now() - started < 2000)

  const liveGuide = {
    siteId: '381',
    restaurants: [{ id: '9', name: 'Live Venue', city: 'Salamanca', country: 'Spain', url: 'https://guide.michelin.com/en/x', lat: null, lon: null }],
    hotels: [],
    tourism: [],
    lookupVersion: 2,
  }
  const fallbackHandler = createMichelinHandler({
    env: {},
    store: createMemoryPrivateStore({
      'michelin/381.json': liveGuide,
    }),
    readSites: async () => [{ id: '381', representative: { lat: 40.96, lon: -5.66 }, components: [] }],
    loadNearbyMichelinImpl: async () => liveGuide,
    geocodeVenueImpl: hanging,
  })
  const fallbackStarted = Date.now()
  const fallback = await callHandler(fallbackHandler, '/api/michelin/nearby?id=381')
  const cachedFallback = await callHandler(fallbackHandler, '/api/michelin/cached?ids=381')
  assert.equal(fallback.status, 200)
  assert.equal(fallback.body.restaurants[0].name, 'Live Venue')
  assert.equal(fallback.body.restaurants[0].lat, null)
  assert.equal(cachedFallback.status, 200)
  assert.equal(cachedFallback.body[0].restaurants[0].name, 'Live Venue')
  assert.equal(cachedFallback.body[0].restaurants[0].lat, null)
  assert.ok(Date.now() - fallbackStarted < 2000)
})

test('stored catalogue and cache points pin listings and leave unknown venues unpinned', async () => {
  const guide = {
    siteId: '381',
    restaurants: [
      { id: '1', name: 'En la Parra', city: 'Salamanca', country: 'Spain', url: 'https://guide.michelin.com/en/x', lat: 40.960662, lon: -5.664277 },
      { id: '2', name: 'Cached Venue', city: 'Salamanca', country: 'Spain', url: 'https://guide.michelin.com/en/y', lat: null, lon: null },
      { id: '3', name: 'Unknown Venue', city: 'Salamanca', country: 'Spain', url: 'https://guide.michelin.com/en/z', lat: null, lon: null },
    ],
    hotels: [{ id: 'h-1', name: 'Missing Hotel', city: 'Salamanca', country: 'Spain', url: 'https://www.tablethotels.com/en/x', lat: null, lon: null }],
  }
  const store = createMemoryPrivateStore({
    [VENUE_COORDS_KEY]: { 'restaurant:2': { lat: 40.96494, lon: -5.665145 } },
  })
  await attachVenueCoordinates(guide, {
    store,
    geocodeVenueImpl: async () => {
      throw new Error('live geocode should not run')
    },
  })
  assert.equal(guide.restaurants[0].lat, 40.960662)
  assert.equal(guide.restaurants[1].lat, 40.96494)
  assert.equal(guide.restaurants[2].lat, null)
  assert.equal(guide.hotels[0].lat, null)
  const queried = queryCatalogue({
    version: 1,
    places: [['Salamanca', 'Spain', 'es', 40.96, -5.66, 'castilla/salamanca', [['1', 'En la Parra', '1 Star', 'X', 'Y', 'en-la-parra', 40.960662, -5.664277]], []]],
  }, { lat: 40.96, lon: -5.66, km: 15 })
  assert.equal(queried.restaurants[0].lat, 40.960662)
})
