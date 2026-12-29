import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  authenticateUserSession,
  clearSessionCookie,
  createSignedSessionToken,
  formatSessionCookie,
  isSecureRequest,
  readJsonBody,
  readServerEnv,
  safeEqual,
  sanitizeErrorMessage,
  sendJson,
  userStorageKey,
} from './boundary.mjs'
import { createPrivateStoreFromEnv } from './private-storage.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SESSION_TTL_SEC = 14 * 24 * 60 * 60
const SCRYPT_PARAMS = Object.freeze({ N: 16384, r: 8, p: 1, keylen: 64 })
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const DUMMY_SALT = '000102030405060708090a0b0c0d0e0f'
const DUMMY_HASH = '00'.repeat(64)

function deriveScrypt(password, saltHex, params = SCRYPT_PARAMS) {
  return new Promise((resolve, reject) => {
    scryptCallback(
      String(password),
      Buffer.from(saltHex, 'hex'),
      params.keylen,
      { N: params.N, r: params.r, p: params.p },
      (error, derivedKey) => {
        if (error) reject(error)
        else resolve(derivedKey)
      },
    )
  })
}

export async function hashPassword(password, saltHex = randomBytes(16).toString('hex')) {
  const derived = await deriveScrypt(password, saltHex, SCRYPT_PARAMS)
  return {
    hash: derived.toString('hex'),
    salt: saltHex,
    params: { ...SCRYPT_PARAMS },
  }
}

export async function verifyPassword(password, record) {
  if (!record?.passwordHash || !record?.passwordSalt) {
    await deriveScrypt(password || '', DUMMY_SALT, SCRYPT_PARAMS)
    return false
  }
  const params = {
    N: Number(record.passwordParams?.N) || SCRYPT_PARAMS.N,
    r: Number(record.passwordParams?.r) || SCRYPT_PARAMS.r,
    p: Number(record.passwordParams?.p) || SCRYPT_PARAMS.p,
    keylen: Number(record.passwordParams?.keylen) || SCRYPT_PARAMS.keylen,
  }
  const derived = await deriveScrypt(password, record.passwordSalt, params)
  const stored = Buffer.from(String(record.passwordHash), 'hex')
  if (derived.length !== stored.length) return false
  return timingSafeEqual(derived, stored)
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase()
}

export function emailLookupKey(email) {
  const digest = createHash('sha256').update(normalizeEmail(email)).digest('hex')
  return `auth/users-by-email/${digest}.json`
}

function hashInviteCode(code) {
  return createHash('sha256').update(String(code || '')).digest('hex')
}

function verifyInviteCode(candidate, configuredCodes) {
  if (!candidate || !configuredCodes.length) return false
  let matched = false
  for (const allowed of configuredCodes) {
    if (safeEqual(candidate, allowed)) {
      matched = true
    }
  }
  return matched
}

function sanitizeUser(profile) {
  return {
    id: profile.id,
    email: profile.email,
    displayName: profile.displayName || profile.email.split('@')[0],
    createdAt: profile.createdAt,
  }
}

export function createAuthHandler(options = {}) {
  const {
    env = process.env,
    store: providedStore = null,
    nowMs = () => Date.now(),
    sessionTtlSec = SESSION_TTL_SEC,
  } = options

  const config = readServerEnv(env)
  const store = providedStore || createPrivateStoreFromEnv(env, { rootDir: root })
  const secrets = [
    config.privateSessionSecret,
    config.privateApiToken,
    config.blobReadWriteToken,
    config.kvRestApiToken,
    ...config.inviteCodes,
  ]

  function resolveNow() {
    return typeof nowMs === 'function' ? nowMs() : Number(nowMs)
  }

  return async function handleAuthRequest(req, res, next) {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (!url.pathname.startsWith('/api/auth/')) {
      if (typeof next === 'function') next()
      return false
    }

    const configured = Boolean(config.privateSessionSecret)
    const invitesConfigured = config.inviteCodes.length > 0
    const secureCookie = isSecureRequest(req, env)

    if (url.pathname === '/api/auth/logout') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Use POST.' })
        return true
      }
      res.setHeader('Set-Cookie', clearSessionCookie({ secure: secureCookie }))
      sendJson(res, 200, { ok: true, authenticated: false })
      return true
    }

    if (url.pathname === '/api/auth/session') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'Use GET.' })
        return true
      }
      if (!configured || store.driver === 'unconfigured') {
        sendJson(res, 200, {
          authenticated: false,
          configured: false,
          invitesConfigured: false,
          user: null,
        })
        return true
      }
      const auth = authenticateUserSession(req, { env, nowMs: resolveNow() })
      if (!auth.ok) {
        sendJson(res, 200, {
          authenticated: false,
          configured: true,
          invitesConfigured,
          user: null,
        })
        return true
      }
      try {
        const profile = await store.getJson(userStorageKey(auth.userId, 'profile.json'))
        if (!profile || profile.id !== auth.userId) {
          res.setHeader('Set-Cookie', clearSessionCookie({ secure: secureCookie }))
          sendJson(res, 200, {
            authenticated: false,
            configured: true,
            invitesConfigured,
            user: null,
          })
          return true
        }
        sendJson(res, 200, {
          authenticated: true,
          configured: true,
          invitesConfigured,
          user: sanitizeUser(profile),
        })
        return true
      } catch (error) {
        const message = sanitizeErrorMessage(error, 'Could not verify session.', secrets)
        sendJson(res, 502, { error: message })
        return true
      }
    }

    if (url.pathname !== '/api/auth/register' && url.pathname !== '/api/auth/login') {
      sendJson(res, 404, { error: 'Unknown auth route.' })
      return true
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Use POST.' })
      return true
    }

    if (!configured) {
      sendJson(res, 503, {
        code: 'AUTH_UNCONFIGURED',
        error: 'Personal accounts are not configured on this deployment (PRIVATE_SESSION_SECRET is unset).',
      })
      return true
    }

    if (store.driver === 'unconfigured') {
      sendJson(res, 503, {
        code: 'PRIVATE_STORAGE_UNCONFIGURED',
        error: 'Private storage is not configured on this deployment.',
      })
      return true
    }

    let body
    try {
      body = await readJsonBody(req, { maxBytes: 16 * 1024 })
    } catch (error) {
      sendJson(res, error.status || 400, { error: error.message || 'Invalid JSON body.' })
      return true
    }

    const email = normalizeEmail(body?.email)
    const password = String(body?.password || '')
    const now = resolveNow()

    if (url.pathname === '/api/auth/register') {
      if (!invitesConfigured) {
        sendJson(res, 503, {
          code: 'INVITE_UNCONFIGURED',
          error: 'Invite-based registration is not configured on this deployment.',
        })
        return true
      }

      const inviteCode = String(body?.inviteCode || '').trim()
      if (!verifyInviteCode(inviteCode, config.inviteCodes)) {
        sendJson(res, 403, {
          code: 'INVALID_INVITE',
          error: 'A valid invite code is required to create an account.',
        })
        return true
      }

      if (!EMAIL_PATTERN.test(email) || email.length > 254) {
        sendJson(res, 400, { code: 'INVALID_EMAIL', error: 'Enter a valid email address.' })
        return true
      }

      if (password.length < 8 || password.length > 128) {
        sendJson(res, 400, {
          code: 'INVALID_PASSWORD',
          error: 'Password must be between 8 and 128 characters.',
        })
        return true
      }

      const displayName = String(body?.displayName || '').trim().slice(0, 80)

      try {
        const lookupKey = emailLookupKey(email)
        const existing = await store.getJson(lookupKey)
        if (existing) {
          sendJson(res, 409, {
            code: 'EMAIL_EXISTS',
            error: 'An account with this email already exists. Sign in instead.',
          })
          return true
        }

        const userId = `u_${randomBytes(8).toString('hex')}`
        const { hash, salt, params } = await hashPassword(password)
        const nowIso = new Date(now).toISOString()
        const profile = {
          id: userId,
          email,
          displayName: displayName || email.split('@')[0],
          passwordHash: hash,
          passwordSalt: salt,
          passwordParams: params,
          inviteCodeHash: hashInviteCode(inviteCode),
          createdAt: nowIso,
          updatedAt: nowIso,
        }

        await store.putJson(userStorageKey(userId, 'profile.json'), profile)
        await store.putJson(lookupKey, { userId, email, createdAt: nowIso })

        const iat = Math.floor(now / 1000)
        const token = createSignedSessionToken(
          { sub: userId, email, iat, exp: iat + sessionTtlSec },
          config.privateSessionSecret,
        )
        res.setHeader('Set-Cookie', formatSessionCookie(token, { maxAgeSec: sessionTtlSec, secure: secureCookie }))
        sendJson(res, 201, {
          authenticated: true,
          user: sanitizeUser(profile),
        })
        return true
      } catch (error) {
        const message = sanitizeErrorMessage(error, 'Account creation failed.', [...secrets, password])
        sendJson(res, 502, { error: message })
        return true
      }
    }

    // POST /api/auth/login
    if (!email || !password) {
      sendJson(res, 400, { code: 'MISSING_CREDENTIALS', error: 'Enter your email and password.' })
      return true
    }

    try {
      const lookup = await store.getJson(emailLookupKey(email))
      const profile = lookup?.userId
        ? await store.getJson(userStorageKey(lookup.userId, 'profile.json'))
        : null
      const valid = await verifyPassword(
        password,
        profile || { passwordHash: DUMMY_HASH, passwordSalt: DUMMY_SALT, passwordParams: SCRYPT_PARAMS },
      )
      if (!profile || !valid) {
        sendJson(res, 401, {
          code: 'INVALID_CREDENTIALS',
          error: 'Email or password is incorrect.',
        })
        return true
      }

      const iat = Math.floor(now / 1000)
      const token = createSignedSessionToken(
        { sub: profile.id, email: profile.email, iat, exp: iat + sessionTtlSec },
        config.privateSessionSecret,
      )
      res.setHeader('Set-Cookie', formatSessionCookie(token, { maxAgeSec: sessionTtlSec, secure: secureCookie }))
      sendJson(res, 200, {
        authenticated: true,
        user: sanitizeUser(profile),
      })
      return true
    } catch (error) {
      const message = sanitizeErrorMessage(error, 'Sign in failed.', [...secrets, password])
      sendJson(res, 502, { error: message })
      return true
    }
  }
}
