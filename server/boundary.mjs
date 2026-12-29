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
])

const RESTRICTED_PUBLIC_PATTERNS = [
  /(^|\/)parks(\.[^/]+)?\.(json|geojson)$/i,
  /(^|\/)parks-report\.json$/i,
  /(^|\/)[^/]*(protected[-_]?planet|wdpa|wdpca)[^/]*$/i,
  /(^|\/)[^/]*michelin[^/]*$/i,
  /(^|\/)osm[-_]?outlines\.geojson$/i,
  /(^|\/)europeana(\/|$)/i,
  /(^|\/)data\/(raw|private)(\/|$)/i,
  /(^|\/)\.env(\.[^/]+)?$/i,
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

export function readServerEnv(env = process.env) {
  return {
    anakinApiKey: String(env?.ANAKIN_API_KEY || '').trim(),
    europeanaApiKey: String(env?.EUROPEANA_API_KEY || '').trim(),
    protectedPlanetToken: String(env?.PROTECTED_PLANET_TOKEN || '').trim(),
    privateApiToken: String(env?.PRIVATE_API_TOKEN || '').trim(),
    privateSessionSecret: String(env?.PRIVATE_SESSION_SECRET || '').trim(),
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

function parseCookies(headerValue) {
  const cookies = {}
  for (const part of String(headerValue || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (key) cookies[key] = decodeURIComponent(value)
  }
  return cookies
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8')
  const right = Buffer.from(String(b || ''), 'utf8')
  if (!left.length || left.length !== right.length) return false
  return timingSafeEqual(left, right)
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
