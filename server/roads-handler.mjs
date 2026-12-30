import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  applyPrivateHeaders,
  readServerEnv,
  sanitizeErrorMessage,
  sendJson,
} from './boundary.mjs'
import { createPrivateStoreFromEnv } from './private-storage.mjs'
import { includePrivateDatasetFields, toPublicFeatureCollection, toPublicRoads } from './public-dataset.mjs'
import { toAppNotes, toAppReport, toAppRoads } from '../scripts/roads-app-shape.mjs'
import { displayLineCollection } from '../scripts/roads-display-lines.mjs'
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

async function loadCoreRoadSources(store) {
  const [rawRoads, lines, points, report, notes] = await Promise.all([
    readFirstJson(store, ['roads/core.json', 'roads.core.json']),
    readFirstJson(store, ['roads/lines.geojson', 'roads.geojson']),
    readFirstJson(store, ['roads/points.geojson', 'roads.points.geojson']),
    readFirstJson(store, ['roads/report.json', 'roads-report.json']),
    readFirstJson(store, ['roads/notes.json', 'roads.notes.json']),
  ])
  return { rawRoads, lines, points, report, notes }
}

async function loadStoredNavigation(store) {
  try {
    return await readFirstJson(store, ['roads/navigation.json'])
  } catch {
    // A truncated or hand-broken navigation file must not take down the road list.
    return null
  }
}

async function loadRoadSources(store) {
  const [core, navigation] = await Promise.all([
    loadCoreRoadSources(store),
    loadStoredNavigation(store),
  ])
  return { ...core, navigation }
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

function mapsUrlWaypoints(url) {
  if (!url) return []
  try {
    const waypoints = new URL(url).searchParams.get('waypoints') || ''
    return waypoints ? waypoints.split('|').filter(Boolean) : []
  } catch {
    return []
  }
}

function mapsUrlWaypointCount(url) {
  return mapsUrlWaypoints(url).length
}

function mapsUrlHasExtraVia(url, via) {
  const allowed = new Set((via || []).map((point) => `${point.lat},${point.lon}`))
  return mapsUrlWaypoints(url).some((waypoint) => !allowed.has(waypoint))
}

function mapsUrlParam(url, name) {
  if (!url) return ''
  try {
    return new URL(url).searchParams.get(name) || ''
  } catch {
    return ''
  }
}

function coordKey(point) {
  return point ? `${point.lat},${point.lon}` : ''
}

function mapsUrlMatchesEnds(url, start, end) {
  if (!start || !end) return !url
  return mapsUrlParam(url, 'origin') === coordKey(start)
    && mapsUrlParam(url, 'destination') === coordKey(end)
}

function gpxPointKeys(gpx) {
  if (typeof gpx !== 'string') return []
  const tags = gpx.match(/<(?:trkpt|rtept|wpt)\b[^>]*>/g) || []
  return tags.map((tag) => {
    const lat = /\blat="([^"]+)"/.exec(tag)?.[1]
    const lon = /\blon="([^"]+)"/.exec(tag)?.[1]
    return lat && lon ? `${lat},${lon}` : ''
  }).filter(Boolean)
}

function unmappedGpxMatchesWaypoints(gpx, start, via, end) {
  const required = [start, ...(via || []), end].filter(Boolean).map(coordKey)
  const points = gpxPointKeys(gpx)
  return points.length === required.length && required.every((point, index) => points[index] === point)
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
    const { start, via, end } = roadWaypoints(road)
    if (!mapsUrlMatchesEnds(nav.mapsUrl, start, end)) return true
    if (!mapsUrlMatchesEnds(nav.mapsUrlMobile, start, end)) return true
    if (via.some((point) => !mapsUrlHasVia(nav.mapsUrl, point))) return true
    if (mapsUrlHasExtraVia(nav.mapsUrl, via)) return true
    const mobileVia = mobileSafeVias(via)
    if (mobileVia.some((point) => !mapsUrlHasVia(nav.mapsUrlMobile, point))) return true
    if (mapsUrlHasExtraVia(nav.mapsUrlMobile, mobileVia)) return true
    if (mapsUrlWaypointCount(nav.mapsUrlMobile) > MAPS_MOBILE_WAYPOINT_MAX) return true
    if (!road?.mapped && !unmappedGpxMatchesWaypoints(nav.gpx, start, via, end)) return true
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

function gpxRequestId(url) {
  const id = String(url.searchParams.get('id') || '').trim()
  return /^[a-z0-9-]+$/.test(id) ? id : ''
}

function redirectGpxFailure(res, roadId) {
  const params = new URLSearchParams()
  params.set('dataset', 'roads')
  if (roadId) params.set('road', roadId)
  params.set('gpxError', '1')
  res.statusCode = 302
  res.setHeader('Location', `/?${params.toString()}`)
  applyPrivateHeaders(res)
  res.end()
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

    const gpxRequest = url.pathname === '/api/roads/gpx'
    const gpxId = gpxRequest ? gpxRequestId(url) : ''

    if (req.method !== 'GET') {
      if (gpxRequest) {
        redirectGpxFailure(res, gpxId)
        return true
      }
      sendJson(res, 405, { error: 'Use GET.' })
      return true
    }

    if (store.driver === 'unconfigured') {
      if (gpxRequest) {
        redirectGpxFailure(res, gpxId)
        return true
      }
      sendJson(res, 503, {
        error: 'Private storage is not configured on this deployment.',
        code: 'PRIVATE_STORAGE_UNCONFIGURED',
      })
      return true
    }

    try {
      if (url.pathname === '/api/roads/dataset') {
        const sources = await loadCoreRoadSources(store)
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
        const includePrivate = await includePrivateDatasetFields(req, { env, allowLocalDev, verifySession })
        const roads = toAppRoads(sources.rawRoads, lineCollection)
        const lines = displayLineCollection(lineCollection)
        const points = sources.points || EMPTY_COLLECTION
        sendJson(res, 200, {
          roads: includePrivate ? roads : toPublicRoads(roads),
          lines: includePrivate ? lines : toPublicFeatureCollection(lines),
          points: includePrivate ? points : toPublicFeatureCollection(points),
          report: toAppReport(sources.report),
          notes: includePrivate && sources.notes ? toAppNotes(sources.notes) : null,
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

      if (gpxRequest) {
        if (!gpxId) {
          redirectGpxFailure(res, '')
          return true
        }
        const sources = await loadRoadSources(store)
        const asset = navigationAsset(sources)
        const road = asset?.roads?.find((item) => item.id === gpxId)
        if (!road?.gpx) {
          redirectGpxFailure(res, gpxId)
          return true
        }
        sendGpx(res, `${gpxId}.gpx`, road.gpx)
        return true
      }

      sendJson(res, 404, { error: 'Unknown roads route.' })
      return true
    } catch (error) {
      if (gpxRequest) {
        redirectGpxFailure(res, gpxId)
        return true
      }
      const message = sanitizeErrorMessage(error, 'Road lookup failed.', secrets)
      const missingKey = /PRIVATE_STORAGE_UNCONFIGURED/i.test(message)
      sendJson(res, missingKey ? 503 : 502, { error: message })
      return true
    }
  }
}
