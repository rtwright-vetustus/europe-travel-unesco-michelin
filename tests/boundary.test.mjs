import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createVercelMichelinEndpoint } from '../api/michelin/[route].mjs'
import { createVercelParksEndpoint } from '../api/parks/[route].mjs'
import { isPermittedCommonsLicense } from '../scripts/sources/commons.mjs'
import {
  PUBLIC_DATA_ALLOWED_FILES,
  authorizePrivateRequest,
  createSignedSessionToken,
  findExposedViteSecrets,
  findRestrictedPublicPaths,
  isRestrictedPublicPath,
  SERVER_ONLY_ENV_KEYS,
  verifySignedSessionToken,
} from '../server/boundary.mjs'
import { createMichelinHandler } from '../server/michelin-handler.mjs'
import { createParksHandler } from '../server/parks-handler.mjs'
import {
  createFsPrivateStore,
  createMemoryPrivateStore,
  createPrivateStoreFromEnv,
  createVercelBlobPrivateStore,
  createVercelKvPrivateStore,
  normalizeStorageKey,
} from '../server/private-storage.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function makeReq({ method = 'GET', url = '/', headers = {}, remoteAddress = '203.0.113.10', query } = {}) {
  return {
    method,
    url,
    headers,
    query,
    socket: { remoteAddress },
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

test('restricted public path rules flag Protected Planet, MICHELIN, env, and private files while allowing public UNESCO files', () => {
  assert.equal(isRestrictedPublicPath('data/parks.core.json'), true)
  assert.equal(isRestrictedPublicPath('data/parks.geojson'), true)
  assert.equal(isRestrictedPublicPath('data/parks.points.geojson'), true)
  assert.equal(isRestrictedPublicPath('data/parks-report.json'), true)
  assert.equal(isRestrictedPublicPath('data/roads.core.json'), true)
  assert.equal(isRestrictedPublicPath('data/roads.geojson'), true)
  assert.equal(isRestrictedPublicPath('data/roads.points.geojson'), true)
  assert.equal(isRestrictedPublicPath('data/roads-report.json'), true)
  assert.equal(isRestrictedPublicPath('data/roads.notes.json'), true)
  assert.equal(isRestrictedPublicPath('data/roads/core.json'), true)
  assert.equal(isRestrictedPublicPath('data/roads/lines.geojson'), true)
  assert.equal(isRestrictedPublicPath('data/roads/report.json'), true)
  assert.equal(isRestrictedPublicPath('data/gravel.core.json'), true)
  assert.equal(isRestrictedPublicPath('data/gravel.geojson'), true)
  assert.equal(isRestrictedPublicPath('data/gravel.points.geojson'), true)
  assert.equal(isRestrictedPublicPath('data/gravel-report.json'), true)
  assert.equal(isRestrictedPublicPath('data/gravel/core.json'), true)
  assert.equal(isRestrictedPublicPath('data/gravel/lines.geojson'), true)
  assert.equal(isRestrictedPublicPath('data/gravel/points.geojson'), true)
  assert.equal(isRestrictedPublicPath('data/gravel/report.json'), true)
  assert.equal(isRestrictedPublicPath('img.js'), true)
  assert.equal(isRestrictedPublicPath('data/img.js'), true)
  assert.equal(isRestrictedPublicPath('sample.gpx'), true)
  assert.equal(isRestrictedPublicPath('data/route.gpx'), true)
  assert.equal(isRestrictedPublicPath('gravel.zip'), true)
  assert.equal(isRestrictedPublicPath('data/gravel.zip'), true)
  assert.equal(isRestrictedPublicPath('data/michelin-cache.json'), true)
  assert.equal(isRestrictedPublicPath('data/protected-planet-dump.json'), true)
  assert.equal(isRestrictedPublicPath('data/wdpa_europe.geojson'), true)
  assert.equal(isRestrictedPublicPath('.env.production'), true)
  assert.equal(isRestrictedPublicPath('data/private/parks/core.json'), true)

  assert.equal(isRestrictedPublicPath('data/sites.core.json'), false)
  assert.equal(isRestrictedPublicPath('data/sites.enrichment.json'), false)
  assert.equal(isRestrictedPublicPath('data/sites.geojson'), false)
  assert.equal(isRestrictedPublicPath('data/components.geojson'), false)
  assert.equal(isRestrictedPublicPath('data/ingest-report.json'), false)
  assert.equal(isRestrictedPublicPath('data/archaeology.core.json'), false)
  assert.equal(isRestrictedPublicPath('data/archaeology-report.json'), false)
  assert.equal(isRestrictedPublicPath('data/garages.core.json'), false)
  assert.equal(isRestrictedPublicPath('data/tracks.core.json'), false)
  assert.equal(isRestrictedPublicPath('data/tracks.geojson'), false)
  assert.equal(isRestrictedPublicPath('data/tracks-report.json'), false)
  assert.equal(isRestrictedPublicPath('atlas.svg'), false)
  assert.ok(PUBLIC_DATA_ALLOWED_FILES.includes('archaeology.core.json'))
  assert.ok(PUBLIC_DATA_ALLOWED_FILES.includes('archaeology-report.json'))
  assert.ok(PUBLIC_DATA_ALLOWED_FILES.includes('garages.core.json'))
  assert.ok(PUBLIC_DATA_ALLOWED_FILES.includes('tracks.core.json'))
  assert.ok(PUBLIC_DATA_ALLOWED_FILES.includes('tracks.geojson'))
  assert.ok(PUBLIC_DATA_ALLOWED_FILES.includes('tracks-report.json'))
})

test('findExposedViteSecrets catches server-only secrets accidentally prefixed with VITE_', () => {
  assert.deepEqual(findExposedViteSecrets({ ANAKIN_API_KEY: 'ok', VITE_APP_TITLE: 'Atlas' }), [])
  const exposed = findExposedViteSecrets({
    VITE_ANAKIN_API_KEY: 'bad',
    VITE_PROTECTED_PLANET_TOKEN: 'bad',
    VITE_PRIVATE_SESSION_SECRET: 'bad',
    VITE_PUBLIC_MAP_STYLE: 'ok',
  })
  assert.deepEqual(exposed.sort(), [
    'VITE_ANAKIN_API_KEY',
    'VITE_PRIVATE_SESSION_SECRET',
    'VITE_PROTECTED_PLANET_TOKEN',
  ])
})

test('authorizePrivateRequest fails closed when unconfigured or unauthenticated, and supports bearer token and signed cookies', async () => {
  const unconfigured = await authorizePrivateRequest(makeReq(), { env: {}, allowLocalDev: false })
  assert.equal(unconfigured.ok, false)
  assert.equal(unconfigured.status, 503)

  // Local dev bypass works only for direct loopback requests without forwarding headers or strict mode.
  const localOk = await authorizePrivateRequest(
    makeReq({ remoteAddress: '127.0.0.1', headers: { host: 'localhost:5173' } }),
    { env: {}, allowLocalDev: true },
  )
  assert.equal(localOk.ok, true)
  assert.equal(localOk.mode, 'local-dev')

  const forwardedBlocked = await authorizePrivateRequest(
    makeReq({
      remoteAddress: '127.0.0.1',
      headers: { host: 'localhost:5173', 'x-forwarded-for': '203.0.113.5' },
    }),
    { env: {}, allowLocalDev: true },
  )
  assert.equal(forwardedBlocked.ok, false)
  assert.equal(forwardedBlocked.status, 503)

  const strictBlocked = await authorizePrivateRequest(
    makeReq({ remoteAddress: '127.0.0.1', headers: { host: 'localhost:5173' } }),
    { env: { PUBLIC_BOUNDARY_STRICT: '1' }, allowLocalDev: true },
  )
  assert.equal(strictBlocked.ok, false)
  assert.equal(strictBlocked.status, 503)

  const vercelBlocked = await authorizePrivateRequest(
    makeReq({ remoteAddress: '127.0.0.1', headers: { host: 'localhost:5173' } }),
    { env: { VERCEL: '1' }, allowLocalDev: true },
  )
  assert.equal(vercelBlocked.ok, false)
  assert.equal(vercelBlocked.status, 503)

  // Configured token auth.
  const env = { PRIVATE_API_TOKEN: 'top-secret-token', PRIVATE_SESSION_SECRET: 'cookie-signing-secret' }
  const missingCreds = await authorizePrivateRequest(makeReq(), { env, allowLocalDev: true })
  assert.equal(missingCreds.ok, false)
  assert.equal(missingCreds.status, 401)

  const badToken = await authorizePrivateRequest(
    makeReq({ headers: { authorization: 'Bearer wrong-token' } }),
    { env, allowLocalDev: false },
  )
  assert.equal(badToken.ok, false)
  assert.equal(badToken.status, 401)

  const bearerOk = await authorizePrivateRequest(
    makeReq({ headers: { authorization: 'Bearer top-secret-token' } }),
    { env, allowLocalDev: false },
  )
  assert.equal(bearerOk.ok, true)
  assert.equal(bearerOk.mode, 'token')

  const headerTokenOk = await authorizePrivateRequest(
    makeReq({ headers: { 'x-private-access-token': 'top-secret-token' } }),
    { env, allowLocalDev: false },
  )
  assert.equal(headerTokenOk.ok, true)

  // Signed session cookie auth.
  const nowSec = Math.floor(Date.now() / 1000)
  const validCookie = createSignedSessionToken({ sub: 'richard', exp: nowSec + 3600 }, env.PRIVATE_SESSION_SECRET)
  assert.deepEqual(verifySignedSessionToken(validCookie, env.PRIVATE_SESSION_SECRET)?.sub, 'richard')

  const cookieOk = await authorizePrivateRequest(
    makeReq({ headers: { cookie: `wtg_session=${encodeURIComponent(validCookie)}` } }),
    { env, allowLocalDev: false },
  )
  assert.equal(cookieOk.ok, true)
  assert.equal(cookieOk.mode, 'session')
  assert.equal(cookieOk.subject, 'richard')

  const expiredCookie = createSignedSessionToken({ sub: 'richard', exp: nowSec - 10 }, env.PRIVATE_SESSION_SECRET)
  const expiredRes = await authorizePrivateRequest(
    makeReq({ headers: { cookie: `wtg_session=${encodeURIComponent(expiredCookie)}` } }),
    { env, allowLocalDev: false },
  )
  assert.equal(expiredRes.ok, false)
  assert.equal(expiredRes.status, 401)

  const tamperedRes = await authorizePrivateRequest(
    makeReq({ headers: { cookie: `wtg_session=${encodeURIComponent(`${validCookie}x`)}` } }),
    { env, allowLocalDev: false },
  )
  assert.equal(tamperedRes.ok, false)
  assert.equal(tamperedRes.status, 401)
})

test('private storage adapters validate keys, isolate filesystem paths, and support Vercel Blob and KV', async () => {
  assert.throws(() => normalizeStorageKey('../secret.json'))
  assert.throws(() => normalizeStorageKey('parks/../../etc/passwd'))
  assert.throws(() => normalizeStorageKey(''))
  assert.equal(normalizeStorageKey('/parks/core.json'), 'parks/core.json')

  const dir = await mkdtemp(join(tmpdir(), 'wtg-store-'))
  try {
    const fsStore = createFsPrivateStore({ baseDir: dir })
    assert.equal(await fsStore.has('parks/core.json'), false)
    await fsStore.putJson('parks/core.json', [{ id: 'p1' }])
    assert.equal(await fsStore.has('parks/core.json'), true)
    assert.deepEqual(await fsStore.getJson('parks/core.json'), [{ id: 'p1' }])
    await fsStore.delete('parks/core.json')
    assert.equal(await fsStore.getJson('parks/core.json'), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }

  // Vercel environment without Blob/KV credentials fails closed with unconfigured store.
  const unconfiguredVercel = createPrivateStoreFromEnv({ VERCEL: '1' })
  assert.equal(unconfiguredVercel.driver, 'unconfigured')
  await assert.rejects(() => unconfiguredVercel.getJson('parks/core.json'), /Private storage is not configured/)

  // Vercel Blob adapter uses private access header and Authorization bearer token.
  const blobCalls = []
  const blobData = new Map()
  const blobStore = createVercelBlobPrivateStore({
    token: 'blob-secret',
    fetchImpl: async (url, init) => {
      blobCalls.push({ url, init })
      if (init.method === 'PUT') {
        const parsed = new URL(url)
        const pathname = parsed.searchParams.get('pathname')
        assert.equal(parsed.origin + parsed.pathname.replace(/\/$/, ''), 'https://vercel.com/api/blob')
        assert.equal(init.headers['x-api-version'], '13')
        assert.equal(init.headers['x-vercel-blob-access'], 'private')
        assert.equal(init.headers['x-allow-overwrite'], '1')
        blobData.set(pathname, init.body)
        return new Response(JSON.stringify({ url: `https://blob.internal/${pathname}` }), { status: 200 })
      }
      if (init.method === 'GET' && url.includes('prefix=')) {
        const prefix = new URL(url).searchParams.get('prefix') || ''
        const blobs = [...blobData.keys()]
          .filter((pathname) => pathname.startsWith(prefix))
          .map((pathname) => ({ pathname, url: `https://blob.internal/${pathname}` }))
        return new Response(JSON.stringify({ blobs, hasMore: false }), { status: 200 })
      }
      if (init.method === 'GET' && url.startsWith('https://blob.internal/')) {
        const parsed = new URL(url)
        const pathname = parsed.pathname.replace(/^\/+/, '')
        assert.equal(parsed.searchParams.get('cache'), '0')
        return new Response(blobData.get(pathname), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    },
  })
  await blobStore.putJson('michelin/600.json', { siteId: '600' })
  assert.deepEqual(await blobStore.getJson('michelin/600.json'), { siteId: '600' })
  assert.ok(blobCalls.every((call) => call.init.headers.Authorization === 'Bearer blob-secret'))
  assert.deepEqual(await blobStore.list('michelin/'), ['michelin/600.json'])

  // Vercel KV adapter uses REST API commands.
  const kvMap = new Map()
  const kvStore = createVercelKvPrivateStore({
    url: 'https://kv.example.test',
    token: 'kv-secret',
    fetchImpl: async (_url, init) => {
      assert.equal(init.headers.Authorization, 'Bearer kv-secret')
      const args = JSON.parse(init.body)
      const [cmd, key, val] = args
      if (cmd === 'SET') {
        kvMap.set(key, val)
        return new Response(JSON.stringify({ result: 'OK' }), { status: 200 })
      }
      if (cmd === 'GET') {
        return new Response(JSON.stringify({ result: kvMap.get(key) ?? null }), { status: 200 })
      }
      if (cmd === 'EXISTS') {
        return new Response(JSON.stringify({ result: kvMap.has(key) ? 1 : 0 }), { status: 200 })
      }
      if (cmd === 'SCAN') {
        const matchIndex = args.indexOf('MATCH')
        const pattern = matchIndex >= 0 ? String(args[matchIndex + 1] || '*') : '*'
        const prefix = pattern.replaceAll('*', '')
        const keys = [...kvMap.keys()].filter((item) => item.startsWith(prefix) || prefix === '')
        return new Response(JSON.stringify({ result: ['0', keys] }), { status: 200 })
      }
      return new Response(JSON.stringify({ result: 1 }), { status: 200 })
    },
  })
  await kvStore.putJson('parks/report.json', { parkCount: 12 })
  assert.equal(await kvStore.has('parks/report.json'), true)
  assert.deepEqual(await kvStore.getJson('parks/report.json'), { parkCount: 12 })
  assert.deepEqual(await kvStore.list('parks/'), ['parks/report.json'])

  const memoryStore = createMemoryPrivateStore({
    'shares/aaa.json': { ownerId: 'u1' },
    'users/u1/trips.json': { trips: [] },
  })
  assert.deepEqual(await memoryStore.list('shares/'), ['shares/aaa.json'])

  const listDir = await mkdtemp(join(tmpdir(), 'wtg-store-list-'))
  try {
    const fsStore = createFsPrivateStore({ baseDir: listDir })
    await fsStore.putJson('shares/bbb.json', { ownerId: 'u1' })
    await fsStore.putJson('users/u1/trips.json', { trips: [] })
    assert.deepEqual(await fsStore.list('shares/'), ['shares/bbb.json'])
  } finally {
    await rm(listDir, { recursive: true, force: true })
  }

  await assert.rejects(() => unconfiguredVercel.list('shares/'), /Private storage is not configured/)
})

test('blob and KV prefix lists follow pagination until the prefix is exhausted', async () => {
  const blobPages = []
  const blobStore = createVercelBlobPrivateStore({
    token: 'blob-secret',
    fetchImpl: async (url) => {
      const parsed = new URL(url)
      blobPages.push(parsed.searchParams.get('cursor') || '')
      if (!parsed.searchParams.get('cursor')) {
        return new Response(
          JSON.stringify({
            blobs: [{ pathname: 'wtg-private/shares/page-one.json', url: 'https://blob.internal/one' }],
            hasMore: true,
            cursor: 'page-2',
          }),
          { status: 200 },
        )
      }
      return new Response(
        JSON.stringify({
          blobs: [{ pathname: 'wtg-private/shares/page-two.json', url: 'https://blob.internal/two' }],
          hasMore: false,
        }),
        { status: 200 },
      )
    },
  })
  assert.deepEqual(await blobStore.list('shares/'), ['shares/page-one.json', 'shares/page-two.json'])
  assert.deepEqual(blobPages, ['', 'page-2'])

  const kvCursors = []
  const kvStore = createVercelKvPrivateStore({
    url: 'https://kv.example.test',
    token: 'kv-secret',
    fetchImpl: async (_url, init) => {
      const [cmd, cursor] = JSON.parse(init.body)
      assert.equal(cmd, 'SCAN')
      kvCursors.push(String(cursor))
      if (String(cursor) === '0') {
        return new Response(JSON.stringify({ result: ['17', ['wtg:private:shares/page-one.json']] }), { status: 200 })
      }
      return new Response(JSON.stringify({ result: ['0', ['wtg:private:shares/page-two.json']] }), { status: 200 })
    },
  })
  assert.deepEqual(await kvStore.list('shares/'), ['shares/page-one.json', 'shares/page-two.json'])
  assert.deepEqual(kvCursors, ['0', '17'])
})

test('parks API handler and Vercel endpoint serve park data without sign-in, keep private headers, validation, and secret redaction', async () => {
  const store = createMemoryPrivateStore({
    'parks/core.json': [{ id: '101', name: 'Vanoise', countries: ['France'] }],
    'parks/polygons.geojson': { type: 'FeatureCollection', features: [] },
    'parks/points.geojson': { type: 'FeatureCollection', features: [] },
    'parks/report.json': { releaseTitle: 'Dec 2026', month: 'December', year: 2026, parkCount: 1 },
  })
  const env = { PRIVATE_API_TOKEN: 'parks-token', EUROPEANA_API_KEY: 'eu-secret-key-999' }
  const handler = createParksHandler({
    env,
    store,
    allowLocalDev: false,
    loadParkImageImpl: async ({ apiKey }) => {
      throw new Error(`Upstream failed with ${apiKey}`)
    },
  })

  // Signed-out visitors can load park records. Responses stay no-store/noindex.
  const unauthRes = makeRes()
  await handler(makeReq({ url: '/api/parks/dataset' }), unauthRes)
  assert.equal(unauthRes.statusCode, 200)
  assert.equal(unauthRes.json().missing, false)
  assert.equal(unauthRes.json().parks.length, 1)
  assert.equal(unauthRes.getHeader('cache-control'), 'private, no-store, max-age=0')
  assert.equal(unauthRes.getHeader('x-robots-tag'), 'noindex, nofollow')

  // Method check.
  const postRes = makeRes()
  await handler(makeReq({ method: 'POST', url: '/api/parks/dataset' }), postRes)
  assert.equal(postRes.statusCode, 405)

  // Authorized request returns private park dataset.
  const okRes = makeRes()
  await handler(
    makeReq({ url: '/api/parks/dataset', headers: { authorization: 'Bearer parks-token' } }),
    okRes,
  )
  assert.equal(okRes.statusCode, 200)
  assert.equal(okRes.json().missing, false)
  assert.equal(okRes.json().parks.length, 1)

  // Invalid park ID rejected.
  const badIdRes = makeRes()
  await handler(makeReq({ url: '/api/parks/europeana?id=../etc' }), badIdRes)
  assert.equal(badIdRes.statusCode, 400)

  // Error message redacts server-side secret key.
  const errRes = makeRes()
  await handler(makeReq({ url: '/api/parks/europeana?id=101' }), errRes)
  assert.equal(errRes.statusCode, 502)
  assert.ok(!errRes.text().includes('eu-secret-key-999'))
  assert.ok(errRes.text().includes('[REDACTED]'))

  // Hosted park routes still fail closed when private storage is missing.
  const vercelEndpoint = createVercelParksEndpoint({ env: { VERCEL: '1' } })
  const vercelRes = makeRes()
  await vercelEndpoint(makeReq({ url: '/dataset', query: { route: 'dataset' } }), vercelRes)
  assert.equal(vercelRes.statusCode, 503)
  assert.equal(vercelRes.getHeader('cache-control'), 'private, no-store, max-age=0')

  const vercelPublic = createVercelParksEndpoint({ env: { VERCEL: '1' }, store })
  const vercelPublicRes = makeRes()
  await vercelPublic(makeReq({ url: '/dataset', query: { route: 'dataset' } }), vercelPublicRes)
  assert.equal(vercelPublicRes.statusCode, 200)
  assert.equal(vercelPublicRes.json().parks[0].id, '101')
})

test('michelin API handler and Vercel endpoint allow public live lookups, validate IDs, and redact secrets', async () => {
  const store = createMemoryPrivateStore({
    'michelin/600.json': { siteId: '600', restaurants: [], hotels: [], tourism: [], lookupVersion: 2 },
    'michelin/83.json': { siteId: '83', restaurants: [], hotels: [], tourism: [] },
  })
  const env = { ANAKIN_API_KEY: 'anakin-secret-888' }
  const handler = createMichelinHandler({
    env,
    store,
    readSites: async () => [{ id: '600', name: 'Paris', representative: { lat: 48.85, lon: 2.35 } }],
    loadNearbyMichelinImpl: async ({ apiKey }) => {
      throw new Error(`Anakin error using ${apiKey}`)
    },
    geocodeVenueImpl: async () => null,
  })

  // Public cached lookup returns Guide listings without sign-in.
  const unauthRes = makeRes()
  await handler(makeReq({ url: '/api/michelin/cached?ids=600' }), unauthRes)
  assert.equal(unauthRes.statusCode, 200)
  assert.equal(unauthRes.getHeader('cache-control'), 'private, no-store, max-age=0')
  assert.deepEqual(unauthRes.json().map((item) => item.siteId), ['600'])

  // Cached lookup still returns stored Guide listings for extra unknown IDs.
  const cachedRes = makeRes()
  await handler(makeReq({ url: '/api/michelin/cached?ids=600,999' }), cachedRes)
  assert.equal(cachedRes.statusCode, 200)
  assert.deepEqual(cachedRes.json().map((item) => item.siteId), ['600'])

  // Older caches without tourism are treated as incomplete so the live lookup can refresh them.
  const staleRes = makeRes()
  await handler(makeReq({ url: '/api/michelin/cached?ids=83' }), staleRes)
  assert.equal(staleRes.statusCode, 200)
  assert.deepEqual(staleRes.json(), [])

  // Non-numeric ID rejected.
  const badRes = makeRes()
  await handler(makeReq({ url: '/api/michelin/cached?ids=600,../secret' }), badRes)
  assert.equal(badRes.statusCode, 400)

  // Error redacts ANAKIN_API_KEY.
  const errRes = makeRes()
  await handler(makeReq({ url: '/api/michelin/nearby?id=600' }), errRes)
  assert.equal(errRes.statusCode, 502)
  assert.ok(!errRes.text().includes('anakin-secret-888'))
  assert.ok(errRes.text().includes('[REDACTED]'))

  // Vercel dynamic endpoint serves cached public lookups when storage is configured.
  const vercelEndpoint = createVercelMichelinEndpoint({ env: { VERCEL: '1' }, store })
  const vercelRes = makeRes()
  await vercelEndpoint(makeReq({ url: '/cached?ids=600', query: { route: 'cached' } }), vercelRes)
  assert.equal(vercelRes.statusCode, 200)
  assert.deepEqual(vercelRes.json().map((item) => item.siteId), ['600'])

  // Hosted Guide lookups still fail closed when private storage is missing.
  const unconfigured = createVercelMichelinEndpoint({ env: { VERCEL: '1' } })
  const unconfiguredRes = makeRes()
  await unconfigured(makeReq({ url: '/cached?ids=600', query: { route: 'cached' } }), unconfiguredRes)
  assert.equal(unconfiguredRes.statusCode, 503)
})

test('Wikimedia Commons license filter permits open licenses and rejects NC, ND, and unlicensed items', () => {
  assert.equal(isPermittedCommonsLicense('Public domain'), true)
  assert.equal(isPermittedCommonsLicense('CC0'), true)
  assert.equal(isPermittedCommonsLicense('CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0'), true)
  assert.equal(isPermittedCommonsLicense('CC BY-SA 3.0 de'), true)
  assert.equal(isPermittedCommonsLicense('FAL', 'http://artlibre.org/licence/lal/en'), true)
  assert.equal(isPermittedCommonsLicense('GFDL 1.2'), true)
  assert.equal(isPermittedCommonsLicense('Attribution'), true)

  assert.equal(isPermittedCommonsLicense('CC BY-NC 4.0'), false)
  assert.equal(isPermittedCommonsLicense('CC BY-ND 3.0'), false)
  assert.equal(isPermittedCommonsLicense('CC BY-NC-SA 4.0'), false)
  assert.equal(isPermittedCommonsLicense('All rights reserved'), false)
  assert.equal(isPermittedCommonsLicense('See Commons file page'), false)
  assert.equal(isPermittedCommonsLicense(''), false)
})

test('public/ assets, gitignore, park ingest, and frontend loaders maintain the public/private boundary', async () => {
  const restrictedInPublic = await findRestrictedPublicPaths(join(root, 'public'))
  assert.deepEqual(restrictedInPublic, [])

  // Every Wikimedia Commons image currently in public/data/sites.enrichment.json passes the license filter.
  const enrichment = JSON.parse(await readFile(join(root, 'public', 'data', 'sites.enrichment.json'), 'utf8'))
  const disallowedImages = enrichment
    .filter((item) => item.image?.value && !isPermittedCommonsLicense(item.image.value.license, item.image.value.licenseUrl))
    .map((item) => ({ id: item.id, license: item.image.value.license }))
  assert.deepEqual(disallowedImages, [])

  // .gitignore must exclude local env files, raw caches, and private data.
  const gitignore = await readFile(join(root, '.gitignore'), 'utf8')
  assert.match(gitignore, /^\.env$/m)
  assert.match(gitignore, /^data\/raw$/m)
  assert.match(gitignore, /^data\/private$/m)

  // Park ingest script must not target public/data.
  const ingestParks = await readFile(join(root, 'scripts', 'ingest-parks.mjs'), 'utf8')
  assert.ok(!ingestParks.includes("'public'"))
  assert.ok(!ingestParks.includes('"public"'))

  // Frontend park loader must fetch via /api/parks/dataset, not static /data/parks.* files.
  const loadParks = await readFile(join(root, 'src', 'data', 'loadParks.ts'), 'utf8')
  assert.ok(!loadParks.includes('/data/parks.'))
  assert.ok(loadParks.includes('/api/parks/dataset'))

  const loadRoads = await readFile(join(root, 'src', 'data', 'loadRoads.ts'), 'utf8')
  assert.ok(!loadRoads.includes('/data/roads.'))
  assert.ok(loadRoads.includes('/api/roads/dataset'))
  assert.ok(loadRoads.includes('/api/roads/navigation'))

  const ingestGravel = await readFile(join(root, 'scripts', 'ingest-gravel.mjs'), 'utf8')
  assert.ok(!ingestGravel.includes("'public'"))
  assert.ok(!ingestGravel.includes('"public"'))

  const loadGravel = await readFile(join(root, 'src', 'data', 'loadGravel.ts'), 'utf8')
  assert.ok(!loadGravel.includes('/data/gravel.'))
  assert.ok(loadGravel.includes('/api/gravel/dataset'))
  assert.ok(loadGravel.includes("credentials: 'same-origin'"))
})

test('built dist/ assets contain no restricted park/MICHELIN caches and no server-side secret references', async () => {
  const distDir = join(root, 'dist')
  let distEntries
  try {
    distEntries = await readdir(distDir)
  } catch (error) {
    if (error && error.code === 'ENOENT') return
    throw error
  }
  assert.ok(distEntries.length > 0)

  const restrictedInDist = await findRestrictedPublicPaths(distDir)
  assert.deepEqual(restrictedInDist, [])

  const assetsDir = join(distDir, 'assets')
  const assetFiles = await readdir(assetsDir)
  for (const file of assetFiles) {
    if (!file.endsWith('.js')) continue
    const bundle = await readFile(join(assetsDir, file), 'utf8')
    for (const secretName of SERVER_ONLY_ENV_KEYS) {
      assert.ok(!bundle.includes(secretName), `Built bundle ${file} must not reference ${secretName}`)
    }
  }
})
