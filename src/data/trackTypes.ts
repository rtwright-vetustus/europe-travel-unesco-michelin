export type TrackRegion = 'europe' | 'north-america' | 'asia-middle-east' | 'oceania' | 'africa'

export type Track = {
  id: string
  name: string
  locality: string
  country: string
  region: TrackRegion
  lengthKm: number
  officialUrl: string
  note: string
  lat: number | null
  lon: number | null
  mapped: boolean
  coordinateSource: string | null
  wikidataId: string | null
}

export type TrackLoadResult = {
  tracks: Track[]
  missing: boolean
  message: string | null
}

export const TRACK_REGION_LABELS: Record<TrackRegion, string> = {
  europe: 'Europe',
  'north-america': 'North America',
  'asia-middle-east': 'Asia and Middle East',
  oceania: 'Oceania',
  africa: 'Africa',
}
