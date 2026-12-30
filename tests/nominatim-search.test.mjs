import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { searchPlace } from '../scripts/sources/nominatim.mjs'

test('a non-OK Nominatim status such as 403 is not treated as a successful lookup', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'nominatim-403-'))
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    return new Response(JSON.stringify([{ lat: '51.8', lon: '-3.8', display_name: 'Should not be used' }]), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    })
  }

  try {
    await assert.rejects(
      () => searchPlace({
        query: 'Llangadog, Carmarthenshire, United Kingdom',
        countryCodes: ['gb'],
        countryNames: ['United Kingdom'],
        cacheDir,
      }),
      /HTTP 403/,
    )
    assert.equal(calls, 4)
    await assert.rejects(() => readFile(join(cacheDir, 'nominatim-search.json'), 'utf8'))
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('a rate-limited Nominatim search fails at once unless the caller asks to wait', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'nominatim-429-'))
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    return new Response('', { status: 429 })
  }
  try {
    await assert.rejects(() => searchPlace({ query: 'Llangadog', countryCodes: ['gb'], cacheDir }), /HTTP 429/)
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})
