import type { Park } from './loadParks'
import type { NearbyMichelin } from './loadMichelin'
import type { Site } from './types'

export type Point = { lat: number; lon: number }
export type Area = Point & { name: string; km: number }
export type Stop = {
  key: string
  name: string
  kind: 'UNESCO' | 'Park' | 'Restaurant' | 'Hotel'
  url: string
  city?: string
  point?: Point
}
export type Listing = Stop & { detail: string; distance?: number }
export const radii = [2, 10, 25, 50, 100, 200]
const radians = Math.PI / 180
const earthKm = 6371

export function distance(a: Point, b: Point) {
  const h = Math.sin((a.lat - b.lat) * radians / 2) ** 2 +
    Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin((a.lon - b.lon) * radians / 2) ** 2
  return 2 * earthKm * Math.asin(Math.sqrt(Math.min(1, h)))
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
    const point = components[0]
    if (!point) return []
    return [{ ...site, components, representative: point, distance: distance(area, point) }]
  }).sort((a, b) => a.distance - b.distance)
}

export function parksInArea(parks: Park[], area: Area) {
  return parks.flatMap((park) => {
    if (!park.representative) return []
    const km = distance(area, park.representative)
    return km <= area.km ? [{ ...park, distance: km }] : []
  }).sort((a, b) => a.distance - b.distance)
}

// Only use a cached city if its original lookup point is also in the area.
export function guideSites(sites: Site[], area: Area) {
  return sites.filter(({ representative: p, components }) =>
    p && distance(area, p) <= area.km && components.some((c) => distance(c, p) <= 5 && distance(area, c) <= area.km))
    .sort((a, b) => distance(area, a.representative!) - distance(area, b.representative!))
}

export function guideListings(guides: NearbyMichelin[], area: Area) {
  const unique = new Map<string, Listing>()
  for (const guide of guides) {
    const restaurants = guide.restaurants.map((item) => ({ ...item, kind: 'Restaurant' as const }))
    const hotels = guide.hotels.map((item) => ({ ...item, kind: 'Hotel' as const }))
    for (const item of [...restaurants, ...hotels]) {
      const { kind } = item
      const restaurant = kind === 'Restaurant'
      const city = item.city || guide.place?.city
      const point = restaurant && item.lat != null && item.lon != null ? { lat: item.lat, lon: item.lon } : undefined
      const km = point && distance(area, point)
      if (km != null && km > area.km) continue
      if (!point && !city) continue
      const key = `${kind}:${item.url || item.id || `${item.name}:${city}`}`
      const detail = [item.distinction, restaurant && item.cuisine, restaurant && item.price].filter(Boolean).join(' · ')
      unique.set(key, { key, kind, name: item.name, city, url: item.url, detail, point, distance: km })
    }
  }
  return [...unique.values()]
}

export function mapLink(stop: Stop) {
  const query = stop.point ? `${stop.point.lat},${stop.point.lon}` : `${stop.name}, ${stop.city}`
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
}

export function formatKm(km: number) {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${Number(km.toFixed(1))} km`
}
