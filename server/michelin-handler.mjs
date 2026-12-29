import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isCompleteGuideCache, loadNearbyMichelin } from '../scripts/sources/michelin.mjs'
import {
  readServerEnv,
  sanitizeErrorMessage,
  sendJson,
} from './boundary.mjs'
import { createPrivateStoreFromEnv } from './private-storage.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const NUMERIC_ID_PATTERN = /^\d+$/

async function defaultReadSites() {
  const path = join(root, 'public', 'data', 'sites.core.json')
  return JSON.parse(await readFile(path, 'utf8'))
}

export function createMichelinHandler(options = {}) {
  const {
    env = process.env,
    apiKey,
    store: providedStore = null,
    readSites = defaultReadSites,
    loadNearbyMichelinImpl = loadNearbyMichelin,
  } = options

  const config = readServerEnv(env)
  const effectiveApiKey = apiKey ?? config.anakinApiKey
  const store = providedStore || createPrivateStoreFromEnv(env, { rootDir: root })
  const secrets = [
    effectiveApiKey,
    config.privateApiToken,
    config.privateSessionSecret,
    config.blobReadWriteToken,
    config.kvRestApiToken,
  ]

  return async function handleMichelinRequest(req, res, next) {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const cached = url.pathname === '/api/michelin/cached'
    const nearby = url.pathname === '/api/michelin/nearby'
    if (!cached && !nearby) {
      if (typeof next === 'function') next()
      return false
    }

    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Use GET.' })
      return true
    }

    if (store.driver === 'unconfigured') {
      sendJson(res, 503, {
        error: 'Private storage is not configured on this deployment.',
        code: 'PRIVATE_STORAGE_UNCONFIGURED',
      })
      return true
    }

    if (cached) {
      const rawIds = (url.searchParams.get('ids') || '').trim()
      if (!rawIds) {
        sendJson(res, 400, { error: 'Pass up to 40 numeric site IDs.' })
        return true
      }
      const ids = [...new Set(rawIds.split(',').map((item) => item.trim()))]
      if (ids.length > 40 || ids.some((id) => !NUMERIC_ID_PATTERN.test(id))) {
        sendJson(res, 400, { error: 'Pass up to 40 numeric site IDs.' })
        return true
      }
      try {
        const guides = await Promise.all(ids.map((id) => store.getJson(`michelin/${id}.json`)))
        sendJson(res, 200, guides.filter((guide) => isCompleteGuideCache(guide)))
      } catch (error) {
        const message = sanitizeErrorMessage(error, 'Could not read the private Guide listings.', secrets)
        sendJson(res, 500, { error: message })
      }
      return true
    }

    const siteId = (url.searchParams.get('id') || '').trim()
    if (!siteId || !NUMERIC_ID_PATTERN.test(siteId)) {
      sendJson(res, 400, { error: 'Pass a numeric site id.' })
      return true
    }

    const rawComponent = url.searchParams.get('c')
    let componentIndex = null
    if (rawComponent != null && rawComponent !== '') {
      if (!/^\d+$/.test(rawComponent)) {
        sendJson(res, 400, { error: 'Pass a numeric component index.' })
        return true
      }
      componentIndex = Number(rawComponent)
    }

    try {
      const sites = await readSites()
      const site = Array.isArray(sites) ? sites.find((item) => String(item.id) === siteId) : null
      if (!site) {
        sendJson(res, 404, { error: 'Unknown site id.' })
        return true
      }
      if (
        componentIndex != null &&
        (!Array.isArray(site.components) || !site.components[componentIndex])
      ) {
        sendJson(res, 400, { error: 'Unknown component index.' })
        return true
      }
      const result = await loadNearbyMichelinImpl({
        site,
        apiKey: effectiveApiKey,
        store,
        refresh: url.searchParams.get('refresh') === '1',
        componentIndex,
      })
      sendJson(res, 200, result)
      return true
    } catch (error) {
      const message = sanitizeErrorMessage(error, 'Michelin lookup failed.', secrets)
      const missingKey = /ANAKIN_API_KEY|API key|PRIVATE_STORAGE_UNCONFIGURED/i.test(message)
      sendJson(res, missingKey ? 503 : 502, { error: message })
      return true
    }
  }
}
