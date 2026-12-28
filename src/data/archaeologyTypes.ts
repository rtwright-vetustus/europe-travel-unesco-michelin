import type { MapView } from './types'

export type ArchaeologyEra = 'prehistoric' | 'greek' | 'roman' | 'other'

export type ArchaeologyTier = 1 | 2 | 3 | 4 | 5

export type PleiadesEnrichment = {
  id: string
  title: string
  names: string[]
  placeTypes: string[]
  reprPoint: [number, number] | null
  connectsWith: string[]
  coordMismatchKm?: number
}

export type ArchaeologySite = {
  id: string
  name: string
  country: string
  iso2: string
  lat: number
  lon: number
  eras: ArchaeologyEra[]
  periods: string[]
  cultures: string[]
  classes: string[]
  classQids?: string[]
  areaHa: number | null
  osmAreaHa: number | null
  designations: string[]
  sitelinks: number
  sizeScore: ArchaeologyTier
  materialityScore: ArchaeologyTier
  tier: ArchaeologyTier
  tierReasons: string[]
  pleiadesId: string | null
  pleiades?: PleiadesEnrichment | null
  unescoId: string | null
  wikipediaUrl: string | null
  source: 'wikidata' | 'osm'
}

export type ArchaeologyPoint = {
  lat: number
  lon: number
}

export type ArchaeologySiteWithDistance = ArchaeologySite & {
  distance: number
}

export type ArchaeologyFilterState = {
  query: string
  country: string
  era: ArchaeologyEra | 'all'
  minTier: ArchaeologyTier
}

export type ArchaeologyView = MapView

export type ArchaeologyLoadResult = {
  sites: ArchaeologySite[]
  missing: boolean
  message: string | null
}

export const DEFAULT_ARCHAEOLOGY_MIN_TIER: ArchaeologyTier = 3

export const DEFAULT_ARCHAEOLOGY_FILTERS: ArchaeologyFilterState = {
  query: '',
  country: '',
  era: 'all',
  minTier: DEFAULT_ARCHAEOLOGY_MIN_TIER,
}

export const ARCHAEOLOGY_ERA_LABELS: Record<ArchaeologyEra, string> = {
  prehistoric: 'Prehistoric',
  greek: 'Classical Greek',
  roman: 'Roman',
  other: 'Other',
}
