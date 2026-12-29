import { splitRoadCountries } from './roadParse.ts'
import type { Road, RoadSeason } from './roadTypes.ts'
import { ROAD_SEASONS } from './roadTypes.ts'
import type { Filters } from './types.ts'

export function roadCountryList(road: Pick<Road, 'country' | 'countries'>): string[] {
  if (Array.isArray(road.countries) && road.countries.length) return road.countries
  return splitRoadCountries(road.country)
}

export function applyRoadFilters(roads: readonly Road[], filters: Filters): Road[] {
  const query = filters.roadQ.trim().toLowerCase()
  return roads.filter((road) => {
    if (query) {
      const haystack = `${road.name} ${road.country} ${road.region} ${road.startName} ${road.endName} ${(road.viaNames ?? []).join(' ')}`.toLowerCase()
      if (!haystack.includes(query)) return false
    }
    if (filters.roadCountry && !roadCountryList(road).includes(filters.roadCountry)) return false
    if (filters.roadRegion && road.region !== filters.roadRegion) return false
    if (filters.roadSeason !== 'all') {
      const flag = road.seasons?.[filters.roadSeason] ?? null
      if (flag !== 'best' && flag !== 'care') return false
    }
    if (filters.roadEvidence) {
      if (filters.roadEvidence === 'unchecked') {
        if (road.sourceChecked) return false
      } else if (filters.roadEvidence === 'checked') {
        if (!road.sourceChecked) return false
      } else if (road.evidence !== filters.roadEvidence) {
        return false
      }
    }
    return true
  })
}

export function uniqueRoadCountries(roads: readonly Road[]): string[] {
  return [...new Set(roads.flatMap((road) => roadCountryList(road)))].sort((a, b) => a.localeCompare(b))
}

export function uniqueRoadRegions(roads: readonly Road[]): string[] {
  return [...new Set(roads.map((road) => road.region).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

export function uniqueRoadEvidence(roads: readonly Road[]): string[] {
  return [...new Set(roads.map((road) => road.evidence).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

export function parseRoadSeason(raw: string | null): RoadSeason | 'all' {
  if (raw && (ROAD_SEASONS as readonly string[]).includes(raw)) return raw as RoadSeason
  return 'all'
}
