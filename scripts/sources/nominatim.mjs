import { join } from 'node:path'
import { WIKI_UA, fileExists, readJson, sleep, writeJson } from './http.mjs'

const REVERSE_ZOOM = '16'

function cacheKey(lat, lon) {
  return `${lat.toFixed(3)},${lon.toFixed(3)}:z${REVERSE_ZOOM}`
}

export function settlementName(address = {}) {
  return (
    address.city ||
    address.town ||
    address.village ||
    address.municipality ||
    address.hamlet ||
    address.suburb ||
    ''
  )
}

export function placeFromAddress(address = {}, displayName = '') {
  return {
    city: settlementName(address),
    county: address.county || address.state_district || '',
    region: address.state || address.region || '',
    country: address.country || '',
    countryCode: String(address.country_code || '').toLowerCase(),
    displayName,
  }
}

export async function reverseGeocode({ lat, lon, cacheDir, store = null, language = '' }) {
  const storeKey = 'michelin/nominatim.json'
  const path = cacheDir ? join(cacheDir, 'nominatim.json') : ''
  const cache = store
    ? (await store.getJson(storeKey)) || {}
    : path && (await fileExists(path))
      ? await readJson(path)
      : {}
  const key = language ? `${cacheKey(lat, lon)}:${language}` : cacheKey(lat, lon)
  if (cache[key]) return cache[key]

  const url = new URL('https://nominatim.openstreetmap.org/reverse')
  url.searchParams.set('lat', String(lat))
  url.searchParams.set('lon', String(lon))
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('zoom', REVERSE_ZOOM)
  url.searchParams.set('addressdetails', '1')
  if (language) url.searchParams.set('accept-language', language)

  const response = await fetch(url, { headers: { 'User-Agent': WIKI_UA } })
  if (!response.ok) {
    throw new Error(`Nominatim reverse lookup failed with HTTP ${response.status}`)
  }
  const body = await response.json()
  const place = placeFromAddress(body.address ?? {}, body.display_name || '')
  cache[key] = place
  try {
    if (store) await store.putJson(storeKey, cache)
    else if (path) await writeJson(path, cache)
  } catch {
    // Live reverse geocoding still returns the place when the private cache write fails.
  }
  await sleep(1100)
  return place
}

export function isNominatimBlockError(error) {
  const message = error instanceof Error ? error.message : String(error || '')
  return /HTTP 429|HTTP 629|non-JSON|blocked/i.test(message)
}

export async function readNominatimSearchHits(response) {
  const contentType = String(response?.headers?.get?.('content-type') || '')
  const raw = await response.text()
  const trimmed = raw.trim()
  if (
    response.status === 429 ||
    response.status === 629 ||
    /html/i.test(contentType) ||
    trimmed.startsWith('<')
  ) {
    throw new Error(`Nominatim search blocked with HTTP ${response.status}`)
  }
  try {
    const hits = JSON.parse(raw)
    if (!Array.isArray(hits)) {
      throw new Error('Nominatim search returned non-JSON')
    }
    return hits
  } catch (error) {
    if (isNominatimBlockError(error)) throw error
    throw new Error('Nominatim search returned non-JSON')
  }
}

function searchCacheKey(query, countryCodes) {
  const codes = [...countryCodes].map((code) => String(code).toLowerCase()).sort().join(',')
  return `${query.trim().toLowerCase()}|${codes}`
}

function normalizeCountryName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function nominatimHitMatchesCountry(hit, { countryCodes = [], countryNames = [] } = {}) {
  const address = hit?.address ?? {}
  const code = String(address.country_code || hit?.country_code || '').toLowerCase()
  const name = normalizeCountryName(address.country || '')
  const codes = countryCodes.map((item) => String(item).toLowerCase())
  const names = countryNames.map((item) => normalizeCountryName(item)).filter(Boolean)
  if (code && codes.includes(code)) return true
  if (name && names.includes(name)) return true
  return false
}

function hitScore(hit, expected) {
  const type = String(hit?.addresstype || hit?.type || '').toLowerCase()
  const klass = String(hit?.class || '').toLowerCase()
  let score = Number(hit?.importance || 0)
  if (['city', 'town', 'village', 'hamlet', 'municipality', 'isolated_dwelling'].includes(type)) score += 6
  if (['administrative', 'county', 'state'].includes(type)) score += 2
  if (['peak', 'saddle', 'mountain_pass'].includes(type) || klass === 'natural') score += 3
  if (klass === 'highway' || type === 'road' || type === 'residential') score -= 4
  if (klass === 'amenity' || klass === 'tourism' || type === 'hotel') score -= 3
  const prefer = String(expected?.preferCountryCode || '').toLowerCase()
  const code = String(hit?.address?.country_code || '').toLowerCase()
  if (prefer && code === prefer) score += 5
  const region = String(expected?.region || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  const display = String(hit?.display_name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  for (const token of region.split(/[^a-z0-9]+/).filter((part) => part.length > 3)) {
    if (display.includes(token)) score += 2
  }
  return score
}

export function pickNominatimHit(hits, expected) {
  const list = (Array.isArray(hits) ? hits : []).filter((hit) => nominatimHitMatchesCountry(hit, expected))
  if (!list.length) return null
  return [...list].sort((a, b) => hitScore(b, expected) - hitScore(a, expected))[0]
}

export async function searchPlace({
  query,
  countryCodes = [],
  countryNames = [],
  cacheDir,
  store = null,
  refresh = false,
  limit = 8,
  region = '',
  preferCountryCode = '',
  waitOnRateLimit = false,
}) {
  const trimmed = String(query || '').trim()
  if (!trimmed) {
    throw new Error('Nominatim search needs a country-qualified query.')
  }
  const storeKey = 'roads/nominatim-search.json'
  const path = cacheDir ? join(cacheDir, 'nominatim-search.json') : ''
  const cache = store
    ? (await store.getJson(storeKey)) || {}
    : path && (await fileExists(path))
      ? await readJson(path)
      : {}
  const key = searchCacheKey(trimmed, countryCodes)
  if (!refresh && cache[key]) return cache[key]

  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.searchParams.set('q', trimmed)
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('addressdetails', '1')
  url.searchParams.set('limit', String(limit))
  if (countryCodes.length) {
    url.searchParams.set('countrycodes', countryCodes.map((code) => String(code).toLowerCase()).join(','))
  }

  let response
  let lastError
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      response = await fetch(url, { headers: { 'User-Agent': WIKI_UA } })
      if (response.status === 429 || response.status === 629) {
        lastError = new Error(`HTTP ${response.status} for ${url}`)
        if (!waitOnRateLimit) throw lastError
        const waitMs = 60000 * (attempt + 1)
        console.warn(`Nominatim HTTP ${response.status}; waiting ${waitMs / 1000}s before retry.`)
        await sleep(waitMs)
        response = null
        continue
      }
      if (response.status >= 500) {
        lastError = new Error(`HTTP ${response.status} for ${url}`)
        await sleep(1500 * (attempt + 1))
        response = null
        continue
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${url}`)
      }
      break
    } catch (error) {
      lastError = error
      if (isNominatimBlockError(error)) throw error
      response = null
      await sleep(1500 * (attempt + 1))
    }
  }
  if (!response || !response.ok) {
    throw lastError || new Error('Nominatim search failed')
  }
  let hits
  try {
    hits = await readNominatimSearchHits(response)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error || '')
    if (/blocked|HTTP 429|HTTP 629/i.test(message)) throw error
    hits = []
  }
  await sleep(1100)
  const picked = pickNominatimHit(hits, { countryCodes, countryNames, region, preferCountryCode })
  if (!picked) {
    const miss = {
      ok: false,
      query: trimmed,
      reason: Array.isArray(hits) && hits.length
        ? 'no hit matched the expected country'
        : 'no Nominatim hits',
      candidates: (Array.isArray(hits) ? hits : []).slice(0, 5).map((hit) => ({
        displayName: hit.display_name || '',
        country: hit.address?.country || '',
        countryCode: String(hit.address?.country_code || '').toLowerCase(),
        lat: Number(hit.lat),
        lon: Number(hit.lon),
      })),
    }
    cache[key] = miss
    if (store) await store.putJson(storeKey, cache)
    else if (path) await writeJson(path, cache)
    return miss
  }

  const place = {
    ok: true,
    query: trimmed,
    lat: Number(picked.lat),
    lon: Number(picked.lon),
    displayName: picked.display_name || '',
    country: picked.address?.country || '',
    countryCode: String(picked.address?.country_code || '').toLowerCase(),
    osmType: picked.osm_type || '',
    osmId: picked.osm_id ?? null,
  }
  cache[key] = place
  if (store) await store.putJson(storeKey, cache)
  else if (path) await writeJson(path, cache)
  return place
}
