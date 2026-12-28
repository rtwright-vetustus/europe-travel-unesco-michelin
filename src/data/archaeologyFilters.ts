import { viewBounds } from './filters.ts'
import type {
  ArchaeologyFilterState,
  ArchaeologyPoint,
  ArchaeologySite,
  ArchaeologySiteWithDistance,
  ArchaeologyTier,
  ArchaeologyView,
} from './archaeologyTypes.ts'
import { DEFAULT_ARCHAEOLOGY_MIN_TIER } from './archaeologyTypes.ts'

const RADIANS = Math.PI / 180
const EARTH_KM = 6371

export function distanceKm(a: ArchaeologyPoint, b: ArchaeologyPoint): number {
  const h =
    Math.sin(((a.lat - b.lat) * RADIANS) / 2) ** 2 +
    Math.cos(a.lat * RADIANS) *
      Math.cos(b.lat * RADIANS) *
      Math.sin(((a.lon - b.lon) * RADIANS) / 2) ** 2
  return 2 * EARTH_KM * Math.asin(Math.sqrt(Math.min(1, h)))
}

function normalizeText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

export function isArchaeologyInView(site: Pick<ArchaeologySite, 'lat' | 'lon'>, view: ArchaeologyView): boolean {
  if (!Number.isFinite(site.lat) || !Number.isFinite(site.lon)) return false
  const bounds = viewBounds(view)
  if (!bounds) return true
  const [[west, south], [east, north]] = bounds
  return site.lon >= west && site.lon <= east && site.lat >= south && site.lat <= north
}

export function filterArchaeologySites(
  sites: readonly ArchaeologySite[],
  filters: Partial<ArchaeologyFilterState> = {},
  view: ArchaeologyView = 'all',
): ArchaeologySite[] {
  const query = normalizeText((filters.query ?? '').trim())
  const country = filters.country ?? ''
  const era = filters.era ?? 'all'
  const minTier = filters.minTier ?? DEFAULT_ARCHAEOLOGY_MIN_TIER

  return sites.filter((site) => {
    if (!isArchaeologyInView(site, view)) return false
    if (site.tier < minTier) return false
    if (country && site.country !== country) return false
    if (era !== 'all' && !site.eras.includes(era)) return false
    if (query) {
      const parts = [
        site.name,
        site.country,
        site.iso2,
        ...site.periods,
        ...site.cultures,
        ...site.classes,
        site.pleiades?.title ?? '',
        ...(site.pleiades?.names ?? []),
      ]
      if (!normalizeText(parts.join(' ')).includes(query)) return false
    }
    return true
  })
}

export function sortArchaeologySites(sites: readonly ArchaeologySite[]): ArchaeologySite[] {
  return [...sites].sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier
    const byName = a.name.localeCompare(b.name)
    if (byName !== 0) return byName
    return a.id.localeCompare(b.id)
  })
}

export function archaeologyInArea(
  sites: readonly ArchaeologySite[],
  center: ArchaeologyPoint,
  radiusKm: number,
): ArchaeologySiteWithDistance[] {
  if (!Number.isFinite(radiusKm) || radiusKm < 0) return []
  return sites
    .flatMap((site) => {
      if (!Number.isFinite(site.lat) || !Number.isFinite(site.lon)) return []
      const km = distanceKm(center, { lat: site.lat, lon: site.lon })
      return km <= radiusKm ? [{ ...site, distance: km }] : []
    })
    .sort((a, b) => {
      if (b.tier !== a.tier) return b.tier - a.tier
      if (a.distance !== b.distance) return a.distance - b.distance
      const byName = a.name.localeCompare(b.name)
      if (byName !== 0) return byName
      return a.id.localeCompare(b.id)
    })
}

export function minTierForZoom(zoom: number): ArchaeologyTier {
  if (zoom < 6) return 4
  if (zoom < 9) return 3
  return 1
}

export function filterVisibleArchaeologyForZoom(
  sites: readonly ArchaeologySite[],
  zoom: number,
  unescoLayerVisible: boolean,
): ArchaeologySite[] {
  const minTier = minTierForZoom(zoom)
  return sites.filter((site) => {
    if (unescoLayerVisible && site.unescoId) return false
    return site.tier >= minTier
  })
}

export function uniqueArchaeologyCountries(sites: readonly ArchaeologySite[]): string[] {
  return [...new Set(sites.map((site) => site.country).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

export function countHiddenLowerTierSites(
  sites: readonly ArchaeologySite[],
  filters: Partial<ArchaeologyFilterState>,
  view: ArchaeologyView = 'all',
): number {
  const minTier = filters.minTier ?? DEFAULT_ARCHAEOLOGY_MIN_TIER
  if (minTier <= 1) return 0
  const allTiers = filterArchaeologySites(sites, { ...filters, minTier: 1 }, view)
  const currentTiers = filterArchaeologySites(sites, { ...filters, minTier }, view)
  return Math.max(0, allTiers.length - currentTiers.length)
}

export function formatAreaHa(areaHa: number): string {
  if (!Number.isFinite(areaHa) || areaHa < 0) return 'Not listed'
  if (areaHa < 0.1) {
    const sqm = Math.round(areaHa * 10000)
    return `${sqm.toLocaleString()} m² (${Number(areaHa.toFixed(3))} ha)`
  }
  if (areaHa >= 100) {
    const sqKm = Number((areaHa / 100).toFixed(2))
    return `${Number(areaHa.toFixed(1)).toLocaleString()} ha (${sqKm.toLocaleString()} km²)`
  }
  return `${Number(areaHa.toFixed(2)).toLocaleString()} ha`
}
