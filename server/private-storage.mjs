import { rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { fileExists, readJson, writeJson } from '../scripts/sources/http.mjs'
import { readServerEnv } from './boundary.mjs'

export function normalizeStorageKey(key) {
  const cleaned = String(key || '').replaceAll('\\', '/').replace(/^\/+/, '').trim()
  if (!cleaned) {
    throw new Error('Storage key must not be empty.')
  }
  const segments = cleaned.split('/')
  if (
    segments.some(
      (segment) =>
        !segment ||
        segment === '.' ||
        segment === '..' ||
        !/^[a-zA-Z0-9._-]+$/.test(segment),
    )
  ) {
    throw new Error(`Invalid storage key: ${key}`)
  }
  return segments.join('/')
}

function safeResolve(baseDir, key) {
  const root = resolve(baseDir)
  const target = resolve(root, key)
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new Error(`Storage path escapes base directory: ${key}`)
  }
  return target
}

export function createFsPrivateStore({ baseDir, fallbackDirs = [] }) {
  const primaryDir = resolve(baseDir)
  const fallbacks = fallbackDirs.map((dir) => resolve(dir))

  async function resolveReadablePath(normalizedKey) {
    const primary = safeResolve(primaryDir, normalizedKey)
    if (await fileExists(primary)) return primary
    for (const dir of fallbacks) {
      const candidate = safeResolve(dir, normalizedKey)
      if (await fileExists(candidate)) return candidate
    }
    return null
  }

  return {
    driver: 'fs',
    baseDir: primaryDir,
    async getJson(key) {
      const normalized = normalizeStorageKey(key)
      const path = await resolveReadablePath(normalized)
      if (!path) return null
      return readJson(path)
    },
    async putJson(key, value) {
      const normalized = normalizeStorageKey(key)
      const path = safeResolve(primaryDir, normalized)
      await writeJson(path, value)
    },
    async has(key) {
      const normalized = normalizeStorageKey(key)
      return Boolean(await resolveReadablePath(normalized))
    },
    async delete(key) {
      const normalized = normalizeStorageKey(key)
      const path = safeResolve(primaryDir, normalized)
      await rm(path, { force: true })
    },
  }
}

export function createMemoryPrivateStore(initial = {}) {
  const entries = new Map()
  for (const [key, value] of Object.entries(initial)) {
    entries.set(normalizeStorageKey(key), structuredClone(value))
  }
  return {
    driver: 'memory',
    async getJson(key) {
      const normalized = normalizeStorageKey(key)
      return entries.has(normalized) ? structuredClone(entries.get(normalized)) : null
    },
    async putJson(key, value) {
      const normalized = normalizeStorageKey(key)
      entries.set(normalized, structuredClone(value))
    },
    async has(key) {
      return entries.has(normalizeStorageKey(key))
    },
    async delete(key) {
      entries.delete(normalizeStorageKey(key))
    },
    keys() {
      return [...entries.keys()]
    },
  }
}

export function createVercelBlobPrivateStore({
  token,
  prefix = 'wtg-private',
  baseUrl = 'https://blob.vercel-storage.com',
  fetchImpl = fetch,
}) {
  if (!token) {
    throw new Error('BLOB_READ_WRITE_TOKEN is required for the vercel-blob private storage adapter.')
  }
  const cleanPrefix = normalizeStorageKey(prefix)
  const apiBase = String(baseUrl).replace(/\/+$/, '')

  function pathnameFor(key) {
    return `${cleanPrefix}/${normalizeStorageKey(key)}`
  }

  async function findBlobUrl(pathname) {
    const url = new URL(apiBase)
    url.searchParams.set('prefix', pathname)
    url.searchParams.set('limit', '10')
    const response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-api-version': '7',
      },
    })
    if (!response.ok) {
      throw new Error(`Vercel Blob list failed with HTTP ${response.status}.`)
    }
    const body = await response.json()
    const match = (body.blobs || []).find((blob) => blob.pathname === pathname)
    return match?.url || null
  }

  return {
    driver: 'vercel-blob',
    async getJson(key) {
      const pathname = pathnameFor(key)
      const blobUrl = await findBlobUrl(pathname)
      if (!blobUrl) return null
      const response = await fetchImpl(blobUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      })
      if (response.status === 404) return null
      if (!response.ok) {
        throw new Error(`Vercel Blob read failed with HTTP ${response.status}.`)
      }
      return response.json()
    },
    async putJson(key, value) {
      const pathname = pathnameFor(key)
      const response = await fetchImpl(`${apiBase}/${pathname}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=utf-8',
          'x-api-version': '7',
          'x-access': 'private',
          'x-add-random-suffix': '0',
          'x-allow-overwrite': '1',
        },
        body: JSON.stringify(value),
      })
      if (!response.ok) {
        throw new Error(`Vercel Blob write failed with HTTP ${response.status}.`)
      }
    },
    async has(key) {
      return Boolean(await findBlobUrl(pathnameFor(key)))
    },
    async delete(key) {
      const blobUrl = await findBlobUrl(pathnameFor(key))
      if (!blobUrl) return
      const response = await fetchImpl(`${apiBase}/delete`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=utf-8',
          'x-api-version': '7',
        },
        body: JSON.stringify({ urls: [blobUrl] }),
      })
      if (!response.ok) {
        throw new Error(`Vercel Blob delete failed with HTTP ${response.status}.`)
      }
    },
  }
}

export function createVercelKvPrivateStore({
  url,
  token,
  prefix = 'wtg:private',
  fetchImpl = fetch,
}) {
  if (!url || !token) {
    throw new Error('KV_REST_API_URL and KV_REST_API_TOKEN are required for the vercel-kv private storage adapter.')
  }
  const apiUrl = String(url).replace(/\/+$/, '')

  function kvKey(key) {
    return `${prefix}:${normalizeStorageKey(key)}`
  }

  async function command(args) {
    const response = await fetchImpl(apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(args),
    })
    if (!response.ok) {
      throw new Error(`Vercel KV request failed with HTTP ${response.status}.`)
    }
    const body = await response.json()
    if (body.error) {
      throw new Error(`Vercel KV error: ${body.error}`)
    }
    return body.result
  }

  return {
    driver: 'vercel-kv',
    async getJson(key) {
      const raw = await command(['GET', kvKey(key)])
      if (raw == null) return null
      return typeof raw === 'string' ? JSON.parse(raw) : raw
    },
    async putJson(key, value) {
      await command(['SET', kvKey(key), JSON.stringify(value)])
    },
    async has(key) {
      return Number(await command(['EXISTS', kvKey(key)])) === 1
    },
    async delete(key) {
      await command(['DEL', kvKey(key)])
    },
  }
}

export function createUnconfiguredPrivateStore(reason) {
  const fail = async () => {
    const error = new Error(reason || 'Private storage is not configured on this deployment.')
    error.code = 'PRIVATE_STORAGE_UNCONFIGURED'
    throw error
  }
  return {
    driver: 'unconfigured',
    getJson: fail,
    putJson: fail,
    has: fail,
    delete: fail,
  }
}

export function createPrivateStoreFromEnv(env = process.env, { rootDir = process.cwd(), fetchImpl = fetch } = {}) {
  const config = readServerEnv(env)
  const driver = config.privateStorageDriver || 'auto'

  if (driver === 'vercel-kv') {
    if (!config.kvRestApiUrl || !config.kvRestApiToken) {
      return createUnconfiguredPrivateStore('Set KV_REST_API_URL and KV_REST_API_TOKEN for vercel-kv storage.')
    }
    return createVercelKvPrivateStore({
      url: config.kvRestApiUrl,
      token: config.kvRestApiToken,
      fetchImpl,
    })
  }

  if (driver === 'vercel-blob') {
    if (!config.blobReadWriteToken) {
      return createUnconfiguredPrivateStore('Set BLOB_READ_WRITE_TOKEN for vercel-blob storage.')
    }
    return createVercelBlobPrivateStore({
      token: config.blobReadWriteToken,
      fetchImpl,
    })
  }

  if (driver === 'fs') {
    return createFsPrivateStore({
      baseDir: config.privateDataDir || join(rootDir, 'data', 'private'),
      fallbackDirs: [join(rootDir, 'data', 'raw')],
    })
  }

  if (config.isVercel) {
    if (config.kvRestApiUrl && config.kvRestApiToken) {
      return createVercelKvPrivateStore({
        url: config.kvRestApiUrl,
        token: config.kvRestApiToken,
        fetchImpl,
      })
    }
    if (config.blobReadWriteToken) {
      return createVercelBlobPrivateStore({
        token: config.blobReadWriteToken,
        fetchImpl,
      })
    }
    return createUnconfiguredPrivateStore(
      'Private storage is not configured for Vercel. Set BLOB_READ_WRITE_TOKEN or KV_REST_API_URL + KV_REST_API_TOKEN.',
    )
  }

  return createFsPrivateStore({
    baseDir: config.privateDataDir || join(rootDir, 'data', 'private'),
    fallbackDirs: [join(rootDir, 'data', 'raw')],
  })
}
