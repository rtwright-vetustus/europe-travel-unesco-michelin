import { authorizePrivateRequest } from './boundary.mjs'

/**
 * Personal scores, notes, and rankings stay behind a signed-in session or API token.
 * Local loopback bypass is not enough to reveal those fields.
 */
export async function includePrivateDatasetFields(req, options = {}) {
  const auth = await authorizePrivateRequest(req, options)
  if (!auth?.ok || auth.mode === 'local-dev') return false
  return true
}

const PRIVATE_FEATURE_KEYS = [
  'rank',
  'score',
  'notes',
  'reason',
  'drivingScore',
  'trafficScore',
  'surfaceScore',
  'sceneryScore',
  'ridingQuality',
  'scenery',
  'lowTraffic',
  'reliability',
]

export function toPublicRoad(road) {
  if (!road || typeof road !== 'object') return road
  return {
    ...road,
    rank: null,
    score: null,
    drivingScore: null,
    trafficScore: null,
    surfaceScore: null,
    sceneryScore: null,
    notes: '',
    list: road.list === 'justMissed' ? 'top100' : road.list,
    relatedRankedIds: [],
  }
}

export function toPublicRoads(roads) {
  return (Array.isArray(roads) ? roads : []).map((road) => toPublicRoad(road))
}

export function toPublicGravelRoute(route) {
  if (!route || typeof route !== 'object') return route
  return {
    ...route,
    rank: null,
    score: null,
    reason: '',
    ridingQuality: null,
    scenery: null,
    lowTraffic: null,
    reliability: null,
  }
}

export function toPublicGravelRoutes(routes) {
  return (Array.isArray(routes) ? routes : []).map((route) => toPublicGravelRoute(route))
}

export function toPublicFeatureCollection(collection) {
  if (!collection || typeof collection !== 'object' || !Array.isArray(collection.features)) {
    return collection
  }
  return {
    ...collection,
    features: collection.features.map((feature) => {
      if (!feature || typeof feature !== 'object' || !feature.properties || typeof feature.properties !== 'object') {
        return feature
      }
      const properties = { ...feature.properties }
      for (const key of PRIVATE_FEATURE_KEYS) {
        delete properties[key]
      }
      return { ...feature, properties }
    }),
  }
}
