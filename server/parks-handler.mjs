import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadParkImage } from '../scripts/sources/europeana.mjs'
import { loadParkTrails } from '../scripts/sources/osm-trails.mjs'
import {
  authorizePrivateRequest,
  readServerEnv,
  sanitizeErrorMessage,
  sendJson,
} from './boundary.mjs'
import { createPrivateStoreFromEnv } from './private-storage.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const EMPTY_COLLECTION = Object.freeze({ type: 'FeatureCollection', features: [] })
const PARK_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/

async function readOutlines(store) {
  return (await store.getJson('parks/osm-outlines.geojson')) || (await store.getJson('osm/outlines.geojson'))
}

async function readParkGeometry(store, parkId) {
  const polygons = await store.getJson('parks/polygons.geojson')
  const polygonHit = polygons?.features?.find((feature) => String(feature.properties?.id) === parkId)
  if (polygonHit?.geometry) return polygonHit.geometry

  const outlines = await readOutlines(store)
  const outlineHit = outlines?.features?.find((feature) => String(feature.properties?.id) === parkId)
  if (outlineHit?.geometry) return outlineHit.geometry

  return null
}

export function createParksHandler(options = {}) {
  const {
    env = process.env,
    europeanaKey,
    store: providedStore = null,
    allowLocalDev = false,
    verifySession = null,
    loadParkImageImpl = loadParkImage,
    loadParkTrailsImpl = loadParkTrails,
  } = options

  const config = readServerEnv(env)
  const effectiveEuropeanaKey = europeanaKey ?? config.europeanaApiKey
  const store = providedStore || createPrivateStoreFromEnv(env, { rootDir: root })
  const secrets = [
    effectiveEuropeanaKey,
    config.protectedPlanetToken,
    config.privateApiToken,
    config.privateSessionSecret,
    config.blobReadWriteToken,
    config.kvRestApiToken,
  ]

  return async function handleParksRequest(req, res, next) {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (!url.pathname.startsWith('/api/parks/')) {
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
      if (url.pathname === '/api/parks/dataset') {
        const [parks, polygons, points, report, outlines] = await Promise.all([
          store.getJson('parks/core.json'),
          store.getJson('parks/polygons.geojson'),
          store.getJson('parks/points.geojson'),
          store.getJson('parks/report.json'),
          readOutlines(store),
        ])
        if (!Array.isArray(parks) || !polygons || !points) {
          sendJson(res, 200, {
            parks: [],
            polygons: EMPTY_COLLECTION,
            points: EMPTY_COLLECTION,
            outlines: EMPTY_COLLECTION,
            report: null,
            missing: true,
          })
          return true
        }
        sendJson(res, 200, {
          parks,
          polygons,
          points,
          outlines: outlines || EMPTY_COLLECTION,
          report: report || null,
          missing: false,
        })
        return true
      }

      if (url.pathname === '/api/parks/osm-outlines') {
        const outlines = await readOutlines(store)
        sendJson(res, 200, outlines || EMPTY_COLLECTION)
        return true
      }

      if (url.pathname !== '/api/parks/europeana' && url.pathname !== '/api/parks/trails') {
        sendJson(res, 404, { error: 'Unknown parks route.' })
        return true
      }

      const parkId = (url.searchParams.get('id') || '').trim()
      if (!parkId || !PARK_ID_PATTERN.test(parkId)) {
        sendJson(res, 400, { error: 'Pass a valid park id.' })
        return true
      }

      const parks = (await store.getJson('parks/core.json')) || []
      const park = Array.isArray(parks) ? parks.find((item) => String(item.id) === parkId) : null
      if (!park) {
        sendJson(res, 404, { error: 'Unknown park id.' })
        return true
      }

      if (url.pathname === '/api/parks/europeana') {
        const result = await loadParkImageImpl({
          park,
          apiKey: effectiveEuropeanaKey,
          store,
          refresh: url.searchParams.get('refresh') === '1',
        })
        sendJson(res, 200, result)
        return true
      }

      const trails = await loadParkTrailsImpl({
        park,
        geometry: await readParkGeometry(store, parkId),
        store,
        refresh: url.searchParams.get('refresh') === '1',
      })
      sendJson(res, 200, trails)
      return true
    } catch (error) {
      const message = sanitizeErrorMessage(error, 'Park lookup failed.', secrets)
      const missingKey = /EUROPEANA_API_KEY|API key|PRIVATE_STORAGE_UNCONFIGURED/i.test(message)
      sendJson(res, missingKey ? 503 : 502, { error: message })
      return true
    }
  }
}
