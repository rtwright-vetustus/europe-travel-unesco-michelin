import {
  EMPTY_GRAVEL_COLLECTION,
  MISSING_GRAVEL_MESSAGE,
  RESTRICTED_GRAVEL_MESSAGE,
  type GravelData,
  type GravelFeatureCollection,
  type GravelReport,
  type GravelRoute,
} from './gravelTypes.ts'

export type { GravelData, GravelReport, GravelRoute } from './gravelTypes.ts'
export { MISSING_GRAVEL_MESSAGE, RESTRICTED_GRAVEL_MESSAGE } from './gravelTypes.ts'

function emptyGravel(missing: boolean, restricted = false): GravelData {
  return {
    routes: [],
    lines: EMPTY_GRAVEL_COLLECTION,
    points: EMPTY_GRAVEL_COLLECTION,
    report: null,
    missing,
    restricted,
  }
}

function isCollection(value: unknown): value is GravelFeatureCollection {
  return Boolean(
    value &&
      typeof value === 'object' &&
      (value as GravelFeatureCollection).type === 'FeatureCollection' &&
      Array.isArray((value as GravelFeatureCollection).features),
  )
}

/**
 * Loads European gravel routes from `/api/gravel/*`.
 * Personal scores, notes, and rankings are included only for a signed-in session.
 * Gravel files never enter `public/`.
 */
export async function loadGravel(signal?: AbortSignal): Promise<GravelData> {
  let response: Response
  try {
    response = await fetch('/api/gravel/dataset', { credentials: 'same-origin', signal })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    return emptyGravel(true, false)
  }

  if (response.status === 401 || response.status === 403 || response.status === 503) {
    return emptyGravel(true, true)
  }
  if (response.status === 404) {
    return emptyGravel(true, false)
  }
  if (!response.ok) {
    throw new Error('Could not load gravel data.')
  }

  let body: Partial<GravelData>
  try {
    body = (await response.json()) as Partial<GravelData>
  } catch {
    return emptyGravel(true, false)
  }

  if (body.missing || !Array.isArray(body.routes)) {
    return emptyGravel(true, Boolean(body.restricted))
  }

  return {
    routes: body.routes as GravelRoute[],
    lines: isCollection(body.lines) ? body.lines : EMPTY_GRAVEL_COLLECTION,
    points: isCollection(body.points) ? body.points : EMPTY_GRAVEL_COLLECTION,
    report: (body.report as GravelReport | null) ?? null,
    missing: false,
    restricted: false,
  }
}

export function gravelUnavailableMessage(data: Pick<GravelData, 'missing' | 'restricted'>): string {
  if (!data.missing) return ''
  return data.restricted ? RESTRICTED_GRAVEL_MESSAGE : MISSING_GRAVEL_MESSAGE
}
