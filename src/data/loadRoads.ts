import {
  EMPTY_ROAD_COLLECTION,
  MISSING_ROADS_MESSAGE,
  RESTRICTED_ROADS_MESSAGE,
  type Road,
  type RoadFeatureCollection,
  type RoadNavigation,
  type RoadsData,
  type RoadsNotes,
  type RoadsReport,
} from './roadTypes.ts'

export type { Road, RoadNavigation, RoadsData, RoadsNotes, RoadsReport } from './roadTypes.ts'
export { MISSING_ROADS_MESSAGE, RESTRICTED_ROADS_MESSAGE } from './roadTypes.ts'

function emptyRoads(missing: boolean, restricted = false): RoadsData {
  return {
    roads: [],
    lines: EMPTY_ROAD_COLLECTION,
    points: EMPTY_ROAD_COLLECTION,
    report: null,
    notes: null,
    navigation: [],
    missing,
    restricted,
  }
}

async function loadRoadNavigation(signal?: AbortSignal): Promise<RoadNavigation[]> {
  try {
    const response = await fetch('/api/roads/navigation', { credentials: 'same-origin', signal })
    if (!response.ok) return []
    const body = await response.json() as { roads?: RoadNavigation[]; missing?: boolean }
    return Array.isArray(body.roads) ? body.roads : []
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    return []
  }
}

function isCollection(value: unknown): value is RoadFeatureCollection {
  return Boolean(
    value &&
      typeof value === 'object' &&
      (value as RoadFeatureCollection).type === 'FeatureCollection' &&
      Array.isArray((value as RoadFeatureCollection).features),
  )
}

/**
 * Loads the personal driving-roads ranking from private storage.
 * Road files never enter `public/` and stay behind `/api/roads/*`, matching parks.
 */
export async function loadRoads(signal?: AbortSignal): Promise<RoadsData> {
  let response: Response
  let navigation: RoadNavigation[] = []
  try {
    const [datasetResponse, navigationRecords] = await Promise.all([
      fetch('/api/roads/dataset', { credentials: 'same-origin', signal }),
      loadRoadNavigation(signal),
    ])
    response = datasetResponse
    navigation = navigationRecords
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    return emptyRoads(true, false)
  }

  if (response.status === 401 || response.status === 403 || response.status === 503) {
    return emptyRoads(true, true)
  }
  if (response.status === 404) {
    return emptyRoads(true, false)
  }
  if (!response.ok) {
    throw new Error('Could not load road data.')
  }

  let body: Partial<RoadsData>
  try {
    body = (await response.json()) as Partial<RoadsData>
  } catch {
    return emptyRoads(true, false)
  }

  if (body.missing || !Array.isArray(body.roads)) {
    return emptyRoads(true, Boolean(body.restricted))
  }

  return {
    roads: body.roads as Road[],
    lines: isCollection(body.lines) ? body.lines : EMPTY_ROAD_COLLECTION,
    points: isCollection(body.points) ? body.points : EMPTY_ROAD_COLLECTION,
    report: (body.report as RoadsReport | null) ?? null,
    notes: (body.notes as RoadsNotes | null) ?? null,
    navigation,
    missing: false,
    restricted: false,
  }
}

export function roadsUnavailableMessage(data: Pick<RoadsData, 'missing' | 'restricted'>): string {
  if (!data.missing) return ''
  return data.restricted ? RESTRICTED_ROADS_MESSAGE : MISSING_ROADS_MESSAGE
}
