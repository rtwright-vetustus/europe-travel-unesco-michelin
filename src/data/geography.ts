import { anchorComponent, type Point } from './area.ts'
import type { ComponentPoint, GeographicRegion, MapView, RegionView, Site } from './types.ts'

type Ring = readonly (readonly [number, number])[]

/**
 * Geographic Europe boundary ring ([lon, lat]).
 *
 * Physical continental boundary:
 * - Ural Mountains watershed, Ural River, northern/western Caspian Sea,
 *   Greater Caucasus main watershed divide, Black Sea, Turkish Straits
 *   (Bosphorus, Sea of Marmara, Dardanelles), Aegean Sea, Mediterranean Sea,
 *   and Strait of Gibraltar.
 * - Includes British Isles, European Mediterranean islands (Malta, Crete,
 *   Greek Aegean islands), plus documented North Atlantic island exceptions:
 *   Iceland (Mid-Atlantic Ridge) and the Azores (Portugal).
 * - Excludes Canary Islands and Madeira (Africa / Macaronesia), North Africa,
 *   Cyprus, Israel, Anatolian Türkiye, South Caucasus (Armenia, Azerbaijan,
 *   Georgia), and Asian Russia (Siberia & Far East), all of which remain
 *   retained in "All sites" as region "other".
 */
export const EUROPE_BOUNDARY_RING: Ring = [
  [-26.0, 67.5],
  [-12.0, 67.5],
  [0.0, 82.0],
  [68.0, 82.0],
  [68.0, 70.0],
  [65.5, 67.5],
  [61.5, 65.5],
  [60.0, 63.5],
  [59.5, 61.0],
  [59.5, 58.0],
  [59.5, 55.0],
  [58.5, 53.0],
  [55.1, 51.8],
  [51.4, 51.2],
  [51.6, 46.9],
  [50.0, 44.5],
  [48.8, 41.8],
  [46.5, 42.1],
  [44.5, 42.7],
  [42.8, 43.2],
  [40.0, 43.4],
  [38.0, 43.0],
  [30.0, 42.0],
  [29.12, 41.23],
  [29.01, 40.98],
  [27.50, 40.65],
  [26.68, 40.42],
  [26.20, 40.05],
  [25.95, 39.80],
  [26.35, 38.50],
  [27.10, 37.70],
  [27.50, 37.00],
  [28.60, 36.50],
  [28.60, 34.50],
  [13.50, 34.50],
  [12.00, 36.70],
  [11.50, 37.35],
  [10.20, 37.45],
  [2.00, 37.20],
  [-3.00, 36.20],
  [-5.60, 35.95],
  [-11.00, 35.80],
  [-24.00, 36.50],
  [-31.60, 36.80],
  [-31.60, 40.20],
  [-24.00, 42.00],
  [-26.00, 63.00],
]

/**
 * Geographic North America boundary ring ([lon, lat]).
 *
 * Physical continental boundary:
 * - Canada, contiguous United States, Alaska, Greenland (North American plate,
 *   autonomous territory of Denmark), Bermuda (Western North Atlantic, UK
 *   Overseas Territory), Mexico (incl. Revillagigedo Archipelago), Central
 *   America through Panama to the Colombia border (incl. Cocos Island, Costa
 *   Rica), and the Caribbean (Greater and Lesser Antilles, incl. Puerto Rico,
 *   Martinique, and Curaçao).
 * - Excludes Hawaii and Papahānaumokuākea (Oceania / Polynesia), Wrangel Island
 *   (Russian Far East across the 180° meridian), mainland South America
 *   (Colombia and Venezuela), and Iceland.
 */
export const NORTH_AMERICA_BOUNDARY_RING: Ring = [
  [-168.9, 65.5],
  [-168.9, 75.0],
  [-120.0, 84.0],
  [-10.0, 84.0],
  [-10.0, 70.0],
  [-27.0, 68.0],
  [-35.0, 60.0],
  [-45.0, 42.0],
  [-58.0, 34.0],
  [-58.0, 10.0],
  [-61.5, 10.0],
  [-63.0, 11.4],
  [-67.5, 11.6],
  [-68.6, 11.8],
  [-70.3, 12.1],
  [-74.0, 12.5],
  [-76.5, 11.0],
  [-77.35, 8.70],
  [-77.35, 7.65],
  [-77.90, 7.10],
  [-86.00, 4.80],
  [-88.50, 4.80],
  [-95.00, 12.00],
  [-116.00, 17.50],
  [-118.00, 22.00],
  [-128.00, 34.00],
  [-140.00, 50.00],
  [-179.99, 50.00],
  [-179.99, 56.00],
  [-170.00, 62.00],
]

export type GeographicException = {
  id: string
  category: 'island' | 'transcontinental' | 'overseas'
  place: string
  region: GeographicRegion | 'europe+north-america'
  rationale: string
}

/**
 * Documented island, transcontinental, and overseas classification rules.
 * Kept alongside the boundary geometry so code, tests, and audit reports stay aligned.
 */
export const GEOGRAPHIC_EXCEPTIONS: readonly GeographicException[] = [
  {
    id: 'iceland',
    category: 'island',
    place: 'Iceland',
    region: 'europe',
    rationale: 'Straddles the Mid-Atlantic Ridge; classified as Europe by geographic and cartographic convention.',
  },
  {
    id: 'azores',
    category: 'island',
    place: 'Azores (Portugal)',
    region: 'europe',
    rationale: 'North Atlantic archipelago at European latitudes; classified as Europe.',
  },
  {
    id: 'madeira-canaries',
    category: 'island',
    place: 'Madeira (Portugal) and Canary Islands (Spain)',
    region: 'other',
    rationale: 'Macaronesian islands on the African continental margin; retained in All sites outside geographic Europe.',
  },
  {
    id: 'cyprus',
    category: 'island',
    place: 'Cyprus',
    region: 'other',
    rationale: 'Eastern Mediterranean island on the Anatolian shelf (UN Western Asia); politically EU, retained in All sites.',
  },
  {
    id: 'greenland',
    category: 'island',
    place: 'Greenland (Denmark)',
    region: 'north-america',
    rationale: 'Physiographically part of the North American tectonic plate despite Danish sovereignty.',
  },
  {
    id: 'bermuda',
    category: 'island',
    place: 'Bermuda (United Kingdom)',
    region: 'north-america',
    rationale: 'Western North Atlantic island grouped with Northern America despite UK Overseas Territory status.',
  },
  {
    id: 'caribbean-overseas',
    category: 'island',
    place: 'Puerto Rico (US), Martinique (France), and Curaçao (Netherlands)',
    region: 'north-america',
    rationale: 'Caribbean islands included in North America; Curaçao sits on the South American shelf geologically but belongs to the Leeward Antilles.',
  },
  {
    id: 'pacific-central-america-mexico',
    category: 'island',
    place: 'Cocos Island (Costa Rica) and Revillagigedo Archipelago (Mexico)',
    region: 'north-america',
    rationale: 'Eastern Pacific oceanic islands of Central America and Mexico; classified with North America.',
  },
  {
    id: 'hawaii',
    category: 'island',
    place: 'Hawaii and Papahānaumokuākea (United States)',
    region: 'other',
    rationale: 'Central Pacific Polynesian archipelago (Oceania); retained in All sites outside geographic North America.',
  },
  {
    id: 'wrangel-island',
    category: 'island',
    place: 'Wrangel Island (Russian Federation)',
    region: 'other',
    rationale: 'Chukchi Sea island across the 180° meridian (lon -179.72°); Asian Russia, excluded from North America.',
  },
  {
    id: 'moravian-church-settlements',
    category: 'transcontinental',
    place: 'Moravian Church Settlements (UNESCO #1468)',
    region: 'europe+north-america',
    rationale: 'Three European settlements (Denmark, Germany, UK) and one North American settlement (Bethlehem, US); appears in both regions and counts once overall.',
  },
  {
    id: 'le-corbusier',
    category: 'transcontinental',
    place: 'The Architectural Work of Le Corbusier (UNESCO #1321)',
    region: 'europe',
    rationale: '14 European locations appear in Europe; 3 locations in Argentina, India, and Japan are classified as other and remain in All sites.',
  },
  {
    id: 'turkiye-straits',
    category: 'transcontinental',
    place: 'Türkiye (East Thrace vs Anatolia)',
    region: 'other',
    rationale: 'Split along the Turkish Straits: Historic Areas of Istanbul (#356) and Selimiye Mosque in Edirne (#1366) are in Europe; 20 Anatolian sites remain in All sites.',
  },
  {
    id: 'russia-urals',
    category: 'transcontinental',
    place: 'Russian Federation (European Russia vs Siberia and Far East)',
    region: 'other',
    rationale: 'Split along the Ural Mountains, Ural River, and Greater Caucasus watershed: 24 sites west of the divide are in Europe; 9 Asian sites remain in All sites.',
  },
  {
    id: 'caucasus-levant',
    category: 'transcontinental',
    place: 'South Caucasus (Armenia, Azerbaijan, Georgia) and Israel',
    region: 'other',
    rationale: 'Physically Western Asia (south of the Greater Caucasus watershed / Levant); UNESCO administrative Europe and North America records retained in All sites.',
  },
  {
    id: 'overseas-french-uk',
    category: 'overseas',
    place: 'French and UK overseas sites outside Europe and North America',
    region: 'other',
    rationale: 'New Caledonia, Réunion, Taputapuātea, Marquesas, French Austral Lands, Henderson Island, and Gough and Inaccessible Islands remain in All sites.',
  },
]

function pointInRing(ring: Ring, lon: number, lat: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const intersect = (yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    if (intersect) inside = !inside
  }
  return inside
}

export function classifyCoordinate(point: Point): GeographicRegion {
  const { lat, lon } = point
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return 'other'
  if (pointInRing(EUROPE_BOUNDARY_RING, lon, lat)) return 'europe'
  if (pointInRing(NORTH_AMERICA_BOUNDARY_RING, lon, lat)) return 'north-america'
  // Westernmost Aleutian Islands cross the 180° meridian into the Eastern Hemisphere.
  if (lat >= 51 && lat <= 55 && lon >= 172 && lon <= 180) return 'north-america'
  return 'other'
}

export function isInGeographicScope(region: GeographicRegion): boolean {
  return region === 'europe' || region === 'north-america'
}

export function componentRegion(point: Pick<ComponentPoint, 'lat' | 'lon' | 'region'>): GeographicRegion {
  return point.region ?? classifyCoordinate(point)
}

export function classifyComponent<T extends Point>(point: T): T & { region: GeographicRegion; inRegion: boolean } {
  const region = classifyCoordinate(point)
  return {
    ...point,
    region,
    inRegion: isInGeographicScope(region),
  }
}

export function siteGeographicRegions(components: readonly Pick<ComponentPoint, 'lat' | 'lon' | 'region'>[]): RegionView[] {
  let europe = false
  let northAmerica = false
  for (const point of components) {
    const region = componentRegion(point)
    if (region === 'europe') europe = true
    else if (region === 'north-america') northAmerica = true
  }
  const result: RegionView[] = []
  if (europe) result.push('europe')
  if (northAmerica) result.push('north-america')
  return result
}

export function componentsForView<T extends Pick<ComponentPoint, 'lat' | 'lon' | 'region'>>(
  components: readonly T[],
  view: MapView,
): T[] {
  if (view === 'all') return [...components]
  return components.filter((point) => componentRegion(point) === view)
}

export function representativeForView(
  components: readonly Pick<ComponentPoint, 'lat' | 'lon' | 'region'>[],
  view: MapView,
): Point | null {
  const matching = componentsForView(components, view)
  const anchor = anchorComponent(matching)
  return anchor ? { lat: anchor.lat, lon: anchor.lon } : null
}

/**
 * ISO-2 to UNESCO State Party display name map used to scope transcontinental
 * site states to the countries that actually have locations in an active region view.
 */
export const ISO2_TO_STATE: Readonly<Record<string, string>> = {
  ad: 'Andorra',
  ag: 'Antigua and Barbuda',
  al: 'Albania',
  am: 'Armenia',
  ar: 'Argentina',
  at: 'Austria',
  az: 'Azerbaijan',
  ba: 'Bosnia and Herzegovina',
  bb: 'Barbados',
  be: 'Belgium',
  bg: 'Bulgaria',
  by: 'Belarus',
  bz: 'Belize',
  ca: 'Canada',
  ch: 'Switzerland',
  cr: 'Costa Rica',
  cu: 'Cuba',
  cy: 'Cyprus',
  cz: 'Czechia',
  de: 'Germany',
  dk: 'Denmark',
  dm: 'Dominica',
  do: 'Dominican Republic',
  ee: 'Estonia',
  es: 'Spain',
  fi: 'Finland',
  fr: 'France',
  gb: 'United Kingdom of Great Britain and Northern Ireland',
  ge: 'Georgia',
  gr: 'Greece',
  gt: 'Guatemala',
  hn: 'Honduras',
  hr: 'Croatia',
  ht: 'Haiti',
  hu: 'Hungary',
  ie: 'Ireland',
  il: 'Israel',
  in: 'India',
  ir: 'Iran (Islamic Republic of)',
  is: 'Iceland',
  it: 'Italy',
  jm: 'Jamaica',
  jp: 'Japan',
  kn: 'Saint Kitts and Nevis',
  lc: 'Saint Lucia',
  lt: 'Lithuania',
  lu: 'Luxembourg',
  lv: 'Latvia',
  mc: 'Monaco',
  md: 'Republic of Moldova',
  me: 'Montenegro',
  mk: 'North Macedonia',
  mn: 'Mongolia',
  mt: 'Malta',
  mx: 'Mexico',
  ni: 'Nicaragua',
  nl: 'Netherlands (Kingdom of the)',
  no: 'Norway',
  pa: 'Panama',
  pl: 'Poland',
  pt: 'Portugal',
  ro: 'Romania',
  rs: 'Serbia',
  ru: 'Russian Federation',
  se: 'Sweden',
  si: 'Slovenia',
  sk: 'Slovakia',
  sm: 'San Marino',
  sv: 'El Salvador',
  tr: 'Türkiye',
  ua: 'Ukraine',
  us: 'United States of America',
  va: 'Holy See',
}

export function statesForView(
  site: Pick<Site, 'states' | 'components'>,
  matchingComponents: readonly Pick<ComponentPoint, 'iso2'>[],
  view: MapView,
): string[] {
  if (view === 'all' || matchingComponents.length === site.components.length) {
    return site.states
  }
  const matchedNames = new Set<string>()
  for (const point of matchingComponents) {
    const code = point.iso2?.toLowerCase()
    if (!code) return site.states
    const name = ISO2_TO_STATE[code]
    if (!name) return site.states
    matchedNames.add(name)
  }
  const scoped = site.states.filter((state) => matchedNames.has(state))
  return scoped.length ? scoped : site.states
}
