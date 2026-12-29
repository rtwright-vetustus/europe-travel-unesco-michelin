import assert from 'node:assert/strict'
import test from 'node:test'
import { runWireAction } from '../scripts/sources/anakin.mjs'
import { isCompleteGuideCache, MICHELIN_LOOKUP_VERSION } from '../scripts/sources/michelin.mjs'
import { placeFromAddress, settlementName } from '../scripts/sources/nominatim.mjs'

test('reverse geocode keeps a village or town and does not promote the county to city', () => {
  const address = {
    hamlet: 'Avebury Trusloe',
    village: 'Beckhampton',
    county: 'Wiltshire',
    state: 'England',
    country: 'United Kingdom',
    country_code: 'gb',
  }
  assert.equal(settlementName(address), 'Beckhampton')
  assert.deepEqual(placeFromAddress(address, 'Beckhampton, Wiltshire'), {
    city: 'Beckhampton',
    county: 'Wiltshire',
    region: 'England',
    country: 'United Kingdom',
    countryCode: 'gb',
    displayName: 'Beckhampton, Wiltshire',
  })
  assert.equal(settlementName({ county: 'Wiltshire', country: 'United Kingdom' }), '')
})

test('Guide caches without the current lookup version are incomplete', () => {
  assert.equal(MICHELIN_LOOKUP_VERSION, 2)
  assert.equal(isCompleteGuideCache({ tourism: [], lookupVersion: 2 }), true)
  assert.equal(isCompleteGuideCache({ tourism: [] }), false)
  assert.equal(isCompleteGuideCache({ restaurants: [], hotels: [] }), false)
})

test('Anakin Wire retries a rate-limited restaurant search', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    if (calls === 1) {
      return new Response(JSON.stringify({ error: { message: 'Too many requests. Please try again later.' } }), {
        status: 429,
        headers: { 'retry-after': '0' },
      })
    }
    return new Response(JSON.stringify({
      status: 'completed',
      data: { restaurants: [{ name: 'Olive Tree' }] },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  try {
    const result = await runWireAction({
      actionId: 'act_guide_michelin_com_restaurant_search',
      apiKey: 'test-key',
      params: { city: 'Bath', country: 'gb' },
    })
    assert.equal(calls, 2)
    assert.equal(result.restaurants[0].name, 'Olive Tree')
  } finally {
    globalThis.fetch = originalFetch
  }
})
