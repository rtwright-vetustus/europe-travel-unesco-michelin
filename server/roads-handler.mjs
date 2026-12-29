import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  applyPrivateHeaders,
  authorizePrivateRequest,
  readServerEnv,
  sanitizeErrorMessage,
  sendJson,
} from './boundary.mjs'
import { createPrivateStoreFromEnv } from './private-storage.mjs'
import { toAppNotes, toAppReport, toAppRoads } from '../scripts/roads-app-shape.mjs'
import {
  buildNavigationAsset,
  buildRoadGpx,
  MAPS_MOBILE_WAYPOINT_MAX,
  mobileSafeVias,
  navigationForClient,
  roadWaypoints,
} from '../scripts/roads-navigation.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const EMPTY_COLLECTION = Object.freeze({ type: 'FeatureCollection', features: [] })

async function readFirstJson(store, keys) {
  for (const key of keys) {
    const value = await store.getJson(key)
    if (value != null) return value
  }
  return null
}

async function loadRoadSources(store) {
  const [rawRoads, lines, points, report, notes, navigation] = await Promise.all([
    readFirstJson(store, ['roads/core.json', 'roads.core.json']),
    readFirstJson(store, ['roads/lines.geojson', 'roads.geojson']),
    readFirstJson(store, ['roads/points.geojson', 'roads.points.geojson']),
    readFirstJson(store, ['roads/report.json', 'roads-report.json']),
    readFirstJson(store, ['roads/notes.json', 'roads.notes.json']),
    readFirstJson(store, ['roads/navigation.json']),
  ])
  return { rawRoads, lines, points, report, notes, navigation }
}

function mapsUrlHasVia(url, point) {
  if (!url || !point) return false
  try {
    const waypoints = new URL(url).searchParams.get('waypoints') || ''
    return waypoints.split('|').includes(`${point.lat},${point.lon}`)
  } catch {
    return false
  }
}

function gpxHasPoint(gpx, point) {
  if (typeof gpx !== 'string' || !point) return false
  const lat = String(point.lat)
  const lon = String(point.lon)
  const tags = gpx.match(/<(?:trkpt|rtept|wpt)\b[^>]*>/g) || []
  return tags.some((tag) => tag.includes(`lat="${lat}"`) && tag.includes(`lon="${lon}"`))
}

function mapsUrlWaypointCount(url) {
  if (!url) return 0
  try {
    const waypoints = new URL(url).searchParams.get('waypoints') || ''
    return waypoints ? waypoints.split('|').filter(Boolean).length : 0
  } catch {
    return 0
  }
}

function lineGeometryById(lines) {
  const geometryById = new Map()
  for (const feature of lines?.features || []) {
    const id = feature?.properties?.id
    if (id) geometryById.set(String(id), feature.geometry)
  }
  return geometryById
}

function storedNavigationIsStale(stored, rawRoads, lines) {
  if (!stored || !Array.isArray(stored.roads)) return true
  if (!Array.isArray(rawRoads)) return false
  const byId = new Map(stored.roads.map((road) => [String(road?.id || ''), road]))
  const geometryById = lineGeometryById(lines)
  for (const road of rawRoads) {
    const nav = byId.get(String(road?.id || ''))
    if (!nav) return true
    if (typeof nav.gpx !== 'string' || !nav.gpx.trim()) return true
    const { via } = roadWaypoints(road)
    if (via.some((point) => !mapsUrlHasVia(nav.mapsUrl, point))) return true
    if (mobileSafeVias(via).some((point) => !mapsUrlHasVia(nav.mapsUrlMobile, point))) return true
    if (mapsUrlWaypointCount(nav.mapsUrlMobile) > MAPS_MOBILE_WAYPOINT_MAX) return true
    if (!road?.mapped && via.some((point) => !gpxHasPoint(nav.gpx, point))) return true
    if (road?.mapped) {
      const expected = buildRoadGpx(road, geometryById.get(String(road?.id || '')))
      if (!expected || nav.gpx !== expected.gpx) return true
    }
  }
  return false
}

function navigationAsset(sources) {
  const rebuilt = Array.isArray(sources.rawRoads)
    ? buildNavigationAsset(sources.rawRoads, sources.lines || EMPTY_COLLECTION)
    : null
  if (
    sources.navigation &&
    Array.isArray(sources.navigation.roads) &&
    !storedNavigationIsStale(sources.navigation, sources.rawRoads, sources.lines)
  ) {
    return sources.navigation
  }
  return rebuilt
}

function sendGpx(res, filename, gpx) {
  res.statusCode = 200
  res.setHeader('Content-Type', 'application/gpx+xml; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  applyPrivateHeaders(res)
  res.end(gpx)
}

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
        const sources = await loadRoadSources(store)
        if (!Array.isArray(sources.rawRoads)) {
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
        const lineCollection = sources.lines || EMPTY_COLLECTION
        sendJson(res, 200, {
          roads: toAppRoads(sources.rawRoads, lineCollection),
          lines: lineCollection,
          points: sources.points || EMPTY_COLLECTION,
          report: toAppReport(sources.report),
          notes: sources.notes ? toAppNotes(sources.notes) : null,
          missing: false,
        })
        return true
      }

      if (url.pathname === '/api/roads/navigation') {
        const sources = await loadRoadSources(store)
        const asset = navigationAsset(sources)
        if (!asset) {
          sendJson(res, 200, { roads: [], missing: true })
          return true
        }
        sendJson(res, 200, {
          roads: navigationForClient(asset),
          missing: false,
        })
        return true
      }

      if (url.pathname === '/api/roads/gpx') {
        const id = String(url.searchParams.get('id') || '').trim()
        if (!/^[a-z0-9-]+$/.test(id)) {
          sendJson(res, 400, { error: 'Pass a valid road id.' })
          return true
        }
        const sources = await loadRoadSources(store)
        const asset = navigationAsset(sources)
        const road = asset?.roads?.find((item) => item.id === id)
        if (!road?.gpx) {
          sendJson(res, 404, { error: 'No GPX is stored for that road.' })
          return true
        }
        sendGpx(res, `${id}.gpx`, road.gpx)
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
