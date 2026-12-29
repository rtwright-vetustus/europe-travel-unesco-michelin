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
  restricted?: boolean
}

const EMPTY_COLLECTION: FeatureCollection = { type: 'FeatureCollection', features: [] }

export async function loadParks(): Promise<ParksData> {
  const response = await fetch('/api/parks/dataset', { credentials: 'same-origin' })
  if (response.status === 401 || response.status === 403 || response.status === 503) {
    return {
      parks: [],
      polygons: EMPTY_COLLECTION,
      points: EMPTY_COLLECTION,
      outlines: EMPTY_COLLECTION,
      report: null,
      missing: true,
      restricted: true,
    }
  }
  if (response.status === 404) {
    return {
      parks: [],
      polygons: EMPTY_COLLECTION,
      points: EMPTY_COLLECTION,
      outlines: EMPTY_COLLECTION,
      report: null,
      missing: true,
      restricted: false,
    }
  }
  if (!response.ok) {
    throw new Error('Could not load private park data.')
  }
  let body: Partial<ParksData>
  try {
    body = await response.json() as Partial<ParksData>
  } catch {
    return {
      parks: [],
      polygons: EMPTY_COLLECTION,
      points: EMPTY_COLLECTION,
      outlines: EMPTY_COLLECTION,
      report: null,
      missing: true,
      restricted: false,
    }
  }
  if (body.missing || !Array.isArray(body.parks) || !body.polygons || !body.points) {
    return {
      parks: [],
      polygons: EMPTY_COLLECTION,
      points: EMPTY_COLLECTION,
      outlines: EMPTY_COLLECTION,
      report: null,
      missing: true,
      restricted: false,
    }
  }
  return {
    parks: body.parks,
    polygons: body.polygons,
    points: body.points,
    outlines: body.outlines ?? EMPTY_COLLECTION,
    report: body.report ?? null,
    missing: false,
    restricted: false,
  }
}

export async function loadParkImage(parkId: string, signal?: AbortSignal) {
  const response = await fetch(`/api/parks/europeana?id=${encodeURIComponent(parkId)}`, {
    signal,
    credentials: 'same-origin',
  })
  const body = await response.json().catch(() => ({})) as { image?: ParkImage | null; error?: string }
  if (!response.ok) throw new Error(body.error || 'Could not load a Europeana picture.')
  return body.image ?? null
}

export async function loadParkTrails(parkId: string, signal?: AbortSignal) {
  const response = await fetch(`/api/parks/trails?id=${encodeURIComponent(parkId)}`, {
    signal,
    credentials: 'same-origin',
  })
  const body = await response.json().catch(() => ({})) as Partial<FeatureCollection> & { error?: string }
  if (!response.ok) throw new Error(body.error || 'Trails are unavailable.')
  return {
    type: 'FeatureCollection',
    clipped: body.clipped,
    features: Array.isArray(body.features) ? body.features : [],
  } as FeatureCollection
}

export function citationFromReport(report: ParksReport | null) {
  if (!report) return ''
  return `UNEP-WCMC and IUCN (${report.year}), Protected Planet: The World Database on Protected and Conserved Areas (WDPCA) [On-line], [${report.month}/${report.year}], Cambridge, UK: UNEP-WCMC and IUCN. Available at: www.protectedplanet.net`
}
