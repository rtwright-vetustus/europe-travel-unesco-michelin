import type { ArchaeologySite } from './archaeologyTypes.ts'
import type { Garage } from './garageTypes.ts'
import type { Park } from './loadParks'
import type { NearbyMichelin } from './loadMichelin'
import type { GravelRoute } from './gravelTypes'
import type { Road } from './roadTypes'
import type { Track } from './trackTypes'
import type { Site } from './types'

export type Point = { lat: number; lon: number }
export type Area = Point & { name: string; km: number }
export type CoordinatePrecision = 'confirmed' | 'city-only'
export type Stop = {
  key: string
  name: string
  kind: 'UNESCO' | 'Park' | 'Archaeology' | 'Road' | 'Garage' | 'Track' | 'Restaurant' | 'Hotel' | 'Tourism'
  url: string
  city?: string
  point?: Point
  locationPrecision?: 'confirmed' | 'city-only'
}
export type Listing = Stop & {
  detail: string
  distance?: number
  coordinatePrecision?: CoordinatePrecision
  distinction?: string
  guideId?: string
  /** Approximate distance to the town centre of a city-level listing. */
  townKm?: number
}
export const radii = [2, 10, 25, 50, 100, 200]
const radians = Math.PI / 180
const earthKm = 6371

export function distance(a: Point, b: Point) {
  const h = Math.sin((a.lat - b.lat) * radians / 2) ** 2 +
    Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin((a.lon - b.lon) * radians / 2) ** 2
  return 2 * earthKm * Math.asin(Math.sqrt(Math.min(1, h)))
}

export function nearestLocation<T extends Point>(origin: Point, locations: readonly T[]): (T & { distance: number }) | null {
  if (!locations.length) return null
  let best = locations[0]
  let bestDistance = distance(origin, best)
  for (let i = 1; i < locations.length; i += 1) {
    const candidate = locations[i]
    const km = distance(origin, candidate)
    if (km < bestDistance) {
      best = candidate
      bestDistance = km
    }
  }
  return { ...best, distance: bestDistance }
}

export function sphericalCentroid(locations: readonly Point[]): Point | null {
  if (!locations.length) return null
  if (locations.length === 1) return { lat: locations[0].lat, lon: locations[0].lon }
  let x = 0
  let y = 0
  let z = 0
  for (const point of locations) {
    const lat = point.lat * radians
    const lon = point.lon * radians
    x += Math.cos(lat) * Math.cos(lon)
    y += Math.cos(lat) * Math.sin(lon)
    z += Math.sin(lat)
  }
  const length = Math.hypot(x, y, z)
  if (length < 1e-9) return { lat: locations[0].lat, lon: locations[0].lon }
  x /= length
  y /= length
  z /= length
  return {
    lat: Math.atan2(z, Math.hypot(x, y)) / radians,
    lon: Math.atan2(y, x) / radians,
  }
}

export function anchorComponent<T extends Point>(locations: readonly T[]): T | null {
  if (!locations.length) return null
  if (locations.length === 1) return locations[0]
  const center = sphericalCentroid(locations)
  if (!center) return locations[0]
  let best = locations[0]
  let bestDistance = distance(center, best)
  for (let i = 1; i < locations.length; i += 1) {
    const candidate = locations[i]
    const km = distance(center, candidate)
    if (km < bestDistance) {
      best = candidate
      bestDistance = km
    }
  }
  return best
}

export function countLocations(sites: readonly Pick<Site, 'components'>[]): number {
  return sites.reduce((total, site) => total + site.components.length, 0)
}

export function circle(area: Area) {
  const lat = area.lat * radians
  const angle = area.km / earthKm
  const ring = Array.from({ length: 96 }, (_, index) => {
    const bearing = 2 * Math.PI * index / 96
    const y = Math.asin(Math.sin(lat) * Math.cos(angle) + Math.cos(lat) * Math.sin(angle) * Math.cos(bearing))
    const x = Math.atan2(Math.sin(bearing) * Math.sin(angle) * Math.cos(lat), Math.cos(angle) - Math.sin(lat) * Math.sin(y))
    return [area.lon + x / radians, y / radians]
  })
  return [...ring, ring[0]]
}

export function sitesInArea(sites: Site[], area: Area) {
  // A serial property's centroid may be hundreds of kilometres from any visitable location.
  return sites.flatMap((site) => {
    const components = site.components.filter((p) => distance(area, p) <= area.km)
      .sort((a, b) => distance(area, a) - distance(area, b))
    const nearest = nearestLocation(area, components)
    const point = components[0]
    if (!point || !nearest) return []
    return [{ ...site, components, representative: point, distance: nearest.distance }]
  }).sort((a, b) => a.distance - b.distance)
}

export function parksInArea(parks: Park[], area: Area) {
  return parks.flatMap((park) => {
    if (!park.representative) return []
    const km = distance(area, park.representative)
    return km <= area.km ? [{ ...park, distance: km }] : []
  }).sort((a, b) => a.distance - b.distance)
}

export function roadMatchPoints(road: Pick<Road, 'start' | 'end' | 'via' | 'routePoints'>): Point[] {
  const points: Point[] = []
  const push = (point: { lat: number | null; lon: number | null } | null | undefined) => {
    if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return
    points.push({ lat: point.lat as number, lon: point.lon as number })
  }
  push(road.start)
  push(road.end)
  for (const via of road.via ?? []) push(via)
  for (const sample of road.routePoints ?? []) push(sample)
  return points
}

function linePointsFromGeometry(geometry: { type?: string; coordinates?: unknown } | null | undefined): Point[] {
  const points: Point[] = []
  const pushPair = (pair: unknown) => {
    if (!Array.isArray(pair) || pair.length < 2) return
    const lon = Number(pair[0])
    const lat = Number(pair[1])
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return
    points.push({ lat, lon })
  }
  if (!geometry) return points
  if (geometry.type === 'LineString' && Array.isArray(geometry.coordinates)) {
    for (const pair of geometry.coordinates) pushPair(pair)
  }
  if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
    for (const line of geometry.coordinates) {
      if (!Array.isArray(line)) continue
      for (const pair of line) pushPair(pair)
    }
  }
  return points
}

export function gravelMatchPoints(
  route: Pick<GravelRoute, 'id' | 'start' | 'end' | 'representative'>,
  lines?: { features?: Array<{ properties?: Record<string, unknown> | null; geometry?: { type?: string; coordinates?: unknown } }> } | null,
): Point[] {
  const points: Point[] = []
  const push = (point: { lat: number; lon: number } | null | undefined) => {
    if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return
    points.push({ lat: point.lat, lon: point.lon })
  }
  push(route.start)
  push(route.end)
  push(route.representative)
  const feature = lines?.features?.find((item) => String(item.properties?.id ?? '') === route.id)
  for (const point of linePointsFromGeometry(feature?.geometry)) push(point)
  return points
}

export function gravelInArea(
  routes: readonly GravelRoute[],
  area: Area,
  lines?: { features?: Array<{ properties?: Record<string, unknown> | null; geometry?: { type?: string; coordinates?: unknown } }> } | null,
) {
  return routes.flatMap((route) => {
    if (!route.mapped) return []
    const nearest = nearestLocation(area, gravelMatchPoints(route, lines))
    if (!nearest || nearest.distance > area.km) return []
    return [{ ...route, distance: nearest.distance }]
  }).sort((a, b) => a.distance - b.distance)
}

export function roadsInArea(roads: readonly Road[], area: Area) {
  return roads.flatMap((road) => {
    if (!road.mapped) return []
    const nearest = nearestLocation(area, roadMatchPoints(road))
    if (!nearest || nearest.distance > area.km) return []
    return [{ ...road, distance: nearest.distance }]
  }).sort((a, b) => a.distance - b.distance)
}

export function garagesInArea(garages: readonly Garage[], area: Area) {
  return garages.flatMap((garage) => {
    if (!garage.mapped || garage.lat == null || garage.lon == null) return []
    if (!Number.isFinite(garage.lat) || !Number.isFinite(garage.lon)) return []
    const km = distance(area, { lat: garage.lat, lon: garage.lon })
    return km <= area.km ? [{ ...garage, distance: km }] : []
  }).sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

export function tracksInArea(tracks: readonly Track[], area: Area) {
  return tracks.flatMap((track) => {
    if (!track.mapped || !Number.isFinite(track.lat) || !Number.isFinite(track.lon)) return []
    const km = distance(area, { lat: track.lat as number, lon: track.lon as number })
    return km <= area.km ? [{ ...track, distance: km }] : []
  }).sort((a, b) => a.distance - b.distance)
}

export function archaeologyInArea(sites: readonly ArchaeologySite[], area: Area) {
  return sites.flatMap((site) => {
    if (!Number.isFinite(site.lat) || !Number.isFinite(site.lon)) return []
    const km = distance(area, { lat: site.lat, lon: site.lon })
    return km <= area.km ? [{ ...site, distance: km }] : []
  }).sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier
    if (a.distance !== b.distance) return a.distance - b.distance
    const byName = a.name.localeCompare(b.name)
    if (byName !== 0) return byName
    return a.id.localeCompare(b.id)
  })
}

// Only use a cached city if its original lookup point is also in the area.
export function guideSites(sites: Site[], area: Area) {
  return sites.filter(({ representative: p, components }) =>
    p && distance(area, p) <= area.km && components.some((c) => distance(c, p) <= 5 && distance(area, c) <= area.km))
    .sort((a, b) => distance(area, a.representative!) - distance(area, b.representative!))
}

export function isGuideArticle(item: { category?: string; url?: string }): boolean {
  return /article/i.test(item.category || '') || /\/article\//i.test(item.url || '')
}

export function guideListings(guides: NearbyMichelin[], area: Area) {
  const unique = new Map<string, Listing>()
  for (const guide of guides) {
    const restaurants = guide.restaurants.map((item) => ({ ...item, kind: 'Restaurant' as const }))
    const hotels = guide.hotels.map((item) => ({ ...item, kind: 'Hotel' as const }))
    const tourism = (guide.tourism ?? [])
      .filter((item) => !isGuideArticle(item))
      .map((item) => ({ ...item, kind: 'Tourism' as const }))
    for (const item of [...restaurants, ...hotels, ...tourism]) {
      const { kind } = item
      const city = item.city || guide.place?.city
      const point = (kind === 'Restaurant' || kind === 'Hotel') && 'lat' in item && item.lat != null && item.lon != null
        ? { lat: item.lat, lon: item.lon }
        : undefined
      const km = point && distance(area, point)
      if (km != null && km > area.km) continue
      if (!point && !city) continue
      const guideKind = kind === 'Restaurant' ? 'restaurant' : kind === 'Hotel' ? 'hotel' : 'tourism'
      const guideId = String(item.id || item.url || `${item.name}:${city}`)
      const key = `guide:${guideKind}:${guideId}`
      // Only the area search measures from this area's centre.
      const townKm = !point && guide.siteId === 'area' && item.distanceKm != null ? item.distanceKm : undefined
      const distinction = 'distinction' in item ? String(item.distinction || '') : ''
      const detail = [
        distinction,
        'category' in item ? item.category : '',
        townKm != null && 'excerpt' in item ? item.excerpt : '',
        kind === 'Restaurant' && 'cuisine' in item ? item.cuisine : '',
        kind === 'Restaurant' && 'price' in item ? item.price : '',
      ].filter(Boolean).join(' · ')
      const coordinatePrecision: CoordinatePrecision = point ? 'confirmed' : 'city-only'
      unique.set(key, {
        key,
        kind,
        name: item.name,
        city,
        url: item.url,
        detail,
        point,
        distance: km,
        coordinatePrecision,
        distinction,
        guideId,
        ...(townKm != null ? { townKm } : {}),
      })
    }
  }
  return [...unique.values()]
}

export function classifyListingPrecision(
  item: Pick<Listing, 'point' | 'coordinatePrecision'>,
): CoordinatePrecision {
  if (
    item.point &&
    Number.isFinite(item.point.lat) &&
    Number.isFinite(item.point.lon)
  ) {
    return 'confirmed'
  }
  return 'city-only'
}

export function splitListingsByPrecision(listings: readonly Listing[]): {
  confirmed: Listing[]
  cityOnly: Listing[]
} {
  const confirmed: Listing[] = []
  const cityOnly: Listing[] = []
  for (const item of listings) {
    if (classifyListingPrecision(item) === 'confirmed') {
      confirmed.push({ ...item, coordinatePrecision: 'confirmed' })
    } else {
      cityOnly.push({ ...item, point: undefined, distance: undefined, coordinatePrecision: 'city-only' })
    }
  }
  confirmed.sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity))
  // Catalogue listings arrive ranked by distinction and distance.
  if (!cityOnly.some((item) => item.townKm != null)) cityOnly.sort((a, b) => a.name.localeCompare(b.name))
  return { confirmed, cityOnly }
}

export function mapLink(stop: Stop) {
  const query = stop.point ? `${stop.point.lat},${stop.point.lon}` : `${stop.name}, ${stop.city}`
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
}

export function formatKm(km: number) {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${Number(km.toFixed(1))} km`
}
