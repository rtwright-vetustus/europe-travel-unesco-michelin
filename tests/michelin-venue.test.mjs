import assert from 'node:assert/strict'
import test from 'node:test'
import { queryCatalogue } from '../scripts/michelin-catalogue.mjs'
import {
  attachVenueCoordinates,
  coordsFromOfficialHtml,
  isTownCentreHit,
  unpinStackedTownCentres,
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

test('nearby and area lookups return geocoded venue coordinates without sign-in', async () => {
  const catalogue = {
    version: 1,
    retrievedAt: '2026-12-30T00:00:00.000Z',
    places: [[
      'Salamanca', 'Spain', 'es', 40.96, -5.66, 'castilla-y-leon/salamanca',
      [
        ['1', 'En la Parra', '1 Star', 'Contemporary', 'Special occasion', 'en-la-parra'],
        ['2', 'Unknown Venue', 'Selected', 'Modern', 'Moderate', 'unknown-venue'],
      ],
      [['h-1', 'Hotel Rector', 'One MICHELIN Key', 'salamanca-hotels/hotel-rector']],
    ]],
  }
  const points = {
    'En la Parra': { lat: 40.960662, lon: -5.664277, source: 'official' },
    'Hotel Rector': { lat: 40.958919, lon: -5.665855, source: 'official' },
  }
  const handler = createMichelinHandler({
    env: {},
    store: createMemoryPrivateStore({ [CATALOGUE_KEY]: catalogue }),
    readSites: async () => [{ id: '381', representative: { lat: 40.96, lon: -5.66 }, components: [] }],
    loadNearbyMichelinImpl: async () => assert.fail('live lookup should not run'),
    geocodeVenueImpl: async (item) => points[item.name] || null,
  })

  const call = (url) => new Promise((resolve) => {
    const res = { statusCode: 200, setHeader() {}, end(body) { resolve({ status: this.statusCode, body: JSON.parse(body) }) } }
    handler({ method: 'GET', url, headers: {}, socket: { remoteAddress: '203.0.113.9' } }, res)
  })

  const nearby = await call('/api/michelin/nearby?id=381')
  assert.equal(nearby.status, 200)
  const pinned = nearby.body.restaurants.find((item) => item.name === 'En la Parra')
  const unpinned = nearby.body.restaurants.find((item) => item.name === 'Unknown Venue')
  assert.equal(pinned.lat, 40.960662)
  assert.equal(pinned.lon, -5.664277)
  assert.equal(unpinned.lat, null)
  assert.equal(unpinned.lon, null)
  assert.equal(nearby.body.hotels[0].lat, 40.958919)
  assert.notEqual(pinned.lat, 40.96)
  assert.notEqual(nearby.body.hotels[0].lat, pinned.lat)

  const area = await call('/api/michelin/area?lat=40.96&lon=-5.66&km=15')
  assert.equal(area.status, 200)
  assert.equal(area.body.restaurants.find((item) => item.name === 'En la Parra').lat, 40.960662)
  assert.equal(area.body.restaurants.find((item) => item.name === 'Unknown Venue').lat, null)
})

test('cached coordinate lookup fills missing venue points and leaves failures unpinned', async () => {
  const guide = {
    siteId: '381',
    restaurants: [{ id: '1', name: 'En la Parra', city: 'Salamanca', country: 'Spain', url: 'https://guide.michelin.com/en/x', lat: null, lon: null }],
    hotels: [{ id: 'h-1', name: 'Missing Hotel', city: 'Salamanca', country: 'Spain', url: 'https://www.tablethotels.com/en/x', lat: null, lon: null }],
  }
  await attachVenueCoordinates(guide, {
    geocodeVenueImpl: async (item) => (item.name === 'En la Parra' ? { lat: 40.960662, lon: -5.664277 } : null),
  })
  assert.equal(guide.restaurants[0].lat, 40.960662)
  assert.equal(guide.hotels[0].lat, null)
  const queried = queryCatalogue({
    version: 1,
    places: [['Salamanca', 'Spain', 'es', 40.96, -5.66, 'castilla/salamanca', [['1', 'En la Parra', '1 Star', 'X', 'Y', 'en-la-parra', 40.960662, -5.664277]], []]],
  }, { lat: 40.96, lon: -5.66, km: 15 })
  assert.equal(queried.restaurants[0].lat, 40.960662)
})
