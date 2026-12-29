import { join } from 'node:path'
import { runWireAction } from './anakin.mjs'
import { fileExists, readJson, writeJson } from './http.mjs'
import { reverseGeocode } from './nominatim.mjs'

const CACHE_MS = 14 * 24 * 60 * 60 * 1000
export const MICHELIN_LOOKUP_VERSION = 2

export function isCompleteGuideCache(guide) {
  return Boolean(
    guide &&
    Array.isArray(guide.tourism) &&
    guide.lookupVersion === MICHELIN_LOOKUP_VERSION,
  )
}
const HOTEL_COUNTRY = {
  us: 'usa',
  gb: 'uk',
  kr: 'south-korea',
}

function slugify(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

function asArray(value) {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== 'object') return []
  for (const key of ['restaurants', 'hotels', 'articles', 'hits', 'results', 'items', 'listings', 'cities']) {
    if (Array.isArray(value[key])) return value[key]
  }
  if (value.data) return asArray(value.data)
  return []
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return ''
}

function firstNumber(...values) {
  for (const value of values) {
    const number = typeof value === 'string' ? Number(value) : value
    if (typeof number === 'number' && Number.isFinite(number)) return number
  }
  return null
}

function listingUrl(pathOrUrl) {
  const value = firstString(pathOrUrl)
  if (!value) return ''
  if (value.startsWith('https://')) return value
  if (value.startsWith('/')) return `https://guide.michelin.com${value}`
  return ''
}

function haversineKm(a, b) {
  const toRad = (degrees) => (degrees * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

function distinctionRank(label) {
  const text = label.toLowerCase()
  if (text.includes('three') || text.includes('3 star')) return 0
  if (text.includes('two') || text.includes('2 star')) return 1
  if (text.includes('one') || text.includes('1 star')) return 2
  if (text.includes('bib')) return 3
  if (text.includes('green')) return 4
  return 5
}

function normalizeRestaurant(raw, origin) {
  const lat = firstNumber(raw.latitude, raw.lat, raw._geoloc?.lat, raw.location?.lat)
  const lon = firstNumber(raw.longitude, raw.lon, raw.lng, raw._geoloc?.lng, raw.location?.lng)
  const distinction = firstString(
    raw.distinction,
    raw.distinction_name,
    raw.michelin_award,
    raw.award,
    raw.stars != null ? `${raw.stars} Stars` : '',
  )
  const cuisines = Array.isArray(raw.cuisines)
    ? raw.cuisines.map((item) => firstString(item.name, item)).filter(Boolean).join(', ')
    : firstString(raw.cuisine, raw.cuisine_type)
  const item = {
    id: firstString(raw.id, raw.objectID, raw.identifier, raw.slug, raw.name),
    name: firstString(raw.name, raw.title),
    distinction,
    cuisine: cuisines,
    price: firstString(raw.price, raw.price_band, raw.priceRange, raw.price_category),
    city: firstString(raw.city, raw.city_name),
    country: firstString(raw.country, raw.country_name),
    url: listingUrl(raw.url || raw.link || raw.restaurant_path || raw.path || raw.website_url),
    lat,
    lon,
    distanceKm: lat != null && lon != null && origin ? Number(haversineKm(origin, { lat, lon }).toFixed(1)) : null,
  }
  return item.name ? item : null
}

function normalizeHotel(raw) {
  const item = {
    id: firstString(raw.id, raw.objectID, raw.identifier, raw.slug, raw.name),
    name: firstString(raw.name, raw.title),
    city: firstString(raw.city, raw.city_name),
    country: firstString(raw.country, raw.country_name),
    distinction: firstString(raw.distinction, raw.award),
    url: listingUrl(raw.url || raw.link || raw.hotel_path || raw.path),
  }
  return item.name ? item : null
}

function normalizeTourism(raw, city, country) {
  const item = {
    id: firstString(raw.id, raw.objectID, raw.slug, raw.url, raw.title, raw.name),
    name: firstString(raw.title, raw.name),
    category: firstString(raw.category, raw.object_type, raw.type, 'Travel'),
    excerpt: firstString(raw.excerpt, raw.description, raw.summary),
    city: firstString(raw.city, raw.city_name, city),
    country: firstString(raw.country, raw.country_name, country),
    url: listingUrl(raw.url || raw.link || raw.path),
  }
  return item.name ? item : null
}

function travelGuideItem(city, country) {
  const slug = slugify(city)
  if (!slug) return null
  return {
    id: `travel-guide:${slug}`,
    name: `${city} by the MICHELIN Guide`,
    category: 'Travel guide',
    excerpt: `MICHELIN Guide notes for restaurants, accommodations, and things to do in ${city}.`,
    city,
    country,
    url: `https://guide.michelin.com/en/travel-guide/${slug}`,
  }
}

function destinationItems(destinationData, city, country) {
  const needle = slugify(city)
  if (!needle || !destinationData || typeof destinationData !== 'object') return []
  const groups = ['cities', 'regions', 'countries']
  const matches = []
  for (const group of groups) {
    for (const raw of Array.isArray(destinationData[group]) ? destinationData[group] : []) {
      const name = firstString(raw.name, raw.title)
      const slug = slugify(raw.slug || name)
      if (!name || (slug !== needle && !slug.startsWith(`${needle}-`) && !needle.startsWith(slug))) continue
      matches.push({
        id: `destination:${firstString(raw.slug, slug)}`,
        name,
        category: firstString(raw.type, group.slice(0, -1), 'Destination'),
        excerpt: raw.restaurant_count != null
          ? `${raw.restaurant_count} MICHELIN Guide restaurants in this destination.`
          : `MICHELIN Guide destination for ${name}.`,
        city: city || name,
        country,
        url: `https://guide.michelin.com/en/travel-guide/${slugify(city || name)}`,
      })
    }
  }
  return matches
}

async function loadTourism({ city, country, apiKey }) {
  const items = []
  const guide = travelGuideItem(city, country)
  if (guide) items.push(guide)

  try {
    const destinationData = await runWireAction({
      actionId: 'act_guide_michelin_com_destinations',
      apiKey,
      params: {
        query: city || '',
        max_values: 12,
      },
    })
    items.push(...destinationItems(destinationData, city, country))
  } catch {
    // Tourism still works from the travel-guide link and articles.
  }

  try {
    const articleData = await runWireAction({
      actionId: 'act_guide_michelin_com_article_list',
      apiKey,
      params: {
        query: city || '',
        hits_per_page: 8,
        page: 0,
      },
    })
    const featured = articleData && typeof articleData === 'object' ? articleData.featured : null
    const articles = [...(featured ? [featured] : []), ...asArray(articleData)]
    for (const raw of articles) {
      const item = normalizeTourism(raw, city, country)
      if (item) items.push(item)
    }
  } catch {
    // Keep the travel-guide entry even if article lookup fails.
  }

  const unique = new Map()
  for (const item of items) {
    const key = item.url || item.id || item.name
    if (!unique.has(key)) unique.set(key, item)
  }
  return [...unique.values()].slice(0, 8)
}

function hotelCity(city) {
  const slug = slugify(city)
  if (slug === 'new-york' || slug === 'new-york-city') return 'nyc'
  return slug
}

async function searchRestaurants({ city, county, country, apiKey }) {
  const attempts = []
  if (city) attempts.push({ city, country, hits_per_page: 20, page: 0 })
  if (county && slugify(county) !== slugify(city)) {
    attempts.push({ region: county, country, hits_per_page: 20, page: 0 })
    attempts.push({ query: county, country, hits_per_page: 20, page: 0 })
  }
  if (city) attempts.push({ query: city, country, hits_per_page: 20, page: 0 })

  let lastError = null
  let sawSuccess = false
  for (const params of attempts) {
    try {
      const data = await runWireAction({
        actionId: 'act_guide_michelin_com_restaurant_search',
        apiKey,
        params,
      })
      sawSuccess = true
      const restaurants = asArray(data)
      if (restaurants.length) return { data, restaurants, area: params.region || params.query || city }
    } catch (error) {
      lastError = error
    }
  }
  if (lastError && !sawSuccess) throw lastError
  return { data: { restaurants: [] }, restaurants: [], area: city || county || '' }
}

async function searchHotels({ city, county, country, apiKey }) {
  const attempts = []
  if (city) attempts.push({ city: hotelCity(city), country, hits_per_page: 10, page: 0 })
  if (county && slugify(county) !== slugify(city)) {
    attempts.push({ query: county, country, hits_per_page: 10, page: 0 })
  }
  if (city) attempts.push({ query: city, country, hits_per_page: 10, page: 0 })

  let lastError = null
  let sawSuccess = false
  for (const params of attempts) {
    try {
      const data = await runWireAction({
        actionId: 'act_guide_michelin_com_hotel_list',
        apiKey,
        params,
      })
      sawSuccess = true
      const hotels = asArray(data)
      if (hotels.length) return { data, hotels, area: params.query || city }
    } catch (error) {
      lastError = error
    }
  }
  if (lastError && !sawSuccess) throw lastError
  return { data: { hotels: [] }, hotels: [], area: city || county || '' }
}

function hotelCountry(countryCode, countryName) {
  return HOTEL_COUNTRY[countryCode] || slugify(countryName) || countryCode
}

export async function loadNearbyMichelin({
  site,
  apiKey,
  cacheDir,
  store = null,
  refresh = false,
  componentIndex = null,
}) {
  const component =
    Number.isInteger(componentIndex) && Array.isArray(site?.components)
      ? site.components[componentIndex]
      : null
  const origin = component
    ? { lat: component.lat, lon: component.lon }
    : site?.representative
  if (!origin) {
    return {
      siteId: site.id,
      place: null,
      restaurants: [],
      hotels: [],
      tourism: [],
      retrievedAt: new Date().toISOString(),
      source: 'anakin-michelin',
      note: 'This site has no map location, so nearby Guide listings cannot be looked up.',
    }
  }

  const cacheId = component ? `${site.id}-c${componentIndex}` : String(site.id)
  const storeKey = `michelin/${cacheId}.json`
  const cachePath = cacheDir ? join(cacheDir, `${cacheId}.json`) : ''
  const cached = !refresh
    ? store
      ? await store.getJson(storeKey)
      : cachePath && (await fileExists(cachePath))
        ? await readJson(cachePath)
        : null
    : null
  if (
    cached &&
    Date.now() - Date.parse(cached.retrievedAt) < CACHE_MS &&
    isCompleteGuideCache(cached)
  ) {
    return cached
  }

  if (!apiKey) {
    if (cached) return cached
    throw new Error('Set ANAKIN_API_KEY on the server to enable MICHELIN Guide lookups.')
  }

  const place = await reverseGeocode({
    lat: origin.lat,
    lon: origin.lon,
    cacheDir,
    store,
  })
  const countryCode = place.countryCode || component?.iso2 || site.isoCodes?.[0] || ''
  const city = place.city
  const county = place.county || ''
  if (!city && !county && !countryCode) {
    throw new Error('Could not resolve a city for this site.')
  }

  const hotelPlace = await reverseGeocode({
    lat: origin.lat,
    lon: origin.lon,
    cacheDir,
    store,
    language: 'en',
  })

  const restaurantSearch = await searchRestaurants({
    city: city || '',
    county: hotelPlace.county || county,
    country: countryCode || place.country,
    apiKey,
  })
  const hotelSearch = await searchHotels({
    city: hotelPlace.city || city,
    county: hotelPlace.county || county,
    country: hotelCountry(countryCode, hotelPlace.country || place.country),
    apiKey,
  })

  let restaurants = restaurantSearch.restaurants
    .map((item) => normalizeRestaurant(item, origin))
    .filter(Boolean)
  const withDistance = restaurants.filter((item) => item.distanceKm != null)
  if (withDistance.length) {
    restaurants = withDistance
      .filter((item) => item.distanceKm <= 50)
      .sort((a, b) => distinctionRank(a.distinction) - distinctionRank(b.distinction) || a.distanceKm - b.distanceKm)
  } else {
    restaurants = restaurants.sort(
      (a, b) => distinctionRank(a.distinction) - distinctionRank(b.distinction) || a.name.localeCompare(b.name),
    )
  }

  const hotels = hotelSearch.hotels.map(normalizeHotel).filter(Boolean)
  const guideArea =
    (restaurantSearch.restaurants.length ? restaurantSearch.area : '') ||
    (hotelSearch.hotels.length ? hotelSearch.area : '') ||
    hotelPlace.city ||
    city ||
    hotelPlace.county ||
    county
  const tourism = await loadTourism({
    city: guideArea,
    country: hotelPlace.country || place.country,
    apiKey,
  })
  const result = {
    siteId: site.id,
    place: {
      city: guideArea,
      country: place.country,
      countryCode,
    },
    restaurants: restaurants.slice(0, 8),
    hotels: hotels.slice(0, 5),
    tourism,
    lookupVersion: MICHELIN_LOOKUP_VERSION,
    retrievedAt: new Date().toISOString(),
    source: 'anakin-michelin',
    license: 'MICHELIN Guide material is for personal, non-commercial use. Link to the official Guide page.',
  }
  try {
    if (store) await store.putJson(storeKey, result)
    else if (cachePath) await writeJson(cachePath, result)
  } catch {
    // Live Guide lookups still return listings when the private cache write fails.
  }
  return result
}
