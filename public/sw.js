/* Wright Travel Guide — Cold-Start Offline App Shell Service Worker
 *
 * Strict access separation:
 * - NEVER caches `/api/*` private endpoints (`/api/parks/*`, `/api/roads/*`,
 *   `/api/gravel/*`, `/api/michelin/*`, `/api/auth/*`, `/api/trips/*`,
 *   `/api/routes/*`) in shared CacheStorage.
 * - NEVER caches online-only proprietary satellite tiles or unpermitted third-party feeds.
 * - Precaches the app shell (HTML, JS/CSS bundles, self-hosted DM Sans & Fraunces fonts,
 *   icons, manifest, and rights-cleared public `/data/*` assets) for airplane-mode cold start.
 *
 * Cache reads and writes must never discard a good network response. A failed or
 * stalled Cache Storage operation falls through to the network, and writes run
 * in the background.
 */

const SHELL_CACHE = 'wtg-shell-v2'
const PUBLIC_ASSETS_CACHE = 'wtg-public-assets-v2'
const ACTIVE_CACHES = new Set([SHELL_CACHE, PUBLIC_ASSETS_CACHE])
const PUBLIC_ASSET_CACHE_LIMIT = 1500
const CACHE_READ_TIMEOUT_MS = 800
const CACHE_READ_BYPASS_MS = 30000
const MAX_PENDING_CACHE_WRITES = 12

const CORE_PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/atlas.svg',
  '/icon-192.png',
  '/icon-512.png',
]

const FORBIDDEN_HOST_PATTERNS = [
  /(^|\.)arcgisonline\.com$/i,
  /(^|\.)arcgis\.com$/i,
  /(^|\.)maptiler\.com$/i,
  /(^|\.)virtualearth\.net$/i,
  /(^|\.)protectedplanet\.net$/i,
  /(^|\.)anakin\.io$/i,
  /guide\.michelin\.com$/i,
]

const ALLOWED_CROSS_ORIGIN_HOSTS = [
  'tiles.openfreemap.org',
  'tiles.maps.eox.at',
  'tiles.mapterhorn.com',
  'upload.wikimedia.org',
  'thumb.wikimedia.org',
]

let pendingCacheWrites = 0
let cacheReadsPausedUntil = 0

function cacheReadsPaused() {
  return Date.now() < cacheReadsPausedUntil
}

function pauseCacheReads() {
  cacheReadsPausedUntil = Date.now() + CACHE_READ_BYPASS_MS
}

function isCacheTimeout(error) {
  return Boolean(error && error.message === 'cache timeout')
}

function isPrivateOrForbiddenUrl(url, origin) {
  if (!url) return true
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true

  // Strict public/private boundary: never cache any `/api/*` route in shared CacheStorage.
  if (url.origin === origin) {
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return true
    if (url.pathname.startsWith('/data/private') || url.pathname.startsWith('/data/raw')) return true
    if (/parks(\.[^/]+)?\.(json|geojson)$/i.test(url.pathname) && !url.pathname.includes('open-national-parks')) {
      return true
    }
    if (/roads(\.[^/]+)?\.(json|geojson)$/i.test(url.pathname) || /roads-report\.json$/i.test(url.pathname) || /\/roads\//i.test(url.pathname)) {
      return true
    }
    if (/gravel(\.[^/]+)?\.(json|geojson)$/i.test(url.pathname) || /gravel-report\.json$/i.test(url.pathname) || /\/gravel\//i.test(url.pathname) || /(^|\/)img\.js$/i.test(url.pathname) || /\.gpx$/i.test(url.pathname) || /\.zip$/i.test(url.pathname)) {
      return true
    }
    if (/michelin|wdpa|wdpca|protected[-_]?planet/i.test(url.pathname)) return true
    return false
  }

  // Never cache UNESCO WHC site photos (mixed/unlicensed rights)
  if (url.hostname === 'whc.unesco.org' && url.pathname.startsWith('/uploads/sites/')) {
    return true
  }

  // Never cache proprietary online-only imagery or restricted APIs
  if (FORBIDDEN_HOST_PATTERNS.some((pattern) => pattern.test(url.hostname))) {
    return true
  }

  return false
}

function isAllowedCrossOriginCache(url) {
  return ALLOWED_CROSS_ORIGIN_HOSTS.some((host) => url.hostname === host)
}

function hasPrivateRequestHeaders(request) {
  try {
    return Boolean(
      request.headers.get('authorization') || request.headers.get('x-private-access-token'),
    )
  } catch {
    return false
  }
}

function isCacheableResponse(response) {
  if (!response || !response.ok || response.type === 'opaque') return false
  const cc = (response.headers.get('cache-control') || '').toLowerCase()
  if (cc.includes('no-store') || cc.includes('private')) return false
  return true
}

function withTimeout(promise, ms) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('cache timeout')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

async function openCache(name) {
  if (cacheReadsPaused()) return null
  try {
    return await withTimeout(caches.open(name), CACHE_READ_TIMEOUT_MS)
  } catch (error) {
    if (isCacheTimeout(error)) pauseCacheReads()
    return null
  }
}

async function matchCache(cache, request, options) {
  if (!cache || cacheReadsPaused()) return null
  try {
    return (await withTimeout(cache.match(request, options), CACHE_READ_TIMEOUT_MS)) || null
  } catch (error) {
    if (isCacheTimeout(error)) pauseCacheReads()
    return null
  }
}

async function trimPublicAssetCache(cache) {
  const keys = await cache.keys()
  const extra = keys.length - PUBLIC_ASSET_CACHE_LIMIT
  if (extra <= 0) return
  await Promise.all(keys.slice(0, extra).map((request) => cache.delete(request)))
}

function scheduleCacheWrite(event, cacheName, request, response, trimPublic) {
  if (!response || pendingCacheWrites >= MAX_PENDING_CACHE_WRITES) return
  pendingCacheWrites += 1
  const copy = response.clone()
  const write = (async () => {
    const cache = await openCache(cacheName)
    if (!cache) return
    await cache.put(request, copy)
    if (trimPublic) await trimPublicAssetCache(cache)
  })()
    .catch(() => {
      // A rejected or timed-out write must not affect the response already returned.
    })
    .finally(() => {
      pendingCacheWrites -= 1
    })
  event.waitUntil(write)
}

async function precacheShell() {
  const cache = await openCache(SHELL_CACHE)
  if (!cache) return
  const urls = new Set(CORE_PRECACHE_URLS)

  try {
    const manifestRes = await fetch('/offline-shell-manifest.json', { cache: 'no-store' })
    if (manifestRes.ok) {
      const manifest = await manifestRes.json()
      for (const entry of [...(manifest.shell || []), ...(manifest.publicData || [])]) {
        if (typeof entry === 'string' && entry.startsWith('/')) {
          const parsed = new URL(entry, self.location.origin)
          if (!isPrivateOrForbiddenUrl(parsed, self.location.origin)) {
            urls.add(entry)
          }
        }
      }
    }
  } catch {
    // Dev server or offline install without manifest: core URLs still precache cleanly.
  }

  await Promise.allSettled(
    [...urls].map(async (entry) => {
      try {
        const res = await fetch(entry, { cache: 'reload' })
        if (isCacheableResponse(res)) {
          await cache.put(entry, res)
        }
      } catch {
        // Individual optional asset failure should not block SW installation.
      }
    }),
  )
}

async function migrateCache(fromName, toName) {
  const source = await openCache(fromName)
  const target = await openCache(toName)
  if (!source || !target) return
  let requests = []
  try {
    requests = await withTimeout(source.keys(), CACHE_READ_TIMEOUT_MS)
  } catch {
    return
  }
  for (const request of requests) {
    const cached = await matchCache(source, request)
    if (!isCacheableResponse(cached) && !(cached && cached.ok)) continue
    if (!cached || !cached.ok || cached.type === 'opaque') continue
    try {
      await target.put(request, cached)
    } catch {
      // Keep activation moving if one migrated entry cannot be written.
    }
  }
}

async function dropOpaqueEntries(cacheName) {
  const cache = await openCache(cacheName)
  if (!cache) return
  let requests = []
  try {
    requests = await cache.keys()
  } catch {
    return
  }
  for (const request of requests) {
    const cached = await matchCache(cache, request)
    if (cached && cached.type === 'opaque') {
      try {
        await cache.delete(request)
      } catch {
        // Ignore a failed cleanup of an opaque entry.
      }
    }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheShell().then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      let keys = []
      try {
        keys = await caches.keys()
      } catch {
        keys = []
      }
      const retired = new Set()
      if (keys.includes('wtg-shell-v1') && (await openCache('wtg-shell-v1'))) {
        await migrateCache('wtg-shell-v1', SHELL_CACHE)
        retired.add('wtg-shell-v1')
      }
      if (keys.includes('wtg-public-assets-v1') && (await openCache('wtg-public-assets-v1'))) {
        await migrateCache('wtg-public-assets-v1', PUBLIC_ASSETS_CACHE)
        retired.add('wtg-public-assets-v1')
      }
      await dropOpaqueEntries(PUBLIC_ASSETS_CACHE)
      await Promise.all(
        keys
          .filter((key) => !ACTIVE_CACHES.has(key) && (retired.has(key) || !key.startsWith('wtg-')))
          .map((key) => caches.delete(key).catch(() => {})),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('message', (event) => {
  const data = event.data
  if (!data || typeof data !== 'object') return
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  if (hasPrivateRequestHeaders(request)) return

  let url
  try {
    url = new URL(request.url)
  } catch {
    return
  }

  // Strict boundary: bypass Service Worker CacheStorage completely for `/api/*` and restricted URLs.
  if (isPrivateOrForbiddenUrl(url, self.location.origin)) {
    return
  }

  // Cold-start offline navigation: network-first with cached app shell fallback.
  if (request.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request)
          if (isCacheableResponse(response)) {
            scheduleCacheWrite(event, SHELL_CACHE, '/index.html', response, false)
          }
          return response
        } catch {
          const cache = await openCache(SHELL_CACHE)
          const cached =
            (await matchCache(cache, '/index.html', { ignoreVary: true })) ||
            (await matchCache(cache, '/', { ignoreVary: true }))
          if (cached) return cached
          return new Response(
            '<!doctype html><title>Offline</title><p>Wright Travel Guide is offline. Reconnect once to cache the app shell.</p>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
          )
        }
      })(),
    )
    return
  }

  // Same-origin public app shell & cleared public `/data/*` assets.
  if (url.origin === self.location.origin) {
    const isHashedAsset = url.pathname.startsWith('/assets/')
    if (isHashedAsset) {
      event.respondWith(
        (async () => {
          const cache = await openCache(SHELL_CACHE)
          const hit =
            (await matchCache(cache, request, { ignoreVary: true })) ||
            (await matchCache(cache, url.pathname, { ignoreVary: true }))
          if (hit) return hit
          const res = await fetch(request)
          if (isCacheableResponse(res)) {
            scheduleCacheWrite(event, SHELL_CACHE, url.pathname, res, false)
          }
          return res
        })(),
      )
      return
    }

    // Network-first with cache fallback for `/data/*`, icons, manifest
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(request)
          if (isCacheableResponse(res)) {
            scheduleCacheWrite(event, SHELL_CACHE, url.pathname, res, false)
          }
          return res
        } catch {
          const cache = await openCache(SHELL_CACHE)
          const hit =
            (await matchCache(cache, request, { ignoreVary: true })) ||
            (await matchCache(cache, url.pathname, { ignoreVary: true }))
          if (hit) return hit
          throw new Error('Offline and asset not cached')
        }
      })(),
    )
    return
  }

  // Cleared public cross-origin map tiles and Wikimedia Commons thumbnails.
  // Only readable CORS responses are cached. Opaque responses are returned and not stored.
  if (isAllowedCrossOriginCache(url)) {
    event.respondWith(
      (async () => {
        const cache = await openCache(PUBLIC_ASSETS_CACHE)
        const hit = await matchCache(cache, request, { ignoreVary: true })
        if (hit && hit.ok) return hit
        try {
          const res = await fetch(request)
          if (isCacheableResponse(res)) {
            scheduleCacheWrite(event, PUBLIC_ASSETS_CACHE, request, res, true)
          }
          return res
        } catch (error) {
          const cached = await matchCache(cache, request, { ignoreVary: true })
          if (cached && cached.ok) return cached
          throw error
        }
      })(),
    )
  }
})
