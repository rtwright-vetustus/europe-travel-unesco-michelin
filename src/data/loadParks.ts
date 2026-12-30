export type Park = {
  id: string
  osmId?: string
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
  osmUrl?: string
  wikidataId?: string | null
  openingHours?: string | null
  fee?: string | null
  website?: string | null
  realm: string | null
  representative: { lat: number; lon: number } | null
  bounds: { south: number; west: number; north: number; east: number } | null
  hasPolygon: boolean
  geometrySource: string
  license?: string
  licenseUrl?: string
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
  source?: 'protected-planet' | 'osm-open'
  license?: string
  attribution?: string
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
  source?: 'protected-planet' | 'osm-open' | 'none'
}

type OpenParksMetaFile = {
  schemaVersion?: number
  source?: string
  attribution?: string
  license?: string
  licenseUrl?: string
  lastVerified?: string
  parkCount?: number
  polygonCount?: number
  parks?: Park[]
}

const EMPTY_COLLECTION: FeatureCollection = { type: 'FeatureCollection', features: [] }

function pointsFromParks(parks: readonly Park[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: parks
      .filter((park) => park.representative)
      .map((park) => ({
        type: 'Feature',
        properties: {
          id: park.id,
          name: park.nameEnglish || park.name,
          hasPolygon: park.hasPolygon ? 1 : 0,
        },
        geometry: {
          type: 'Point',
          coordinates: [park.representative!.lon, park.representative!.lat],
        },
      })),
  }
}

/**
 * Loads rights-cleared OpenStreetMap `boundary=national_park` (ODbL 1.0) national parks
 * for the public atlas and offline region packs. Protected Planet (WDPCA) data never
 * enters `public/` and remains strictly private behind `/api/parks/*`.
 */
export async function loadOpenParks(signal?: AbortSignal): Promise<ParksData | null> {
  try {
    const [metaRes, geoRes] = await Promise.all([
      fetch('/data/open-national-parks.json', { signal }),
      fetch('/data/open-national-parks.geojson', { signal }),
    ])
    if (!metaRes.ok || !geoRes.ok) return null
    const meta = (await metaRes.json()) as OpenParksMetaFile
    const polygons = (await geoRes.json()) as FeatureCollection
    if (!Array.isArray(meta.parks) || !meta.parks.length || !Array.isArray(polygons.features)) {
      return null
    }
    const lastVerified = meta.lastVerified || new Date().toISOString().slice(0, 10)
    const year = Number(lastVerified.slice(0, 4)) || 2026
    const month = lastVerified.slice(5, 7) || '12'
    const parks = meta.parks
    const report: ParksReport = {
      retrievedAt: lastVerified,
      releaseTitle: `OpenStreetMap boundary=national_park (${lastVerified})`,
      month,
      year,
      parkCount: parks.length,
      ukCount: parks.filter(
        (park) => park.iso3s.includes('GBR') || park.countries.includes('United Kingdom'),
      ).length,
      polygonCount: parks.filter((park) => park.hasPolygon).length,
      pointOnlyCount: parks.filter((park) => !park.hasPolygon).length,
      source: 'osm-open',
      license: meta.license || 'ODbL 1.0',
      attribution:
        meta.attribution || 'National park boundaries © OpenStreetMap contributors (ODbL 1.0).',
    }
    return {
      parks,
      polygons,
      points: pointsFromParks(parks),
      outlines: EMPTY_COLLECTION,
      report,
      missing: false,
      restricted: false,
      source: 'osm-open',
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    return null
  }
}

export async function loadParks(signal?: AbortSignal): Promise<ParksData> {
  const response = await fetch('/api/parks/dataset', { credentials: 'same-origin', signal })
  if (response.status === 401 || response.status === 403 || response.status === 503 || response.status === 404) {
    const open = await loadOpenParks(signal)
    if (open) return open
    return {
      parks: [],
      polygons: EMPTY_COLLECTION,
      points: EMPTY_COLLECTION,
      outlines: EMPTY_COLLECTION,
      report: null,
      missing: true,
      restricted: response.status !== 404,
      source: 'none',
    }
  }
  if (!response.ok) {
    const open = await loadOpenParks(signal)
    if (open) return open
    throw new Error('Could not load park data.')
  }
  let body: Partial<ParksData>
  try {
    body = (await response.json()) as Partial<ParksData>
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    const open = await loadOpenParks(signal)
    if (open) return open
    return {
      parks: [],
      polygons: EMPTY_COLLECTION,
      points: EMPTY_COLLECTION,
      outlines: EMPTY_COLLECTION,
      report: null,
      missing: true,
      restricted: false,
      source: 'none',
    }
  }
  if (body.missing || !Array.isArray(body.parks) || !body.polygons || !body.points) {
    const open = await loadOpenParks(signal)
    if (open) return open
    return {
      parks: [],
      polygons: EMPTY_COLLECTION,
      points: EMPTY_COLLECTION,
      outlines: EMPTY_COLLECTION,
      report: null,
      missing: true,
      restricted: false,
      source: 'none',
    }
  }
  return {
    parks: body.parks,
    polygons: body.polygons,
    points: body.points,
    outlines: body.outlines ?? EMPTY_COLLECTION,
    report: body.report ? { ...body.report, source: 'protected-planet' } : null,
    missing: false,
    restricted: false,
    source: 'protected-planet',
  }
}

export async function loadParkImage(parkId: string, signal?: AbortSignal) {
  if (parkId.startsWith('osm-')) {
    return null
  }
  const response = await fetch(`/api/parks/europeana?id=${encodeURIComponent(parkId)}`, {
    signal,
    credentials: 'same-origin',
  })
  const body = (await response.json().catch(() => ({}))) as { image?: ParkImage | null; error?: string }
  if (!response.ok) throw new Error(body.error || 'Could not load a Europeana picture.')
  return body.image ?? null
}

export async function loadParkTrails(parkId: string, signal?: AbortSignal) {
  if (parkId.startsWith('osm-')) {
    return {
      type: 'FeatureCollection',
      clipped: false,
      features: [],
    } as FeatureCollection
  }
  const response = await fetch(`/api/parks/trails?id=${encodeURIComponent(parkId)}`, {
    signal,
    credentials: 'same-origin',
  })
  const body = (await response.json().catch(() => ({}))) as Partial<FeatureCollection> & { error?: string }
  if (!response.ok) throw new Error(body.error || 'Trails are unavailable.')
  return {
    type: 'FeatureCollection',
    clipped: body.clipped,
    features: Array.isArray(body.features) ? body.features : [],
  } as FeatureCollection
}

export function citationFromReport(report: ParksReport | null) {
  if (!report) return ''
  if (report.source === 'osm-open') {
    return (
      report.attribution ||
      `National park boundaries © OpenStreetMap contributors (ODbL 1.0), verified ${report.retrievedAt}.`
    )
  }
  return `UNEP-WCMC and IUCN (${report.year}), Protected Planet: The World Database on Protected and Conserved Areas (WDPCA) [On-line], [${report.month}/${report.year}], Cambridge, UK: UNEP-WCMC and IUCN. Available at: www.protectedplanet.net`
}
