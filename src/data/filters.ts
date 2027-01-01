import { anchorComponent, countLocations } from './area.ts'
import {
  DEFAULT_ARCHAEOLOGY_MIN_TIER,
  type ArchaeologyEra,
  type ArchaeologyTier,
} from './archaeologyTypes.ts'
import { componentsForView, statesForView } from './geography.ts'
import type { Park } from './loadParks.ts'
import { parseGarageKind } from './garageFilters.ts'
import { parseRoadSeason } from './roadFilters.ts'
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
  arch: '',
  archQ: '',
  archCountry: '',
  archEra: 'all',
  archMinTier: DEFAULT_ARCHAEOLOGY_MIN_TIER,
  road: '',
  roadQ: '',
  roadCountry: '',
  roadRegion: '',
  roadSeason: 'all',
  roadEvidence: '',
  garage: '',
  garageQ: '',
  garageCountry: '',
  garageKind: 'all',
  gravel: '',
  gravelQ: '',
  gravelCountry: '',
  gravelBand: '',
  track: '',
  trackQ: '',
  trackCountry: '',
  trackRegion: '',
  whLayer: true,
  parkLayer: true,
  archLayer: false,
  roadLayer: false,
  garageLayer: false,
  gravelLayer: false,
  trackLayer: false,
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

function parseArchEra(raw: string | null): ArchaeologyEra | 'all' {
  if (raw === 'prehistoric' || raw === 'greek' || raw === 'roman' || raw === 'other') return raw
  return 'all'
}

function parseArchMinTier(raw: string | null): ArchaeologyTier {
  const num = Number(raw)
  if (num === 1 || num === 2 || num === 3 || num === 4 || num === 5) return num
  return DEFAULT_ARCHAEOLOGY_MIN_TIER
}

export function filtersFromSearch(search: string): Filters {
  const params = new URLSearchParams(search)
  const rawView = params.get('view')
  const view: MapView = rawView === 'north-america' || rawView === 'all' ? rawView : 'europe'
  const rawDataset = params.get('dataset')
  const dataset: Dataset =
    rawDataset === 'archaeology'
      ? 'archaeology'
      : rawDataset === 'tracks'
        ? 'tracks'
      : rawDataset === 'garages'
        ? 'garages'
        : rawDataset === 'parks' && view !== 'north-america'
          ? 'parks'
          : rawDataset === 'roads' && view !== 'north-america'
            ? 'roads'
            : rawDataset === 'gravel' && view !== 'north-america'
              ? 'gravel'
            : 'sites'
  return {
    q: params.get('q') ?? '',
    country: params.get('country') ?? '',
    category: params.get('category') ?? '',
    danger: params.get('danger') === '1',
    yearFrom: params.get('yearFrom') ?? '',
    yearTo: params.get('yearTo') ?? '',
    site: params.get('site') ?? '',
    view,
    insights: params.get('insights') === '1',
    dataset,
    park: view === 'north-america' ? '' : params.get('park') ?? '',
    parkQ: params.get('parkQ') ?? '',
    parkCountry: params.get('parkCountry') ?? '',
    arch: params.get('arch') ?? '',
    archQ: params.get('archQ') ?? '',
    archCountry: params.get('archCountry') ?? '',
    archEra: parseArchEra(params.get('archEra')),
    archMinTier: parseArchMinTier(params.get('archMinTier')),
    road: view === 'north-america' ? '' : params.get('road') ?? '',
    roadQ: params.get('roadQ') ?? '',
    roadCountry: params.get('roadCountry') ?? '',
    roadRegion: params.get('roadRegion') ?? '',
    roadSeason: parseRoadSeason(params.get('roadSeason')),
    roadEvidence: params.get('roadEvidence') ?? '',
    garage: params.get('garage') ?? '',
    garageQ: params.get('garageQ') ?? '',
    garageCountry: params.get('garageCountry') ?? '',
    garageKind: parseGarageKind(params.get('garageKind')),
    gravel: view === 'north-america' ? '' : params.get('gravel') ?? '',
    gravelQ: params.get('gravelQ') ?? '',
    gravelCountry: params.get('gravelCountry') ?? '',
    gravelBand: params.get('gravelBand') ?? '',
    track: params.get('track') ?? '',
    trackQ: params.get('trackQ') ?? '',
    trackCountry: params.get('trackCountry') ?? '',
    trackRegion: params.get('trackRegion') ?? '',
    whLayer: params.get('whLayer') !== '0',
    parkLayer: params.get('parkLayer') !== '0',
    archLayer:
      params.get('archLayer') === '1' ||
      (dataset === 'archaeology' && params.get('archLayer') !== '0'),
    roadLayer:
      params.get('roadLayer') === '1' ||
      (dataset === 'roads' && params.get('roadLayer') !== '0'),
    garageLayer:
      params.get('garageLayer') === '1' ||
      (dataset === 'garages' && params.get('garageLayer') !== '0'),
    gravelLayer:
      params.get('gravelLayer') === '1' ||
      (dataset === 'gravel' && params.get('gravelLayer') !== '0'),
    trackLayer:
      params.get('trackLayer') === '1' ||
      (dataset === 'tracks' && params.get('trackLayer') !== '0'),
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
  if (filters.arch) params.set('arch', filters.arch)
  if (filters.archQ) params.set('archQ', filters.archQ)
  if (filters.archCountry) params.set('archCountry', filters.archCountry)
  if (filters.archEra !== 'all') params.set('archEra', filters.archEra)
  if (filters.archMinTier !== DEFAULT_ARCHAEOLOGY_MIN_TIER) params.set('archMinTier', String(filters.archMinTier))
  if (filters.road) params.set('road', filters.road)
  if (filters.roadQ) params.set('roadQ', filters.roadQ)
  if (filters.roadCountry) params.set('roadCountry', filters.roadCountry)
  if (filters.roadRegion) params.set('roadRegion', filters.roadRegion)
  if (filters.roadSeason !== 'all') params.set('roadSeason', filters.roadSeason)
  if (filters.roadEvidence) params.set('roadEvidence', filters.roadEvidence)
  if (filters.garage) params.set('garage', filters.garage)
  if (filters.garageQ) params.set('garageQ', filters.garageQ)
  if (filters.garageCountry) params.set('garageCountry', filters.garageCountry)
  if (filters.garageKind !== 'all') params.set('garageKind', filters.garageKind)
  if (filters.gravel) params.set('gravel', filters.gravel)
  if (filters.gravelQ) params.set('gravelQ', filters.gravelQ)
  if (filters.gravelCountry) params.set('gravelCountry', filters.gravelCountry)
  if (filters.gravelBand) params.set('gravelBand', filters.gravelBand)
  if (filters.track) params.set('track', filters.track)
  if (filters.trackQ) params.set('trackQ', filters.trackQ)
  if (filters.trackCountry) params.set('trackCountry', filters.trackCountry)
  if (filters.trackRegion) params.set('trackRegion', filters.trackRegion)
  if (!filters.whLayer) params.set('whLayer', '0')
  if (!filters.parkLayer) params.set('parkLayer', '0')
  if (filters.dataset === 'archaeology') {
    if (!filters.archLayer) params.set('archLayer', '0')
  } else if (filters.archLayer) {
    params.set('archLayer', '1')
  }
  if (filters.dataset === 'roads') {
    if (!filters.roadLayer) params.set('roadLayer', '0')
  } else if (filters.roadLayer) {
    params.set('roadLayer', '1')
  }
  if (filters.dataset === 'garages') {
    if (!filters.garageLayer) params.set('garageLayer', '0')
  } else if (filters.garageLayer) {
    params.set('garageLayer', '1')
  }
  if (filters.dataset === 'gravel') {
    if (!filters.gravelLayer) params.set('gravelLayer', '0')
  } else if (filters.gravelLayer) {
    params.set('gravelLayer', '1')
  }
  if (filters.dataset === 'tracks') {
    if (!filters.trackLayer) params.set('trackLayer', '0')
  } else if (filters.trackLayer) {
    params.set('trackLayer', '1')
  }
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

export function archaeologyVisible(filters: Filters) {
  return filters.archLayer
}

export function archaeologyVisitOwnsOverlay(dataset: Dataset, archLayer: boolean) {
  return dataset === 'archaeology' && archLayer
}

export function applyArchaeologyOverlayTransition(input: {
  currentDataset: Dataset
  nextDataset: Dataset
  currentArchLayer: boolean
  patchedArchLayer: boolean | undefined
  ownedByVisit: boolean
}): { archLayer: boolean; ownedByVisit: boolean } {
  const entering = input.currentDataset !== 'archaeology' && input.nextDataset === 'archaeology'
  const leaving = input.currentDataset === 'archaeology' && input.nextDataset !== 'archaeology'

  if (entering) {
    return {
      archLayer: true,
      ownedByVisit: !input.currentArchLayer,
    }
  }

  if (leaving) {
    return {
      archLayer: input.ownedByVisit ? false : input.currentArchLayer,
      ownedByVisit: false,
    }
  }

  if (input.patchedArchLayer === undefined) {
    return {
      archLayer: input.currentArchLayer,
      ownedByVisit: input.ownedByVisit,
    }
  }

  if (input.nextDataset === 'archaeology') {
    if (!input.patchedArchLayer) {
      return { archLayer: false, ownedByVisit: false }
    }
    if (!input.currentArchLayer) {
      return { archLayer: true, ownedByVisit: false }
    }
    return { archLayer: true, ownedByVisit: input.ownedByVisit }
  }

  return {
    archLayer: input.patchedArchLayer,
    ownedByVisit: false,
  }
}

export function roadsVisible(filters: Filters) {
  return filters.view !== 'north-america' && filters.roadLayer
}

export function garagesVisible(filters: Filters) {
  return filters.garageLayer
}

export function gravelVisible(filters: Filters) {
  return filters.view !== 'north-america' && filters.gravelLayer
}

export function tracksVisible(filters: Filters) {
  return filters.trackLayer
}

export function activeDataset(filters: Filters): Dataset {
  if (
    filters.view === 'north-america' &&
    (filters.dataset === 'parks' || filters.dataset === 'roads' || filters.dataset === 'gravel')
  ) {
    return 'sites'
  }
  return filters.dataset
}

export function countrySuggestionPatch(dataset: Dataset, country: string): Partial<Filters> {
  if (dataset === 'parks') return { parkCountry: country, parkQ: '' }
  if (dataset === 'archaeology') return { archCountry: country, archQ: '' }
  if (dataset === 'roads') return { roadCountry: country, roadQ: '' }
  if (dataset === 'gravel') return { gravelCountry: country, gravelQ: '' }
  if (dataset === 'tracks') return { trackCountry: country, trackQ: '' }
  if (dataset === 'garages') return { garageCountry: country, garageQ: '' }
  return { country, q: '' }
}
