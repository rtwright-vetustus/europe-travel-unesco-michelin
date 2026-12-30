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
 * stalled Cache Storage read falls through to the network, and writes run in a
 * bounded background queue.
 */

const SHELL_CACHE = 'wtg-shell-v1'
const PUBLIC_ASSETS_CACHE = 'wtg-public-assets-v1'
const ACTIVE_CACHES = new Set([SHELL_CACHE, PUBLIC_ASSETS_CACHE])

const CACHE_TIMEOUT = 'cache timeout'
const CACHE_READ_TIMEOUT_MS = 800
const CACHE_READ_BYPASS_MS = 30000
const CACHE_FALLBACK_TIMEOUT_MS = 10000
const CACHE_WRITE_TIMEOUT_MS = 10000
const CACHE_WRITE_PAUSE_MS = 30000
const INSTALL_TIMEOUT_MS = 60000
const ACTIVATE_TIMEOUT_MS = 3000
const MAX_ACTIVE_CACHE_WRITES = 8
const MAX_QUEUED_CACHE_WRITES = 400
const PUBLIC_ASSET_CACHE_LIMIT = 1500
const PUBLIC_ASSET_TRIM_TARGET = 1300
const TRIM_EVERY_WRITES = 100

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
const PHOTO_HOSTS = ['upload.wikimedia.org', 'thumb.wikimedia.org']

let cacheReadsPausedUntil = 0
let cacheWritesPausedUntil = 0
const writeQueue = []
const pendingWriteKeys = new Set()
let activeWrites = 0
// Trim on the first write of each worker run, then once per batch.
let writesSinceTrim = TRIM_EVERY_WRITES - 1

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
  if (!response || !response.ok) return false
  const cc = (response.headers.get('cache-control') || '').toLowerCase()
  if (cc.includes('no-store') || cc.includes('private')) return false
  return true
}

function withTimeout(promise, ms) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(CACHE_TIMEOUT)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function isCacheTimeout(error) {
  return Boolean(error && error.message === CACHE_TIMEOUT)
}

async function findInCache(name, keys) {
  const cache = await caches.open(name)
  for (const key of keys) {
    const hit = await cache.match(key, { ignoreVary: true })
    if (hit) return hit
  }
  return null
}

// Cache-first lookup. `checked` is false when the cache could not be read.
async function readCacheFirst(name, keys) {
  if (Date.now() < cacheReadsPausedUntil) return { hit: null, checked: false }
  try {
    return { hit: await withTimeout(findInCache(name, keys), CACHE_READ_TIMEOUT_MS), checked: true }
  } catch (error) {
    if (isCacheTimeout(error)) cacheReadsPausedUntil = Date.now() + CACHE_READ_BYPASS_MS
    return { hit: null, checked: false }
  }
}

// Fallback after a network failure. The cache is the only source left, so the
// read bypass does not apply and a slow read gets more time.
async function readCacheFallback(name, keys) {
  try {
    return await withTimeout(findInCache(name, keys), CACHE_FALLBACK_TIMEOUT_MS)
  } catch {
    return null
  }
}

function isEvictableAsset(requestUrl) {
  const url = new URL(requestUrl)
  if (PHOTO_HOSTS.includes(url.hostname)) return true
  // Only map tiles are evicted. The style, tile index, sprites, and fonts stay.
  return /\/\d+\/\d+\/\d+(@\dx)?\.[a-z0-9]+$/i.test(url.pathname)
}

async function trimPublicAssetCache(cache) {
  const keys = await cache.keys()
  if (keys.length <= PUBLIC_ASSET_CACHE_LIMIT) return
  const extra = keys.length - PUBLIC_ASSET_TRIM_TARGET
  const evictable = keys.filter((request) => isEvictableAsset(request.url))
  await Promise.all(evictable.slice(0, extra).map((request) => cache.delete(request)))
}

async function writeToCache(job) {
  const cache = await caches.open(job.cacheName)
  await cache.put(job.key, job.response)
  if (job.cacheName !== PUBLIC_ASSETS_CACHE) return
  writesSinceTrim += 1
  if (writesSinceTrim < TRIM_EVERY_WRITES) return
  writesSinceTrim = 0
  await trimPublicAssetCache(cache)
}

function releaseBody(response) {
  try {
    response.body?.cancel().catch(() => {})
  } catch {
    // The body is already in use or closed.
  }
}

function finishWrite(job) {
  pendingWriteKeys.delete(job.id)
  job.done()
}

function dropQueuedWrites() {
  for (const job of writeQueue.splice(0)) {
    releaseBody(job.response)
    finishWrite(job)
  }
}

function runQueuedWrites() {
  while (activeWrites < MAX_ACTIVE_CACHE_WRITES && writeQueue.length > 0) {
    const job = writeQueue.shift()
    activeWrites += 1
    withTimeout(writeToCache(job), CACHE_WRITE_TIMEOUT_MS)
      .catch((error) => {
        // A failed write must not affect the response already returned.
        if (isCacheTimeout(error)) {
          cacheWritesPausedUntil = Date.now() + CACHE_WRITE_PAUSE_MS
          dropQueuedWrites()
        }
      })
      .finally(() => {
        activeWrites -= 1
        finishWrite(job)
        runQueuedWrites()
      })
  }
}

function scheduleCacheWrite(event, cacheName, key, response) {
  if (!isCacheableResponse(response) || Date.now() < cacheWritesPausedUntil) return
  const id = `${cacheName} ${typeof key === 'string' ? key : key.url}`
  if (pendingWriteKeys.has(id)) return
  const isShell = cacheName === SHELL_CACHE
  if (writeQueue.length >= MAX_QUEUED_CACHE_WRITES) {
    // Make room for app shell files by dropping the newest queued tile.
    const last = writeQueue[writeQueue.length - 1]
    if (!isShell || last.cacheName === SHELL_CACHE) return
    writeQueue.pop()
    releaseBody(last.response)
    finishWrite(last)
  }
  let done
  const finished = new Promise((resolve) => {
    done = resolve
  })
  const job = { id, cacheName, key, response: response.clone(), done }
  pendingWriteKeys.add(id)
  if (isShell) writeQueue.unshift(job)
  else writeQueue.push(job)
  event.waitUntil(finished)
  runQueuedWrites()
}

// `<img>` tags send no-cors requests, which return opaque responses. Wikimedia
// allows CORS, so ask for a readable response that can be cached. Wikimedia can
// answer `utm_*` parameters with a redirect that fails CORS, so leave them out.
async function fetchPublicAsset(request, url) {
  if (request.mode === 'no-cors' && PHOTO_HOSTS.includes(url.hostname)) {
    const target = new URL(url.href)
    for (const name of [...target.searchParams.keys()]) {
      if (name.startsWith('utm_')) target.searchParams.delete(name)
    }
    try {
      const res = await fetch(target.href, { mode: 'cors', credentials: 'omit' })
      if (res.ok) return res
    } catch {
      // Fall through to the original request.
    }
  }
  return fetch(request)
}

function usableHit(hit, request) {
  if (!hit) return null
  // Opaque entries saved by an earlier worker are only valid for no-cors requests.
  if (hit.type === 'opaque' && request.mode !== 'no-cors') return null
  return hit
}

async function precacheShell() {
  const cache = await caches.open(SHELL_CACHE)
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

async function deleteOldCaches() {
  const keys = await caches.keys()
  await Promise.all(keys.filter((key) => !ACTIVE_CACHES.has(key)).map((key) => caches.delete(key)))
}

// Install and activate go on even when Cache Storage fails or stalls.
function settleWithin(promise, ms) {
  return withTimeout(promise, ms).catch(() => {})
}

self.addEventListener('install', (event) => {
  event.waitUntil(settleWithin(precacheShell(), INSTALL_TIMEOUT_MS).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    settleWithin(deleteOldCaches(), ACTIVATE_TIMEOUT_MS).then(() => self.clients.claim()),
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
        let response
        try {
          response = await fetch(request)
        } catch {
          const cached = await readCacheFallback(SHELL_CACHE, ['/index.html', '/'])
          if (cached) return cached
          return new Response(
            '<!doctype html><title>Offline</title><p>Wright Travel Guide is offline. Reconnect once to cache the app shell.</p>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
          )
        }
        scheduleCacheWrite(event, SHELL_CACHE, '/index.html', response)
        return response
      })(),
    )
    return
  }

  // Same-origin public app shell & cleared public `/data/*` assets.
  if (url.origin === self.location.origin) {
    const isHashedAsset = url.pathname.startsWith('/assets/')
    if (isHashedAsset) {
      // Cache-first for content-hashed JS/CSS/font bundles
      event.respondWith(
        (async () => {
          const { hit, checked } = await readCacheFirst(SHELL_CACHE, [request, url.pathname])
          if (hit) return hit
          let res
          try {
            res = await fetch(request)
          } catch (error) {
            const cached = checked ? null : await readCacheFallback(SHELL_CACHE, [request, url.pathname])
            if (cached) return cached
            throw error
          }
          scheduleCacheWrite(event, SHELL_CACHE, url.pathname, res)
          return res
        })(),
      )
      return
    }

    // Network-first with cache fallback for `/data/*`, icons, manifest
    event.respondWith(
      (async () => {
        let res
        try {
          res = await fetch(request)
        } catch {
          const hit = await readCacheFallback(SHELL_CACHE, [request, url.pathname])
          if (hit) return hit
          throw new Error('Offline and asset not cached')
        }
        scheduleCacheWrite(event, SHELL_CACHE, url.pathname, res)
        return res
      })(),
    )
    return
  }

  // Cleared public cross-origin map fonts, sprites, open tiles, and Wikimedia Commons thumbnails
  if (isAllowedCrossOriginCache(url)) {
    event.respondWith(
      (async () => {
        const { hit, checked } = await readCacheFirst(PUBLIC_ASSETS_CACHE, [request])
        if (usableHit(hit, request)) return hit
        let res
        try {
          res = await fetchPublicAsset(request, url)
        } catch (error) {
          const cached = checked ? null : await readCacheFallback(PUBLIC_ASSETS_CACHE, [request])
          if (usableHit(cached, request)) return cached
          // Keep abort and network failures as fetch errors. A synthetic 504 makes
          // MapLibre treat cancelled or transient tiles as hard provider outages.
          throw error
        }
        scheduleCacheWrite(event, PUBLIC_ASSETS_CACHE, request, res)
        return res
      })(),
    )
  }
})
