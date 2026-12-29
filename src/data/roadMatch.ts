import type { Road, RoadSeason, RoadSeasonFlag } from './roadTypes.ts'

export const ROAD_METHOD_WEIGHTS = [
  { label: 'Driving quality', weight: '40%' },
  { label: 'Low traffic', weight: '25%' },
  { label: 'Surface', weight: '20%' },
  { label: 'Scenery', weight: '15%' },
] as const

export const ROAD_SEASON_KEY = [
  { flag: 'best' as const, label: 'Best' },
  { flag: 'care' as const, label: 'Possible with care: weather, traffic, or a partial closure' },
  { flag: 'avoid' as const, label: 'Probably should not, or normally closed' },
]

export const ROAD_SEASON_MONTHS =
  'Spring is March–May, summer June–August, autumn September–November, winter December–February.'

export function normalizeRoadName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en')
}

/** Link advice only when the whole text equals one ranked road name. */
export function matchUniqueRoadName(text: string, roads: readonly Pick<Road, 'id' | 'name'>[]): Pick<Road, 'id' | 'name'> | null {
  const needle = normalizeRoadName(text)
  if (!needle) return null
  const matches = roads.filter((road) => normalizeRoadName(road.name) === needle)
  return matches.length === 1 ? matches[0] : null
}

export function roadSeasonFlagLabel(flag: RoadSeasonFlag | null | undefined): string {
  if (flag === 'best') return 'Best'
  if (flag === 'care') return 'Care'
  if (flag === 'avoid') return 'Avoid'
  return 'Not listed'
}

export function selectedSeasonFlag(road: Pick<Road, 'seasons'>, season: RoadSeason | 'all'): RoadSeasonFlag | null {
  if (season === 'all') return null
  return road.seasons?.[season] ?? null
}

export function formatOpinionScore(score: number | null | undefined): string {
  if (score == null || Number.isNaN(score)) return 'Opinion score not listed'
  return `Opinion score ${score}`
}

export function roadDirectionsUrl(road: Pick<Road, 'start' | 'end' | 'startName' | 'endName' | 'country'>): string | null {
  const origin = road.start
    ? `${road.start.lat},${road.start.lon}`
    : [road.startName, road.country].filter(Boolean).join(', ')
  const destination = road.end
    ? `${road.end.lat},${road.end.lon}`
    : [road.endName, road.country].filter(Boolean).join(', ')
  if (!origin || !destination) return null
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`
}

export function sortRoadsByRank(roads: readonly Road[]): Road[] {
  return [...roads].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
}
