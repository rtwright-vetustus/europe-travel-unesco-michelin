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
const VALID_KINDS = new Set(['UNESCO', 'Park', 'Archaeology', 'Road', 'Restaurant', 'Hotel', 'Tourism', 'Custom'])

function isFinitePoint(point) {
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

function sanitizePoint(point) {
  if (!isFinitePoint(point)) return undefined
  return { lat: Number(point.lat), lon: Number(point.lon) }
}

function sanitizeEntrance(entrance) {
  if (!isFinitePoint(entrance)) return null
  return {
    lat: Number(entrance.lat),
    lon: Number(entrance.lon),
    label: typeof entrance.label === 'string' ? entrance.label.trim().slice(0, 120) : undefined,
    source: typeof entrance.source === 'string' ? entrance.source.trim().slice(0, 80) : 'verified',
    verified: entrance.verified !== false,
  }
}

function sanitizeStop(raw, nowIso) {
  if (!raw || typeof raw !== 'object') return null
  const key = String(raw.key || '').trim().slice(0, 240)
  const name = String(raw.name || '').trim().slice(0, 200)
  if (!key || !name) return null
  const kind = VALID_KINDS.has(raw.kind) ? raw.kind : 'Custom'
  const point = sanitizePoint(raw.point)
  const confirmedPoint = sanitizePoint(raw.confirmedPoint)
  const confirmedEntrance = sanitizeEntrance(raw.confirmedEntrance)
  const precision =
    raw.locationPrecision === 'city-only'
      ? 'city-only'
      : point || confirmedEntrance
        ? 'confirmed'
        : 'city-only'

  return {
    id: String(raw.id || `stop_${key}`).slice(0, 120),
    key,
    name,
    kind,
    url: typeof raw.url === 'string' ? raw.url.trim().slice(0, 600) : '',
    ...(typeof raw.city === 'string' && raw.city.trim() ? { city: raw.city.trim().slice(0, 120) } : {}),
    ...(point ? { point } : {}),
    locationPrecision: precision,
    ...(confirmedEntrance ? { confirmedEntrance } : {}),
    cityOnlyConfirmed: Boolean(raw.cityOnlyConfirmed && (confirmedPoint || point)),
    ...(confirmedPoint ? { confirmedPoint } : {}),
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 1000) : '',
    revision: Math.max(1, Math.floor(Number(raw.revision) || 1)),
    addedAt: typeof raw.addedAt === 'string' && raw.addedAt ? raw.addedAt : nowIso,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : nowIso,
  }
}

function sanitizeTrip(raw, nowIso) {
  if (!raw || typeof raw !== 'object') return null
  const id = String(raw.id || '').trim().slice(0, 80)
  const name = String(raw.name || '').trim().slice(0, 140)
  if (!id || !name) return null
  const rawStops = Array.isArray(raw.stops) ? raw.stops.slice(0, 200) : []
  const stops = rawStops.map((stop) => sanitizeStop(stop, nowIso)).filter(Boolean)
  return {
    id,
    name,
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 2000) : '',
    stops,
    revision: Math.max(1, Math.floor(Number(raw.revision) || 1)),
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : nowIso,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : nowIso,
  }
}

function sanitizeSavedPlace(raw, nowIso) {
  if (!raw || typeof raw !== 'object') return null
  const key = String(raw.key || '').trim().slice(0, 240)
  const name = String(raw.name || '').trim().slice(0, 200)
  if (!key || !name) return null
  const kind = VALID_KINDS.has(raw.kind) ? raw.kind : 'Custom'
  const point = sanitizePoint(raw.point)
  const precision = raw.locationPrecision === 'city-only' ? 'city-only' : point ? 'confirmed' : 'city-only'
  return {
    key,
    name,
    kind,
    url: typeof raw.url === 'string' ? raw.url.trim().slice(0, 600) : '',
    ...(typeof raw.city === 'string' && raw.city.trim() ? { city: raw.city.trim().slice(0, 120) } : {}),
    ...(point ? { point } : {}),
    locationPrecision: precision,
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 1000) : '',
    savedAt: typeof raw.savedAt === 'string' && raw.savedAt ? raw.savedAt : nowIso,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : nowIso,
  }
}

function sanitizeVisitedPlaces(raw, nowIso) {
  const result = {}
  if (!raw || typeof raw !== 'object') return result
  for (const [placeKey, entry] of Object.entries(raw).slice(0, 2000)) {
    if (!entry || typeof entry !== 'object') continue
    const cleanKey = String(entry.placeKey || placeKey || '').trim().slice(0, 240)
    if (!cleanKey) continue
    const visitedDate = String(entry.visitedDate || '').trim().slice(0, 32)
    result[cleanKey] = {
      placeKey: cleanKey,
      name: String(entry.name || cleanKey).trim().slice(0, 200),
      kind: VALID_KINDS.has(entry.kind) ? entry.kind : 'Custom',
      visitedDate,
      notes: typeof entry.notes === 'string' ? entry.notes.slice(0, 1000) : '',
      revision: Math.max(1, Math.floor(Number(entry.revision) || 1)),
      updatedAt: typeof entry.updatedAt === 'string' && entry.updatedAt ? entry.updatedAt : nowIso,
    }
  }
  return result
}

export function createEmptyTravelState(nowIso = new Date().toISOString()) {
  return {
    schemaVersion: 1,
    revision: 0,
    updatedAt: nowIso,
    activeTripId: '',
    trips: [],
    savedPlaces: [],
    visitedPlaces: {},
  }
}

export function sanitizeTravelState(raw, { revision, nowIso = new Date().toISOString() } = {}) {
  const base = raw && typeof raw === 'object' ? raw : {}
  const trips = (Array.isArray(base.trips) ? base.trips.slice(0, 100) : [])
    .map((trip) => sanitizeTrip(trip, nowIso))
    .filter(Boolean)
  const savedPlaces = (Array.isArray(base.savedPlaces) ? base.savedPlaces.slice(0, 1000) : [])
    .map((place) => sanitizeSavedPlace(place, nowIso))
    .filter(Boolean)
  const visitedPlaces = sanitizeVisitedPlaces(base.visitedPlaces, nowIso)
  const activeTripId =
    typeof base.activeTripId === 'string' && trips.some((trip) => trip.id === base.activeTripId)
      ? base.activeTripId
      : trips[0]?.id || ''

  return {
    schemaVersion: 1,
    revision: revision != null ? revision : Math.max(0, Math.floor(Number(base.revision) || 0)),
    updatedAt: nowIso,
    activeTripId,
    trips,
    savedPlaces,
    visitedPlaces,
  }
}

export function computeStateConflicts(localState, serverState) {
  const conflicts = []
  const localTrips = new Map((localState?.trips || []).map((trip) => [trip.id, trip]))
  const serverTrips = new Map((serverState?.trips || []).map((trip) => [trip.id, trip]))

  const allTripIds = new Set([...localTrips.keys(), ...serverTrips.keys()])
  for (const id of allTripIds) {
    const localTrip = localTrips.get(id)
    const serverTrip = serverTrips.get(id)
    if (localTrip && !serverTrip) {
      conflicts.push({
        entity: 'trip',
        id,
        name: localTrip.name,
        kind: 'local-only',
        summary: `Trip "${localTrip.name}" exists locally but not on the server.`,
      })
    } else if (!localTrip && serverTrip) {
      conflicts.push({
        entity: 'trip',
        id,
        name: serverTrip.name,
        kind: 'server-only',
        summary: `Trip "${serverTrip.name}" was added or kept on another device.`,
      })
    } else if (localTrip && serverTrip) {
      const localSig = JSON.stringify({
        name: localTrip.name,
        notes: localTrip.notes,
        stops: localTrip.stops.map((s) => ({
          key: s.key,
          notes: s.notes,
          cityOnlyConfirmed: s.cityOnlyConfirmed,
        })),
      })
      const serverSig = JSON.stringify({
        name: serverTrip.name,
        notes: serverTrip.notes,
        stops: serverTrip.stops.map((s) => ({
          key: s.key,
          notes: s.notes,
          cityOnlyConfirmed: s.cityOnlyConfirmed,
        })),
      })
      if (localSig !== serverSig) {
        conflicts.push({
          entity: 'trip',
          id,
          name: localTrip.name,
          kind: 'modified-both',
          summary: `Trip "${localTrip.name}" has different stops or notes on this device (${localTrip.stops.length} stops) vs server (${serverTrip.stops.length} stops).`,
        })
      }
    }
  }

  const localVisited = localState?.visitedPlaces || {}
  const serverVisited = serverState?.visitedPlaces || {}
  const allVisitedKeys = new Set([...Object.keys(localVisited), ...Object.keys(serverVisited)])
  for (const key of allVisitedKeys) {
    const a = localVisited[key]
    const b = serverVisited[key]
    if (!a || !b) {
      conflicts.push({
        entity: 'visited',
        id: key,
        name: (a || b).name,
        kind: a ? 'local-only' : 'server-only',
        summary: `Visited record for "${(a || b).name}" differs between this device and the server.`,
      })
    } else if (a.visitedDate !== b.visitedDate || a.notes !== b.notes) {
      conflicts.push({
        entity: 'visited',
        id: key,
        name: a.name,
        kind: 'modified-both',
        summary: `Visited details for "${a.name}" differ (${a.visitedDate || 'undated'} vs ${b.visitedDate || 'undated'}).`,
      })
    }
  }

  return conflicts
}

export function mergeTravelStates(localState, serverState, nowIso = new Date().toISOString()) {
  const mergedTripsMap = new Map()

  for (const trip of serverState?.trips || []) {
    mergedTripsMap.set(trip.id, structuredClone(trip))
  }

  for (const localTrip of localState?.trips || []) {
    const serverTrip = mergedTripsMap.get(localTrip.id)
    if (!serverTrip) {
      mergedTripsMap.set(localTrip.id, structuredClone(localTrip))
      continue
    }

    const preferLocalMeta = (localTrip.updatedAt || '') >= (serverTrip.updatedAt || '')
    const mergedStops = []
    const seenKeys = new Set()
    const serverStopsByKey = new Map(serverTrip.stops.map((s) => [s.key, s]))

    for (const localStop of localTrip.stops) {
      seenKeys.add(localStop.key)
      const serverStop = serverStopsByKey.get(localStop.key)
      if (!serverStop) {
        mergedStops.push(structuredClone(localStop))
      } else {
        const useLocal = (localStop.updatedAt || '') >= (serverStop.updatedAt || '')
        const primary = useLocal ? localStop : serverStop
        const secondary = useLocal ? serverStop : localStop
        mergedStops.push({
          ...structuredClone(secondary),
          ...structuredClone(primary),
          confirmedEntrance: primary.confirmedEntrance || secondary.confirmedEntrance || undefined,
          cityOnlyConfirmed: Boolean(primary.cityOnlyConfirmed || secondary.cityOnlyConfirmed),
          confirmedPoint: primary.confirmedPoint || secondary.confirmedPoint || undefined,
          revision: Math.max(localStop.revision || 1, serverStop.revision || 1) + 1,
          updatedAt: nowIso,
        })
      }
    }

    for (const serverStop of serverTrip.stops) {
      if (!seenKeys.has(serverStop.key)) {
        mergedStops.push(structuredClone(serverStop))
      }
    }

    mergedTripsMap.set(localTrip.id, {
      ...structuredClone(serverTrip),
      name: preferLocalMeta ? localTrip.name : serverTrip.name,
      notes: preferLocalMeta ? localTrip.notes : serverTrip.notes,
      stops: mergedStops,
      revision: Math.max(localTrip.revision || 1, serverTrip.revision || 1) + 1,
      updatedAt: nowIso,
    })
  }

  const savedMap = new Map()
  for (const place of serverState?.savedPlaces || []) {
    savedMap.set(place.key, structuredClone(place))
  }
  for (const place of localState?.savedPlaces || []) {
    const existing = savedMap.get(place.key)
    if (!existing || (place.updatedAt || '') >= (existing.updatedAt || '')) {
      savedMap.set(place.key, structuredClone(place))
    }
  }

  const mergedVisited = { ...(serverState?.visitedPlaces || {}) }
  for (const [key, localEntry] of Object.entries(localState?.visitedPlaces || {})) {
    const serverEntry = mergedVisited[key]
    if (!serverEntry) {
      mergedVisited[key] = structuredClone(localEntry)
    } else {
      const preferLocal = (localEntry.updatedAt || '') >= (serverEntry.updatedAt || '')
      const notes =
        localEntry.notes && serverEntry.notes && localEntry.notes !== serverEntry.notes
          ? `${localEntry.notes}\n${serverEntry.notes}`
          : (preferLocal ? localEntry.notes : serverEntry.notes) || localEntry.notes || serverEntry.notes
      mergedVisited[key] = {
        ...(preferLocal ? localEntry : serverEntry),
        notes,
        revision: Math.max(localEntry.revision || 1, serverEntry.revision || 1) + 1,
        updatedAt: nowIso,
      }
    }
  }

  return sanitizeTravelState(
    {
      activeTripId: localState?.activeTripId || serverState?.activeTripId || '',
      trips: [...mergedTripsMap.values()],
      savedPlaces: [...savedMap.values()],
      visitedPlaces: mergedVisited,
    },
    {
      revision: Math.max(Number(localState?.revision) || 0, Number(serverState?.revision) || 0) + 1,
      nowIso,
    },
  )
}

export function createTripsHandler(options = {}) {
  const {
    env = process.env,
    store: providedStore = null,
    nowMs = () => Date.now(),
  } = options

  const config = readServerEnv(env)
  const store = providedStore || createPrivateStoreFromEnv(env, { rootDir: root })
  const secrets = [
    config.privateSessionSecret,
    config.privateApiToken,
    config.blobReadWriteToken,
    config.kvRestApiToken,
  ]

  function resolveNowIso() {
    const ms = typeof nowMs === 'function' ? nowMs() : Number(nowMs)
    return new Date(ms).toISOString()
  }

  return async function handleTripsRequest(req, res, next) {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (!url.pathname.startsWith('/api/trips/')) {
      if (typeof next === 'function') next()
      return false
    }

    const ms = typeof nowMs === 'function' ? nowMs() : Number(nowMs)
    const auth = authenticateUserSession(req, { env, nowMs: ms })
    if (!auth.ok) {
      sendJson(res, auth.status, { code: auth.code, error: auth.error })
      return true
    }

    if (store.driver === 'unconfigured') {
      sendJson(res, 503, {
        code: 'PRIVATE_STORAGE_UNCONFIGURED',
        error: 'Private storage is not configured on this deployment.',
      })
      return true
    }

    // Explicitly reject any attempt to target another user's namespace via query parameters.
    const requestedUserId = (url.searchParams.get('userId') || '').trim()
    if (requestedUserId && requestedUserId !== auth.userId) {
      sendJson(res, 403, {
        code: 'FORBIDDEN',
        error: 'You do not have permission to access another user’s travel data.',
      })
      return true
    }

    const storageKey = userStorageKey(auth.userId, 'trips.json')

    try {
      if (url.pathname === '/api/trips/state' && req.method === 'GET') {
        const stored = await store.getJson(storageKey)
        const state = stored
          ? sanitizeTravelState(stored, { revision: stored.revision, nowIso: stored.updatedAt || resolveNowIso() })
          : createEmptyTravelState(resolveNowIso())
        sendJson(res, 200, { userId: auth.userId, state })
        return true
      }

      const isWriteRoute =
        (url.pathname === '/api/trips/state' && req.method === 'PUT') ||
        (url.pathname === '/api/trips/sync' && req.method === 'POST')

      if (!isWriteRoute) {
        if (url.pathname === '/api/trips/state' || url.pathname === '/api/trips/sync') {
          sendJson(res, 405, { error: 'Unsupported HTTP method.' })
        } else {
          sendJson(res, 404, { error: 'Unknown trips route.' })
        }
        return true
      }

      let body
      try {
        body = await readJsonBody(req, { maxBytes: 1024 * 1024 })
      } catch (error) {
        sendJson(res, error.status || 400, { error: error.message || 'Invalid JSON body.' })
        return true
      }

      if (body?.userId && String(body.userId) !== auth.userId) {
        sendJson(res, 403, {
          code: 'FORBIDDEN',
          error: 'You do not have permission to modify another user’s travel data.',
        })
        return true
      }

      if (!body || typeof body.state !== 'object' || body.state === null) {
        sendJson(res, 400, { code: 'INVALID_STATE', error: 'A valid travel state payload is required.' })
        return true
      }

      const nowIso = resolveNowIso()
      const currentRaw = await store.getJson(storageKey)
      const serverState = currentRaw
        ? sanitizeTravelState(currentRaw, { revision: currentRaw.revision, nowIso: currentRaw.updatedAt || nowIso })
        : createEmptyTravelState(nowIso)

      const baseRevision = Number.isInteger(body.baseRevision) ? body.baseRevision : Number(body.baseRevision ?? 0)
      const strategy = String(body.strategy || 'strict')
      const candidateState = sanitizeTravelState(body.state, { revision: baseRevision, nowIso })

      if (serverState.revision !== baseRevision && strategy !== 'force-local') {
        if (strategy === 'merge-both') {
          const merged = mergeTravelStates(candidateState, serverState, nowIso)
          await store.putJson(storageKey, merged)
          sendJson(res, 200, {
            ok: true,
            merged: true,
            revision: merged.revision,
            state: merged,
          })
          return true
        }

        const conflicts = computeStateConflicts(candidateState, serverState)
        sendJson(res, 409, {
          code: 'SYNC_CONFLICT',
          error: 'Your trips were modified on another device. Choose how to resolve the conflict.',
          serverRevision: serverState.revision,
          serverState,
          conflicts,
        })
        return true
      }

      const nextRevision = serverState.revision + 1
      const persisted = sanitizeTravelState(candidateState, { revision: nextRevision, nowIso })
      await store.putJson(storageKey, persisted)
      sendJson(res, 200, {
        ok: true,
        merged: false,
        revision: persisted.revision,
        state: persisted,
      })
      return true
    } catch (error) {
      const message = sanitizeErrorMessage(error, 'Could not sync trips.', secrets)
      sendJson(res, 502, { error: message })
      return true
    }
  }
}
