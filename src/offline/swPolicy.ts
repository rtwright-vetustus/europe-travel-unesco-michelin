/**
 * Shared Service Worker cache-boundary policy.
 * Must stay strictly aligned with `public/sw.js` so unit tests verify every rule.
 */

export const SW_SHELL_CACHE = 'wtg-shell-v2'
export const SW_PUBLIC_ASSETS_CACHE = 'wtg-public-assets-v2'

export const PRIVATE_API_PREFIXES = [
  '/api/',
  '/api/parks/',
  '/api/roads/',
  '/api/gravel/',
  '/api/michelin/',
  '/api/auth/',
  '/api/trips/',
  '/api/routes/',
] as const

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

export type SwCacheDecision = {
  cacheable: boolean
  bucket: 'shell' | 'public-assets' | 'bypass'
  reason: string
}

export function isPrivateOrForbiddenSwUrl(rawUrl: string, appOrigin = 'https://guide.example'): boolean {
  let url: URL
  try {
    url = new URL(rawUrl, appOrigin)
  } catch {
    return true
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true

  if (url.origin === appOrigin) {
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return true
    if (url.pathname.startsWith('/data/private') || url.pathname.startsWith('/data/raw')) return true
    if (
      /parks(\.[^/]+)?\.(json|geojson)$/i.test(url.pathname) &&
      !url.pathname.includes('open-national-parks')
    ) {
      return true
    }
    if (
      /roads(\.[^/]+)?\.(json|geojson)$/i.test(url.pathname) ||
      /roads-report\.json$/i.test(url.pathname) ||
      /\/roads\//i.test(url.pathname)
    ) {
      return true
    }
    if (
      /gravel(\.[^/]+)?\.(json|geojson)$/i.test(url.pathname) ||
      /gravel-report\.json$/i.test(url.pathname) ||
      /\/gravel\//i.test(url.pathname) ||
      /(^|\/)img\.js$/i.test(url.pathname) ||
      /\.gpx$/i.test(url.pathname) ||
      /\.zip$/i.test(url.pathname)
    ) {
      return true
    }
    if (/michelin|wdpa|wdpca|protected[-_]?planet/i.test(url.pathname)) return true
    return false
  }

  if (url.hostname === 'whc.unesco.org' && url.pathname.startsWith('/uploads/sites/')) {
    return true
  }

  if (FORBIDDEN_HOST_PATTERNS.some((pattern) => pattern.test(url.hostname))) {
    return true
  }

  return false
}

export function evaluateSwCachePolicy(input: {
  url: string
  method?: string
  appOrigin?: string
  headers?: Record<string, string | undefined>
  responseCacheControl?: string
  customOnlineOnlySatelliteUrl?: string
}): SwCacheDecision {
  const method = (input.method || 'GET').toUpperCase()
  if (method !== 'GET') {
    return { cacheable: false, bucket: 'bypass', reason: 'Non-GET requests are never cached.' }
  }

  const headers = input.headers || {}
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase()
    if ((lower === 'authorization' || lower === 'x-private-access-token') && value) {
      return {
        cacheable: false,
        bucket: 'bypass',
        reason: 'Authenticated private requests must never enter shared CacheStorage.',
      }
    }
  }

  const cc = (input.responseCacheControl || '').toLowerCase()
  if (cc.includes('no-store') || cc.includes('private')) {
    return {
      cacheable: false,
      bucket: 'bypass',
      reason: 'Responses with Cache-Control private/no-store are excluded from CacheStorage.',
    }
  }

  const appOrigin = input.appOrigin || 'https://guide.example'
  let parsed: URL
  try {
    parsed = new URL(input.url, appOrigin)
  } catch {
    return { cacheable: false, bucket: 'bypass', reason: 'Invalid URL.' }
  }

  if (isPrivateOrForbiddenSwUrl(parsed.href, appOrigin)) {
    return {
      cacheable: false,
      bucket: 'bypass',
      reason: 'Private API or restricted/unlicensed data source excluded from shared CacheStorage.',
    }
  }

  if (input.customOnlineOnlySatelliteUrl) {
    try {
      const satHost = new URL(
        input.customOnlineOnlySatelliteUrl
          .replace('{z}', '0')
          .replace('{x}', '0')
          .replace('{y}', '0'),
      ).hostname
      if (satHost && parsed.hostname === satHost) {
        return {
          cacheable: false,
          bucket: 'bypass',
          reason: 'Online-only high-resolution satellite provider excluded from offline caching.',
        }
      }
    } catch {
      // Ignore malformed custom URL template
    }
  }

  if (parsed.origin === appOrigin) {
    return { cacheable: true, bucket: 'shell', reason: 'Same-origin public app shell or cleared public data.' }
  }

  if (ALLOWED_CROSS_ORIGIN_HOSTS.includes(parsed.hostname)) {
    return {
      cacheable: true,
      bucket: 'public-assets',
      reason: 'Rights-cleared open map asset or open Wikimedia Commons thumbnail.',
    }
  }

  return {
    cacheable: false,
    bucket: 'bypass',
    reason: 'Unknown cross-origin host is not cached by default.',
  }
}
