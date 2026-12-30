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
    navigationFailed: false,
    missing,
    restricted,
  }
}

async function loadRoadNavigation(signal?: AbortSignal): Promise<{ roads: RoadNavigation[]; failed: boolean }> {
  try {
    const response = await fetch('/api/roads/navigation', { credentials: 'same-origin', signal })
    if (!response.ok) return { roads: [], failed: true }
    const body = await response.json() as { roads?: RoadNavigation[]; missing?: boolean }
    if (body.missing) return { roads: [], failed: true }
    return { roads: Array.isArray(body.roads) ? body.roads : [], failed: false }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    return { roads: [], failed: true }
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
 * Loads driving roads from `/api/roads/*`.
 * Personal scores, notes, and rankings are included only for a signed-in session.
 * Road files never enter `public/`.
 */
export async function loadRoads(signal?: AbortSignal): Promise<RoadsData> {
  let response: Response
  let navigation: RoadNavigation[] = []
  let navigationFailed = false
  try {
    const [datasetResponse, navigationResult] = await Promise.all([
      fetch('/api/roads/dataset', { credentials: 'same-origin', signal }),
      loadRoadNavigation(signal),
    ])
    response = datasetResponse
    navigation = navigationResult.roads
    navigationFailed = navigationResult.failed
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
    navigationFailed,
    missing: false,
    restricted: false,
  }
}

export function roadsUnavailableMessage(data: Pick<RoadsData, 'missing' | 'restricted'>): string {
  if (!data.missing) return ''
  return data.restricted ? RESTRICTED_ROADS_MESSAGE : MISSING_ROADS_MESSAGE
}
