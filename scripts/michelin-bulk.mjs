import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileExists, mapPool, readJson, sleep } from './sources/http.mjs'

// Each Anakin call costs the same credit whatever the page size, so ask for the largest page.
export const PAGE_SIZE = 1000
export const DEFAULT_MAX_CREDITS = 150

export const BULK_SOURCES = {
  restaurants: {
    actionId: 'act_guide_michelin_com_restaurant_search',
    key: (item) => String(item.identifier || item.url || item.slug || ''),
  },
  hotels: {
    actionId: 'act_guide_michelin_com_hotel_list',
    key: (item) => String(item.slug || item.url || ''),
  },
}

export async function writeCompactJson(path, value) {
  await writeFile(path, JSON.stringify(value), 'utf8')
}

/**
 * Wraps a paid call so that every successful response is kept on disk and a run
 * can never spend more than `maxCredits`.
 */
export function createPaidCache({ dir, run, maxCredits = DEFAULT_MAX_CREDITS, refresh = false, retryMs = 3000 }) {
  let spent = 0
  let reused = 0

  async function get(name, actionId, params, isValid = () => true) {
    const path = join(dir, `${name}.json`)
    if (!refresh && (await fileExists(path))) {
      const cached = await readJson(path)
      if (isValid(cached)) {
        reused += 1
        return cached
      }
    }
    let lastError
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (spent >= maxCredits) {
        const error = new Error(`Stopped at the ${maxCredits}-credit limit. Rerun to resume from the saved pages.`)
        error.budget = true
        throw error
      }
      spent += 1
      try {
        const data = await run({ actionId, params })
        if (!isValid(data)) throw new Error(`Unexpected response for ${name}.`)
        await mkdir(dir, { recursive: true })
        await writeCompactJson(path, data)
        return data
      } catch (error) {
        lastError = error
        if (error.status === 402 || error.status === 401 || /credits/i.test(error.message)) throw error
        if (attempt < 2) await sleep(retryMs * (attempt + 1))
      }
    }
    throw lastError
  }

  const has = (name) => (refresh ? Promise.resolve(false) : fileExists(join(dir, `${name}.json`)))
  return { get, has, stats: () => ({ spent, reused }) }
}

export async function fetchAllPages(cache, kind, { prefix = kind, params = {}, concurrency = 3, log = () => {} } = {}) {
  const { actionId } = BULK_SOURCES[kind]
  const valid = (data) => Array.isArray(data?.[kind]) && Number.isFinite(Number(data.nb_hits))
  const page = async (index) => {
    const data = await cache.get(`${prefix}-${index}`, actionId, { ...params, hits_per_page: PAGE_SIZE, page: index }, valid)
    log(`${prefix} page ${index + 1}: ${data[kind].length} of ${data.nb_hits}`)
    return data
  }
  const first = await page(0)
  const total = Number(first.nb_hits)
  const size = first[kind].length || PAGE_SIZE
  // The search index returns at most 10,000 results for one query.
  const pages = Math.ceil(Math.min(total, kind === 'hotels' ? 10000 : total) / size)
  const rest = await mapPool(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => i + 1), concurrency, page)
  return { total, items: [first, ...rest].flatMap((data) => data[kind]) }
}

export function dedupe(kind, items) {
  const unique = new Map()
  for (const item of items) {
    const key = BULK_SOURCES[kind].key(item)
    if (key && item.name) unique.set(key, item)
  }
  return [...unique.values()]
}

/**
 * Downloads the whole guide. If deep paging drops results, refetches only the
 * countries whose totals fall short.
 */
export async function fetchCatalogue(cache, { log = () => {} } = {}) {
  const destinations = await cache.get(
    'destinations',
    'act_guide_michelin_com_destinations',
    { max_values: 1000 },
    (data) => Array.isArray(data?.countries),
  )
  const restaurantPages = await fetchAllPages(cache, 'restaurants', { log })
  let restaurants = dedupe('restaurants', restaurantPages.items)
  const backfilled = []

  if (restaurants.length < restaurantPages.total) {
    const byCountry = new Map()
    for (const item of restaurants) {
      const country = countryCode(item.country)
      byCountry.set(country, (byCountry.get(country) || 0) + 1)
    }
    const expected = new Map()
    for (const country of destinations.countries) {
      const code = countryCode(country.name)
      const entry = expected.get(code) || { count: 0, slugs: [] }
      entry.count += Number(country.restaurant_count) || 0
      entry.slugs.push(country.slug)
      expected.set(code, entry)
    }
    const extra = []
    for (const [code, entry] of expected) {
      if ((byCountry.get(code) || 0) >= entry.count) continue
      for (const slug of entry.slugs) {
        backfilled.push(slug)
        const result = await fetchAllPages(cache, 'restaurants', { prefix: `restaurants-${slug}`, params: { country: slug }, log })
        extra.push(...result.items)
      }
    }
    restaurants = dedupe('restaurants', [...restaurants, ...extra])
  }

  const hotelPages = await fetchAllPages(cache, 'hotels', { log })
  let hotels = dedupe('hotels', hotelPages.items)

  // Hotel search stops after 10,000 results, so refetch the atlas countries one by one.
  if (hotels.length < hotelPages.total) {
    const counts = new Map()
    for (const item of hotels) {
      if (item.country && ATLAS_COUNTRIES.has(countryCode(item.country))) {
        counts.set(item.country, (counts.get(item.country) || 0) + 1)
      }
    }
    // Very small countries rarely hide a missing hotel, so skip them to save credits.
    const slugs = []
    for (const [name, count] of [...counts].sort((a, b) => b[1] - a[1])) {
      const slug = hotelCountrySlug(name)
      if (count >= 10 || (await cache.has(`hotels-${slug}-0`))) slugs.push(slug)
    }
    const extra = await mapPool(slugs, 3, async (slug) => {
      const result = await fetchAllPages(cache, 'hotels', { prefix: `hotels-${slug}`, params: { country: slug }, concurrency: 1, log })
      return result.items
    })
    backfilled.push(...slugs.map((slug) => `hotels:${slug}`))
    hotels = dedupe('hotels', [...hotels, ...extra.flat()])
  }
  return {
    destinations,
    restaurants,
    hotels,
    expected: { restaurants: restaurantPages.total, hotels: hotelPages.total },
    backfilled,
  }
}

const COUNTRY_ALIASES = {
  usa: 'us', 'united states': 'us', 'united states of america': 'us',
  uk: 'gb', 'great britain': 'gb', england: 'gb', scotland: 'gb', wales: 'gb', 'northern ireland': 'gb',
  'republic of ireland': 'ie', 'czech republic': 'cz', czechia: 'cz',
  turkey: 'tr', turkiye: 'tr', 'principality of monaco': 'mc',
  'chinese mainland': 'cn', 'hong kong sar': 'hk', 'macau sar': 'mo', macau: 'mo',
  korea: 'kr', 'south korea': 'kr', 'republic of korea': 'kr',
  dubai: 'ae', 'abu dhabi': 'ae', uae: 'ae', vietnam: 'vn', 'viet nam': 'vn',
  'the netherlands': 'nl', holland: 'nl', 'the bahamas': 'bs', 'st kitts and nevis': 'kn',
  'st lucia': 'lc', 'st vincent and the grenadines': 'vc', 'antigua barbuda': 'ag',
  'antigua and barbuda': 'ag', 'us virgin islands': 'vi', 'british virgin islands': 'vg',
  'st barts': 'bl', 'st barthelemy': 'bl', 'saint barthelemy': 'bl', 'st martin': 'mf',
  'sint maarten': 'sx', 'saint martin': 'mf', curacao: 'cw', 'turks and caicos': 'tc',
  'turks caicos': 'tc', 'bosnia and herzegovina': 'ba', macedonia: 'mk', 'north macedonia': 'mk',
  kosovo: 'xk', 'faroe islands': 'fo', myanmar: 'mm', burma: 'mm', 'ivory coast': 'ci',
  'cote d ivoire': 'ci', 'cape verde': 'cv', 'french west indies': 'gp', 'caribbean netherlands': 'bq',
  'trinidad tobago': 'tt', 'sao tome and principe': 'st', 'republic of the congo': 'cg',
  'democratic republic of the congo': 'cd', 'east timor': 'tl', palestine: 'ps', vatican: 'va',
  'the philippines': 'ph', 'hong kong': 'hk', 'sint eustatius': 'bq', reunion: 're',
}

// Europe, North America, Central America, the Caribbean and other countries with sites in the atlas.
export const ATLAS_COUNTRIES = new Set((
  'ad al at ba be bg by ch cy cz de dk ee es fi fo fr gb gg gi gr hr hu ie im is it je li lt lu lv ' +
  'mc md me mk mt nl no pl pt ro rs ru se si sj sk sm tr ua va xk ' +
  'ag ai aw bb bl bm bq bs bz ca cr cu cw dm do gd gl gp gt hn ht jm kn ky lc mf mq ms mx ni pa pr ' +
  'sv sx tc tt us vc vg vi am az ge il mn nc pf re'
).split(' '))

const HOTEL_SLUGS = { us: 'usa', gb: 'uk', tr: 'turkey', cz: 'czech-republic', kr: 'south-korea' }
export function hotelCountrySlug(name) {
  return HOTEL_SLUGS[countryCode(name)] || normalName(name).replace(/ /g, '-')
}

export function normalName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ł/g, 'l')
    .replace(/đ/g, 'd').replace(/ð/g, 'd').replace(/þ/g, 'th').replace(/ı/g, 'i').replace(/œ/g, 'oe')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

let countryIndex
export function countryCode(name) {
  if (!countryIndex) {
    countryIndex = new Map()
    const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' })
    for (let a = 65; a <= 90; a += 1) {
      for (let b = 65; b <= 90; b += 1) {
        const code = String.fromCharCode(a, b)
        const label = names.of(code)
        if (label && Intl.getCanonicalLocales(`und-${code}`)[0] === `und-${code}`) {
          countryIndex.set(normalName(label), code.toLowerCase())
        }
      }
    }
    for (const [alias, code] of Object.entries(COUNTRY_ALIASES)) countryIndex.set(alias, code)
  }
  return countryIndex.get(normalName(name)) || ''
}
