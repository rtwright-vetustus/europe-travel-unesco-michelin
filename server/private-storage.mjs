import { readdir, rm } from 'node:fs/promises'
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

export function normalizeListPrefix(prefix) {
  const cleaned = String(prefix || '')
    .replaceAll('\\', '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .trim()
  if (!cleaned) return ''
  return normalizeStorageKey(cleaned)
}

function keyMatchesPrefix(key, prefix) {
  if (!prefix) return true
  return key === prefix || key.startsWith(`${prefix}/`)
}

async function collectFsKeys(dir, relativePrefix, into) {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error && error.code === 'ENOENT') return
    throw error
  }
  for (const entry of entries) {
    const rel = relativePrefix ? `${relativePrefix}/${entry.name}` : entry.name
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      await collectFsKeys(full, rel, into)
      continue
    }
    if (!entry.isFile()) continue
    try {
      into.add(normalizeStorageKey(rel))
    } catch {
      // Skip names that cannot be storage keys.
    }
  }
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
    async list(keyPrefix = '') {
      const logicalPrefix = normalizeListPrefix(keyPrefix)
      const keys = new Set()
      for (const dir of [primaryDir, ...fallbacks]) {
        if (!logicalPrefix) {
          await collectFsKeys(dir, '', keys)
          continue
        }
        const start = safeResolve(dir, logicalPrefix)
        if (!(await fileExists(start))) continue
        try {
          await readdir(start)
          await collectFsKeys(start, logicalPrefix, keys)
        } catch (error) {
          if (error && error.code === 'ENOTDIR') keys.add(logicalPrefix)
          else throw error
        }
      }
      return [...keys].filter((key) => keyMatchesPrefix(key, logicalPrefix)).sort()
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
    async list(keyPrefix = '') {
      const logicalPrefix = normalizeListPrefix(keyPrefix)
      return [...entries.keys()].filter((key) => keyMatchesPrefix(key, logicalPrefix)).sort()
    },
  }
}

const BLOB_API_VERSION = '13'

function parseStoreIdFromReadWriteToken(token) {
  const [, , , rawStoreId = ''] = String(token || '').split('_')
  return rawStoreId.startsWith('store_') ? rawStoreId.slice('store_'.length) : rawStoreId
}

async function blobFailure(response, action) {
  let detail = ''
  try {
    const body = await response.json()
    const message = body?.error?.message || body?.message || body?.error
    if (typeof message === 'string' && message.trim()) detail = `: ${message.trim()}`
  } catch {
    // Keep the HTTP status when the Blob API does not return JSON.
  }
  throw new Error(`Vercel Blob ${action} failed with HTTP ${response.status}${detail}.`)
}

export function createVercelBlobPrivateStore({
  token,
  prefix = 'wtg-private',
  baseUrl = 'https://vercel.com/api/blob',
  storeId = '',
  fetchImpl = fetch,
}) {
  if (!token) {
    throw new Error('BLOB_READ_WRITE_TOKEN is required for the vercel-blob private storage adapter.')
  }
  const cleanPrefix = normalizeStorageKey(prefix)
  const apiBase = String(baseUrl).replace(/\/+$/, '')
  const resolvedStoreId = String(storeId || parseStoreIdFromReadWriteToken(token) || '').trim()

  function pathnameFor(key) {
    return `${cleanPrefix}/${normalizeStorageKey(key)}`
  }

  function controlHeaders(extra = {}) {
    return {
      Authorization: `Bearer ${token}`,
      'x-api-version': BLOB_API_VERSION,
      ...(resolvedStoreId ? { 'x-vercel-blob-store-id': resolvedStoreId } : {}),
      ...extra,
    }
  }

  function privateBlobUrl(pathname) {
    if (!resolvedStoreId) return ''
    return `https://${resolvedStoreId}.private.blob.vercel-storage.com/${pathname}`
  }

  async function listBlobPages(prefix) {
    const blobs = []
    let cursor = ''
    let hasMore = true
    while (hasMore) {
      const url = new URL(apiBase)
      url.searchParams.set('prefix', prefix)
      url.searchParams.set('limit', '1000')
      if (cursor) url.searchParams.set('cursor', cursor)
      const response = await fetchImpl(url.toString(), {
        method: 'GET',
        headers: controlHeaders(),
      })
      if (!response.ok) {
        await blobFailure(response, 'list')
      }
      const body = await response.json()
      blobs.push(...(Array.isArray(body.blobs) ? body.blobs : []))
      hasMore = Boolean(body.hasMore)
      cursor = typeof body.cursor === 'string' ? body.cursor : ''
      if (hasMore && !cursor) break
    }
    return blobs
  }

  async function findBlobUrl(pathname) {
    const blobs = await listBlobPages(pathname)
    const match = blobs.find((blob) => blob.pathname === pathname)
    return match?.url || null
  }

  return {
    driver: 'vercel-blob',
    async getJson(key) {
      const pathname = pathnameFor(key)
      const blobUrl = (await findBlobUrl(pathname)) || privateBlobUrl(pathname)
      if (!blobUrl) return null
      const readUrl = new URL(blobUrl)
      readUrl.searchParams.set('cache', '0')
      const response = await fetchImpl(readUrl.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      })
      if (response.status === 404) return null
      if (!response.ok) {
        await blobFailure(response, 'read')
      }
      return response.json()
    },
    async putJson(key, value) {
      const pathname = pathnameFor(key)
      const url = new URL(apiBase)
      url.searchParams.set('pathname', pathname)
      const response = await fetchImpl(url.toString(), {
        method: 'PUT',
        headers: controlHeaders({
          'Content-Type': 'application/json; charset=utf-8',
          'x-content-type': 'application/json; charset=utf-8',
          'x-vercel-blob-access': 'private',
          'x-add-random-suffix': '0',
          'x-allow-overwrite': '1',
        }),
        body: JSON.stringify(value),
      })
      if (!response.ok) {
        await blobFailure(response, 'write')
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
        headers: controlHeaders({
          'Content-Type': 'application/json; charset=utf-8',
        }),
        body: JSON.stringify({ urls: [blobUrl] }),
      })
      if (!response.ok) {
        await blobFailure(response, 'delete')
      }
    },
    async list(keyPrefix = '') {
      const logicalPrefix = normalizeListPrefix(keyPrefix)
      const blobPrefix = logicalPrefix ? `${cleanPrefix}/${logicalPrefix}` : cleanPrefix
      const blobs = await listBlobPages(blobPrefix)
      const keys = new Set()
      for (const blob of blobs) {
        const pathname = String(blob?.pathname || '')
        if (!pathname.startsWith(`${cleanPrefix}/`)) continue
        try {
          const key = normalizeStorageKey(pathname.slice(cleanPrefix.length + 1))
          if (keyMatchesPrefix(key, logicalPrefix)) keys.add(key)
        } catch {
          // Skip blob pathnames that are not storage keys.
        }
      }
      return [...keys].sort()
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
    async list(keyPrefix = '') {
      const logicalPrefix = normalizeListPrefix(keyPrefix)
      const match = logicalPrefix ? `${prefix}:${logicalPrefix}*` : `${prefix}:*`
      const keys = new Set()
      let cursor = '0'
      do {
        const result = await command(['SCAN', cursor, 'MATCH', match, 'COUNT', '100'])
        const nextCursor = Array.isArray(result) ? String(result[0] ?? '0') : '0'
        const batch = Array.isArray(result?.[1]) ? result[1] : []
        for (const raw of batch) {
          const full = String(raw || '')
          if (!full.startsWith(`${prefix}:`)) continue
          try {
            const key = normalizeStorageKey(full.slice(prefix.length + 1))
            if (keyMatchesPrefix(key, logicalPrefix)) keys.add(key)
          } catch {
            // Skip KV keys that are not storage keys.
          }
        }
        cursor = nextCursor
      } while (cursor !== '0')
      return [...keys].sort()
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
    list: fail,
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
      storeId: String(env?.BLOB_STORE_ID || '').trim(),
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
        storeId: String(env?.BLOB_STORE_ID || '').trim(),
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
