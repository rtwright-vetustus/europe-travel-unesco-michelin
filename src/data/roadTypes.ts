export type RoadSeason = 'spring' | 'summer' | 'autumn' | 'winter'

export type RoadSeasonFlag = 'best' | 'care' | 'avoid'

export type RoadListKind = 'top100' | 'justMissed' | 'extra'

export type RoadPoint = {
  name: string | null
  lat: number | null
  lon: number | null
}

export type RoadSeasons = Record<RoadSeason, RoadSeasonFlag | null>

export type Road = {
  id: string
  rank: number | null
  name: string
  country: string
  countries: string[]
  region: string
  score: number | null
  seasons: RoadSeasons
  startName: string
  endName: string
  viaNames: string[]
  start: RoadPoint | null
  end: RoadPoint | null
  via: RoadPoint[]
  routePoints: Array<{ lat: number; lon: number }>
  representative: { lat: number; lon: number } | null
  miles: number | null
  km: number | null
  lengthEstimated: boolean
  character: string
  surface: string
  timeOfDay: string
  cost: string
  drawback: string
  nearbyAlternative: string
  pairsWith: string
  drivingScore: number | null
  trafficScore: number | null
  surfaceScore: number | null
  sceneryScore: number | null
  evidence: string
  sourceChecked: boolean
  sourceUrl: string
  mapped: boolean
  loop: boolean
  list: RoadListKind
  highPoint?: string
  drivingTime?: string
  toll?: string
  seasonWindow?: string
  notes?: string
  officialUrl?: string
  porscheTrailsUrl?: string
  relatedRankedIds?: string[]
}

export type RoadsReport = {
  retrievedAt: string
  roadCount: number
  mappedCount: number
  unmappedCount: number
  mismatchCount: number
}

export type RoadsNotes = {
  method: string[]
  overhyped: Array<{ name: string; substitute: string; note: string }>
  notes: string[]
}

export type RoadFeatureCollection = {
  type: 'FeatureCollection'
  features: Array<{
    type: 'Feature'
    properties: Record<string, unknown> | null
    geometry: { type: string; coordinates: unknown }
  }>
}

export type RoadNavigation = {
  id: string
  name: string
  mapped: boolean
  loop: boolean
  mapsUrl: string | null
  mapsUrlMobile: string | null
  mobileSafe: boolean
  gpxKind: 'track' | 'route' | null
}

export type RoadsData = {
  roads: Road[]
  lines: RoadFeatureCollection
  points: RoadFeatureCollection
  report: RoadsReport | null
  notes: RoadsNotes | null
  navigation: RoadNavigation[]
  navigationFailed?: boolean
  missing: boolean
  restricted?: boolean
}

export const EMPTY_ROAD_COLLECTION: RoadFeatureCollection = {
  type: 'FeatureCollection',
  features: [],
}

export const MISSING_ROADS_MESSAGE =
  'Road records are missing from private storage. Run npm run ingest:roads, then reload.'

export const RESTRICTED_ROADS_MESSAGE =
  'Driving road records require private access and are excluded from the public atlas.'

export const ROAD_SEASONS: readonly RoadSeason[] = ['spring', 'summer', 'autumn', 'winter']
