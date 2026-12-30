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

export function formatRoadRank(rank: number | null | undefined): string {
  if (rank == null || Number.isNaN(rank)) return '—'
  return String(rank)
}

export function roadListLabel(list: Road['list'] | undefined): string {
  if (list === 'justMissed') return 'Just missed'
  if (list === 'extra') return 'Unranked extra'
  return ''
}

export function roadDirectionsUrl(
  road: Pick<Road, 'start' | 'end' | 'via' | 'startName' | 'endName' | 'country'>,
  { mobile = false }: { mobile?: boolean } = {},
): string | null {
  const origin = road.start && Number.isFinite(road.start.lat) && Number.isFinite(road.start.lon)
    ? `${road.start.lat},${road.start.lon}`
    : [road.startName, road.country].filter(Boolean).join(', ')
  const destination = road.end && Number.isFinite(road.end.lat) && Number.isFinite(road.end.lon)
    ? `${road.end.lat},${road.end.lon}`
    : [road.endName, road.country].filter(Boolean).join(', ')
  if (!origin || !destination) return null
  const vias = (road.via ?? [])
    .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon))
    .map((point) => `${point.lat},${point.lon}`)
  const waypoints = mobile && vias.length > 3
    ? [vias[0], vias[Math.round((vias.length - 1) / 2)], vias[vias.length - 1]]
    : vias.slice(0, 9)
  const params = new URLSearchParams({
    api: '1',
    origin,
    destination,
    travelmode: 'driving',
    dir_action: 'navigate',
  })
  if (waypoints.length) params.set('waypoints', waypoints.join('|'))
  const url = `https://www.google.com/maps/dir/?${params.toString()}`
  return url.length <= 2048 ? url : null
}

export function roadTripMapsUrl(
  road: Pick<Road, 'start' | 'end' | 'via' | 'startName' | 'endName' | 'country'>,
  {
    mobile = false,
    navigation = null,
  }: {
    mobile?: boolean
    navigation?: { mapsUrl?: string | null; mapsUrlMobile?: string | null } | null
  } = {},
): string | null {
  const served = mobile ? navigation?.mapsUrlMobile : navigation?.mapsUrl
  return served || roadDirectionsUrl(road, { mobile })
}

export function roadTripHref(
  stop: { key: string; kind: string; url: string },
  {
    roads = [],
    navigation = [],
    mobile = false,
  }: {
    roads?: readonly Pick<Road, 'id' | 'start' | 'end' | 'via' | 'startName' | 'endName' | 'country'>[]
    navigation?: readonly { id: string; mapsUrl?: string | null; mapsUrlMobile?: string | null }[]
    mobile?: boolean
  } = {},
): string {
  if (stop.kind !== 'Road') return stop.url
  const id = stop.key.startsWith('road:') ? stop.key.slice(5) : ''
  const road = roads.find((item) => item.id === id)
  const served = navigation.find((item) => item.id === id) ?? null
  if (road) return roadTripMapsUrl(road, { mobile, navigation: served }) || stop.url
  if (mobile && served?.mapsUrlMobile) return served.mapsUrlMobile
  return stop.url
}

export function sortRoadsByRank(roads: readonly Road[]): Road[] {
  return [...roads].sort((a, b) => {
    const rankA = a.rank == null ? Number.POSITIVE_INFINITY : a.rank
    const rankB = b.rank == null ? Number.POSITIVE_INFINITY : b.rank
    return rankA - rankB || a.name.localeCompare(b.name)
  })
}
