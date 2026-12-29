export type GravelPoint = {
  name: string | null
  lat: number
  lon: number
}

export type GravelClimateMonth = {
  month: string
  lowC: number | null
  highC: number | null
  rainMm: number | null
}

export type GravelRoute = {
  id: string
  rank: number
  name: string
  country: string
  region: string
  startName: string
  finishName: string
  shape: string
  loop: boolean
  km: number | null
  band: string
  ascentM: number | null
  unpavedPct: number | null
  surface: string
  technical: number | null
  fitness: number | null
  days: string
  months: string
  tyre: string
  gaps: string
  hazard: string
  publisherUrl: string
  publisherGpxUrl: string
  dateChecked: string
  confidence: string
  score: number | null
  reason: string
  ridingQuality: number | null
  scenery: number | null
  lowTraffic: number | null
  reliability: number | null
  unpavedPublished: string
  gravelCheck: string
  unconfirmed: boolean
  membersOnly: boolean
  flags: string[]
  osmUnpavedPct: number | null
  maxEle: number | null
  minEle: number | null
  climate: GravelClimateMonth[] | null
  profile: number[]
  start: GravelPoint | null
  end: GravelPoint | null
  representative: GravelPoint | null
  mapped: boolean
  lineDrawn: boolean
  bounds: { south: number; west: number; north: number; east: number } | null
  geometrySource: string
}

export type GravelReport = {
  retrievedAt: string
  recordCount: number
  mappedCount: number
  unmappedCount: number
  lineCount: number
}

export type GravelFeatureCollection = {
  type: 'FeatureCollection'
  features: Array<{
    type: 'Feature'
    properties: Record<string, unknown> | null
    geometry: { type: string; coordinates: unknown }
  }>
}

export type GravelData = {
  routes: GravelRoute[]
  lines: GravelFeatureCollection
  points: GravelFeatureCollection
  report: GravelReport | null
  missing: boolean
  restricted?: boolean
}

export const EMPTY_GRAVEL_COLLECTION: GravelFeatureCollection = {
  type: 'FeatureCollection',
  features: [],
}

export const MISSING_GRAVEL_MESSAGE =
  'Gravel route records are missing from private storage. Run npm run ingest:gravel, then reload.'

export const RESTRICTED_GRAVEL_MESSAGE =
  'Gravel route records require private access and are excluded from the public atlas.'
