import { anchorComponent, countLocations } from './area.ts'
import { componentsForView, statesForView } from './geography.ts'
import type { Park } from './loadParks.ts'
import type { Dataset, Filters, MapView, Site } from './types.ts'

export const DEFAULT_FILTERS: Filters = {
  q: '',
  country: '',
  category: '',
  danger: false,
  yearFrom: '',
  yearTo: '',
  site: '',
  view: 'europe',
  insights: false,
  dataset: 'sites',
  park: '',
  parkQ: '',
  parkCountry: '',
  whLayer: true,
  parkLayer: true,
}

export type SiteSummary = {
  sites: number
  locations: number
  cultural: number
  natural: number
  mixed: number
  danger: number
  unmapped: number
}

export function filtersFromSearch(search: string): Filters {
  const params = new URLSearchParams(search)
  const view = params.get('view')
  const dataset = params.get('dataset')
  return {
    q: params.get('q') ?? '',
    country: params.get('country') ?? '',
    category: params.get('category') ?? '',
    danger: params.get('danger') === '1',
    yearFrom: params.get('yearFrom') ?? '',
    yearTo: params.get('yearTo') ?? '',
    site: params.get('site') ?? '',
    view: view === 'north-america' || view === 'all' ? view : 'europe',
    insights: params.get('insights') === '1',
    dataset: view === 'north-america' ? 'sites' : dataset === 'parks' ? 'parks' : 'sites',
    park: view === 'north-america' ? '' : params.get('park') ?? '',
    parkQ: params.get('parkQ') ?? '',
    parkCountry: params.get('parkCountry') ?? '',
    whLayer: params.get('whLayer') !== '0',
    parkLayer: params.get('parkLayer') !== '0',
  }
}

export function searchFromFilters(filters: Filters): string {
  const params = new URLSearchParams()
  if (filters.q) params.set('q', filters.q)
  if (filters.country) params.set('country', filters.country)
  if (filters.category) params.set('category', filters.category)
  if (filters.danger) params.set('danger', '1')
  if (filters.yearFrom) params.set('yearFrom', filters.yearFrom)
  if (filters.yearTo) params.set('yearTo', filters.yearTo)
  if (filters.site) params.set('site', filters.site)
  if (filters.view !== 'europe') params.set('view', filters.view)
  if (filters.insights) params.set('insights', '1')
  if (filters.dataset !== 'sites') params.set('dataset', filters.dataset)
  if (filters.park) params.set('park', filters.park)
  if (filters.parkQ) params.set('parkQ', filters.parkQ)
  if (filters.parkCountry) params.set('parkCountry', filters.parkCountry)
  if (!filters.whLayer) params.set('whLayer', '0')
  if (!filters.parkLayer) params.set('parkLayer', '0')
  const text = params.toString()
  return text ? `?${text}` : ''
}

/**
 * Projects a site into the active geographic view without mutating the source record.
 * - In "europe" or "north-america", excludes sites with no locations in that region and
 *   scopes component markers and overview pins to the real components inside that region.
 * - In "all", retains every site (including overseas properties) and anchors the overview
 *   pin to a real component rather than an averaged centroid.
 */
export function projectSiteForView(site: Site, view: MapView): Site | null {
  const components = componentsForView(site.components, view)
  if (view !== 'all' && !components.length) return null
  const anchor = anchorComponent(components)
  const representative = anchor ? { lat: anchor.lat, lon: anchor.lon } : null
  const states = statesForView(site, components, view)
  return {
    ...site,
    states,
    components,
    representative,
    mapped: Boolean(representative),
  }
}

export function sitesForView(sites: readonly Site[], view: MapView): Site[] {
  const result: Site[] = []
  for (const site of sites) {
    const projected = projectSiteForView(site, view)
    if (projected) result.push(projected)
  }
  return result
}

export function applyFilters(sites: readonly Site[], filters: Filters): Site[] {
  const scoped = sitesForView(sites, filters.view)
  const query = filters.q.trim().toLowerCase()
  const yearFrom = filters.yearFrom ? Number(filters.yearFrom) : null
  const yearTo = filters.yearTo ? Number(filters.yearTo) : null
  return scoped.filter((site) => {
    if (query) {
      const componentNames = site.components.map((point) => point.name ?? '').join(' ')
      const haystack = `${site.name} ${site.states.join(' ')} ${componentNames}`.toLowerCase()
      if (!haystack.includes(query)) return false
    }
    if (filters.country && !site.states.includes(filters.country)) return false
    if (filters.category && site.category !== filters.category) return false
    if (filters.danger && !site.danger) return false
    if (yearFrom && (site.year ?? 0) < yearFrom) return false
    if (yearTo && (site.year ?? 9999) > yearTo) return false
    return true
  })
}

export function summarizeSites(sites: readonly Site[]): SiteSummary {
  let cultural = 0
  let natural = 0
  let mixed = 0
  let danger = 0
  let unmapped = 0
  for (const site of sites) {
    if (site.category === 'Cultural') cultural += 1
    else if (site.category === 'Natural') natural += 1
    else if (site.category === 'Mixed') mixed += 1
    if (site.danger) danger += 1
    if (!site.mapped) unmapped += 1
  }
  return {
    sites: sites.length,
    locations: countLocations(sites),
    cultural,
    natural,
    mixed,
    danger,
    unmapped,
  }
}

export function applyParkFilters(parks: Park[], filters: Filters): Park[] {
  const query = filters.parkQ.trim().toLowerCase()
  return parks.filter((park) => {
    if (query) {
      const haystack = `${park.name} ${park.nameEnglish} ${park.countries.join(' ')}`.toLowerCase()
      if (!haystack.includes(query)) return false
    }
    if (filters.parkCountry && !park.countries.includes(filters.parkCountry)) return false
    return true
  })
}

export function uniqueCountries(sites: readonly Site[]): string[] {
  return [...new Set(sites.flatMap((site) => site.states))].sort((a, b) => a.localeCompare(b))
}

export function uniqueParkCountries(parks: Park[]): string[] {
  return [...new Set(parks.flatMap((park) => park.countries))].sort((a, b) => a.localeCompare(b))
}

export function yearBounds(sites: readonly Site[]): { min: number; max: number } {
  const years = sites.map((site) => site.year).filter((year): year is number => Boolean(year))
  if (!years.length) return { min: 1978, max: 2026 }
  return { min: Math.min(...years), max: Math.max(...years) }
}

export function viewBounds(view: MapView): [[number, number], [number, number]] | null {
  if (view === 'europe') return [[-29, 34.5], [60.5, 71.5]]
  if (view === 'north-america') return [[-168, 7], [-44, 72]]
  return null
}

export function parksVisible(filters: Filters) {
  return filters.view !== 'north-america' && filters.parkLayer
}

export function sitesVisible(filters: Filters) {
  return filters.whLayer
}

export function activeDataset(filters: Filters): Dataset {
  if (filters.view === 'north-america') return 'sites'
  return filters.dataset
}
