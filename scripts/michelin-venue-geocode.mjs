import { GUIDE_BASE, HOTEL_BASE } from './michelin-catalogue.mjs'
import { WIKI_UA, mapPool, sleep } from './sources/http.mjs'
import { nominatimHitMatchesCountry, readNominatimSearchHits } from './sources/nominatim.mjs'

export const VENUE_COORDS_KEY = 'michelin/venue-coords.json'
const OFFICIAL_HOSTS = new Set(['guide.michelin.com', 'www.tablethotels.com', 'tablethotels.com'])
const TOWN_TYPES = new Set([
  'city', 'town', 'village', 'hamlet', 'municipality', 'administrative',
  'county', 'state', 'country', 'postcode', 'suburb', 'quarter',
])
const VENUE_TYPES = new Set([
  'restaurant', 'hotel', 'guest_house', 'motel', 'hostel', 'cafe', 'bar',
  'fast_food', 'pub', 'biergarten', 'food_court', 'ice_cream',
])

function km(aLat, aLon, bLat, bLon) {
  const rad = Math.PI / 180
  const h = Math.sin(((bLat - aLat) * rad) / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLon - aLon) * rad) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
}

export function finitePoint(lat, lon) {
  const nextLat = typeof lat === 'string' ? Number(lat) : lat
  const nextLon = typeof lon === 'string' ? Number(lon) : lon
  if (!Number.isFinite(nextLat) || !Number.isFinite(nextLon)) return null
  if (Math.abs(nextLat) > 90 || Math.abs(nextLon) > 180) return null
  return { lat: Number(nextLat.toFixed(6)), lon: Number(nextLon.toFixed(6)) }
}

export function venueCacheKey(kind, item) {
  return `${kind}:${item?.id || item?.url || item?.name || ''}`
}

export function officialVenueUrl(url) {
  try {
    const parsed = new URL(String(url || ''))
    if (parsed.protocol !== 'https:') return ''
    if (!OFFICIAL_HOSTS.has(parsed.hostname)) return ''
    return parsed.toString()
  } catch {
    return ''
  }
}

function jsonLdItems(value) {
  if (!value) return []
  if (Array.isArray(value)) return value.flatMap(jsonLdItems)
  if (typeof value !== 'object') return []
  if (Array.isArray(value['@graph'])) return [value, ...value['@graph'].flatMap(jsonLdItems)]
  return [value]
}

export function coordsFromOfficialHtml(html) {
  const blocks = String(html || '').matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  for (const block of blocks) {
    let parsed
    try {
      parsed = JSON.parse(block[1])
    } catch {
      continue
    }
    for (const item of jsonLdItems(parsed)) {
      const point = finitePoint(item.latitude ?? item.geo?.latitude, item.longitude ?? item.geo?.longitude)
      if (!point) continue
      const address = item.address && typeof item.address === 'object' ? item.address : {}
      return {
        ...point,
        street: String(address.streetAddress || '').trim(),
        city: String(address.addressLocality || '').trim(),
        source: 'official',
      }
    }
  }
  return null
}

function nearlySame(a, b, metres = 40) {
  if (!a || !b) return false
  return km(a.lat, a.lon, b.lat, b.lon) * 1000 <= metres
}

export function isTownCentreHit(hit, town) {
  const type = String(hit?.addresstype || hit?.type || '').toLowerCase()
  const klass = String(hit?.class || hit?.category || '').toLowerCase()
  if (TOWN_TYPES.has(type) || klass === 'place' || klass === 'boundary') return true
  const point = finitePoint(hit?.lat, hit?.lon)
  if (point && town && nearlySame(point, town) && !VENUE_TYPES.has(type) && klass !== 'amenity' && klass !== 'tourism') {
    return true
  }
  return false
}

export function unpinStackedTownCentres(listings, town) {
  const pinned = listings.filter((item) => finitePoint(item.lat, item.lon))
  if (pinned.length < 2 || !town) return listings
  const first = finitePoint(pinned[0].lat, pinned[0].lon)
  const stacked = pinned.every((item) => nearlySame(finitePoint(item.lat, item.lon), first))
  if (!stacked || !nearlySame(first, town, 80)) return listings
  for (const item of listings) {
    item.lat = null
    item.lon = null
  }
  return listings
}

async function fetchText(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { 'User-Agent': WIKI_UA, Accept: 'text/html,application/json' },
    signal: AbortSignal.timeout(8000),
    redirect: 'follow',
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.text()
}

async function geocodeOfficial(item, fetchImpl) {
  const url = officialVenueUrl(item.url)
  if (!url) return null
  const html = await fetchText(url, fetchImpl)
  return coordsFromOfficialHtml(html)
}

async function geocodeNominatim(item, town, fetchImpl) {
  const query = [item.name, item.street, item.city, item.country].filter(Boolean).join(', ')
  if (!query) return null
  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.searchParams.set('q', query)
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('addressdetails', '1')
  url.searchParams.set('limit', '5')
  const response = await fetchImpl(url, {
    headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  })
  const hits = await readNominatimSearchHits(response)
  await sleep(1100)
  for (const hit of hits) {
    if (!nominatimHitMatchesCountry(hit, {
      countryCodes: item.countryCode ? [item.countryCode] : [],
      countryNames: item.country ? [item.country] : [],
    }) && (item.country || item.countryCode)) {
      continue
    }
    if (isTownCentreHit(hit, town)) continue
    const point = finitePoint(hit.lat, hit.lon)
    if (!point) continue
    if (town && km(point.lat, point.lon, town.lat, town.lon) > 40) continue
    return { ...point, source: 'nominatim' }
  }
  return null
}

export async function geocodeVenue(item, { town = null, fetchImpl = fetch } = {}) {
  try {
    const official = await geocodeOfficial(item, fetchImpl)
    if (official) return official
  } catch {
    // Fall through to a name-and-town lookup when the official page has no point.
  }
  try {
    return await geocodeNominatim(item, town, fetchImpl)
  } catch {
    return null
  }
}

function townFor(item, towns) {
  if (!towns) return null
  return towns.get(`${item.city}|${item.country}`) || towns.get(item.city) || null
}

export async function readVenueCache(store) {
  if (!store) return {}
  try {
    const stored = await store.getJson(VENUE_COORDS_KEY)
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
  } catch {
    return {}
  }
}

export async function writeVenueCache(store, cache) {
  if (!store) return
  try {
    await store.putJson(VENUE_COORDS_KEY, cache)
  } catch {
    // Lookups still return coordinates when the private cache write fails.
  }
}

function applyPoint(item, point, origin) {
  if (!point) {
    item.lat = null
    item.lon = null
    return
  }
  item.lat = point.lat
  item.lon = point.lon
  if (origin && Number.isFinite(origin.lat) && Number.isFinite(origin.lon)) {
    item.distanceKm = Number(km(origin.lat, origin.lon, point.lat, point.lon).toFixed(1))
  }
}

export async function attachVenueCoordinates(guide, {
  store = null,
  origin = null,
  towns = null,
  geocodeVenueImpl = geocodeVenue,
  fetchImpl = fetch,
  concurrency = 6,
  geocode = false,
} = {}) {
  if (!guide || typeof guide !== 'object') return guide
  const cache = await readVenueCache(store)
  let dirty = false
  const restaurants = Array.isArray(guide.restaurants) ? guide.restaurants : []
  const hotels = Array.isArray(guide.hotels) ? guide.hotels : []
  const jobs = [
    ...restaurants.map((item) => ({ kind: 'restaurant', item })),
    ...hotels.map((item) => ({ kind: 'hotel', item })),
  ]

  await mapPool(jobs, concurrency, async ({ kind, item }) => {
    const existing = finitePoint(item.lat, item.lon)
    if (existing) {
      applyPoint(item, existing, origin)
      return
    }
    const key = venueCacheKey(kind, item)
    const cached = finitePoint(cache[key]?.lat, cache[key]?.lon)
    if (cached) {
      applyPoint(item, cached, origin)
      return
    }
    if (!geocode) {
      applyPoint(item, null, origin)
      return
    }
    const town = townFor(item, towns)
    const found = await geocodeVenueImpl(item, { town, fetchImpl, kind })
    const point = finitePoint(found?.lat, found?.lon)
    if (!point) {
      applyPoint(item, null, origin)
      return
    }
    applyPoint(item, point, origin)
    cache[key] = { lat: point.lat, lon: point.lon, source: found.source || 'geocode' }
    dirty = true
  })

  const town = restaurants[0] ? townFor(restaurants[0], towns) : hotels[0] ? townFor(hotels[0], towns) : null
  unpinStackedTownCentres(restaurants, town)
  unpinStackedTownCentres(hotels, town)
  if (geocode && dirty) await writeVenueCache(store, cache)
  return guide
}

export function townsFromCatalogue(catalogue) {
  const towns = new Map()
  for (const place of catalogue?.places || []) {
    const point = finitePoint(place[3], place[4])
    if (!point) continue
    towns.set(`${place[0]}|${place[1]}`, point)
    if (!towns.has(place[0])) towns.set(place[0], point)
  }
  return towns
}

export async function geocodeCatalogueVenues(catalogue, {
  store = null,
  geocodeVenueImpl = geocodeVenue,
  fetchImpl = fetch,
  log = () => {},
} = {}) {
  const cache = await readVenueCache(store)
  let mapped = 0
  let missing = 0
  const jobs = []
  for (const place of catalogue.places || []) {
    const city = place[0]
    const country = place[1]
    const countryCode = place[2]
    const town = finitePoint(place[3], place[4])
    const path = place[5]
    for (const row of place[6] || []) {
      jobs.push({
        kind: 'restaurant', row, city, country, countryCode, town, latIndex: 6,
        url: path && row[5] ? `${GUIDE_BASE}${path}/restaurant/${row[5]}` : '',
      })
    }
    for (const row of place[7] || []) {
      jobs.push({
        kind: 'hotel', row, city, country, countryCode, town, latIndex: 4,
        url: row[3] ? `${HOTEL_BASE}${row[3]}` : '',
      })
    }
  }
  await mapPool(jobs, 4, async (job) => {
    const existing = finitePoint(job.row[job.latIndex], job.row[job.latIndex + 1])
    if (existing) {
      mapped += 1
      return
    }
    const item = {
      id: job.row[0],
      name: job.row[1],
      city: job.city,
      country: job.country,
      countryCode: job.countryCode,
      url: job.url,
    }
    const key = venueCacheKey(job.kind, item)
    const cached = finitePoint(cache[key]?.lat, cache[key]?.lon)
    let point = cached
    if (!point) {
      const found = await geocodeVenueImpl(item, { town: job.town, fetchImpl, kind: job.kind })
      point = finitePoint(found?.lat, found?.lon)
      if (point) cache[key] = { lat: point.lat, lon: point.lon, source: found.source || 'geocode' }
    }
    if (point) {
      job.row[job.latIndex] = point.lat
      job.row[job.latIndex + 1] = point.lon
      mapped += 1
    } else {
      missing += 1
    }
  })
  if (store) await writeVenueCache(store, cache)
  log(`Venue coordinates: ${mapped} mapped, ${missing} left unpinned.`)
  return { mapped, missing }
}
