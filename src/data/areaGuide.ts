import { distance, type Area, type Listing, type Point } from './area.ts'
import { loadNearbyMichelin, type NearbyMichelin } from './loadMichelin.ts'
import type { LocalFeature, LocalFeatureKind } from './localFeatures.ts'

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]

export async function cachedGuides(ids: string[], signal: AbortSignal) {
  const guides: NearbyMichelin[] = []
  for (let start = 0; start < ids.length; start += 40) {
    const response = await fetch(`/api/michelin/cached?ids=${ids.slice(start, start + 40).join(',')}`, {
      signal,
      credentials: 'same-origin',
    })
    if (response.status === 404 || response.status === 503) {
      return []
    }
    if (!response.ok) throw new Error('Guide unavailable')
    guides.push(...await response.json() as NearbyMichelin[])
  }
  return guides
}

/** Reads every listing around a point from the stored catalogue. Returns null when it is unavailable. */
export async function areaCatalogue(area: Area, signal: AbortSignal): Promise<NearbyMichelin | null> {
  const params = new URLSearchParams({ lat: String(area.lat), lon: String(area.lon), km: String(Math.min(area.km, 200)) })
  const response = await fetch(`/api/michelin/area?${params}`, { signal, credentials: 'same-origin' })
  if ([401, 403, 404, 503].includes(response.status)) return null
  if (!response.ok) throw new Error('Guide unavailable')
  const guide = await response.json().catch(() => null) as NearbyMichelin | null
  return guide && Array.isArray(guide.restaurants) ? guide : null
}

export async function liveGuides(ids: string[], signal: AbortSignal) {
  const guides = (await cachedGuides(ids, signal)).filter((guide) => Array.isArray(guide.tourism) && guide.lookupVersion === 2)
  const have = new Set(guides.map((guide) => String(guide.siteId)))
  const missing = ids.filter((id) => !have.has(String(id))).slice(0, 8)
  let failure: unknown = null
  for (const id of missing) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    try {
      guides.push(await loadNearbyMichelin(id, signal))
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
      failure = error
    }
  }
  if (failure && !guides.length) throw failure
  return guides
}

type Element = {
  type: string
  id: number
  lat?: number
  lon?: number
  center?: Point
  geometry?: Point[]
  tags?: Record<string, string>
}

export function localListings(elements: Element[], center: Point) {
  const places = new Map<string, Listing>()
  for (const element of elements) {
    const { lat, lon } = element.center ?? element
    const { name, amenity, cuisine } = element.tags ?? {}
    if (!name || lat == null || lon == null) continue
    const point = { lat, lon }
    const km = distance(center, point)
    if (km > 2) continue
    const kind = amenity === 'restaurant' ? 'Restaurant' : 'Hotel'
    const key = `osm:${element.type}:${element.id}`
    const url = `https://www.openstreetmap.org/${element.type}/${element.id}`
    const detail = cuisine?.replaceAll('_', ' ').replaceAll(';', ', ') || ''
    places.set(key, {
      key,
      kind,
      name,
      point,
      distance: km,
      url,
      detail,
      coordinatePrecision: 'confirmed',
    })
  }
  return [...places.values()].sort((a, b) => a.distance! - b.distance!)
}

function classifyLocalElement(tags: Record<string, string>): LocalFeatureKind | null {
  if (tags.entrance || tags.barrier === 'gate') return 'entrance'
  if (tags.highway && tags.wheelchair === 'yes') return 'accessible-path'
  if (tags.amenity === 'parking') return 'parking'
  if (tags.tourism === 'viewpoint') return 'viewpoint'
  if (tags.historic || tags.tourism === 'attraction' || tags.tourism === 'museum') return 'attraction'
  return null
}

function fallbackFeatureName(kind: LocalFeatureKind, tags: Record<string, string>): string {
  if (tags['name:en'] || tags.name) return tags['name:en'] || tags.name
  if (kind === 'entrance') {
    return tags.entrance === 'main' ? 'Main entrance' : 'Visitor entrance'
  }
  if (kind === 'accessible-path') return 'Step-free accessible path'
  if (kind === 'parking') return 'Visitor parking'
  if (kind === 'viewpoint') return 'Scenic viewpoint'
  return tags.historic?.replaceAll('_', ' ') || 'Historic landmark'
}

export function localFeaturesFromElements(
  elements: Element[],
  center: Point,
  radiusKm = 2,
): LocalFeature[] {
  const unique = new Map<string, LocalFeature>()
  for (const element of elements) {
    const tags = element.tags ?? {}
    const kind = classifyLocalElement(tags)
    if (!kind) continue

    const rawPoint =
      element.center ??
      (element.lat != null && element.lon != null
        ? { lat: element.lat, lon: element.lon }
        : element.geometry?.length
          ? element.geometry[Math.floor(element.geometry.length / 2)]
          : null)
    if (!rawPoint || !Number.isFinite(rawPoint.lat) || !Number.isFinite(rawPoint.lon)) continue

    const km = distance(center, rawPoint)
    if (km > radiusKm) continue

    const key = `osm:${element.type}:${element.id}`
    const wheelchair =
      tags.wheelchair === 'yes' || tags.wheelchair === 'limited' || tags.wheelchair === 'no'
        ? tags.wheelchair
        : null
    const geometry: LocalFeature['geometry'] =
      kind === 'accessible-path' && Array.isArray(element.geometry) && element.geometry.length >= 2
        ? {
            type: 'LineString',
            coordinates: element.geometry.map((pt): [number, number] => [pt.lon, pt.lat]),
          }
        : {
            type: 'Point',
            coordinates: [rawPoint.lon, rawPoint.lat],
          }

    unique.set(key, {
      id: key,
      name: fallbackFeatureName(kind, tags),
      kind,
      point: { lat: rawPoint.lat, lon: rawPoint.lon },
      distanceKm: km,
      coordinatePrecision: 'confirmed',
      isPrimaryEntrance: kind === 'entrance' && tags.entrance === 'main' ? true : undefined,
      wheelchair,
      access: tags.access || null,
      fee: tags.fee || null,
      geometry,
      osmUrl: `https://www.openstreetmap.org/${element.type}/${element.id}`,
      source: 'OpenStreetMap',
      license: 'ODbL 1.0',
    })
  }

  return [...unique.values()].sort(
    (a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity),
  )
}

async function queryOverpass(query: string, signal: AbortSignal): Promise<{ elements: Element[]; remark?: string }> {
  let lastError: Error = new Error('OpenStreetMap unavailable')
  for (const endpoint of OVERPASS_MIRRORS) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(16000)]),
      })
      if (!response.ok) {
        lastError = new Error('OpenStreetMap unavailable')
        continue
      }
      const result = (await response.json()) as { elements?: Element[]; remark?: string }
      if (result.remark) {
        lastError = new Error('Incomplete results')
        continue
      }
      return { elements: result.elements ?? [] }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError' && signal.aborted) throw error
      lastError = error instanceof Error ? error : new Error('OpenStreetMap unavailable')
    }
  }
  throw lastError
}

export async function findLocal(center: Point, signal: AbortSignal) {
  const around = `(around:2000,${center.lat.toFixed(4)},${center.lon.toFixed(4)})`
  const query = `[out:json][timeout:15];
    nwr["amenity"="restaurant"]["name"]${around};out center 300;
    nwr["tourism"="hotel"]["name"]${around};out center 150;`
  const result = await queryOverpass(query, signal)
  return localListings(result.elements, center)
}

export async function findLocalFeatures(center: Point, signal: AbortSignal): Promise<LocalFeature[]> {
  const around = `(around:2000,${center.lat.toFixed(4)},${center.lon.toFixed(4)})`
  const query = `[out:json][timeout:15];
    (
      node["entrance"~"^(main|yes)$"]${around};
      node["barrier"="gate"]["name"]${around};
      way["highway"~"^(footway|path|pedestrian)$"]["wheelchair"="yes"]${around};
      nwr["amenity"="parking"]["access"!="private"]${around};
      node["tourism"="viewpoint"]${around};
      nwr["historic"~"^(monument|castle|ruins|archaeological_site|memorial|palace|city_gate)$"]["name"]${around};
      nwr["tourism"~"^(attraction|museum)$"]["name"]${around};
    );
    out center geom 80;`
  const result = await queryOverpass(query, signal)
  return localFeaturesFromElements(result.elements, center, 2)
}
