import { createHmac, timingSafeEqual } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'

export const PRIVATE_HEADERS = Object.freeze({
  'Cache-Control': 'private, no-store, max-age=0',
  Pragma: 'no-cache',
  Vary: 'Authorization, Cookie',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
})

export const SERVER_ONLY_ENV_KEYS = Object.freeze([
  'ANAKIN_API_KEY',
  'PROTECTED_PLANET_TOKEN',
  'EUROPEANA_API_KEY',
  'PRIVATE_API_TOKEN',
  'PRIVATE_SESSION_SECRET',
  'INVITE_CODES',
  'ORS_API_KEY',
  'BLOB_READ_WRITE_TOKEN',
  'KV_REST_API_TOKEN',
])

export const PUBLIC_DATA_ALLOWED_FILES = Object.freeze([
  'sites.core.json',
  'sites.enrichment.json',
  'sites.geojson',
  'components.geojson',
  'ingest-report.json',
  'heritage-boundaries.json',
  'open-national-parks.json',
  'open-national-parks.geojson',
  'local-features.json',
  'archaeology.core.json',
  'archaeology-report.json',
  'garages.core.json',
  'tracks.core.json',
  'tracks.geojson',
  'tracks-report.json',
])

const RESTRICTED_PUBLIC_PATTERNS = [
  /(^|\/)parks(\.[^/]+)?\.(json|geojson)$/i,
  /(^|\/)parks-report\.json$/i,
  /(^|\/)roads(\.[^/]+)?\.(json|geojson)$/i,
  /(^|\/)roads-report\.json$/i,
  /(^|\/)roads\.notes\.json$/i,
  /(^|\/)roads\//i,
  /(^|\/)gravel(\.[^/]+)?\.(json|geojson)$/i,
  /(^|\/)gravel-report\.json$/i,
  /(^|\/)gravel\//i,
  /(^|\/)img\.js$/i,
  /\.gpx$/i,
  /\.zip$/i,
  /(^|\/)[^/]*(protected[-_]?planet|wdpa|wdpca)[^/]*$/i,
  /(^|\/)[^/]*michelin[^/]*$/i,
  /(^|\/)osm[-_]?outlines\.geojson$/i,
  /(^|\/)europeana(\/|$)/i,
  /(^|\/)data\/(raw|private|packs)(\/|$)/i,
  /(^|\/)\.env(\.[^/]+)?$/i,
  /\.pmtiles(\.gz)?$/i,
  /\.mbtiles(\.gz)?$/i,
]

export function isRestrictedPublicPath(relPath) {
  const normalized = String(relPath || '').replaceAll('\\', '/').replace(/^\/+/, '')
  return RESTRICTED_PUBLIC_PATTERNS.some((pattern) => pattern.test(normalized))
}

export async function findRestrictedPublicPaths(dir, baseDir = dir) {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }

  const hits = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    const rel = relative(baseDir, full).replaceAll('\\', '/')
    if (isRestrictedPublicPath(rel)) {
      hits.push(rel)
    }
    if (entry.isDirectory()) {
      hits.push(...(await findRestrictedPublicPaths(full, baseDir)))
    }
  }
  return hits
}

export function findExposedViteSecrets(env = process.env) {
  const exposed = []
  for (const key of Object.keys(env || {})) {
    if (!key.startsWith('VITE_')) continue
    const suffix = key.slice('VITE_'.length)
    if (
      SERVER_ONLY_ENV_KEYS.includes(suffix) ||
      /(API_KEY|TOKEN|SECRET|PASSWORD|PRIVATE)/i.test(suffix)
    ) {
      exposed.push(key)
    }
  }
  return exposed
}

export function parseInviteCodes(rawValue) {
  return String(rawValue || '')
    .split(/[\s,;]+/)
    .map((code) => code.trim())
    .filter(Boolean)
}

export function readServerEnv(env = process.env) {
  return {
    anakinApiKey: String(env?.ANAKIN_API_KEY || '').trim(),
    europeanaApiKey: String(env?.EUROPEANA_API_KEY || '').trim(),
    protectedPlanetToken: String(env?.PROTECTED_PLANET_TOKEN || '').trim(),
    privateApiToken: String(env?.PRIVATE_API_TOKEN || '').trim(),
    privateSessionSecret: String(env?.PRIVATE_SESSION_SECRET || '').trim(),
    inviteCodes: parseInviteCodes(env?.INVITE_CODES),
    orsApiKey: String(env?.ORS_API_KEY || '').trim(),
    valhallaUrl: String(env?.VALHALLA_URL || '').trim().replace(/\/+$/, ''),
    privateStorageDriver: String(env?.PRIVATE_STORAGE_DRIVER || 'auto').trim().toLowerCase(),
    privateDataDir: String(env?.PRIVATE_DATA_DIR || '').trim(),
    blobReadWriteToken: String(env?.BLOB_READ_WRITE_TOKEN || '').trim(),
    kvRestApiUrl: String(env?.KV_REST_API_URL || '').trim(),
    kvRestApiToken: String(env?.KV_REST_API_TOKEN || '').trim(),
    publicBoundaryStrict: String(env?.PUBLIC_BOUNDARY_STRICT || '').trim() === '1',
    isVercel: Boolean(env?.VERCEL || env?.VERCEL_ENV),
  }
}

function getHeader(req, name) {
  const headers = req?.headers
  if (!headers) return ''
  if (typeof headers.get === 'function') {
    return String(headers.get(name) || '')
  }
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return Array.isArray(value) ? String(value[0] || '') : String(value || '')
    }
  }
  return ''
}

export function parseCookies(headerValue) {
  const cookies = {}
  for (const part of String(headerValue || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (key) {
      try {
        cookies[key] = decodeURIComponent(value)
      } catch {
        cookies[key] = value
      }
    }
  }
  return cookies
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8')
  const right = Buffer.from(String(b || ''), 'utf8')
  if (!left.length || left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

export function isSecureRequest(req, env = process.env) {
  const config = readServerEnv(env)
  if (config.isVercel) return true
  const proto = getHeader(req, 'x-forwarded-proto').split(',')[0].trim().toLowerCase()
  if (proto === 'https') return true
  return Boolean(req?.socket?.encrypted)
}

export function formatSessionCookie(token, { maxAgeSec = 14 * 24 * 60 * 60, secure = false } = {}) {
  const parts = [
    `wtg_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

export function clearSessionCookie({ secure = false } = {}) {
  const parts = [
    'wtg_session=',
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

const USER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{2,63}$/

export function isValidUserId(userId) {
  return typeof userId === 'string' && USER_ID_PATTERN.test(userId)
}

export function userStorageKey(userId, subpath) {
  if (!isValidUserId(userId)) {
    throw new Error('Invalid user identifier.')
  }
  const cleanSubpath = String(subpath || '').replaceAll('\\', '/').replace(/^\/+/, '').trim()
  if (!cleanSubpath) {
    throw new Error('User storage subpath must not be empty.')
  }
  return `users/${userId}/${cleanSubpath}`
}

export function authenticateUserSession(req, options = {}) {
  const {
    env = process.env,
    nowMs = Date.now(),
    sessionSecretOverride = '',
  } = options
  const config = readServerEnv(env)
  const secret = sessionSecretOverride || config.privateSessionSecret
  if (!secret) {
    return {
      ok: false,
      status: 503,
      code: 'AUTH_UNCONFIGURED',
      error: 'Personal accounts are not configured on this deployment.',
    }
  }
  const cookies = parseCookies(getHeader(req, 'cookie'))
  const sessionCookie = cookies.wtg_session || ''
  if (!sessionCookie) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      error: 'Sign in is required to access your personal trips and routes.',
    }
  }
  const verified = verifySignedSessionToken(sessionCookie, secret, nowMs)
  if (!verified || !isValidUserId(verified.sub)) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      error: 'Your session is invalid or has expired. Please sign in again.',
    }
  }
  return {
    ok: true,
    mode: 'session',
    userId: verified.sub,
    subject: verified.sub,
    email: typeof verified.email === 'string' ? verified.email : '',
    payload: verified,
  }
}

export async function readJsonBody(req, { maxBytes = 1024 * 1024 } = {}) {
  if (req && req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
        const err = new Error('Request payload is too large.')
        err.status = 413
        throw err
      }
      try {
        return req.body.trim() ? JSON.parse(req.body) : {}
      } catch {
        const err = new Error('Request body must be valid JSON.')
        err.status = 400
        throw err
      }
    }
    if (req.body && typeof req.body === 'object') {
      const serialized = JSON.stringify(req.body)
      if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
        const err = new Error('Request payload is too large.')
        err.status = 413
        throw err
      }
      return req.body
    }
  }

  if (!req || typeof req[Symbol.asyncIterator] !== 'function') {
    return {}
  }

  const chunks = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
    total += buf.length
    if (total > maxBytes) {
      const err = new Error('Request payload is too large.')
      err.status = 413
      throw err
    }
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    const err = new Error('Request body must be valid JSON.')
    err.status = 400
    throw err
  }
}

export function createSignedSessionToken(payload, secret) {
  if (!secret) throw new Error('PRIVATE_SESSION_SECRET is required to sign a session token.')
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = createHmac('sha256', secret).update(encoded).digest('base64url')
  return `${encoded}.${sig}`
}

export function verifySignedSessionToken(token, secret, nowMs = Date.now()) {
  if (!token || !secret) return null
  const parts = String(token).split('.')
  if (parts.length !== 2) return null
  const [encoded, sig] = parts
  const expected = createHmac('sha256', secret).update(encoded).digest('base64url')
  if (!safeEqual(sig, expected)) return null
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    if (!payload || typeof payload !== 'object') return null
    if (payload.exp != null && Number(payload.exp) * 1000 <= nowMs) return null
    return payload
  } catch {
    return null
  }
}

export function isLoopbackRequest(req) {
  // Never allow loopback bypass behind a proxy or Vercel ingress.
  if (getHeader(req, 'x-forwarded-for') || getHeader(req, 'x-vercel-id') || getHeader(req, 'forwarded')) {
    return false
  }
  const remote = String(req?.socket?.remoteAddress || req?.connection?.remoteAddress || '').trim()
  const loopbackAddr =
    remote === '127.0.0.1' ||
    remote === '::1' ||
    remote === '::ffff:127.0.0.1'
  if (!loopbackAddr) return false

  const host = getHeader(req, 'host').toLowerCase()
  if (!host) return true
  const hostname = host.startsWith('[')
    ? host.slice(0, host.indexOf(']') + 1)
    : host.split(':')[0]
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

export async function authorizePrivateRequest(req, options = {}) {
  const {
    env = process.env,
    allowLocalDev = false,
    verifySession = null,
    nowMs = Date.now(),
  } = options

  if (typeof verifySession === 'function') {
    const custom = await verifySession(req)
    if (custom?.ok) return custom
    if (custom && custom.ok === false) return custom
  }

  const config = readServerEnv(env)
  const authConfigured = Boolean(config.privateApiToken || config.privateSessionSecret)

  if (authConfigured) {
    const authHeader = getHeader(req, 'authorization')
    const bearer = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : ''
    const headerToken = getHeader(req, 'x-private-access-token').trim()
    const suppliedToken = bearer || headerToken

    if (config.privateApiToken && suppliedToken && safeEqual(suppliedToken, config.privateApiToken)) {
      return { ok: true, mode: 'token', subject: 'private-token' }
    }

    if (config.privateSessionSecret) {
      const cookies = parseCookies(getHeader(req, 'cookie'))
      const sessionCookie = cookies.wtg_session || ''
      const verified = verifySignedSessionToken(sessionCookie, config.privateSessionSecret, nowMs)
      if (verified) {
        return { ok: true, mode: 'session', subject: String(verified.sub || 'session-user') }
      }
    }

    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      error: 'Authentication is required to access private travel guide data.',
    }
  }

  if (allowLocalDev && !config.isVercel && !config.publicBoundaryStrict && isLoopbackRequest(req)) {
    return { ok: true, mode: 'local-dev', subject: 'local-dev' }
  }

  return {
    ok: false,
    status: 503,
    code: 'PRIVATE_API_UNCONFIGURED',
    error: 'Private API access is not configured on this deployment.',
  }
}

export function applyPrivateHeaders(res) {
  for (const [key, value] of Object.entries(PRIVATE_HEADERS)) {
    res.setHeader(key, value)
  }
}

export function sendJson(res, status, body, { privateResponse = true } = {}) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  if (privateResponse) applyPrivateHeaders(res)
  res.end(JSON.stringify(body))
}

export function sanitizeErrorMessage(error, fallback, secrets = []) {
  let message = error instanceof Error ? error.message : String(error || fallback)
  for (const secret of secrets) {
    if (secret && typeof secret === 'string' && secret.length >= 4) {
      message = message.replaceAll(secret, '[REDACTED]')
    }
  }
  return message || fallback
}
