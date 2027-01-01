import { createHash, randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  authenticateUserSession,
  readJsonBody,
  readServerEnv,
  sanitizeErrorMessage,
  sendJson,
  userStorageKey,
} from './boundary.mjs'
import { createPrivateStoreFromEnv } from './private-storage.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const RADIANS = Math.PI / 180
const EARTH_KM = 6371
const VALID_MODES = new Set(['walking', 'driving'])

export const ORS_ATTRIBUTION = Object.freeze({
  provider: 'openrouteservice',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  text: '© openrouteservice.org by HeiGIT | Map data © OpenStreetMap contributors',
  osmUrl: 'https://www.openstreetmap.org/copyright',
  savePermitted: true,
})

export const VALHALLA_ATTRIBUTION = Object.freeze({
  provider: 'valhalla',
  license: 'ODbL 1.0',
  licenseUrl: 'https://opendatacommons.org/licenses/odbl/',
  text: 'Routing via Valhalla | Map data © OpenStreetMap contributors',
  osmUrl: 'https://www.openstreetmap.org/copyright',
  savePermitted: true,
})

export const ROUTING_UNAVAILABLE_MESSAGE =
  'Walking and driving routes cannot be calculated on this site right now. The straight-line estimate and the map links still work.'

export const ORS_DIRECTIONS_BASE = 'https://api.heigit.org/openrouteservice/v2/directions'

export function haversineKm(a, b) {
  const h =
    Math.sin(((a.lat - b.lat) * RADIANS) / 2) ** 2 +
    Math.cos(a.lat * RADIANS) *
      Math.cos(b.lat * RADIANS) *
      Math.sin(((a.lon - b.lon) * RADIANS) / 2) ** 2
  return 2 * EARTH_KM * Math.asin(Math.sqrt(Math.min(1, h)))
}

function isValidPoint(point) {
  return (
    point &&
    typeof point === 'object' &&
    typeof point.lat === 'number' &&
    typeof point.lon === 'number' &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lon) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lon >= -180 &&
    point.lon <= 180
  )
}

export function resolveRoutingStops(stops) {
  const resolved = []
  const unconfirmed = []

  for (let index = 0; index < stops.length; index += 1) {
    const stop = stops[index]
    if (!stop || typeof stop !== 'object') {
      unconfirmed.push({ index, key: `stop-${index}`, name: `Stop ${index + 1}`, reason: 'Invalid stop record.' })
      continue
    }
    const key = String(stop.key || `stop-${index}`).trim()
    const name = String(stop.name || key).trim()

    if (isValidPoint(stop.confirmedEntrance)) {
      resolved.push({
        key,
        name,
        lat: stop.confirmedEntrance.lat,
        lon: stop.confirmedEntrance.lon,
        source: 'verified-entrance',
        entranceLabel: typeof stop.confirmedEntrance.label === 'string' ? stop.confirmedEntrance.label : undefined,
      })
      continue
    }

    const isCityOnly = stop.locationPrecision === 'city-only'
    if (!isCityOnly && isValidPoint(stop.point)) {
      resolved.push({
        key,
        name,
        lat: stop.point.lat,
        lon: stop.point.lon,
        source: 'confirmed-location',
      })
      continue
    }

    if (stop.cityOnlyConfirmed === true) {
      const target = isValidPoint(stop.confirmedPoint)
        ? stop.confirmedPoint
        : isValidPoint(stop.point)
          ? stop.point
          : null
      if (target) {
        resolved.push({
          key,
          name,
          lat: target.lat,
          lon: target.lon,
          source: 'confirmed-city-centre',
        })
        continue
      }
    }

    unconfirmed.push({
      index,
      key,
      name,
      city: typeof stop.city === 'string' ? stop.city : undefined,
      reason: isCityOnly
        ? 'City-only suggestion requires explicit user confirmation before routing.'
        : 'Stop does not have confirmed coordinates.',
    })
  }

  return { resolved, unconfirmed }
}

export function computeStopFingerprint(resolvedStops, mode) {
  const canonical = JSON.stringify({
    mode,
    stops: resolvedStops.map((stop) => [
      stop.key,
      Number(stop.lat).toFixed(5),
      Number(stop.lon).toFixed(5),
    ]),
  })
  return createHash('sha256').update(canonical).digest('hex').slice(0, 24)
}

export function decodePolyline6(encoded, precision = 1e6) {
  const coords = []
  let index = 0
  let lat = 0
  let lon = 0
  const str = String(encoded || '')

  while (index < str.length) {
    let shift = 0
    let result = 0
    let byte = 0
    do {
      byte = str.charCodeAt(index++) - 63
      result |= (byte & 0x1f) << shift
      shift += 5
    } while (byte >= 0x20 && index < str.length)
    lat += result & 1 ? ~(result >> 1) : result >> 1

    shift = 0
    result = 0
    do {
      byte = str.charCodeAt(index++) - 63
      result |= (byte & 0x1f) << shift
      shift += 5
    } while (byte >= 0x20 && index < str.length)
    lon += result & 1 ? ~(result >> 1) : result >> 1

    coords.push([lon / precision, lat / precision])
  }
  return coords
}

async function fetchOpenRouteService({ resolvedStops, mode, apiKey, fetchImpl }) {
  const profile = mode === 'walking' ? 'foot-walking' : 'driving-car'
  const endpoint = `${ORS_DIRECTIONS_BASE}/${profile}/geojson`
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: apiKey,
      'Content-Type': 'application/json; charset=utf-8',
      Accept: 'application/json, application/geo+json',
    },
    body: JSON.stringify({
      coordinates: resolvedStops.map((stop) => [stop.lon, stop.lat]),
      instructions: true,
      elevation: false,
    }),
  })
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`OpenRouteService returned HTTP ${response.status}${detail ? `: ${detail.slice(0, 180)}` : ''}`)
  }

  const data = await response.json()
  const feature = data?.features?.[0]
  if (!feature || feature.geometry?.type !== 'LineString' || !Array.isArray(feature.geometry.coordinates)) {
    throw new Error('OpenRouteService returned an invalid route geometry.')
  }

  const segments = Array.isArray(feature.properties?.segments) ? feature.properties.segments : []
  const legs = []
  let totalRoutedDistanceKm = 0
  let totalRoutedDurationMin = 0
  let totalStraightLineDistanceKm = 0

  for (let i = 0; i < resolvedStops.length - 1; i += 1) {
    const from = resolvedStops[i]
    const to = resolvedStops[i + 1]
    const segment = segments[i] || {}
    const routedDistanceKm = Number(((Number(segment.distance) || 0) / 1000).toFixed(3))
    const routedDurationMin = Number(((Number(segment.duration) || 0) / 60).toFixed(1))
    const straightLineDistanceKm = Number(haversineKm(from, to).toFixed(3))
    const steps = Array.isArray(segment.steps)
      ? segment.steps.map((step) => ({
          instruction: String(step.instruction || '').trim(),
          distanceM: Math.round(Number(step.distance) || 0),
          durationS: Math.round(Number(step.duration) || 0),
          ...(step.name && step.name !== '-' ? { name: String(step.name) } : {}),
        }))
      : []

    totalRoutedDistanceKm += routedDistanceKm
    totalRoutedDurationMin += routedDurationMin
    totalStraightLineDistanceKm += straightLineDistanceKm

    legs.push({
      fromStopKey: from.key,
      toStopKey: to.key,
      fromName: from.name,
      toName: to.name,
      fromSource: from.source,
      toSource: to.source,
      routedDistanceKm,
      routedDurationMin,
      straightLineDistanceKm,
      steps,
    })
  }

  return {
    geometry: {
      type: 'LineString',
      coordinates: feature.geometry.coordinates,
    },
    legs,
    totalRoutedDistanceKm: Number(totalRoutedDistanceKm.toFixed(3)),
    totalRoutedDurationMin: Number(totalRoutedDurationMin.toFixed(1)),
    totalStraightLineDistanceKm: Number(totalStraightLineDistanceKm.toFixed(3)),
    attribution: { ...ORS_ATTRIBUTION },
  }
}

async function fetchValhallaRoute({ resolvedStops, mode, valhallaUrl, fetchImpl }) {
  const endpoint = `${valhallaUrl.replace(/\/+$/, '')}/route`
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      locations: resolvedStops.map((stop) => ({ lat: stop.lat, lon: stop.lon })),
      costing: mode === 'walking' ? 'pedestrian' : 'auto',
      directions_options: { units: 'kilometers' },
    }),
  })
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`Valhalla returned HTTP ${response.status}${detail ? `: ${detail.slice(0, 180)}` : ''}`)
  }

  const data = await response.json()
  const rawLegs = Array.isArray(data?.trip?.legs) ? data.trip.legs : []
  if (rawLegs.length !== resolvedStops.length - 1) {
    throw new Error('Valhalla returned unexpected leg count.')
  }

  const coordinates = []
  const legs = []
  let totalRoutedDistanceKm = 0
  let totalRoutedDurationMin = 0
  let totalStraightLineDistanceKm = 0

  for (let i = 0; i < rawLegs.length; i += 1) {
    const from = resolvedStops[i]
    const to = resolvedStops[i + 1]
    const rawLeg = rawLegs[i]
    const legCoords = decodePolyline6(rawLeg.shape)
    if (coordinates.length > 0 && legCoords.length > 0) {
      coordinates.push(...legCoords.slice(1))
    } else {
      coordinates.push(...legCoords)
    }

    const routedDistanceKm = Number((Number(rawLeg.summary?.length) || 0).toFixed(3))
    const routedDurationMin = Number(((Number(rawLeg.summary?.time) || 0) / 60).toFixed(1))
    const straightLineDistanceKm = Number(haversineKm(from, to).toFixed(3))
    const steps = Array.isArray(rawLeg.maneuvers)
      ? rawLeg.maneuvers.map((maneuver) => ({
          instruction: String(maneuver.instruction || '').trim(),
          distanceM: Math.round((Number(maneuver.length) || 0) * 1000),
          durationS: Math.round(Number(maneuver.time) || 0),
          ...(Array.isArray(maneuver.street_names) && maneuver.street_names.length
            ? { name: maneuver.street_names.join(' / ') }
            : {}),
        }))
      : []

    totalRoutedDistanceKm += routedDistanceKm
    totalRoutedDurationMin += routedDurationMin
    totalStraightLineDistanceKm += straightLineDistanceKm

    legs.push({
      fromStopKey: from.key,
      toStopKey: to.key,
      fromName: from.name,
      toName: to.name,
      fromSource: from.source,
      toSource: to.source,
      routedDistanceKm,
      routedDurationMin,
      straightLineDistanceKm,
      steps,
    })
  }

  return {
    geometry: {
      type: 'LineString',
      coordinates,
    },
    legs,
    totalRoutedDistanceKm: Number(totalRoutedDistanceKm.toFixed(3)),
    totalRoutedDurationMin: Number(totalRoutedDurationMin.toFixed(1)),
    totalStraightLineDistanceKm: Number(totalStraightLineDistanceKm.toFixed(3)),
    attribution: { ...VALHALLA_ATTRIBUTION },
  }
}

export async function calculateRouteWithProvider({
  resolvedStops,
  mode,
  orsApiKey,
  valhallaUrl,
  fetchImpl = fetch,
}) {
  if (orsApiKey) {
    return fetchOpenRouteService({ resolvedStops, mode, apiKey: orsApiKey, fetchImpl })
  }
  if (valhallaUrl) {
    return fetchValhallaRoute({ resolvedStops, mode, valhallaUrl, fetchImpl })
  }
  const error = new Error(ROUTING_UNAVAILABLE_MESSAGE)
  error.code = 'ROUTING_UNCONFIGURED'
  throw error
}

function sanitizeSavedRoute(raw, nowIso) {
  if (!raw || typeof raw !== 'object') return null
  if (!VALID_MODES.has(raw.mode)) return null
  if (raw.geometry?.type !== 'LineString' || !Array.isArray(raw.geometry.coordinates) || raw.geometry.coordinates.length < 2) {
    return null
  }
  if (
    !raw.attribution ||
    raw.attribution.savePermitted !== true ||
    typeof raw.attribution.text !== 'string' ||
    !raw.attribution.text.trim() ||
    typeof raw.attribution.license !== 'string' ||
    !raw.attribution.license.trim()
  ) {
    return null
  }

  const id = String(raw.id || `route_${randomBytes(6).toString('hex')}`).trim().slice(0, 80)
  const tripId = String(raw.tripId || '').trim().slice(0, 80)
  const stopFingerprint = String(raw.stopFingerprint || '').trim().slice(0, 64)
  if (!stopFingerprint) return null

  return {
    id,
    tripId,
    name: String(raw.name || 'Saved route').trim().slice(0, 140),
    mode: raw.mode,
    stopFingerprint,
    stops: Array.isArray(raw.stops)
      ? raw.stops.slice(0, 25).map((stop) => ({
          key: String(stop.key || '').slice(0, 240),
          name: String(stop.name || '').slice(0, 200),
          lat: Number(stop.lat),
          lon: Number(stop.lon),
          source: String(stop.source || 'confirmed-location').slice(0, 40),
          ...(stop.entranceLabel ? { entranceLabel: String(stop.entranceLabel).slice(0, 120) } : {}),
        }))
      : [],
    geometry: {
      type: 'LineString',
      coordinates: raw.geometry.coordinates.slice(0, 20000).map((coord) => [Number(coord[0]), Number(coord[1])]),
    },
    legs: Array.isArray(raw.legs) ? raw.legs.slice(0, 24) : [],
    totalRoutedDistanceKm: Number(raw.totalRoutedDistanceKm) || 0,
    totalRoutedDurationMin: Number(raw.totalRoutedDurationMin) || 0,
    totalStraightLineDistanceKm: Number(raw.totalStraightLineDistanceKm) || 0,
    attribution: {
      provider: String(raw.attribution.provider || 'unknown').slice(0, 64),
      license: String(raw.attribution.license).slice(0, 64),
      licenseUrl: typeof raw.attribution.licenseUrl === 'string' ? raw.attribution.licenseUrl.slice(0, 300) : '',
      text: String(raw.attribution.text).slice(0, 300),
      osmUrl: typeof raw.attribution.osmUrl === 'string' ? raw.attribution.osmUrl.slice(0, 300) : 'https://www.openstreetmap.org/copyright',
      savePermitted: true,
    },
    calculatedAt: typeof raw.calculatedAt === 'string' && raw.calculatedAt ? raw.calculatedAt : nowIso,
    savedAt: typeof raw.savedAt === 'string' && raw.savedAt ? raw.savedAt : nowIso,
  }
}

export function createRoutingHandler(options = {}) {
  const {
    env = process.env,
    store: providedStore = null,
    fetchImpl = fetch,
    nowMs = () => Date.now(),
  } = options

  const config = readServerEnv(env)
  const store = providedStore || createPrivateStoreFromEnv(env, { rootDir: root })
  const secrets = [
    config.orsApiKey,
    config.privateSessionSecret,
    config.privateApiToken,
    config.blobReadWriteToken,
    config.kvRestApiToken,
  ]

  function resolveNowIso() {
    const ms = typeof nowMs === 'function' ? nowMs() : Number(nowMs)
    return new Date(ms).toISOString()
  }

  return async function handleRoutingRequest(req, res, next) {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (!url.pathname.startsWith('/api/routes/')) {
      if (typeof next === 'function') next()
      return false
    }

    if (url.pathname === '/api/routes/status') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'Use GET.' })
        return true
      }
      sendJson(res, 200, {
        available: Boolean(config.orsApiKey || config.valhallaUrl),
      })
      return true
    }

    const ms = typeof nowMs === 'function' ? nowMs() : Number(nowMs)
    const auth = authenticateUserSession(req, { env, nowMs: ms })
    if (!auth.ok) {
      sendJson(res, auth.status, { code: auth.code, error: auth.error })
      return true
    }

    const requestedUserId = (url.searchParams.get('userId') || '').trim()
    if (requestedUserId && requestedUserId !== auth.userId) {
      sendJson(res, 403, {
        code: 'FORBIDDEN',
        error: 'You do not have permission to access another user’s routes.',
      })
      return true
    }

    if (url.pathname === '/api/routes/calculate') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Use POST.' })
        return true
      }

      let body
      try {
        body = await readJsonBody(req, { maxBytes: 128 * 1024 })
      } catch (error) {
        sendJson(res, error.status || 400, { error: error.message || 'Invalid JSON body.' })
        return true
      }

      const mode = String(body?.mode || '').trim().toLowerCase()
      if (!VALID_MODES.has(mode)) {
        sendJson(res, 400, { code: 'INVALID_MODE', error: 'Route mode must be "walking" or "driving".' })
        return true
      }

      const stops = Array.isArray(body?.stops) ? body.stops : []
      if (stops.length < 2 || stops.length > 25) {
        sendJson(res, 400, { code: 'INVALID_STOPS', error: 'Provide between 2 and 25 stops to calculate a route.' })
        return true
      }

      const { resolved, unconfirmed } = resolveRoutingStops(stops)
      if (unconfirmed.length > 0) {
        sendJson(res, 400, {
          code: 'CITY_CONFIRMATION_REQUIRED',
          error: 'Confirm city-only suggestions before calculating a route.',
          unconfirmedStops: unconfirmed,
        })
        return true
      }

      try {
        const computed = await calculateRouteWithProvider({
          resolvedStops: resolved,
          mode,
          orsApiKey: config.orsApiKey,
          valhallaUrl: config.valhallaUrl,
          fetchImpl,
        })
        const nowIso = resolveNowIso()
        const route = {
          id: `route_${randomBytes(6).toString('hex')}`,
          tripId: typeof body?.tripId === 'string' ? body.tripId.trim().slice(0, 80) : '',
          name: typeof body?.name === 'string' && body.name.trim()
            ? body.name.trim().slice(0, 140)
            : `${mode === 'walking' ? 'Walking' : 'Driving'} route`,
          mode,
          stopFingerprint: computeStopFingerprint(resolved, mode),
          stops: resolved,
          ...computed,
          calculatedAt: nowIso,
        }
        sendJson(res, 200, { ok: true, route })
        return true
      } catch (error) {
        const message = sanitizeErrorMessage(error, 'Route calculation failed.', secrets)
        const status = error.code === 'ROUTING_UNCONFIGURED' ? 503 : 502
        sendJson(res, status, { code: error.code || 'ROUTING_FAILED', error: message })
        return true
      }
    }

    if (url.pathname === '/api/routes/saved') {
      if (store.driver === 'unconfigured') {
        sendJson(res, 503, {
          code: 'PRIVATE_STORAGE_UNCONFIGURED',
          error: 'Private storage is not configured on this deployment.',
        })
        return true
      }

      const routesKey = userStorageKey(auth.userId, 'routes.json')

      try {
        if (req.method === 'GET') {
          const saved = await store.getJson(routesKey)
          const routes = Array.isArray(saved?.routes) ? saved.routes : []
          sendJson(res, 200, { userId: auth.userId, routes })
          return true
        }

        if (req.method === 'POST') {
          let body
          try {
            body = await readJsonBody(req, { maxBytes: 2 * 1024 * 1024 })
          } catch (error) {
            sendJson(res, error.status || 400, { error: error.message || 'Invalid JSON body.' })
            return true
          }

          if (body?.userId && String(body.userId) !== auth.userId) {
            sendJson(res, 403, { code: 'FORBIDDEN', error: 'Cannot save routes to another user’s account.' })
            return true
          }

          const nowIso = resolveNowIso()
          const candidate = sanitizeSavedRoute(body?.route || body, nowIso)
          if (!candidate) {
            sendJson(res, 400, {
              code: 'ROUTE_SAVE_NOT_PERMITTED',
              error: 'Only valid routes with cleared reuse attribution may be saved.',
            })
            return true
          }

          const current = await store.getJson(routesKey)
          const existing = Array.isArray(current?.routes) ? current.routes : []
          const filtered = existing.filter((item) => item.id !== candidate.id)
          const nextRoutes = [candidate, ...filtered].slice(0, 50)
          await store.putJson(routesKey, {
            schemaVersion: 1,
            updatedAt: nowIso,
            routes: nextRoutes,
          })
          sendJson(res, 201, { ok: true, route: candidate, routes: nextRoutes })
          return true
        }

        if (req.method === 'DELETE') {
          const routeId = (url.searchParams.get('id') || '').trim()
          if (!routeId) {
            sendJson(res, 400, { error: 'Pass a route id to delete.' })
            return true
          }
          const current = await store.getJson(routesKey)
          const existing = Array.isArray(current?.routes) ? current.routes : []
          const nextRoutes = existing.filter((item) => item.id !== routeId)
          await store.putJson(routesKey, {
            schemaVersion: 1,
            updatedAt: resolveNowIso(),
            routes: nextRoutes,
          })
          sendJson(res, 200, { ok: true, routes: nextRoutes })
          return true
        }

        sendJson(res, 405, { error: 'Use GET, POST, or DELETE.' })
        return true
      } catch (error) {
        const message = sanitizeErrorMessage(error, 'Could not access saved routes.', secrets)
        sendJson(res, 502, { error: message })
        return true
      }
    }

    sendJson(res, 404, { error: 'Unknown routes endpoint.' })
    return true
  }
}
