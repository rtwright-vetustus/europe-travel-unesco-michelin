import type { GravelRoute } from './gravelTypes.ts'
import type { Filters } from './types.ts'

export function applyGravelFilters(routes: readonly GravelRoute[], filters: Filters): GravelRoute[] {
  const query = filters.gravelQ.trim().toLowerCase()
  return routes.filter((route) => {
    if (query) {
      const haystack = `${route.name} ${route.country} ${route.region} ${route.startName} ${route.finishName}`.toLowerCase()
      if (!haystack.includes(query)) return false
    }
    if (filters.gravelCountry && route.country !== filters.gravelCountry) return false
    if (filters.gravelBand && route.band !== filters.gravelBand) return false
    return true
  })
}

export function uniqueGravelCountries(routes: readonly GravelRoute[]): string[] {
  return [...new Set(routes.map((route) => route.country).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

export function uniqueGravelBands(routes: readonly GravelRoute[]): string[] {
  return [...new Set(routes.map((route) => route.band).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

export function sortGravelByRank(routes: readonly GravelRoute[]): GravelRoute[] {
  return [...routes].sort((a, b) => {
    const rankA = a.rank == null ? Number.POSITIVE_INFINITY : a.rank
    const rankB = b.rank == null ? Number.POSITIVE_INFINITY : b.rank
    return rankA - rankB || a.name.localeCompare(b.name)
  })
}

export function formatGravelOpinionScore(score: number | null | undefined): string {
  if (score == null || Number.isNaN(score)) return 'Opinion score not listed'
  return `Opinion score ${score}`
}
