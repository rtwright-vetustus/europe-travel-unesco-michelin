import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  readServerEnv,
  sanitizeErrorMessage,
  sendJson,
} from './boundary.mjs'
import { createPrivateStoreFromEnv } from './private-storage.mjs'
import { includePrivateDatasetFields, toPublicFeatureCollection, toPublicGravelRoutes } from './public-dataset.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const EMPTY_COLLECTION = Object.freeze({ type: 'FeatureCollection', features: [] })

async function readFirstJson(store, keys) {
  for (const key of keys) {
    const value = await store.getJson(key)
    if (value != null) return value
  }
  return null
}

async function loadGravelSources(store) {
  const [routes, lines, points, report] = await Promise.all([
    readFirstJson(store, ['gravel/core.json', 'gravel.core.json']),
    readFirstJson(store, ['gravel/lines.geojson', 'gravel.geojson']),
    readFirstJson(store, ['gravel/points.geojson', 'gravel.points.geojson']),
    readFirstJson(store, ['gravel/report.json', 'gravel-report.json']),
  ])
  return { routes, lines, points, report }
}

export function createGravelHandler(options = {}) {
  const {
    env = process.env,
    store: providedStore = null,
    allowLocalDev = false,
    verifySession = null,
  } = options

  const config = readServerEnv(env)
  const store = providedStore || createPrivateStoreFromEnv(env, { rootDir: root })
  const secrets = [
    config.privateApiToken,
    config.privateSessionSecret,
    config.blobReadWriteToken,
    config.kvRestApiToken,
  ]

  return async function handleGravelRequest(req, res, next) {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (!url.pathname.startsWith('/api/gravel/')) {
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

    try {
      if (url.pathname === '/api/gravel/dataset') {
        const sources = await loadGravelSources(store)
        if (!Array.isArray(sources.routes)) {
          sendJson(res, 200, {
            routes: [],
            lines: EMPTY_COLLECTION,
            points: EMPTY_COLLECTION,
            report: null,
            missing: true,
          })
          return true
        }
        const includePrivate = await includePrivateDatasetFields(req, { env, allowLocalDev, verifySession })
        const lines = sources.lines || EMPTY_COLLECTION
        const points = sources.points || EMPTY_COLLECTION
        sendJson(res, 200, {
          routes: includePrivate ? sources.routes : toPublicGravelRoutes(sources.routes),
          lines: includePrivate ? lines : toPublicFeatureCollection(lines),
          points: includePrivate ? points : toPublicFeatureCollection(points),
          report: sources.report,
          missing: false,
        })
        return true
      }

      sendJson(res, 404, { error: 'Unknown gravel route.' })
      return true
    } catch (error) {
      const message = sanitizeErrorMessage(error, 'Gravel lookup failed.', secrets)
      const missingKey = /PRIVATE_STORAGE_UNCONFIGURED/i.test(message)
      sendJson(res, missingKey ? 503 : 502, { error: message })
      return true
    }
  }
}
