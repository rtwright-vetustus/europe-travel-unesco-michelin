import { distance, type Listing, type Point } from './area.ts'
import type { NearbyMichelin } from './loadMichelin'

export async function cachedGuides(ids: string[], signal: AbortSignal) {
  const guides: NearbyMichelin[] = []
  for (let start = 0; start < ids.length; start += 40) {
    const response = await fetch(`/api/michelin/cached?ids=${ids.slice(start, start + 40).join(',')}`, {
      signal,
      credentials: 'same-origin',
    })
    if (response.status === 401 || response.status === 403 || response.status === 404 || response.status === 503) {
      return []
    }
    if (!response.ok) throw new Error('Guide unavailable')
    guides.push(...await response.json() as NearbyMichelin[])
  }
  return guides
}

type Element = {
  type: string
  id: number
  lat?: number
  lon?: number
  center?: Point
  tags: Record<string, string>
}

export function localListings(elements: Element[], center: Point) {
  const places = new Map<string, Listing>()
  for (const element of elements) {
    const { lat, lon } = element.center ?? element
    const { name, amenity, cuisine } = element.tags
    if (!name || lat == null || lon == null) continue
    const point = { lat, lon }
    const km = distance(center, point)
    if (km > 2) continue
    const kind = amenity === 'restaurant' ? 'Restaurant' : 'Hotel'
    const key = `osm:${element.type}:${element.id}`
    const url = `https://www.openstreetmap.org/${element.type}/${element.id}`
    const detail = cuisine?.replaceAll('_', ' ').replaceAll(';', ', ') || ''
    places.set(key, { key, kind, name, point, distance: km, url, detail })
  }
  return [...places.values()].sort((a, b) => a.distance! - b.distance!)
}

export async function findLocal(center: Point, signal: AbortSignal) {
  const around = `(around:2000,${center.lat.toFixed(4)},${center.lon.toFixed(4)})`
  const query = `[out:json][timeout:15];
    nwr["amenity"="restaurant"]["name"]${around};out center 300;
    nwr["tourism"="hotel"]["name"]${around};out center 150;`
  const response = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
  })
  if (!response.ok) throw new Error('OpenStreetMap unavailable')
  const result = await response.json() as { elements: Element[]; remark?: string }
  if (result.remark) throw new Error('Incomplete results')
  return localListings(result.elements, center)
}
