export type GarageKind = 'official' | 'specialist'
export type GarageRegion = 'europe' | 'north-america' | 'asia-middle-east' | 'oceania' | 'africa'
export type GaragePrecision = 'confirmed' | 'city-only'

export type Garage = {
  id: string
  name: string
  kind: GarageKind
  city: string
  country: string
  region: GarageRegion
  lat: number | null
  lon: number | null
  mapped: boolean
  coordinatePrecision: GaragePrecision
  website?: string
  note: string
}

export type GarageLoadResult = {
  garages: Garage[]
  missing: boolean
  message: string | null
}
