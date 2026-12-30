import type { Point, Stop } from './area.ts'
import {
  getBrowserStorage,
  userStorageKey,
  type StorageLike,
} from './auth.ts'

export const LEGACY_STOPS_KEY = 'wright.travel.stops.v1'
export const GUEST_TRIPS_KEY = 'wright.travel.guest.trips.v1'
export const USER_TRIPS_NAMESPACE = 'trips'
export const USER_QUEUE_NAMESPACE = 'queue'
export const USER_META_NAMESPACE = 'meta'
export const USER_ROUTES_NAMESPACE = 'routes'
export const USER_LEGACY_MIGRATED_NAMESPACE = 'legacy-migrated'

export type StopKind = 'UNESCO' | 'Park' | 'Archaeology' | 'Road' | 'Garage' | 'Track' | 'Restaurant' | 'Hotel' | 'Tourism' | 'Custom'
export type LocationPrecision = 'confirmed' | 'city-only'

export type VerifiedEntrance = {
  lat: number
  lon: number
  label?: string
  source: string
  verified: boolean
}

export type TripStop = {
  id: string
  key: string
  name: string
  kind: StopKind
  url: string
  city?: string
  point?: Point
  locationPrecision: LocationPrecision
  confirmedEntrance?: VerifiedEntrance
  cityOnlyConfirmed?: boolean
  confirmedPoint?: Point
  notes: string
  revision: number
  addedAt: string
  updatedAt: string
}

export type TripDay = {
  id: string
  title: string
  date: string
  stopIds: string[]
}

export type TripMember = {
  userId: string
  email: string
  role: 'owner' | 'editor'
}

export type Trip = {
  id: string
  name: string
  notes: string
  stops: TripStop[]
  days: TripDay[]
  members?: TripMember[]
  revision: number
  createdAt: string
  updatedAt: string
}

export type SavedPlace = {
  key: string
  name: string
  kind: StopKind
  url: string
  city?: string
  point?: Point
  locationPrecision: LocationPrecision
  notes: string
  savedAt: string
  updatedAt: string
}

export type VisitedPlace = {
  placeKey: string
  name: string
  kind: StopKind
  visitedDate: string
  notes: string
  revision: number
  updatedAt: string
}

export type PersonalTravelState = {
  schemaVersion: 2
  revision: number
  updatedAt: string
  activeTripId: string
  trips: Trip[]
  savedPlaces: SavedPlace[]
  visitedPlaces: Record<string, VisitedPlace>
}

export type OfflineMutation = {
  id: string
  timestamp: string
  kind: string
  summary: string
  baseRevision: number
}

export type SyncMeta = {
  lastSyncedRevision: number
  lastSyncedAt: string | null
}

export type SyncConflictItem = {
  entity: 'trip' | 'visited'
  id: string
  name: string
  kind: 'local-only' | 'server-only' | 'modified-both'
  summary: string
}

export type SyncConflict = {
  localState: PersonalTravelState
  serverState: PersonalTravelState
  serverRevision: number
  conflicts: SyncConflictItem[]
}

export type SyncResult =
  | { status: 'synced'; state: PersonalTravelState; pendingCount: 0 }
  | { status: 'queued'; state: PersonalTravelState; pendingCount: number; reason: string }
  | { status: 'conflict'; conflict: SyncConflict; pendingCount: number }
  | { status: 'unauthorized'; error: string }

export type StopInput = {
  key: string
  name: string
  kind: StopKind
  url?: string
  city?: string
  point?: Point
  locationPrecision?: LocationPrecision
  confirmedEntrance?: VerifiedEntrance
  cityOnlyConfirmed?: boolean
  confirmedPoint?: Point
  notes?: string
}

export type UserTravelExportBundle = {
  schemaVersion: 2
  userId: string
  exportedAt: string
  state: PersonalTravelState
  savedRoutes: unknown[]
}

let idCounter = 0

function makeId(prefix: string): string {
  idCounter += 1
  const rand = Math.random().toString(36).slice(2, 8)
  return `${prefix}_${Date.now().toString(36)}_${idCounter}_${rand}`
}

function isValidPoint(point: unknown): point is Point {
  if (!point || typeof point !== 'object') return false
  const candidate = point as Partial<Point>
  return (
    typeof candidate.lat === 'number' &&
    typeof candidate.lon === 'number' &&
    Number.isFinite(candidate.lat) &&
    Number.isFinite(candidate.lon) &&
    candidate.lat >= -90 &&
    candidate.lat <= 90 &&
    candidate.lon >= -180 &&
    candidate.lon <= 180
  )
}

export function createEmptyPersonalState(nowIso = new Date().toISOString()): PersonalTravelState {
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

export function ensureTripDays(trip: Trip, nowIso = new Date().toISOString()): Trip {
  const stopIds = trip.stops.map((stop) => stop.id)
  const existing = Array.isArray(trip.days) ? trip.days : []
  if (!existing.length) {
    return {
      ...trip,
      days: [
        {
          id: `${trip.id}_day_1`,
          title: '',
          date: '',
          stopIds,
        },
      ],
    }
  }
  const known = new Set(stopIds)
  const seen = new Set<string>()
  const days = existing.map((day) => ({
    id: day.id || makeId('day'),
    title: typeof day.title === 'string' ? day.title : '',
    date: typeof day.date === 'string' ? day.date : '',
    stopIds: (Array.isArray(day.stopIds) ? day.stopIds : []).filter((id) => {
      if (!known.has(id) || seen.has(id)) return false
      seen.add(id)
      return true
    }),
  }))
  const missing = stopIds.filter((id) => !seen.has(id))
  if (missing.length) {
    const last = days[days.length - 1]
    days[days.length - 1] = { ...last, stopIds: [...last.stopIds, ...missing] }
  }
  void nowIso
  return { ...trip, days }
}

export function syncTripStopsToDays(trip: Trip): Trip {
  const next = ensureTripDays(trip)
  const byId = new Map(next.stops.map((stop) => [stop.id, stop]))
  const ordered = next.days.flatMap((day) =>
    day.stopIds.map((id) => byId.get(id)).filter((stop): stop is TripStop => Boolean(stop)),
  )
  const seen = new Set(ordered.map((stop) => stop.id))
  return {
    ...next,
    stops: [...ordered, ...next.stops.filter((stop) => !seen.has(stop.id))],
  }
}

function sortDayStopsToTripOrder(trip: Trip): Trip {
  const order = new Map(trip.stops.map((stop, index) => [stop.id, index]))
  return {
    ...trip,
    days: trip.days.map((day) => ({
      ...day,
      stopIds: [...day.stopIds].sort((left, right) => (order.get(left) ?? 0) - (order.get(right) ?? 0)),
    })),
  }
}

export function normalizePersonalState(
  raw: PersonalTravelState | (Omit<PersonalTravelState, 'schemaVersion' | 'trips'> & { schemaVersion?: number; trips?: Trip[] }) | null | undefined,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  if (!raw || typeof raw !== 'object') return createEmptyPersonalState(nowIso)
  const trips = (Array.isArray(raw.trips) ? raw.trips : []).map((trip) =>
    ensureTripDays(
      {
        ...trip,
        stops: Array.isArray(trip.stops) ? trip.stops : [],
        days: Array.isArray(trip.days) ? trip.days : [],
      },
      nowIso,
    ),
  )
  return {
    schemaVersion: 2,
    revision: Number.isFinite(raw.revision) ? raw.revision : 0,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : nowIso,
    activeTripId: typeof raw.activeTripId === 'string' ? raw.activeTripId : (trips[0]?.id ?? ''),
    trips,
    savedPlaces: Array.isArray(raw.savedPlaces) ? raw.savedPlaces : [],
    visitedPlaces: raw.visitedPlaces && typeof raw.visitedPlaces === 'object' ? raw.visitedPlaces : {},
  }
}

export function parseLegacyStops(raw: unknown): Stop[] {
  let list: unknown = raw
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(list)) return []
  return list.filter((item): item is Stop => {
    if (!item || typeof item !== 'object') return false
    const record = item as Partial<Stop>
    return Boolean(
      typeof record.key === 'string' &&
        record.key.trim() &&
        typeof record.name === 'string' &&
        record.name.trim() &&
        typeof record.url === 'string',
    )
  })
}

export function readLegacyStopsFromStorage(storage: StorageLike | null = getBrowserStorage()): Stop[] {
  if (!storage) return []
  return parseLegacyStops(storage.getItem(LEGACY_STOPS_KEY))
}

function buildStopFromInput(input: StopInput, nowIso: string): TripStop {
  const point = isValidPoint(input.point) ? { lat: input.point.lat, lon: input.point.lon } : undefined
  const confirmedPoint = isValidPoint(input.confirmedPoint)
    ? { lat: input.confirmedPoint.lat, lon: input.confirmedPoint.lon }
    : undefined
  const confirmedEntrance = isValidPoint(input.confirmedEntrance)
    ? { ...input.confirmedEntrance }
    : undefined
  const locationPrecision: LocationPrecision =
    input.locationPrecision === 'city-only'
      ? 'city-only'
      : point || confirmedEntrance
        ? 'confirmed'
        : 'city-only'

  return {
    id: makeId('stop'),
    key: input.key.trim(),
    name: input.name.trim(),
    kind: input.kind,
    url: input.url ?? '',
    ...(input.city?.trim() ? { city: input.city.trim() } : {}),
    ...(point ? { point } : {}),
    locationPrecision,
    ...(confirmedEntrance ? { confirmedEntrance } : {}),
    cityOnlyConfirmed: Boolean(input.cityOnlyConfirmed && (confirmedPoint || point)),
    ...(confirmedPoint ? { confirmedPoint } : {}),
    notes: input.notes ?? '',
    revision: 1,
    addedAt: nowIso,
    updatedAt: nowIso,
  }
}

/**
 * Losslessly migrates legacy `wright.travel.stops.v1` bookmarks into the structured
 * PersonalTravelState model (ordered stops inside a named trip + savedPlaces mirror).
 * Idempotent: stops already present by `key` are not duplicated.
 */
export function migrateLegacyStops(
  rawStops: Stop[] | string | null | undefined,
  options: {
    existingState?: PersonalTravelState
    tripName?: string
    tripId?: string
    nowIso?: string
  } = {},
): { state: PersonalTravelState; importedCount: number; migratedTripId: string | null } {
  const nowIso = options.nowIso ?? new Date().toISOString()
  const base = options.existingState
    ? structuredClone(options.existingState)
    : createEmptyPersonalState(nowIso)

  const legacyStops = parseLegacyStops(rawStops)
  if (!legacyStops.length) {
    return { state: base, importedCount: 0, migratedTripId: null }
  }

  const targetTripId = options.tripId || 'trip_migrated_v1'
  let trip =
    base.trips.find((item) => item.id === targetTripId) ||
    (base.trips.length === 1 ? base.trips[0] : null)

  if (!trip) {
    trip = {
      id: targetTripId,
      name: options.tripName || 'My trip',
      notes: 'Migrated from saved device bookmarks.',
      stops: [],
      days: [{ id: `${targetTripId}_day_1`, title: '', date: '', stopIds: [] }],
      revision: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    }
    base.trips = [trip, ...base.trips]
  }

  const existingStopKeys = new Set(trip.stops.map((stop) => stop.key))
  const savedByKey = new Map(base.savedPlaces.map((place) => [place.key, place]))
  let importedCount = 0

  for (const legacy of legacyStops) {
    const validPoint = isValidPoint(legacy.point)
      ? { lat: legacy.point.lat, lon: legacy.point.lon }
      : undefined
    const explicitPrecision = (legacy as { coordinatePrecision?: string }).coordinatePrecision
    const locationPrecision: LocationPrecision =
      explicitPrecision === 'city-only' ? 'city-only' : validPoint ? 'confirmed' : 'city-only'

    if (!existingStopKeys.has(legacy.key)) {
      trip.stops.push({
        id: `stop_v1_${importedCount + 1}_${legacy.key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}`,
        key: legacy.key,
        name: legacy.name,
        kind: legacy.kind,
        url: legacy.url,
        ...(legacy.city ? { city: legacy.city } : {}),
        ...(validPoint ? { point: validPoint } : {}),
        locationPrecision,
        cityOnlyConfirmed: false,
        notes: '',
        revision: 1,
        addedAt: nowIso,
        updatedAt: nowIso,
      })
      existingStopKeys.add(legacy.key)
      importedCount += 1
    }

    if (!savedByKey.has(legacy.key)) {
      const saved: SavedPlace = {
        key: legacy.key,
        name: legacy.name,
        kind: legacy.kind,
        url: legacy.url,
        ...(legacy.city ? { city: legacy.city } : {}),
        ...(validPoint ? { point: validPoint } : {}),
        locationPrecision,
        notes: '',
        savedAt: nowIso,
        updatedAt: nowIso,
      }
      savedByKey.set(legacy.key, saved)
      base.savedPlaces.push(saved)
    }
  }

  if (importedCount > 0) {
    trip.revision += 1
    trip.updatedAt = nowIso
    base.updatedAt = nowIso
  }
  if (!base.activeTripId) {
    base.activeTripId = trip.id
  }

  return { state: base, importedCount, migratedTripId: trip.id }
}

export function createTrip(
  state: PersonalTravelState,
  name: string,
  notes = '',
  nowIso = new Date().toISOString(),
): { state: PersonalTravelState; trip: Trip } {
  const cleanName = name.trim() || 'Untitled trip'
  const tripId = makeId('trip')
  const trip: Trip = ensureTripDays(
    {
      id: tripId,
      name: cleanName,
      notes: notes.trim(),
      stops: [],
      days: [],
      revision: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    nowIso,
  )
  return {
    trip,
    state: {
      ...state,
      updatedAt: nowIso,
      activeTripId: trip.id,
      trips: [...state.trips, trip],
    },
  }
}

export function renameTrip(
  state: PersonalTravelState,
  tripId: string,
  name: string,
  notes?: string,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  const cleanName = name.trim()
  if (!cleanName) return state
  return {
    ...state,
    updatedAt: nowIso,
    trips: state.trips.map((trip) =>
      trip.id === tripId
        ? {
            ...trip,
            name: cleanName,
            notes: notes !== undefined ? notes : trip.notes,
            revision: trip.revision + 1,
            updatedAt: nowIso,
          }
        : trip,
    ),
  }
}

export function deleteTrip(
  state: PersonalTravelState,
  tripId: string,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  const trips = state.trips.filter((trip) => trip.id !== tripId)
  const activeTripId =
    state.activeTripId === tripId ? (trips[0]?.id ?? '') : state.activeTripId
  return {
    ...state,
    updatedAt: nowIso,
    activeTripId,
    trips,
  }
}

export function selectActiveTrip(state: PersonalTravelState, tripId: string): PersonalTravelState {
  if (!state.trips.some((trip) => trip.id === tripId)) return state
  return { ...state, activeTripId: tripId }
}

export function addStopToTrip(
  state: PersonalTravelState,
  tripId: string,
  input: StopInput,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  let targetTripId = tripId
  let nextState = state
  if (!targetTripId || !state.trips.some((trip) => trip.id === targetTripId)) {
    const created = createTrip(state, 'My trip', '', nowIso)
    nextState = created.state
    targetTripId = created.trip.id
  }

  const stop = buildStopFromInput(input, nowIso)
  const trips = nextState.trips.map((trip) => {
    if (trip.id !== targetTripId) return trip
    if (trip.stops.some((existing) => existing.key === stop.key)) return ensureTripDays(trip, nowIso)
    return ensureTripDays(
      {
        ...trip,
        stops: [...trip.stops, stop],
        revision: trip.revision + 1,
        updatedAt: nowIso,
      },
      nowIso,
    )
  })

  const alreadySaved = nextState.savedPlaces.some((place) => place.key === stop.key)
  const savedPlaces = alreadySaved
    ? nextState.savedPlaces
    : [
        ...nextState.savedPlaces,
        {
          key: stop.key,
          name: stop.name,
          kind: stop.kind,
          url: stop.url,
          ...(stop.city ? { city: stop.city } : {}),
          ...(stop.point ? { point: stop.point } : {}),
          locationPrecision: stop.locationPrecision,
          notes: stop.notes,
          savedAt: nowIso,
          updatedAt: nowIso,
        },
      ]

  return {
    ...nextState,
    activeTripId: targetTripId,
    updatedAt: nowIso,
    trips,
    savedPlaces,
  }
}

export function removeStopFromTrip(
  state: PersonalTravelState,
  tripId: string,
  stopId: string,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  return {
    ...state,
    updatedAt: nowIso,
    trips: state.trips.map((trip) => {
      if (trip.id !== tripId) return trip
      const stops = trip.stops.filter((stop) => stop.id !== stopId)
      if (stops.length === trip.stops.length) return trip
      return ensureTripDays(
        {
          ...trip,
          stops,
          revision: trip.revision + 1,
          updatedAt: nowIso,
        },
        nowIso,
      )
    }),
  }
}

export function addTripDay(
  state: PersonalTravelState,
  tripId: string,
  title = '',
  date = '',
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  return {
    ...state,
    updatedAt: nowIso,
    trips: state.trips.map((trip) => {
      if (trip.id !== tripId) return trip
      const next = ensureTripDays(trip, nowIso)
      return {
        ...next,
        days: [
          ...next.days,
          { id: makeId('day'), title: title.trim(), date: date.trim(), stopIds: [] },
        ],
        revision: next.revision + 1,
        updatedAt: nowIso,
      }
    }),
  }
}

export function moveStopToDay(
  state: PersonalTravelState,
  tripId: string,
  stopId: string,
  dayId: string,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  return {
    ...state,
    updatedAt: nowIso,
    trips: state.trips.map((trip) => {
      if (trip.id !== tripId) return trip
      const next = ensureTripDays(trip, nowIso)
      if (!next.days.some((day) => day.id === dayId) || !next.stops.some((stop) => stop.id === stopId)) {
        return next
      }
      return {
        ...syncTripStopsToDays({
          ...next,
          days: next.days.map((day) => ({
            ...day,
            stopIds:
              day.id === dayId
                ? [...day.stopIds.filter((id) => id !== stopId), stopId]
                : day.stopIds.filter((id) => id !== stopId),
          })),
        }),
        revision: next.revision + 1,
        updatedAt: nowIso,
      }
    }),
  }
}

export function reorderStopInDay(
  state: PersonalTravelState,
  tripId: string,
  dayId: string,
  fromIndex: number,
  toIndex: number,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  return {
    ...state,
    updatedAt: nowIso,
    trips: state.trips.map((trip) => {
      if (trip.id !== tripId) return trip
      const next = ensureTripDays(trip, nowIso)
      const reordered = {
        ...next,
        days: next.days.map((day) => {
          if (day.id !== dayId) return day
          if (
            fromIndex === toIndex ||
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= day.stopIds.length ||
            toIndex >= day.stopIds.length
          ) {
            return day
          }
          const stopIds = [...day.stopIds]
          const [moved] = stopIds.splice(fromIndex, 1)
          stopIds.splice(toIndex, 0, moved)
          return { ...day, stopIds }
        }),
      }
      return {
        ...syncTripStopsToDays(reordered),
        revision: next.revision + 1,
        updatedAt: nowIso,
      }
    }),
  }
}

export function reorderTripStop(
  state: PersonalTravelState,
  tripId: string,
  fromIndex: number,
  toIndex: number,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  return {
    ...state,
    updatedAt: nowIso,
    trips: state.trips.map((trip) => {
      if (trip.id !== tripId) return trip
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= trip.stops.length ||
        toIndex >= trip.stops.length
      ) {
        return trip
      }
      const nextStops = [...trip.stops]
      const [moved] = nextStops.splice(fromIndex, 1)
      nextStops.splice(toIndex, 0, moved)
      const next = sortDayStopsToTripOrder(ensureTripDays({ ...trip, stops: nextStops }, nowIso))
      return {
        ...next,
        revision: trip.revision + 1,
        updatedAt: nowIso,
      }
    }),
  }
}

export function confirmCityOnlyStop(
  state: PersonalTravelState,
  tripId: string,
  stopId: string,
  confirmedPoint: Point,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  if (!isValidPoint(confirmedPoint)) return state
  return {
    ...state,
    updatedAt: nowIso,
    trips: state.trips.map((trip) => {
      if (trip.id !== tripId) return trip
      return {
        ...trip,
        stops: trip.stops.map((stop) =>
          stop.id === stopId
            ? {
                ...stop,
                cityOnlyConfirmed: true,
                confirmedPoint: { lat: confirmedPoint.lat, lon: confirmedPoint.lon },
                revision: stop.revision + 1,
                updatedAt: nowIso,
              }
            : stop,
        ),
        revision: trip.revision + 1,
        updatedAt: nowIso,
      }
    }),
  }
}

export function savePlace(
  state: PersonalTravelState,
  input: StopInput,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  const point = isValidPoint(input.point) ? { lat: input.point.lat, lon: input.point.lon } : undefined
  const locationPrecision: LocationPrecision =
    input.locationPrecision === 'city-only' ? 'city-only' : point ? 'confirmed' : 'city-only'
  const existing = state.savedPlaces.find((place) => place.key === input.key)
  const record: SavedPlace = {
    key: input.key.trim(),
    name: input.name.trim(),
    kind: input.kind,
    url: input.url ?? '',
    ...(input.city?.trim() ? { city: input.city.trim() } : {}),
    ...(point ? { point } : {}),
    locationPrecision,
    notes: input.notes ?? existing?.notes ?? '',
    savedAt: existing?.savedAt ?? nowIso,
    updatedAt: nowIso,
  }
  return {
    ...state,
    updatedAt: nowIso,
    savedPlaces: existing
      ? state.savedPlaces.map((place) => (place.key === record.key ? record : place))
      : [...state.savedPlaces, record],
  }
}

export function removeSavedPlace(
  state: PersonalTravelState,
  placeKey: string,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  return {
    ...state,
    updatedAt: nowIso,
    savedPlaces: state.savedPlaces.filter((place) => place.key !== placeKey),
  }
}

export function markPlaceVisited(
  state: PersonalTravelState,
  input: { placeKey: string; name: string; kind: StopKind; visitedDate: string; notes?: string },
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  const existing = state.visitedPlaces[input.placeKey]
  const entry: VisitedPlace = {
    placeKey: input.placeKey,
    name: input.name,
    kind: input.kind,
    visitedDate: input.visitedDate.trim(),
    notes: input.notes !== undefined ? input.notes : (existing?.notes ?? ''),
    revision: (existing?.revision ?? 0) + 1,
    updatedAt: nowIso,
  }
  return {
    ...state,
    updatedAt: nowIso,
    visitedPlaces: {
      ...state.visitedPlaces,
      [input.placeKey]: entry,
    },
  }
}

export function unmarkPlaceVisited(
  state: PersonalTravelState,
  placeKey: string,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  if (!(placeKey in state.visitedPlaces)) return state
  const nextVisited = { ...state.visitedPlaces }
  delete nextVisited[placeKey]
  return {
    ...state,
    updatedAt: nowIso,
    visitedPlaces: nextVisited,
  }
}

export function mergePersonalStates(
  localState: PersonalTravelState,
  serverState: PersonalTravelState,
  nowIso = new Date().toISOString(),
): PersonalTravelState {
  const tripsById = new Map<string, Trip>()
  for (const trip of serverState.trips) {
    tripsById.set(trip.id, structuredClone(trip))
  }

  for (const localTrip of localState.trips) {
    const serverTrip = tripsById.get(localTrip.id)
    if (!serverTrip) {
      tripsById.set(localTrip.id, structuredClone(localTrip))
      continue
    }

    const preferLocal = localTrip.updatedAt >= serverTrip.updatedAt
    const serverStopsByKey = new Map(serverTrip.stops.map((stop) => [stop.key, stop]))
    const seen = new Set<string>()
    const mergedStops: TripStop[] = []

    for (const localStop of localTrip.stops) {
      seen.add(localStop.key)
      const serverStop = serverStopsByKey.get(localStop.key)
      if (!serverStop) {
        mergedStops.push(structuredClone(localStop))
      } else {
        const useLocal = localStop.updatedAt >= serverStop.updatedAt
        const primary = useLocal ? localStop : serverStop
        const secondary = useLocal ? serverStop : localStop
        mergedStops.push({
          ...structuredClone(secondary),
          ...structuredClone(primary),
          confirmedEntrance: primary.confirmedEntrance ?? secondary.confirmedEntrance,
          cityOnlyConfirmed: Boolean(primary.cityOnlyConfirmed || secondary.cityOnlyConfirmed),
          confirmedPoint: primary.confirmedPoint ?? secondary.confirmedPoint,
          revision: Math.max(localStop.revision, serverStop.revision) + 1,
          updatedAt: nowIso,
        })
      }
    }

    for (const serverStop of serverTrip.stops) {
      if (!seen.has(serverStop.key)) {
        mergedStops.push(structuredClone(serverStop))
      }
    }

    const preferDays =
      (preferLocal ? localTrip.days : serverTrip.days) ??
      localTrip.days ??
      serverTrip.days ??
      []
    tripsById.set(
      localTrip.id,
      ensureTripDays(
        {
          ...structuredClone(serverTrip),
          name: preferLocal ? localTrip.name : serverTrip.name,
          notes: preferLocal ? localTrip.notes : serverTrip.notes,
          stops: mergedStops,
          days: preferDays.length ? preferDays : (serverTrip.days ?? localTrip.days ?? []),
          members: preferLocal ? localTrip.members ?? serverTrip.members : serverTrip.members ?? localTrip.members,
          revision: Math.max(localTrip.revision, serverTrip.revision) + 1,
          updatedAt: nowIso,
        },
        nowIso,
      ),
    )
  }

  const savedByKey = new Map<string, SavedPlace>()
  for (const place of serverState.savedPlaces) {
    savedByKey.set(place.key, structuredClone(place))
  }
  for (const place of localState.savedPlaces) {
    const existing = savedByKey.get(place.key)
    if (!existing || place.updatedAt >= existing.updatedAt) {
      savedByKey.set(place.key, structuredClone(place))
    }
  }

  const visited: Record<string, VisitedPlace> = structuredClone(serverState.visitedPlaces)
  for (const [key, localEntry] of Object.entries(localState.visitedPlaces)) {
    const serverEntry = visited[key]
    if (!serverEntry) {
      visited[key] = structuredClone(localEntry)
    } else {
      const preferLocal = localEntry.updatedAt >= serverEntry.updatedAt
      const combinedNotes =
        localEntry.notes && serverEntry.notes && localEntry.notes !== serverEntry.notes
          ? `${localEntry.notes}\n${serverEntry.notes}`
          : (preferLocal ? localEntry.notes : serverEntry.notes) || localEntry.notes || serverEntry.notes
      visited[key] = {
        ...(preferLocal ? localEntry : serverEntry),
        notes: combinedNotes,
        revision: Math.max(localEntry.revision, serverEntry.revision) + 1,
        updatedAt: nowIso,
      }
    }
  }

  const mergedTrips = [...tripsById.values()]
  const activeTripId = mergedTrips.some((trip) => trip.id === localState.activeTripId)
    ? localState.activeTripId
    : mergedTrips.some((trip) => trip.id === serverState.activeTripId)
      ? serverState.activeTripId
      : (mergedTrips[0]?.id ?? '')

  return {
    schemaVersion: 2,
    revision: Math.max(localState.revision, serverState.revision) + 1,
    updatedAt: nowIso,
    activeTripId,
    trips: mergedTrips,
    savedPlaces: [...savedByKey.values()],
    visitedPlaces: visited,
  }
}

// --- Per-user isolated browser storage & offline mutation queue ---

function readJsonFromStorage<T>(key: string, storage: StorageLike | null): T | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function writeJsonToStorage(key: string, value: unknown, storage: StorageLike | null): boolean {
  if (!storage) return false
  try {
    storage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function readCachedPersonalState(
  userId: string,
  storage: StorageLike | null = getBrowserStorage(),
): PersonalTravelState | null {
  const stored = readJsonFromStorage<PersonalTravelState>(
    userStorageKey(userId, USER_TRIPS_NAMESPACE),
    storage,
  )
  return stored ? normalizePersonalState(stored) : null
}

export function writeCachedPersonalState(
  userId: string,
  state: PersonalTravelState,
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  return writeJsonToStorage(userStorageKey(userId, USER_TRIPS_NAMESPACE), state, storage)
}

export function readGuestPersonalState(
  storage: StorageLike | null = getBrowserStorage(),
): PersonalTravelState | null {
  const stored = readJsonFromStorage<PersonalTravelState>(GUEST_TRIPS_KEY, storage)
  return stored ? normalizePersonalState(stored) : null
}

export function writeGuestPersonalState(
  state: PersonalTravelState,
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  return writeJsonToStorage(GUEST_TRIPS_KEY, state, storage)
}

export function readOfflineQueue(
  userId: string,
  storage: StorageLike | null = getBrowserStorage(),
): OfflineMutation[] {
  const queue = readJsonFromStorage<OfflineMutation[]>(
    userStorageKey(userId, USER_QUEUE_NAMESPACE),
    storage,
  )
  return Array.isArray(queue) ? queue : []
}

export function writeOfflineQueue(
  userId: string,
  queue: OfflineMutation[],
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  return writeJsonToStorage(userStorageKey(userId, USER_QUEUE_NAMESPACE), queue, storage)
}

export function readSyncMeta(
  userId: string,
  storage: StorageLike | null = getBrowserStorage(),
): SyncMeta {
  const meta = readJsonFromStorage<SyncMeta>(userStorageKey(userId, USER_META_NAMESPACE), storage)
  return {
    lastSyncedRevision: Number.isInteger(meta?.lastSyncedRevision) ? meta!.lastSyncedRevision : 0,
    lastSyncedAt: typeof meta?.lastSyncedAt === 'string' ? meta.lastSyncedAt : null,
  }
}

export function writeSyncMeta(
  userId: string,
  meta: SyncMeta,
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  return writeJsonToStorage(userStorageKey(userId, USER_META_NAMESPACE), meta, storage)
}

export function hasMigratedLegacyForUser(
  userId: string,
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  return Boolean(readJsonFromStorage<boolean>(userStorageKey(userId, USER_LEGACY_MIGRATED_NAMESPACE), storage))
}

export function markLegacyMigratedForUser(
  userId: string,
  storage: StorageLike | null = getBrowserStorage(),
): void {
  writeJsonToStorage(userStorageKey(userId, USER_LEGACY_MIGRATED_NAMESPACE), true, storage)
}

export function enqueueLocalMutation(
  userId: string,
  input: { kind: string; summary: string; nextState: PersonalTravelState },
  storage: StorageLike | null = getBrowserStorage(),
): OfflineMutation[] {
  const meta = readSyncMeta(userId, storage)
  const queue = readOfflineQueue(userId, storage)
  const mutation: OfflineMutation = {
    id: makeId('mut'),
    timestamp: new Date().toISOString(),
    kind: input.kind,
    summary: input.summary,
    baseRevision: queue.length > 0 ? queue[0].baseRevision : meta.lastSyncedRevision,
  }
  const nextQueue = [...queue, mutation]
  writeCachedPersonalState(userId, input.nextState, storage)
  writeOfflineQueue(userId, nextQueue, storage)
  return nextQueue
}

export async function syncPersonalState(options: {
  userId: string
  fetchImpl?: typeof fetch
  storage?: StorageLike | null
  isOnline?: boolean
}): Promise<SyncResult> {
  const { userId } = options
  const fetchImpl = options.fetchImpl ?? fetch
  const storage = options.storage !== undefined ? options.storage : getBrowserStorage()
  const isOnline =
    options.isOnline !== undefined
      ? options.isOnline
      : typeof navigator === 'undefined' || navigator.onLine !== false

  const localState = readCachedPersonalState(userId, storage) ?? createEmptyPersonalState()
  const queue = readOfflineQueue(userId, storage)
  const meta = readSyncMeta(userId, storage)

  if (!isOnline) {
    return {
      status: 'queued',
      state: localState,
      pendingCount: queue.length,
      reason: 'Offline — changes are queued locally and will sync when you reconnect.',
    }
  }

  try {
    if (queue.length === 0) {
      const response = await fetchImpl('/api/trips/state', {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      })
      if (response.status === 401) {
        return { status: 'unauthorized', error: 'Sign in again to sync your trips.' }
      }
      if (!response.ok) {
        return {
          status: 'queued',
          state: localState,
          pendingCount: 0,
          reason: `Server sync unavailable (HTTP ${response.status}). Using local cache.`,
        }
      }
      const data = (await response.json()) as { state: PersonalTravelState }
      writeCachedPersonalState(userId, data.state, storage)
      writeSyncMeta(
        userId,
        { lastSyncedRevision: data.state.revision, lastSyncedAt: new Date().toISOString() },
        storage,
      )
      return { status: 'synced', state: data.state, pendingCount: 0 }
    }

    const baseRevision = queue[0]?.baseRevision ?? meta.lastSyncedRevision
    const response = await fetchImpl('/api/trips/sync', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        baseRevision,
        state: localState,
        operations: queue,
        strategy: 'strict',
      }),
    })

    if (response.status === 401) {
      return { status: 'unauthorized', error: 'Sign in again to sync your trips.' }
    }

    if (response.status === 409) {
      const conflictPayload = (await response.json()) as {
        serverRevision: number
        serverState: PersonalTravelState
        conflicts: SyncConflictItem[]
      }
      return {
        status: 'conflict',
        pendingCount: queue.length,
        conflict: {
          localState,
          serverState: conflictPayload.serverState,
          serverRevision: conflictPayload.serverRevision,
          conflicts: conflictPayload.conflicts ?? [],
        },
      }
    }

    if (!response.ok) {
      return {
        status: 'queued',
        state: localState,
        pendingCount: queue.length,
        reason: `Sync deferred (HTTP ${response.status}). ${queue.length} edit(s) remain queued.`,
      }
    }

    const data = (await response.json()) as { state: PersonalTravelState; revision: number }
    writeCachedPersonalState(userId, data.state, storage)
    writeOfflineQueue(userId, [], storage)
    writeSyncMeta(
      userId,
      { lastSyncedRevision: data.state.revision, lastSyncedAt: new Date().toISOString() },
      storage,
    )
    return { status: 'synced', state: data.state, pendingCount: 0 }
  } catch {
    return {
      status: 'queued',
      state: localState,
      pendingCount: queue.length,
      reason: 'Could not reach server — edits remain queued locally.',
    }
  }
}

export async function resolvePersonalSyncConflict(options: {
  userId: string
  choice: 'keep-local' | 'keep-server' | 'merge-both'
  conflict: SyncConflict
  fetchImpl?: typeof fetch
  storage?: StorageLike | null
}): Promise<SyncResult> {
  const { userId, choice, conflict } = options
  const fetchImpl = options.fetchImpl ?? fetch
  const storage = options.storage !== undefined ? options.storage : getBrowserStorage()

  if (choice === 'keep-server') {
    writeCachedPersonalState(userId, conflict.serverState, storage)
    writeOfflineQueue(userId, [], storage)
    writeSyncMeta(
      userId,
      {
        lastSyncedRevision: conflict.serverState.revision,
        lastSyncedAt: new Date().toISOString(),
      },
      storage,
    )
    return { status: 'synced', state: conflict.serverState, pendingCount: 0 }
  }

  const strategy = choice === 'keep-local' ? 'force-local' : 'merge-both'
  const payloadState =
    choice === 'merge-both'
      ? mergePersonalStates(conflict.localState, conflict.serverState)
      : conflict.localState

  try {
    const response = await fetchImpl('/api/trips/state', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        baseRevision: conflict.serverRevision,
        state: payloadState,
        strategy,
      }),
    })
    if (response.status === 401) {
      return { status: 'unauthorized', error: 'Sign in again to resolve this sync conflict.' }
    }
    if (!response.ok) {
      const queue = readOfflineQueue(userId, storage)
      return {
        status: 'queued',
        state: payloadState,
        pendingCount: queue.length,
        reason: `Could not apply conflict resolution (HTTP ${response.status}).`,
      }
    }
    const data = (await response.json()) as { state: PersonalTravelState }
    writeCachedPersonalState(userId, data.state, storage)
    writeOfflineQueue(userId, [], storage)
    writeSyncMeta(
      userId,
      { lastSyncedRevision: data.state.revision, lastSyncedAt: new Date().toISOString() },
      storage,
    )
    return { status: 'synced', state: data.state, pendingCount: 0 }
  } catch {
    const queue = readOfflineQueue(userId, storage)
    return {
      status: 'queued',
      state: payloadState,
      pendingCount: queue.length,
      reason: 'Network error while resolving conflict — local edits preserved.',
    }
  }
}

export type CompanionTripRecord = {
  tripId: string
  ownerId: string
  members: TripMember[]
  revision: number
  trip: Trip
}

export function companionOwnedTrip(trip: Trip, userId: string): boolean {
  const members = trip.members ?? []
  if (members.length < 2) return false
  const owner = members.find((member) => member.role === 'owner')
  return Boolean(owner && owner.userId !== userId && members.some((member) => member.userId === userId))
}

export async function fetchCompanionTrips(fetchImpl: typeof fetch = fetch): Promise<CompanionTripRecord[]> {
  const response = await fetchImpl('/api/trips/companion', {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) return []
  const body = (await response.json()) as { trips?: CompanionTripRecord[] }
  return Array.isArray(body.trips) ? body.trips : []
}

export function mergeCompanionTrips(state: PersonalTravelState, records: CompanionTripRecord[], userId: string): PersonalTravelState {
  let next = state
  for (const record of records) {
    if (!record?.trip || record.ownerId === userId) continue
    const exists = next.trips.some((trip) => trip.id === record.trip.id)
    next = {
      ...next,
      trips: exists
        ? next.trips.map((trip) => (trip.id === record.trip.id ? record.trip : trip))
        : [...next.trips, record.trip],
    }
  }
  return next
}

export async function pushCompanionTripEdits(options: {
  userId: string
  state: PersonalTravelState
  revisions: Map<string, number>
  fetchImpl?: typeof fetch
}): Promise<{ conflictTrip?: Trip; revisions: Map<string, number> }> {
  const fetchImpl = options.fetchImpl ?? fetch
  const revisions = new Map(options.revisions)
  for (const trip of options.state.trips) {
    if (!companionOwnedTrip(trip, options.userId)) continue
    const baseRevision = revisions.get(trip.id) ?? 0
    const response = await fetchImpl('/api/trips/companion', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ tripId: trip.id, baseRevision, trip }),
    })
    if (response.status === 409) {
      const body = (await response.json().catch(() => ({}))) as { trip?: Trip; serverRevision?: number }
      if (typeof body.serverRevision === 'number') revisions.set(trip.id, body.serverRevision)
      return { conflictTrip: body.trip, revisions }
    }
    if (response.ok) {
      const body = (await response.json().catch(() => ({}))) as { revision?: number }
      if (typeof body.revision === 'number') revisions.set(trip.id, body.revision)
    }
  }
  return { revisions }
}

/**
 * Stage 3B offline-pack hook: exports a user's isolated saved trips, saved places,
 * visited dates, and permitted saved routes for inclusion in a local offline region pack.
 */
export function exportUserTravelBundle(
  userId: string,
  storage: StorageLike | null = getBrowserStorage(),
): UserTravelExportBundle {
  const state = readCachedPersonalState(userId, storage) ?? createEmptyPersonalState()
  const routes = readJsonFromStorage<unknown[]>(
    userStorageKey(userId, USER_ROUTES_NAMESPACE),
    storage,
  )
  return {
    schemaVersion: 2,
    userId,
    exportedAt: new Date().toISOString(),
    state,
    savedRoutes: Array.isArray(routes) ? routes : [],
  }
}
