import type { Area } from './area.ts'
import { filtersFromSearch, searchFromFilters } from './filters.ts'
import type { Filters } from './types.ts'

export type TravelUrlState = {
  filters: Filters
  planning: boolean
  area: Area | null
  tripId: string
  shareToken: string
}

function finiteNumber(raw: string | null): number | null {
  if (raw == null || raw === '') return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

export function areaFromSearch(search: string): Area | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const lat = finiteNumber(params.get('areaLat'))
  const lon = finiteNumber(params.get('areaLon'))
  const km = finiteNumber(params.get('areaKm'))
  if (lat == null || lon == null || km == null) return null
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180 || km <= 0 || km > 500) return null
  return {
    lat,
    lon,
    km,
    name: params.get('areaName')?.trim() || 'Map point',
  }
}

export function travelUrlFromSearch(search: string): TravelUrlState {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  return {
    filters: filtersFromSearch(search),
    planning: params.get('planning') === '1',
    area: areaFromSearch(search),
    tripId: params.get('trip')?.trim() ?? '',
    shareToken: params.get('share')?.trim() ?? '',
  }
}

export function searchFromTravelUrl(state: TravelUrlState): string {
  const params = new URLSearchParams(searchFromFilters(state.filters).replace(/^\?/, ''))
  if (state.planning) params.set('planning', '1')
  if (state.area) {
    params.set('areaLat', String(state.area.lat))
    params.set('areaLon', String(state.area.lon))
    params.set('areaKm', String(state.area.km))
    if (state.area.name) params.set('areaName', state.area.name)
  }
  if (state.tripId) params.set('trip', state.tripId)
  if (state.shareToken) params.set('share', state.shareToken)
  const text = params.toString()
  return text ? `?${text}` : ''
}

export function restoreTravelFromLocation(search: string): TravelUrlState {
  return travelUrlFromSearch(search)
}
