import { join } from 'node:path'
import { WIKI_UA, fileExists, readJson, sleep, writeJson } from './http.mjs'
import { nominatimHitMatchesCountry } from './nominatim.mjs'

const BUSINESS_CLASSES = new Set(['amenity', 'shop', 'craft', 'office'])
const TOWN_TYPES = new Set(['city', 'town', 'village', 'hamlet', 'municipality', 'isolated_dwelling', 'suburb'])

function normalizeText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function searchCacheKey(query, countryCodes) {
  const codes = [...countryCodes].map((code) => String(code).toLowerCase()).sort().join(',')
  return `${query.trim().toLowerCase()}|${codes}`
}

function businessTokens(name) {
  return normalizeText(name)
    .split(' ')
    .filter((token) => token.length > 2 && !['porsche', 'centre', 'center', 'zentrum', 'centro', 'the', 'and'].includes(token))
}

export function garageHitMatchesBusiness(hit, businessName) {
  const display = normalizeText(`${hit?.display_name || ''} ${hit?.name || ''} ${hit?.address?.shop || ''} ${hit?.address?.amenity || ''}`)
  const tokens = businessTokens(businessName)
  if (!tokens.length) return display.includes(normalizeText(businessName))
  const matched = tokens.filter((token) => display.includes(token))
  return matched.length >= Math.min(2, tokens.length) || (tokens.length === 1 && matched.length === 1)
}

function garageHitScore(hit, expected) {
  const type = String(hit?.addresstype || hit?.type || '').toLowerCase()
  const klass = String(hit?.class || '').toLowerCase()
  let score = Number(hit?.importance || 0)
  if (garageHitMatchesBusiness(hit, expected?.businessName)) score += 12
  if (BUSINESS_CLASSES.has(klass) || BUSINESS_CLASSES.has(type)) score += 8
  if (TOWN_TYPES.has(type)) score += 1
  if (['administrative', 'county', 'state'].includes(type)) score -= 1
  if (klass === 'highway' || type === 'road' || type === 'residential') score -= 3
  const prefer = String(expected?.preferCountryCode || '').toLowerCase()
  const code = String(hit?.address?.country_code || '').toLowerCase()
  if (prefer && code === prefer) score += 5
  const city = normalizeText(expected?.city)
  const display = normalizeText(hit?.display_name || '')
  if (city && display.includes(city)) score += 3
  return score
}

export function pickGarageNominatimHit(hits, expected) {
  const list = (Array.isArray(hits) ? hits : []).filter((hit) => nominatimHitMatchesCountry(hit, expected))
  if (!list.length) return null
  return [...list].sort((a, b) => garageHitScore(b, expected) - garageHitScore(a, expected))[0]
}

export function isTownCentroidHit(hit) {
  const type = String(hit?.addresstype || hit?.type || '').toLowerCase()
  const klass = String(hit?.class || '').toLowerCase()
  if (BUSINESS_CLASSES.has(klass)) return false
  return TOWN_TYPES.has(type) || klass === 'place' || klass === 'boundary'
}

export function photonFeatureToHit(feature) {
  const props = feature?.properties || {}
  const coords = feature?.geometry?.coordinates
  const lon = Array.isArray(coords) ? Number(coords[0]) : Number.NaN
  const lat = Array.isArray(coords) ? Number(coords[1]) : Number.NaN
  const osmKey = String(props.osm_key || '').toLowerCase()
  const osmValue = String(props.osm_value || '').toLowerCase()
  const photonType = String(props.type || osmValue || '').toLowerCase()
  const name = props.name || ''
  const city = props.city || props.town || props.village || props.locality || ''
  const country = props.country || ''
  const countryCode = String(props.countrycode || '').toLowerCase()
  const display = [name, props.street, city, props.state, country].filter(Boolean).join(', ')
  return {
    display_name: display,
    name,
    class: osmKey,
    type: osmValue || photonType,
    addresstype: BUSINESS_CLASSES.has(osmKey) ? osmKey : photonType,
    lat: String(lat),
    lon: String(lon),
    osm_type: props.osm_type || '',
    osm_id: props.osm_id ?? null,
    importance: BUSINESS_CLASSES.has(osmKey) ? 0.6 : 0.4,
    address: {
      country,
      country_code: countryCode,
      city,
      shop: osmKey === 'shop' ? name : undefined,
      amenity: osmKey === 'amenity' ? name : undefined,
      craft: osmKey === 'craft' ? name : undefined,
      office: osmKey === 'office' ? name : undefined,
    },
  }
}

async function fetchJson(url, { retries = 4 } = {}) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(12000),
      })
      if (response.status === 429 || response.status === 629 || response.status >= 500) {
        lastError = new Error(`HTTP ${response.status} for ${url}`)
        await sleep(2000 * (attempt + 1))
        continue
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${url}`)
      }
      return await response.json()
    } catch (error) {
      lastError = error
      await sleep(1200 * (attempt + 1))
    }
  }
  throw lastError
}

async function nominatimSearch(query, countryCodes, limit = 8) {
  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.searchParams.set('q', query)
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('addressdetails', '1')
  url.searchParams.set('limit', String(limit))
  if (countryCodes.length) {
    url.searchParams.set('countrycodes', countryCodes.map((code) => String(code).toLowerCase()).join(','))
  }

  try {
    const hits = await fetchJson(url, { retries: 1 })
    await sleep(1100)
    return { source: 'nominatim', hits: Array.isArray(hits) ? hits : [] }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`Nominatim unavailable (${message}); falling back to Photon.\n`)
    await sleep(1100)
    return null
  }
}

async function photonSearch(query, countryCodes, limit = 8) {
  const url = new URL('https://photon.komoot.io/api/')
  url.searchParams.set('q', query)
  url.searchParams.set('limit', String(limit))
  url.searchParams.set('lang', 'en')
  for (const code of countryCodes) {
    url.searchParams.append('countrycode', String(code).toUpperCase())
  }
  const payload = await fetchJson(url, { retries: 4 })
  await sleep(1100)
  const features = Array.isArray(payload?.features) ? payload.features : []
  return {
    source: 'photon',
    hits: features.map(photonFeatureToHit).filter((hit) => Number.isFinite(Number(hit.lat)) && Number.isFinite(Number(hit.lon))),
  }
}

async function geocodeSearch(query, countryCodes, limit = 8) {
  const nominatim = await nominatimSearch(query, countryCodes, limit)
  if (nominatim) return nominatim
  return photonSearch(query, countryCodes, limit)
}

export async function searchGaragePlace({
  query,
  countryCodes = [],
  countryNames = [],
  cacheDir,
  refresh = false,
  limit = 8,
  businessName = '',
  city = '',
  preferCountryCode = '',
}) {
  const trimmed = String(query || '').trim()
  if (!trimmed) throw new Error('Garage geocode search needs a country-qualified query.')
  const path = cacheDir ? join(cacheDir, 'geocode-search.json') : ''
  const legacyPath = cacheDir ? join(cacheDir, 'nominatim-search.json') : ''
  const cache = path && (await fileExists(path))
    ? await readJson(path)
    : legacyPath && (await fileExists(legacyPath))
      ? await readJson(legacyPath)
      : {}
  const key = searchCacheKey(trimmed, countryCodes)
  if (!refresh && cache[key]) return cache[key]

  const { source, hits } = await geocodeSearch(trimmed, countryCodes, limit)
  const expected = { countryCodes, countryNames, businessName, city, preferCountryCode }
  const countryHits = hits.filter((hit) => nominatimHitMatchesCountry(hit, expected))
  if (!countryHits.length) {
    const miss = {
      ok: false,
      query: trimmed,
      source,
      reason: hits.length ? 'no hit matched the expected country' : `no ${source} hits`,
      countryMismatch: Boolean(hits.length),
      candidates: hits.slice(0, 5).map((hit) => ({
        displayName: hit.display_name || '',
        country: hit.address?.country || '',
        countryCode: String(hit.address?.country_code || '').toLowerCase(),
        lat: Number(hit.lat),
        lon: Number(hit.lon),
      })),
    }
    cache[key] = miss
    if (path) await writeJson(path, cache)
    return miss
  }

  const picked = pickGarageNominatimHit(countryHits, expected)
  const businessMatch = picked && garageHitMatchesBusiness(picked, businessName) && !isTownCentroidHit(picked)
  const place = {
    ok: true,
    query: trimmed,
    source,
    lat: Number(picked.lat),
    lon: Number(picked.lon),
    displayName: picked.display_name || '',
    country: picked.address?.country || '',
    countryCode: String(picked.address?.country_code || '').toLowerCase(),
    osmType: picked.osm_type || '',
    osmId: picked.osm_id ?? null,
    precision: businessMatch ? 'confirmed' : 'city-only',
    businessMatch: Boolean(businessMatch),
  }
  cache[key] = place
  if (path) await writeJson(path, cache)
  return place
}

export async function searchGarageTown({
  city,
  country,
  countryCodes = [],
  countryNames = [],
  cacheDir,
  refresh = false,
}) {
  return searchGaragePlace({
    query: `${city}, ${country}`,
    countryCodes,
    countryNames,
    cacheDir,
    refresh,
    businessName: '',
    city,
    preferCountryCode: countryCodes[0] || '',
  })
}
