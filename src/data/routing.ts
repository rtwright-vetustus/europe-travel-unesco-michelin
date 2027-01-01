import { distance, formatKm, type Point } from './area.ts'
import { getBrowserStorage, userStorageKey, type StorageLike } from './auth.ts'
import type { FeatureCollection } from './loadParks.ts'
import {
  getConfirmedEntrances,
  getPreferredRoutingPoint,
  type LocalFeature,
} from './localFeatures.ts'
import {
  USER_ROUTES_NAMESPACE,
  type TripStop,
  type VerifiedEntrance,
} from './trips.ts'
import type { Site } from './types.ts'

export type RouteMode = 'walking' | 'driving'

export const ROUTING_UNAVAILABLE_MESSAGE =
  'Walking and driving routes cannot be calculated on this site right now. The straight-line estimate and the map links still work.'

export function visitorRouteErrorMessage(
  rawMessage: string | undefined,
  options: { status?: number; code?: string } = {},
): string {
  const message = String(rawMessage || '').trim()
  if (
    options.code === 'ROUTING_UNCONFIGURED' ||
    options.status === 503 ||
    /ORS_API_KEY|VALHALLA_URL|not configured/i.test(message)
  ) {
    return ROUTING_UNAVAILABLE_MESSAGE
  }
  if (options.status === 401) {
    return 'Sign in to calculate and save online routes.'
  }
  if (
    options.status === 502 ||
    /OpenRouteService returned|Valhalla returned|HTTP \d{3}|\[REDACTED\]/i.test(message)
  ) {
    return 'The route could not be calculated. Try again, or open the trip in the map links below.'
  }
  if (message) return message
  return 'The route could not be calculated. Try again, or open the trip in the map links below.'
}

export type CoordinateSource =
  | 'verified-entrance'
  | 'confirmed-location'
  | 'confirmed-city-centre'
  | 'unconfirmed-city'

/**
 * Optional Stage 2 plugin seam for verified site/park entrances.
 * Either an object implementing `getEntrance(placeKey)` or a plain map by stop `key`.
 */
export type ConfirmedEntranceProvider =
  | { getEntrance: (placeKey: string) => VerifiedEntrance | null | undefined }
  | Record<string, VerifiedEntrance>
  | null
  | undefined

export type ResolvedStopPoint = {
  stop: TripStop
  point: Point | null
  source: CoordinateSource
  entranceLabel?: string
  needsConfirmation: boolean
}

export type StraightLineLeg = {
  fromStopKey: string
  toStopKey: string
  fromName: string
  toName: string
  straightLineDistanceKm: number | null
}

export type RouteStep = {
  instruction: string
  distanceM: number
  durationS: number
  name?: string
}

export type RouteLeg = {
  fromStopKey: string
  toStopKey: string
  fromName: string
  toName: string
  fromSource: Exclude<CoordinateSource, 'unconfirmed-city'>
  toSource: Exclude<CoordinateSource, 'unconfirmed-city'>
  routedDistanceKm: number
  routedDurationMin: number
  straightLineDistanceKm: number
  steps: RouteStep[]
}

export type RouteAttribution = {
  provider: string
  license: string
  licenseUrl: string
  text: string
  osmUrl: string
  savePermitted: boolean
}

export type RoutedStopSnapshot = {
  key: string
  name: string
  lat: number
  lon: number
  source: Exclude<CoordinateSource, 'unconfirmed-city'>
  entranceLabel?: string
}

export type PlannedRoute = {
  id: string
  tripId: string
  name: string
  mode: RouteMode
  stopFingerprint: string
  stops: RoutedStopSnapshot[]
  geometry: {
    type: 'LineString'
    coordinates: [number, number][]
  }
  legs: RouteLeg[]
  totalRoutedDistanceKm: number
  totalRoutedDurationMin: number
  totalStraightLineDistanceKm: number
  attribution: RouteAttribution
  calculatedAt: string
  savedAt?: string
}

export type SavedRoute = PlannedRoute & { savedAt: string }

export type RouteStaleness = {
  stale: boolean
  reason?: string
}

export class CityConfirmationRequiredError extends Error {
  readonly code = 'CITY_CONFIRMATION_REQUIRED'
  readonly unconfirmedStops: TripStop[]

  constructor(unconfirmedStops: TripStop[]) {
    const names = unconfirmedStops.map((stop) => stop.name).join(', ')
    super(`Confirm city-only location before routing: ${names}`)
    this.name = 'CityConfirmationRequiredError'
    this.unconfirmedStops = unconfirmedStops
  }
}

export function lookupConfirmedEntrance(
  placeKey: string,
  provider: ConfirmedEntranceProvider = null,
): VerifiedEntrance | null {
  if (!provider || !placeKey) return null
  if (typeof (provider as { getEntrance?: unknown }).getEntrance === 'function') {
    const found = (provider as { getEntrance: (key: string) => VerifiedEntrance | null | undefined }).getEntrance(placeKey)
    return found && found.verified !== false ? found : null
  }
  const map = provider as Record<string, VerifiedEntrance>
  const found = map[placeKey]
  return found && found.verified !== false ? found : null
}

/**
 * Bridges Stage 2's verified local features (`src/data/localFeatures.ts`) and
 * `getPreferredRoutingPoint()` into Stage 3A's `ConfirmedEntranceProvider` contract.
 * Only resolves confirmed visitor entrances for UNESCO sites (`site:<id>`);
 * city-only listings remain unconfirmed until explicitly confirmed by the user.
 */
export function createLocalFeaturesEntranceProvider(
  features: readonly LocalFeature[],
  sites: readonly Pick<Site, 'id' | 'name' | 'components' | 'representative'>[] = [],
): ConfirmedEntranceProvider {
  const sitesById = new Map(sites.map((site) => [site.id, site]))
  return {
    getEntrance(placeKey: string): VerifiedEntrance | null {
      if (!placeKey.startsWith('site:')) return null
      const siteId = placeKey.slice('site:'.length).trim()
      if (!siteId) return null

      const site = sitesById.get(siteId)
      if (site) {
        const preferred = getPreferredRoutingPoint(site, features)
        if (preferred.precision === 'verified-entrance' && preferred.point) {
          return {
            lat: preferred.point.lat,
            lon: preferred.point.lon,
            label: preferred.label,
            source: preferred.source,
            verified: true,
          }
        }
        return null
      }

      const entrances = getConfirmedEntrances(siteId, features)
      if (entrances.length > 0) {
        const primary = entrances[0]
        return {
          lat: primary.point.lat,
          lon: primary.point.lon,
          label: primary.name,
          source: primary.source,
          verified: true,
        }
      }
      return null
    },
  }
}

/**
 * Resolves the routing coordinate for a stop:
 * 1. Confirmed verified entrance (attached to stop or supplied by Stage 2 provider)
 * 2. Confirmed location point
 * 3. Explicitly confirmed city-only suggestion
 * 4. Unconfirmed city-only suggestion (blocks routing until confirmed)
 */
export function resolveStopRoutingPoint(
  stop: TripStop,
  provider: ConfirmedEntranceProvider = null,
): ResolvedStopPoint {
  const attachedEntrance =
    stop.confirmedEntrance && stop.confirmedEntrance.verified !== false
      ? stop.confirmedEntrance
      : null
  const externalEntrance = lookupConfirmedEntrance(stop.key, provider)
  const entrance = attachedEntrance ?? externalEntrance
  if (entrance) {
    return {
      stop,
      point: { lat: entrance.lat, lon: entrance.lon },
      source: 'verified-entrance',
      entranceLabel: entrance.label,
      needsConfirmation: false,
    }
  }

  if (stop.locationPrecision !== 'city-only' && stop.point) {
    return {
      stop,
      point: { lat: stop.point.lat, lon: stop.point.lon },
      source: 'confirmed-location',
      needsConfirmation: false,
    }
  }

  if (stop.cityOnlyConfirmed && (stop.confirmedPoint || stop.point)) {
    const target = stop.confirmedPoint ?? stop.point!
    return {
      stop,
      point: { lat: target.lat, lon: target.lon },
      source: 'confirmed-city-centre',
      needsConfirmation: false,
    }
  }

  return {
    stop,
    point: null,
    source: 'unconfirmed-city',
    needsConfirmation: true,
  }
}

export function findUnconfirmedStops(
  stops: readonly TripStop[],
  provider: ConfirmedEntranceProvider = null,
): TripStop[] {
  return stops
    .map((stop) => resolveStopRoutingPoint(stop, provider))
    .filter((entry) => entry.needsConfirmation)
    .map((entry) => entry.stop)
}

export function computeStraightLineSummary(
  stops: readonly TripStop[],
  provider: ConfirmedEntranceProvider = null,
): {
  legs: StraightLineLeg[]
  totalStraightLineKm: number
  hasUnconfirmed: boolean
} {
  const resolved = stops.map((stop) => resolveStopRoutingPoint(stop, provider))
  const legs: StraightLineLeg[] = []
  let total = 0
  let hasUnconfirmed = false

  for (const item of resolved) {
    if (item.needsConfirmation) hasUnconfirmed = true
  }

  for (let i = 0; i < resolved.length - 1; i += 1) {
    const a = resolved[i]
    const b = resolved[i + 1]
    const km = a.point && b.point ? Number(distance(a.point, b.point).toFixed(3)) : null
    if (km != null) total += km
    legs.push({
      fromStopKey: a.stop.key,
      toStopKey: b.stop.key,
      fromName: a.stop.name,
      toName: b.stop.name,
      straightLineDistanceKm: km,
    })
  }

  return {
    legs,
    totalStraightLineKm: Number(total.toFixed(3)),
    hasUnconfirmed,
  }
}

/**
 * Flags a saved or calculated route as stale whenever trip stops, order, coordinates,
 * verified entrances, or travel mode differ from the snapshot used to build the route.
 */
export function isRouteStale(
  route: PlannedRoute,
  currentStops: readonly TripStop[],
  options: { expectedMode?: RouteMode; entranceProvider?: ConfirmedEntranceProvider } = {},
): RouteStaleness {
  if (options.expectedMode && route.mode !== options.expectedMode) {
    return {
      stale: true,
      reason: `Mode changed from ${route.mode} to ${options.expectedMode}.`,
    }
  }

  if (route.stops.length !== currentStops.length) {
    return {
      stale: true,
      reason: `Trip stops changed (${route.stops.length} routed vs ${currentStops.length} now).`,
    }
  }

  const resolved = currentStops.map((stop) =>
    resolveStopRoutingPoint(stop, options.entranceProvider),
  )

  for (let i = 0; i < resolved.length; i += 1) {
    const current = resolved[i]
    const snapshot = route.stops[i]
    if (current.stop.key !== snapshot.key) {
      return {
        stale: true,
        reason: 'Stop order or stop selection changed since this route was calculated.',
      }
    }
    if (!current.point) {
      return {
        stale: true,
        reason: `Stop "${current.stop.name}" no longer has confirmed coordinates.`,
      }
    }
    if (
      current.point.lat.toFixed(5) !== Number(snapshot.lat).toFixed(5) ||
      current.point.lon.toFixed(5) !== Number(snapshot.lon).toFixed(5)
    ) {
      return {
        stale: true,
        reason: `Coordinates updated for "${current.stop.name}".`,
      }
    }
  }

  return { stale: false }
}

export function formatRouteDistance(km: number): string {
  return formatKm(km)
}

export function formatRouteDuration(minutes: number): string {
  const rounded = Math.max(1, Math.round(minutes))
  if (rounded < 60) return `${rounded} min`
  const hours = Math.floor(rounded / 60)
  const mins = rounded % 60
  return mins > 0 ? `${hours} h ${mins} min` : `${hours} h`
}

export function buildExternalStopLinks(
  stop: TripStop,
  provider: ConfirmedEntranceProvider = null,
): { googleMaps: string; appleMaps: string; openStreetMap: string } {
  const resolved = resolveStopRoutingPoint(stop, provider)
  if (resolved.point) {
    const { lat, lon } = resolved.point
    return {
      googleMaps: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lon}`)}`,
      appleMaps: `https://maps.apple.com/?ll=${lat},${lon}&q=${encodeURIComponent(stop.name)}`,
      openStreetMap: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`,
    }
  }
  const query = stop.city ? `${stop.name}, ${stop.city}` : stop.name
  return {
    googleMaps: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
    appleMaps: `https://maps.apple.com/?q=${encodeURIComponent(query)}`,
    openStreetMap: `https://www.openstreetmap.org/search?query=${encodeURIComponent(query)}`,
  }
}

export function buildExternalRouteLinks(
  stops: readonly TripStop[],
  mode: RouteMode,
  provider: ConfirmedEntranceProvider = null,
): { googleMaps: string; appleMaps: string; openStreetMap: string } | null {
  const resolved = stops
    .map((stop) => resolveStopRoutingPoint(stop, provider))
    .filter((entry): entry is ResolvedStopPoint & { point: Point } => entry.point !== null)

  if (resolved.length < 2) return null

  const first = resolved[0].point
  const last = resolved[resolved.length - 1].point
  const middle = resolved.slice(1, -1).map((entry) => `${entry.point.lat},${entry.point.lon}`)

  const googleParams = new URLSearchParams({
    api: '1',
    origin: `${first.lat},${first.lon}`,
    destination: `${last.lat},${last.lon}`,
    travelmode: mode === 'walking' ? 'walking' : 'driving',
  })
  if (middle.length > 0) {
    googleParams.set('waypoints', middle.join('|'))
  }

  const appleFlag = mode === 'walking' ? 'w' : 'd'
  const appleMaps = `https://maps.apple.com/?saddr=${first.lat},${first.lon}&daddr=${last.lat},${last.lon}&dirflg=${appleFlag}`

  const osmEngine = mode === 'walking' ? 'fossgis_osrm_foot' : 'fossgis_osrm_car'
  const osmRoute = `${first.lat},${first.lon};${last.lat},${last.lon}`
  const openStreetMap = `https://www.openstreetmap.org/directions?engine=${osmEngine}&route=${encodeURIComponent(osmRoute)}`

  return {
    googleMaps: `https://www.google.com/maps/dir/?${googleParams.toString()}`,
    appleMaps,
    openStreetMap,
  }
}

export function routeToGeoJSON(
  route: PlannedRoute | null,
  options: { stale?: boolean } = {},
): FeatureCollection {
  if (!route || route.geometry.coordinates.length < 2) {
    return { type: 'FeatureCollection', features: [] }
  }
  const staleFlag = options.stale ? 1 : 0
  const features: FeatureCollection['features'] = [
    {
      type: 'Feature',
      properties: {
        kind: 'route-line',
        id: route.id,
        mode: route.mode,
        stale: staleFlag,
      },
      geometry: route.geometry,
    },
    ...route.stops.map((stop, index) => ({
      type: 'Feature' as const,
      properties: {
        kind: 'route-stop',
        order: String(index + 1),
        name: stop.name,
        source: stop.source,
        stale: staleFlag,
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [stop.lon, stop.lat],
      },
    })),
  ]
  return { type: 'FeatureCollection', features }
}

export function computeRouteBounds(route: PlannedRoute | null): [[number, number], [number, number]] | null {
  if (!route || route.geometry.coordinates.length < 2) return null
  let west = Infinity
  let east = -Infinity
  let south = Infinity
  let north = -Infinity
  for (const [lon, lat] of route.geometry.coordinates) {
    if (lon < west) west = lon
    if (lon > east) east = lon
    if (lat < south) south = lat
    if (lat > north) north = lat
  }
  if (!Number.isFinite(west) || !Number.isFinite(south)) return null
  return [
    [west, south],
    [east, north],
  ]
}

// --- Client API & isolated per-user route cache ---

export function readCachedUserRoutes(
  userId: string,
  storage: StorageLike | null = getBrowserStorage(),
): SavedRoute[] {
  if (!storage || !userId) return []
  try {
    const raw = storage.getItem(userStorageKey(userId, USER_ROUTES_NAMESPACE))
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? (parsed as SavedRoute[]) : []
  } catch {
    return []
  }
}

export function writeCachedUserRoutes(
  userId: string,
  routes: SavedRoute[],
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  if (!storage || !userId) return false
  try {
    storage.setItem(userStorageKey(userId, USER_ROUTES_NAMESPACE), JSON.stringify(routes))
    return true
  } catch {
    return false
  }
}

export async function calculateOnlineRoute(options: {
  tripId: string
  name?: string
  mode: RouteMode
  stops: readonly TripStop[]
  entranceProvider?: ConfirmedEntranceProvider
  fetchImpl?: typeof fetch
}): Promise<PlannedRoute> {
  const { tripId, name, mode, stops, entranceProvider } = options
  const fetchImpl = options.fetchImpl ?? fetch

  const unconfirmed = findUnconfirmedStops(stops, entranceProvider)
  if (unconfirmed.length > 0) {
    throw new CityConfirmationRequiredError(unconfirmed)
  }

  const enrichedStops = stops.map((stop) => {
    const entrance =
      stop.confirmedEntrance ?? lookupConfirmedEntrance(stop.key, entranceProvider) ?? undefined
    return {
      ...stop,
      ...(entrance ? { confirmedEntrance: entrance } : {}),
    }
  })

  const response = await fetchImpl('/api/routes/calculate', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      tripId,
      name,
      mode,
      stops: enrichedStops,
    }),
  })

  if (!response.ok) {
    let message = `Route calculation failed (HTTP ${response.status}).`
    let code = ''
    try {
      const payload = (await response.json()) as { error?: string; code?: string }
      if (payload?.error) message = payload.error
      if (payload?.code) code = payload.code
    } catch {
      // Ignore parse errors.
    }
    throw new Error(visitorRouteErrorMessage(message, { status: response.status, code }))
  }

  const data = (await response.json()) as { route: PlannedRoute }
  return data.route
}

export async function fetchRoutingAvailability(options: {
  fetchImpl?: typeof fetch
} = {}): Promise<boolean> {
  const fetchImpl = options.fetchImpl ?? fetch
  try {
    const response = await fetchImpl('/api/routes/status', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return false
    const payload = (await response.json()) as { available?: boolean }
    return payload?.available === true
  } catch {
    return false
  }
}

export async function fetchSavedRoutes(options: {
  userId?: string
  fetchImpl?: typeof fetch
  storage?: StorageLike | null
} = {}): Promise<SavedRoute[]> {
  const fetchImpl = options.fetchImpl ?? fetch
  const storage = options.storage !== undefined ? options.storage : getBrowserStorage()
  const response = await fetchImpl('/api/routes/saved', {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    if (options.userId) return readCachedUserRoutes(options.userId, storage)
    return []
  }
  const data = (await response.json()) as { routes: SavedRoute[] }
  const routes = Array.isArray(data.routes) ? data.routes : []
  if (options.userId) {
    writeCachedUserRoutes(options.userId, routes, storage)
  }
  return routes
}

export async function saveRoute(options: {
  userId: string
  route: PlannedRoute
  fetchImpl?: typeof fetch
  storage?: StorageLike | null
}): Promise<SavedRoute[]> {
  const { userId, route } = options
  const fetchImpl = options.fetchImpl ?? fetch
  const storage = options.storage !== undefined ? options.storage : getBrowserStorage()

  if (!route.attribution?.savePermitted) {
    throw new Error('This route provider does not permit saving route geometry.')
  }

  const response = await fetchImpl('/api/routes/saved', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ route }),
  })
  if (!response.ok) {
    let message = `Could not save route (HTTP ${response.status}).`
    try {
      const payload = (await response.json()) as { error?: string }
      if (payload?.error) message = payload.error
    } catch {
      // Ignore parse errors.
    }
    throw new Error(message)
  }
  const data = (await response.json()) as { routes: SavedRoute[] }
  writeCachedUserRoutes(userId, data.routes, storage)
  return data.routes
}

export async function deleteSavedRoute(options: {
  userId: string
  routeId: string
  fetchImpl?: typeof fetch
  storage?: StorageLike | null
}): Promise<SavedRoute[]> {
  const { userId, routeId } = options
  const fetchImpl = options.fetchImpl ?? fetch
  const storage = options.storage !== undefined ? options.storage : getBrowserStorage()

  const response = await fetchImpl(`/api/routes/saved?id=${encodeURIComponent(routeId)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`Could not delete saved route (HTTP ${response.status}).`)
  }
  const data = (await response.json()) as { routes: SavedRoute[] }
  writeCachedUserRoutes(userId, data.routes, storage)
  return data.routes
}
