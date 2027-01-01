import { randomBytes } from 'node:crypto'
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
const VALID_KINDS = new Set(['UNESCO', 'Park', 'Archaeology', 'Road', 'Garage', 'Track', 'Restaurant', 'Hotel', 'Tourism', 'Custom'])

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
  const stopIds = stops.map((stop) => stop.id)
  const known = new Set(stopIds)
  const seen = new Set()
  const rawDays = Array.isArray(raw.days) ? raw.days.slice(0, 60) : []
  const days = rawDays
    .map((day, index) => {
      if (!day || typeof day !== 'object') return null
      const dayStopIds = (Array.isArray(day.stopIds) ? day.stopIds : [])
        .map((id) => String(id || '').trim())
        .filter((id) => {
          if (!known.has(id) || seen.has(id)) return false
          seen.add(id)
          return true
        })
      return {
        id: String(day.id || `${id}_day_${index + 1}`).slice(0, 80),
        title: typeof day.title === 'string' ? day.title.trim().slice(0, 140) : '',
        date: typeof day.date === 'string' ? day.date.trim().slice(0, 32) : '',
        stopIds: dayStopIds,
      }
    })
    .filter(Boolean)
  const missing = stopIds.filter((stopId) => !seen.has(stopId))
  if (!days.length) {
    days.push({ id: `${id}_day_1`, title: '', date: '', stopIds })
  } else if (missing.length) {
    days[days.length - 1] = {
      ...days[days.length - 1],
      stopIds: [...days[days.length - 1].stopIds, ...missing],
    }
  }

  return {
    id,
    name,
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 2000) : '',
    stops,
    days,
    members: sanitizeTripMembers(raw.members),
    revision: Math.max(1, Math.floor(Number(raw.revision) || 1)),
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : nowIso,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : nowIso,
  }
}

function sanitizeTripMembers(raw) {
  if (!Array.isArray(raw)) return []
  const seen = new Set()
  const members = []
  for (const item of raw.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue
    const userId = String(item.userId || '').trim().slice(0, 80)
    const email = String(item.email || '').trim().toLowerCase().slice(0, 254)
    if (!userId || !email || seen.has(userId)) continue
    seen.add(userId)
    members.push({
      userId,
      email,
      role: item.role === 'owner' ? 'owner' : 'editor',
    })
  }
  return members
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
    schemaVersion: 2,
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
    schemaVersion: 2,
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
        days: localTrip.days,
      })
      const serverSig = JSON.stringify({
        name: serverTrip.name,
        notes: serverTrip.notes,
        stops: serverTrip.stops.map((s) => ({
          key: s.key,
          notes: s.notes,
          cityOnlyConfirmed: s.cityOnlyConfirmed,
        })),
        days: serverTrip.days,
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

  const localSaved = new Map((localState?.savedPlaces || []).map((place) => [place.key, place]))
  const serverSaved = new Map((serverState?.savedPlaces || []).map((place) => [place.key, place]))
  for (const key of new Set([...localSaved.keys(), ...serverSaved.keys()])) {
    const a = localSaved.get(key)
    const b = serverSaved.get(key)
    if (!a || !b) {
      conflicts.push({
        entity: 'saved',
        id: key,
        name: (a || b).name,
        kind: a ? 'local-only' : 'server-only',
        summary: `Saved place "${(a || b).name}" differs between this device and the server.`,
      })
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
      days: preferLocalMeta ? localTrip.days || serverTrip.days : serverTrip.days || localTrip.days,
      members: preferLocalMeta ? localTrip.members || serverTrip.members : serverTrip.members || localTrip.members,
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

function shareStorageKey(token) {
  return `shares/${token}.json`
}

function shareIndexKey(userId) {
  return userStorageKey(userId, 'share-index.json')
}

function isShareToken(token) {
  return /^[A-Za-z0-9_-]{16,80}$/.test(String(token || ''))
}

function tokensForTrip(index, tripId) {
  const raw = index?.trips?.[tripId]
  if (Array.isArray(raw)) return raw.map(String).filter((token) => isShareToken(token))
  if (typeof raw === 'string' && isShareToken(raw)) return [raw]
  return []
}

async function readShareIndex(store, userId) {
  const current = await store.getJson(shareIndexKey(userId))
  const trips = current?.trips && typeof current.trips === 'object' && !Array.isArray(current.trips) ? current.trips : {}
  return { trips: { ...trips } }
}

async function rememberShareToken(store, userId, tripId, token) {
  const index = await readShareIndex(store, userId)
  const existing = tokensForTrip(index, tripId)
  if (!existing.includes(token)) {
    index.trips[tripId] = [...existing, token]
    await store.putJson(shareIndexKey(userId), index)
  }
}

function tokenFromShareKey(key) {
  const normalized = String(key || '')
  if (!normalized.startsWith('shares/') || !normalized.endsWith('.json')) return ''
  const token = normalized.slice('shares/'.length, -'.json'.length)
  return isShareToken(token) ? token : ''
}

async function listShareSnapshotKeys(store) {
  if (typeof store.list !== 'function') return []
  const keys = await store.list('shares/')
  return Array.isArray(keys) ? keys.map(String) : []
}

async function findOwnedTripShareTokens(store, userId, tripId) {
  const index = await readShareIndex(store, userId)
  const tokens = new Set(tokensForTrip(index, tripId))
  for (const key of await listShareSnapshotKeys(store)) {
    const token = tokenFromShareKey(key)
    if (!token) continue
    const snapshot = await store.getJson(shareStorageKey(token))
    const ownerId = typeof snapshot?.ownerId === 'string' ? snapshot.ownerId.trim() : ''
    const snapshotTripId = typeof snapshot?.trip?.id === 'string' ? snapshot.trip.id.trim() : ''
    if (!ownerId || !snapshotTripId) continue
    if (ownerId !== userId || snapshotTripId !== tripId) continue
    tokens.add(token)
  }
  return { index, tokens: [...tokens] }
}

async function deleteOwnedShareSnapshots(store, userId, tokens) {
  let deleted = 0
  for (const token of tokens) {
    if (!isShareToken(token)) continue
    const snapshot = await store.getJson(shareStorageKey(token))
    const ownerId = typeof snapshot?.ownerId === 'string' ? snapshot.ownerId.trim() : ''
    if (ownerId && ownerId !== userId) continue
    await store.delete(shareStorageKey(token))
    deleted += 1
  }
  return deleted
}

async function revokeTripShares(store, userId, tripId) {
  const { index, tokens } = await findOwnedTripShareTokens(store, userId, tripId)
  const deleted = await deleteOwnedShareSnapshots(store, userId, tokens)
  if (Object.prototype.hasOwnProperty.call(index.trips, tripId)) {
    delete index.trips[tripId]
    await store.putJson(shareIndexKey(userId), index)
  }
  return deleted
}

async function tripHasLiveOwnedShare(store, userId, tripId) {
  const { tokens } = await findOwnedTripShareTokens(store, userId, tripId)
  for (const token of tokens) {
    const snapshot = await store.getJson(shareStorageKey(token))
    if (!snapshot?.trip) continue
    const ownerId = typeof snapshot.ownerId === 'string' ? snapshot.ownerId.trim() : ''
    const snapshotTripId = typeof snapshot.trip?.id === 'string' ? snapshot.trip.id.trim() : ''
    if (ownerId && ownerId !== userId) continue
    if (snapshotTripId && snapshotTripId !== tripId) continue
    return true
  }
  return false
}

async function revokeMissingTripShares(store, userId, previousState, nextState) {
  const remaining = new Set((nextState?.trips || []).map((trip) => trip.id))
  for (const trip of previousState?.trips || []) {
    if (trip?.id && !remaining.has(trip.id)) {
      await revokeTripShares(store, userId, trip.id)
    }
  }
}

function ownerStillHasTrip(ownerState, tripId) {
  return Array.isArray(ownerState?.trips) && ownerState.trips.some((trip) => trip?.id === tripId)
}

function sharedTripKey(tripId) {
  return `shared-trips/${tripId}.json`
}

function sharedIndexKey(userId) {
  return userStorageKey(userId, 'shared-trips.json')
}

async function addSharedTripIndex(store, userId, tripId) {
  const key = sharedIndexKey(userId)
  const current = await store.getJson(key)
  const tripIds = Array.isArray(current?.tripIds) ? current.tripIds.map(String) : []
  if (!tripIds.includes(tripId)) {
    await store.putJson(key, { tripIds: [...tripIds, tripId] })
  }
}

function snapshotTrip(trip, nowIso) {
  const clean = sanitizeTrip(trip, nowIso)
  if (!clean) return null
  return {
    id: clean.id,
    name: clean.name,
    notes: '',
    stops: clean.stops.map((stop) => ({
      id: stop.id,
      key: stop.key,
      name: stop.name,
      kind: stop.kind,
      url: stop.url,
      ...(stop.city ? { city: stop.city } : {}),
      ...(stop.point ? { point: stop.point } : {}),
      locationPrecision: stop.locationPrecision,
      notes: '',
      revision: stop.revision,
      addedAt: stop.addedAt,
      updatedAt: stop.updatedAt,
    })),
    days: clean.days,
    revision: clean.revision,
    createdAt: clean.createdAt,
    updatedAt: clean.updatedAt,
  }
}

function memberCanEdit(record, userId) {
  if (!record || typeof record !== 'object') return false
  if (record.ownerId === userId) return true
  return Array.isArray(record.members) && record.members.some((member) => member.userId === userId)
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

    if (store.driver === 'unconfigured' && !(url.pathname === '/api/trips/shared' && req.method === 'GET')) {
      sendJson(res, 503, {
        code: 'PRIVATE_STORAGE_UNCONFIGURED',
        error: 'Private storage is not configured on this deployment.',
      })
      return true
    }

    if (url.pathname === '/api/trips/shared' && req.method === 'GET') {
      const token = String(url.searchParams.get('token') || '').trim()
      if (!/^[A-Za-z0-9_-]{16,80}$/.test(token)) {
        sendJson(res, 400, { error: 'A valid share token is required.' })
        return true
      }
      try {
        const snapshot = await store.getJson(shareStorageKey(token))
        if (!snapshot?.trip) {
          sendJson(res, 404, { error: 'This share link is unavailable.' })
          return true
        }
        const ownerId = typeof snapshot.ownerId === 'string' ? snapshot.ownerId : ''
        const tripId = typeof snapshot.trip?.id === 'string' ? snapshot.trip.id : ''
        if (ownerId && tripId) {
          const ownerStored = await store.getJson(userStorageKey(ownerId, 'trips.json'))
          if (!ownerStillHasTrip(ownerStored, tripId)) {
            await store.delete(shareStorageKey(token))
            sendJson(res, 404, { error: 'This share link is unavailable.' })
            return true
          }
        }
        sendJson(res, 200, {
          trip: snapshotTrip(snapshot.trip, snapshot.createdAt || resolveNowIso()),
          ownerDisplayName: typeof snapshot.ownerDisplayName === 'string' ? snapshot.ownerDisplayName : '',
        })
      } catch (error) {
        sendJson(res, 502, { error: sanitizeErrorMessage(error, 'Could not load the shared trip.', secrets) })
      }
      return true
    }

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

      if (url.pathname === '/api/trips/share' && req.method === 'POST') {
        let shareBody
        try {
          shareBody = await readJsonBody(req, { maxBytes: 64 * 1024 })
        } catch (error) {
          sendJson(res, error.status || 400, { error: error.message || 'Invalid JSON body.' })
          return true
        }
        const tripId = String(shareBody?.tripId || '').trim()
        const stored = await store.getJson(storageKey)
        const state = stored
          ? sanitizeTravelState(stored, { revision: stored.revision, nowIso: stored.updatedAt || resolveNowIso() })
          : createEmptyTravelState(resolveNowIso())
        const trip = state.trips.find((item) => item.id === tripId)
        if (!trip) {
          sendJson(res, 404, { error: 'Trip not found.' })
          return true
        }
        const token = randomBytes(18).toString('base64url')
        const snapshot = {
          token,
          ownerId: auth.userId,
          ownerDisplayName: '',
          createdAt: resolveNowIso(),
          trip: snapshotTrip(trip, resolveNowIso()),
        }
        await store.putJson(shareStorageKey(token), snapshot)
        await rememberShareToken(store, auth.userId, trip.id, token)
        sendJson(res, 200, {
          token,
          url: `/?share=${token}`,
        })
        return true
      }

      if (url.pathname === '/api/trips/share' && req.method === 'GET') {
        const tripId = String(url.searchParams.get('tripId') || '').trim()
        if (!tripId) {
          sendJson(res, 400, { error: 'A trip id is required.' })
          return true
        }
        const stored = await store.getJson(storageKey)
        const state = stored
          ? sanitizeTravelState(stored, { revision: stored.revision, nowIso: stored.updatedAt || resolveNowIso() })
          : createEmptyTravelState(resolveNowIso())
        if (!state.trips.some((item) => item.id === tripId)) {
          sendJson(res, 404, { error: 'Trip not found.' })
          return true
        }
        sendJson(res, 200, { shared: await tripHasLiveOwnedShare(store, auth.userId, tripId) })
        return true
      }

      if (url.pathname === '/api/trips/share/revoke' && req.method === 'POST') {
        let revokeBody
        try {
          revokeBody = await readJsonBody(req, { maxBytes: 64 * 1024 })
        } catch (error) {
          sendJson(res, error.status || 400, { error: error.message || 'Invalid JSON body.' })
          return true
        }
        const tripId = String(revokeBody?.tripId || '').trim()
        if (!tripId) {
          sendJson(res, 400, { error: 'A trip id is required.' })
          return true
        }
        const stored = await store.getJson(storageKey)
        const state = stored
          ? sanitizeTravelState(stored, { revision: stored.revision, nowIso: stored.updatedAt || resolveNowIso() })
          : createEmptyTravelState(resolveNowIso())
        if (!state.trips.some((item) => item.id === tripId)) {
          sendJson(res, 404, { error: 'Trip not found.' })
          return true
        }
        const revoked = await revokeTripShares(store, auth.userId, tripId)
        sendJson(res, 200, { ok: true, revoked: revoked > 0 })
        return true
      }

      if (url.pathname === '/api/trips/invite' && req.method === 'POST') {
        let inviteBody
        try {
          inviteBody = await readJsonBody(req, { maxBytes: 64 * 1024 })
        } catch (error) {
          sendJson(res, error.status || 400, { error: error.message || 'Invalid JSON body.' })
          return true
        }
        const tripId = String(inviteBody?.tripId || '').trim()
        const email = String(inviteBody?.email || '').trim().toLowerCase()
        if (!tripId || !email) {
          sendJson(res, 400, { error: 'Trip id and companion email are required.' })
          return true
        }
        const stored = await store.getJson(storageKey)
        const state = stored
          ? sanitizeTravelState(stored, { revision: stored.revision, nowIso: stored.updatedAt || resolveNowIso() })
          : createEmptyTravelState(resolveNowIso())
        const trip = state.trips.find((item) => item.id === tripId)
        if (!trip) {
          sendJson(res, 404, { error: 'Trip not found.' })
          return true
        }
        const { emailLookupKey } = await import('./auth-handler.mjs')
        const lookup = await store.getJson(emailLookupKey(email))
        if (!lookup?.userId) {
          sendJson(res, 404, { error: 'No signed-in account uses that email.' })
          return true
        }
        if (lookup.userId === auth.userId) {
          sendJson(res, 400, { error: 'Invite a different signed-in account.' })
          return true
        }
        const members = [
          { userId: auth.userId, email: '', role: 'owner' },
          ...((trip.members || []).filter((member) => member.userId !== lookup.userId && member.userId !== auth.userId)),
          { userId: lookup.userId, email, role: 'editor' },
        ]
        const nextTrip = sanitizeTrip({ ...trip, members, updatedAt: resolveNowIso() }, resolveNowIso())
        const nextState = sanitizeTravelState(
          {
            ...state,
            trips: state.trips.map((item) => (item.id === tripId ? nextTrip : item)),
          },
          { revision: state.revision + 1, nowIso: resolveNowIso() },
        )
        await store.putJson(storageKey, nextState)
        await store.putJson(sharedTripKey(tripId), {
          tripId,
          ownerId: auth.userId,
          members,
          revision: nextTrip.revision,
          trip: nextTrip,
          updatedAt: resolveNowIso(),
        })
        await addSharedTripIndex(store, auth.userId, tripId)
        await addSharedTripIndex(store, lookup.userId, tripId)
        const companionKey = userStorageKey(lookup.userId, 'trips.json')
        const companionStored = await store.getJson(companionKey)
        const companionState = companionStored
          ? sanitizeTravelState(companionStored, {
              revision: companionStored.revision,
              nowIso: companionStored.updatedAt || resolveNowIso(),
            })
          : createEmptyTravelState(resolveNowIso())
        if (!companionState.trips.some((item) => item.id === tripId)) {
          const companionNext = sanitizeTravelState(
            {
              ...companionState,
              trips: [...companionState.trips, nextTrip],
              activeTripId: companionState.activeTripId || tripId,
            },
            { revision: companionState.revision + 1, nowIso: resolveNowIso() },
          )
          await store.putJson(companionKey, companionNext)
        }
        sendJson(res, 200, { ok: true, trip: nextTrip, state: nextState })
        return true
      }

      if (url.pathname === '/api/trips/companion' && req.method === 'GET') {
        const tripId = String(url.searchParams.get('tripId') || '').trim()
        if (tripId) {
          const record = await store.getJson(sharedTripKey(tripId))
          if (!memberCanEdit(record, auth.userId)) {
            sendJson(res, 404, { error: 'Shared trip not found.' })
            return true
          }
          sendJson(res, 200, record)
          return true
        }
        const index = await store.getJson(sharedIndexKey(auth.userId))
        const tripIds = Array.isArray(index?.tripIds) ? index.tripIds.map(String) : []
        const trips = []
        for (const id of tripIds) {
          const record = await store.getJson(sharedTripKey(id))
          if (memberCanEdit(record, auth.userId)) trips.push(record)
        }
        sendJson(res, 200, { trips })
        return true
      }

      if (url.pathname === '/api/trips/companion' && req.method === 'PUT') {
        let companionBody
        try {
          companionBody = await readJsonBody(req, { maxBytes: 1024 * 1024 })
        } catch (error) {
          sendJson(res, error.status || 400, { error: error.message || 'Invalid JSON body.' })
          return true
        }
        const tripId = String(companionBody?.tripId || companionBody?.trip?.id || '').trim()
        const record = await store.getJson(sharedTripKey(tripId))
        if (!memberCanEdit(record, auth.userId)) {
          sendJson(res, 404, { error: 'Shared trip not found.' })
          return true
        }
        const baseRevision = Number(companionBody?.baseRevision ?? 0)
        if (record.revision !== baseRevision) {
          sendJson(res, 409, {
            code: 'SYNC_CONFLICT',
            error: 'This shared trip was modified on another device. Choose how to resolve the conflict.',
            serverRevision: record.revision,
            trip: record.trip,
          })
          return true
        }
        const nextTrip = sanitizeTrip(
          { ...companionBody.trip, members: record.members, id: tripId },
          resolveNowIso(),
        )
        if (!nextTrip) {
          sendJson(res, 400, { error: 'A valid shared trip is required.' })
          return true
        }
        const nextRecord = {
          ...record,
          trip: nextTrip,
          revision: record.revision + 1,
          updatedAt: resolveNowIso(),
        }
        await store.putJson(sharedTripKey(tripId), nextRecord)
        const ownerKey = userStorageKey(record.ownerId, 'trips.json')
        const ownerStored = await store.getJson(ownerKey)
        if (ownerStored) {
          const ownerState = sanitizeTravelState(ownerStored, {
            revision: ownerStored.revision,
            nowIso: ownerStored.updatedAt || resolveNowIso(),
          })
          const ownerNext = sanitizeTravelState(
            {
              ...ownerState,
              trips: ownerState.trips.map((item) => (item.id === tripId ? nextTrip : item)),
            },
            { revision: ownerState.revision + 1, nowIso: resolveNowIso() },
          )
          await store.putJson(ownerKey, ownerNext)
        }
        for (const member of record.members || []) {
          if (!member?.userId || member.userId === record.ownerId) continue
          const memberKey = userStorageKey(member.userId, 'trips.json')
          const memberStored = await store.getJson(memberKey)
          if (!memberStored) continue
          const memberState = sanitizeTravelState(memberStored, {
            revision: memberStored.revision,
            nowIso: memberStored.updatedAt || resolveNowIso(),
          })
          const memberNext = sanitizeTravelState(
            {
              ...memberState,
              trips: memberState.trips.map((item) => (item.id === tripId ? nextTrip : item)),
            },
            { revision: memberState.revision + 1, nowIso: resolveNowIso() },
          )
          await store.putJson(memberKey, memberNext)
        }
        sendJson(res, 200, { ok: true, revision: nextRecord.revision, trip: nextTrip })
        return true
      }

      const isWriteRoute =
        (url.pathname === '/api/trips/state' && req.method === 'PUT') ||
        (url.pathname === '/api/trips/sync' && req.method === 'POST')

      if (!isWriteRoute) {
        if (
          url.pathname === '/api/trips/state' ||
          url.pathname === '/api/trips/sync' ||
          url.pathname === '/api/trips/share' ||
          url.pathname === '/api/trips/share/revoke'
        ) {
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
          await revokeMissingTripShares(store, auth.userId, serverState, merged)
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
      await revokeMissingTripShares(store, auth.userId, serverState, persisted)
      for (const trip of persisted.trips) {
        if (Array.isArray(trip.members) && trip.members.length > 1) {
          const existing = await store.getJson(sharedTripKey(trip.id))
          if (!existing || existing.ownerId === auth.userId) {
            await store.putJson(sharedTripKey(trip.id), {
              tripId: trip.id,
              ownerId: existing?.ownerId || auth.userId,
              members: trip.members,
              revision: (existing?.revision || trip.revision) + 1,
              trip,
              updatedAt: nowIso,
            })
          }
        }
      }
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
