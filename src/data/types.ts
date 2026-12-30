import type {
  ArchaeologyEra,
  ArchaeologyTier,
  PleiadesEnrichment,
} from './archaeologyTypes.ts'

export type Provenance<T> = {
  value: T
  source: string
  retrievedAt: string
  license: string
}

export type GeographicRegion = 'europe' | 'north-america' | 'other'

export type RegionView = 'europe' | 'north-america'

export type ComponentPoint = {
  name: string | null
  lat: number
  lon: number
  iso2: string | null
  inRegion: boolean
  region?: GeographicRegion
}

export type SiteCore = {
  id: string
  name: string
  states: string[]
  isoCodes: string[]
  regions: string[]
  geographicRegions?: RegionView[]
  category: 'Cultural' | 'Natural' | 'Mixed' | string
  criteria: string
  danger: boolean
  year: number | null
  unescoUrl: string
  shortDescription: string
  components: ComponentPoint[]
  representative: { lat: number; lon: number } | null
  coordinateSource: string
  mapped: boolean
}

export type ImageValue = {
  thumbUrl: string
  fileUrl: string
  author: string
  license: string
  licenseUrl: string | null
}

export type ExtractValue = {
  title: string
  text: string
  pageUrl: string
}

export type SiteEnrichment = {
  id: string
  wikidataId: string | null
  image: Provenance<ImageValue> | null
  extract: Provenance<ExtractValue> | null
  pleiadesId?: string | null
  pleiades?: PleiadesEnrichment | null
  eras?: ArchaeologyEra[]
  periods?: string[]
  cultures?: string[]
  classes?: string[]
  tier?: ArchaeologyTier | null
  sizeScore?: ArchaeologyTier | null
  materialityScore?: ArchaeologyTier | null
  tierReasons?: string[]
}

export type Site = SiteCore & {
  image: Provenance<ImageValue> | null
  extract: Provenance<ExtractValue> | null
  wikidataId: string | null
  pleiadesId?: string | null
  pleiades?: PleiadesEnrichment | null
  eras?: ArchaeologyEra[]
  periods?: string[]
  cultures?: string[]
  classes?: string[]
  tier?: ArchaeologyTier | null
  sizeScore?: ArchaeologyTier | null
  materialityScore?: ArchaeologyTier | null
  tierReasons?: string[]
}

export type MapView = 'europe' | 'north-america' | 'all'

export type Dataset = 'sites' | 'parks' | 'archaeology' | 'roads' | 'garages' | 'gravel' | 'tracks'

export type Filters = {
  q: string
  country: string
  category: string
  danger: boolean
  yearFrom: string
  yearTo: string
  site: string
  view: MapView
  insights: boolean
  dataset: Dataset
  park: string
  parkQ: string
  parkCountry: string
  arch: string
  archQ: string
  archCountry: string
  archEra: ArchaeologyEra | 'all'
  archMinTier: ArchaeologyTier
  road: string
  roadQ: string
  roadCountry: string
  roadRegion: string
  roadSeason: 'spring' | 'summer' | 'autumn' | 'winter' | 'all'
  roadEvidence: string
  garage: string
  garageQ: string
  garageCountry: string
  garageKind: 'official' | 'specialist' | 'all'
  gravel: string
  gravelQ: string
  gravelCountry: string
  gravelBand: string
  track: string
  trackQ: string
  trackCountry: string
  trackRegion: string
  whLayer: boolean
  parkLayer: boolean
  archLayer: boolean
  roadLayer: boolean
  garageLayer: boolean
  gravelLayer: boolean
  trackLayer: boolean
}
