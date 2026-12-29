import { classifyCoordinate } from './geography.ts'
import type { Garage, GarageKind } from './garageTypes.ts'
import type { Filters, MapView } from './types.ts'

export function isGarageInView(garage: Garage, view: MapView): boolean {
  if (view === 'all') return true
  if (!garage.mapped || garage.lat == null || garage.lon == null) {
    if (view === 'europe') return garage.region === 'europe'
    if (view === 'north-america') return garage.region === 'north-america'
    return true
  }
  const classified = classifyCoordinate({ lat: garage.lat, lon: garage.lon })
  if (view === 'europe') return classified === 'europe'
  if (view === 'north-america') return classified === 'north-america'
  return true
}

export function applyGarageFilters(garages: readonly Garage[], filters: Filters, view: MapView = filters.view): Garage[] {
  const query = filters.garageQ.trim().toLowerCase()
  return garages.filter((garage) => {
    if (!isGarageInView(garage, view)) return false
    if (query) {
      const haystack = `${garage.name} ${garage.city} ${garage.country} ${garage.note}`.toLowerCase()
      if (!haystack.includes(query)) return false
    }
    if (filters.garageCountry && garage.country !== filters.garageCountry) return false
    if (filters.garageKind !== 'all' && garage.kind !== filters.garageKind) return false
    return true
  })
}

export function uniqueGarageCountries(garages: readonly Garage[]): string[] {
  return [...new Set(garages.map((garage) => garage.country))].sort((a, b) => a.localeCompare(b))
}

export function parseGarageKind(raw: string | null): GarageKind | 'all' {
  if (raw === 'official' || raw === 'specialist') return raw
  return 'all'
}
