import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  authorizePrivateRequest,
  readServerEnv,
  sanitizeErrorMessage,
  sendJson,
} from './boundary.mjs'
import { createPrivateStoreFromEnv } from './private-storage.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const EMPTY_COLLECTION = Object.freeze({ type: 'FeatureCollection', features: [] })

export function createRoadsHandler(options = {}) {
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

  return async function handleRoadsRequest(req, res, next) {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (!url.pathname.startsWith('/api/roads/')) {
      if (typeof next === 'function') next()
      return false
    }

    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Use GET.' })
      return true
    }

    const auth = await authorizePrivateRequest(req, { env, allowLocalDev, verifySession })
    if (!auth.ok) {
      sendJson(res, auth.status, { error: auth.error, code: auth.code })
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
      if (url.pathname === '/api/roads/dataset') {
        const [roads, lines, points, report, notes] = await Promise.all([
          store.getJson('roads/core.json'),
          store.getJson('roads/lines.geojson'),
          store.getJson('roads/points.geojson'),
          store.getJson('roads/report.json'),
          store.getJson('roads/notes.json'),
        ])
        if (!Array.isArray(roads)) {
          sendJson(res, 200, {
            roads: [],
            lines: EMPTY_COLLECTION,
            points: EMPTY_COLLECTION,
            report: null,
            notes: null,
            missing: true,
          })
          return true
        }
        sendJson(res, 200, {
          roads,
          lines: lines || EMPTY_COLLECTION,
          points: points || EMPTY_COLLECTION,
          report: report || null,
          notes: notes || null,
          missing: false,
        })
        return true
      }

      sendJson(res, 404, { error: 'Unknown roads route.' })
      return true
    } catch (error) {
      const message = sanitizeErrorMessage(error, 'Road lookup failed.', secrets)
      const missingKey = /PRIVATE_STORAGE_UNCONFIGURED/i.test(message)
      sendJson(res, missingKey ? 503 : 502, { error: message })
      return true
    }
  }
}
