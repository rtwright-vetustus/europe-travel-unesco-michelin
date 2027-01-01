import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildCatalogue } from '../scripts/ingest-michelin.mjs'
import { countryCode, createPaidCache, fetchAllPages, fetchCatalogue } from '../scripts/michelin-bulk.mjs'
import { CATALOGUE_KEY, queryCatalogue } from '../scripts/michelin-catalogue.mjs'
import { createMichelinHandler } from '../server/michelin-handler.mjs'
import { createMemoryPrivateStore } from '../server/private-storage.mjs'
import { guideListings, splitListingsByPrecision } from '../src/data/area.ts'
import { areaCatalogue } from '../src/data/areaGuide.ts'

const restaurant = (id, city, region, distinction = 'selected') => ({
  identifier: String(id), name: `R${id}`, distinction, cuisine: 'Modern', price_band: 'Moderate', city, country: 'Spain',
  url: `https://guide.michelin.com/en/${region}/${city.toLowerCase()}/restaurant/r${id}`,
})
const place = (name, lat, lon, admin, population = 1000) => ({
  name, ascii: name, alternates: '', lat, lon, code: 'PPL', admin, admin2: `${admin}.1`, population,
})

async function sample() {
  return buildCatalogue({
    restaurants: [
      restaurant(1, 'Salamanca', 'castilla'), restaurant(2, 'Avila', 'castilla', '2 Stars'),
      restaurant(3, 'Zamora', 'castilla'), restaurant(4, 'Madrid', 'madrid'),
      { ...restaurant(5, 'Tokyo', 'tokyo-region'), country: 'Japan' },
    ],
    hotels: [{ slug: 'h-1', name: 'H1', city: 'Salamanca', country: 'Spain', distinction: 'One MICHELIN Key', url: 'https://www.tablethotels.com/en/salamanca-hotels/h' }],
    expected: { restaurants: 5, hotels: 1 },
  }, {
    retrievedAt: '2026-12-30T00:00:00.000Z',
    loadPlaces: async () => [
      place('Salamanca', 40.96, -5.66, 'ES.55', 140000), place('Zamora', 41.5, -5.74, 'ES.55', 60000),
      place('Avila', 37.5, -4, 'ES.51', 3000), place('Avila', 40.65, -4.7, 'ES.55', 2000),
      place('Madrid', 40.4, -3.7, 'ES.29', 3000000),
    ],
  })
}

test('bulk paging asks for 1,000 rows, reuses saved pages and respects the credit limit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'michelin-'))
  const calls = []
  const run = async ({ params }) => {
    calls.push(params)
    const count = params.page === 0 ? 1000 : 5
    return { nb_hits: 1005, restaurants: Array.from({ length: count }, (_, i) => ({ identifier: `${params.page}-${i}`, name: 'x' })) }
  }
  try {
    const limited = createPaidCache({ dir, run, maxCredits: 1 })
    await assert.rejects(fetchAllPages(limited, 'restaurants'), /credit limit/)
    const resumed = createPaidCache({ dir, run, maxCredits: 5 })
    const result = await fetchAllPages(resumed, 'restaurants')
    assert.equal(result.items.length, 1005)
    assert.deepEqual(resumed.stats(), { spent: 1, reused: 1 })
    assert.ok(calls.every((call) => call.hits_per_page === 1000))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('missing restaurants are refetched by country only', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'michelin-'))
  const seen = []
  const run = async ({ actionId, params }) => {
    seen.push(params.country || '')
    if (actionId.endsWith('destinations')) return { countries: [{ name: 'Spain', slug: 'spain', restaurant_count: 2 }, { name: 'France', slug: 'france', restaurant_count: 1 }] }
    if (actionId.endsWith('hotel_list')) return { nb_hits: 0, hotels: [] }
    const a = restaurant(1, 'A', 'r')
    const b = restaurant(2, 'B', 'r')
    if (params.country === 'spain') return { nb_hits: 2, restaurants: [a, b] }
    return { nb_hits: 3, restaurants: [a, a, { ...restaurant(3, 'C', 'r'), country: 'France' }] }
  }
  try {
    const result = await fetchCatalogue(createPaidCache({ dir, run }))
    assert.equal(result.restaurants.length, 3)
    assert.deepEqual(result.backfilled, ['spain'])
    assert.ok(!seen.includes('france'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('Guide country names map to ISO codes', () => {
  assert.equal(countryCode('United States'), 'us')
  assert.equal(countryCode('USA'), 'us')
  assert.equal(countryCode('Türkiye'), 'tr')
  assert.equal(countryCode('Republic Of Ireland'), 'ie')
  assert.equal(countryCode('United Kingdom'), 'gb')
})

test('catalogue resolves same-named towns by region and ranks by distinction', async () => {
  const { catalogue, report } = await sample()
  assert.equal(report.outsideAtlas.restaurants, 1)
  const result = queryCatalogue(catalogue, { lat: 40.96, lon: -5.66, km: 100 })
  assert.deepEqual(result.restaurants.map((item) => item.id), ['2', '1', '3'])
  assert.equal(result.restaurants[1].distinction, 'Selected')
  assert.equal(result.restaurants[1].lat, null)
  assert.equal(result.hotels[0].url, 'https://www.tablethotels.com/en/salamanca-hotels/h')
  assert.ok(result.tourism.some((item) => item.url === 'https://guide.michelin.com/en/es/castilla/salamanca/restaurants'))
  const area = { lat: 40.96, lon: -5.66, km: 100, name: 'Salamanca' }
  const split = splitListingsByPrecision(guideListings([result], area))
  assert.equal(split.confirmed.length, 0)
  assert.equal(split.cityOnly[0].name, 'R2')
  assert.ok(split.cityOnly[0].townKm > 80)
  // Distances measured from a nearby site are not shown as distances from the area.
  assert.equal(guideListings([{ ...result, siteId: '381' }], area)[0].townKm, undefined)
})

function call(handler, url, headers = {}) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, setHeader() {}, end(body) { resolve({ status: this.statusCode, body: JSON.parse(body) }) } }
    handler({ method: 'GET', url, headers, socket: { remoteAddress: '203.0.113.9' } }, res)
  })
}

test('catalogue returns venue coordinates and never copies the town centre onto a listing', async () => {
  const { catalogue } = await sample()
  const salamanca = catalogue.places.find((place) => place[0] === 'Salamanca')
  salamanca[6][0].push(40.9607, -5.6643)
  const result = queryCatalogue(catalogue, { lat: 40.96, lon: -5.66, km: 100 })
  const pinned = result.restaurants.find((item) => item.id === '1')
  const unpinned = result.restaurants.find((item) => item.id === '3')
  assert.equal(pinned.lat, 40.9607)
  assert.equal(pinned.lon, -5.6643)
  assert.notEqual(pinned.lat, salamanca[3])
  assert.equal(unpinned.lat, null)
  assert.equal(unpinned.lon, null)
  assert.equal(result.hotels[0].lat, null)
  const area = { lat: 40.96, lon: -5.66, km: 100, name: 'Salamanca' }
  const split = splitListingsByPrecision(guideListings([result], area))
  assert.equal(split.confirmed.length, 1)
  assert.equal(split.confirmed[0].name, 'R1')
  assert.ok(split.cityOnly.some((item) => item.name === 'R3'))
})

test('catalogue answers site lookups without spending credits and serves area search without sign-in', async () => {
  const { catalogue } = await sample()
  const handler = createMichelinHandler({
    env: { ANAKIN_API_KEY: 'key-1234', PRIVATE_API_TOKEN: 'token-1234' },
    store: createMemoryPrivateStore({ [CATALOGUE_KEY]: catalogue }),
    readSites: async () => [{ id: '381', representative: { lat: 40.96, lon: -5.66 }, components: [] }],
    loadNearbyMichelinImpl: async () => assert.fail('live lookup should not run'),
    geocodeVenueImpl: async () => null,
  })
  const site = await call(handler, '/api/michelin/nearby?id=381&refresh=1')
  assert.equal(site.body.restaurants[0].city, 'Salamanca')
  const cached = await call(handler, '/api/michelin/cached?ids=381,999')
  assert.equal(cached.body.length, 1)

  const url = '/api/michelin/area?lat=40.96&lon=-5.66&km=100'
  assert.equal((await call(handler, url)).body.totals.restaurants, 3)
  assert.equal((await call(handler, '/api/michelin/area?lat=40&lon=0&km=5000')).status, 400)
  assert.equal((await call(handler, '/api/michelin/area?lon=0&km=50')).status, 400)
})

test('area catalogue falls back when no catalogue is stored', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response('{}', { status: 404 })
  try {
    assert.equal(await areaCatalogue({ lat: 1, lon: 1, km: 50, name: 'x' }, new AbortController().signal), null)
  } finally {
    globalThis.fetch = original
  }
})
