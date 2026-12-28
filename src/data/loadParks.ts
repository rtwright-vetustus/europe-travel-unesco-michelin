export type Park = {
  id: string
  name: string
  nameEnglish: string
  parentIso3: string
  countries: string[]
  iso3s: string[]
  iso2Codes: string[]
  designation: string
  iucnCategory: string
  legalStatus: string
  legalStatusUpdatedAt: string
  reportedArea: number | null
  gisArea: number | null
  protectedPlanetUrl: string
  realm: string | null
  representative: { lat: number; lon: number } | null
  bounds: { south: number; west: number; north: number; east: number } | null
  hasPolygon: boolean
  geometrySource: string
  boundaryAvailable: boolean
}

export type ParksReport = {
  retrievedAt: string
  releaseTitle: string
  month: string
  year: number
  parkCount: number
  ukCount: number
  polygonCount: number
  pointOnlyCount: number
}

export type ParkImage = {
  title: string
  previewUrl: string
  provider: string
  rights: string
  guid: string
}

export type FeatureCollection = {
  type: 'FeatureCollection'
  clipped?: boolean
  features: Array<{
    type: 'Feature'
    properties: Record<string, unknown> | null
    geometry: { type: string; coordinates: unknown }
  }>
}

export type ParksData = {
  parks: Park[]
  polygons: FeatureCollection
  points: FeatureCollection
  outlines: FeatureCollection
  report: ParksReport | null
  missing: boolean
}

async function readOptional<T>(path: string): Promise<T | null> {
  const response = await fetch(path)
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Could not load ${path}.`)
  const text = await response.text()
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

export async function loadParks(): Promise<ParksData> {
  const [parks, polygons, points, report, outlines] = await Promise.all([
    readOptional<Park[]>('/data/parks.core.json'),
    readOptional<FeatureCollection>('/data/parks.geojson'),
    readOptional<FeatureCollection>('/data/parks.points.geojson'),
    readOptional<ParksReport>('/data/parks-report.json'),
    readOptional<FeatureCollection>('/api/parks/osm-outlines'),
  ])
  if (!parks || !polygons || !points) {
    return {
      parks: [],
      polygons: { type: 'FeatureCollection', features: [] },
      points: { type: 'FeatureCollection', features: [] },
      outlines: { type: 'FeatureCollection', features: [] },
      report: null,
      missing: true,
    }
  }
  return {
    parks,
    polygons,
    points,
    outlines: outlines ?? { type: 'FeatureCollection', features: [] },
    report,
    missing: false,
  }
}

export async function loadParkImage(parkId: string, signal?: AbortSignal) {
  const response = await fetch(`/api/parks/europeana?id=${encodeURIComponent(parkId)}`, { signal })
  const body = await response.json() as { image: ParkImage | null; error?: string }
  if (!response.ok) throw new Error(body.error || 'Could not load a Europeana picture.')
  return body.image
}

export async function loadParkTrails(parkId: string, signal?: AbortSignal) {
  const response = await fetch(`/api/parks/trails?id=${encodeURIComponent(parkId)}`, { signal })
  const body = await response.json() as FeatureCollection & { error?: string }
  if (!response.ok) throw new Error(body.error || 'Trails are unavailable.')
  return body
}

export function citationFromReport(report: ParksReport | null) {
  if (!report) return ''
  return `UNEP-WCMC and IUCN (${report.year}), Protected Planet: The World Database on Protected and Conserved Areas (WDPCA) [On-line], [${report.month}/${report.year}], Cambridge, UK: UNEP-WCMC and IUCN. Available at: www.protectedplanet.net`
}
