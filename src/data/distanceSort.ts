import { distance, nearestLocation, type Point } from './area.ts'
import type { Park } from './loadParks.ts'
import type { Site } from './types.ts'
import type { ArchaeologySite } from './archaeologyTypes.ts'
import type { Garage } from './garageTypes.ts'
import type { Track } from './trackTypes.ts'

export type ListSort = 'default' | 'name' | 'distance'

export function siteDistanceKm(site: Site, origin: Point): number | null {
  if (site.components.length) {
    const nearest = nearestLocation(origin, site.components)
    return nearest ? nearest.distance : null
  }
  if (site.representative) return distance(origin, site.representative)
  return null
}

export function parkDistanceKm(park: Park, origin: Point): number | null {
  return park.representative ? distance(origin, park.representative) : null
}

export function archaeologyDistanceKm(site: ArchaeologySite, origin: Point): number | null {
  return distance(origin, { lat: site.lat, lon: site.lon })
}

export function garageDistanceKm(garage: Garage, origin: Point): number | null {
  if (!garage.mapped || garage.lat == null || garage.lon == null) return null
  return distance(origin, { lat: garage.lat, lon: garage.lon })
}

export function trackDistanceKm(track: Track, origin: Point): number | null {
  if (!track.mapped || !Number.isFinite(track.lat) || !Number.isFinite(track.lon)) return null
  return distance(origin, { lat: track.lat as number, lon: track.lon as number })
}

export function sortByName<T>(items: readonly T[], nameOf: (item: T) => string): T[] {
  return [...items].sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
}

export function sortByDistance<T>(
  items: readonly T[],
  distanceOf: (item: T) => number | null,
): T[] {
  return [...items].sort((a, b) => {
    const da = distanceOf(a)
    const db = distanceOf(b)
    if (da == null && db == null) return 0
    if (da == null) return 1
    if (db == null) return -1
    return da - db
  })
}

export function distanceMap<T>(
  items: readonly T[],
  idOf: (item: T) => string,
  distanceOf: (item: T) => number | null,
): Map<string, number> {
  const map = new Map<string, number>()
  for (const item of items) {
    const km = distanceOf(item)
    if (km != null) map.set(idOf(item), km)
  }
  return map
}
