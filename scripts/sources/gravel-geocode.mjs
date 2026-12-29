import { join } from 'node:path'
import { WIKI_UA, fileExists, readJson, sleep, writeJson } from './http.mjs'
import {
  isNominatimBlockError,
  nominatimHitMatchesCountry,
  pickNominatimHit,
  readNominatimSearchHits,
} from './nominatim.mjs'

let nominatimBlocked = false

function searchCacheKey(query, countryCodes) {
  const codes = [...countryCodes].map((code) => String(code).toLowerCase()).sort().join(',')
  return `${query.trim().toLowerCase()}|${codes}`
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
    addresstype: photonType,
    lat: String(lat),
    lon: String(lon),
    osm_type: props.osm_type || '',
    osm_id: props.osm_id ?? null,
    importance: 0.4,
    address: {
      country,
      country_code: countryCode,
      city,
      state: props.state || '',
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
      const contentType = String(response.headers.get('content-type') || '')
      const raw = await response.text()
      if (/html/i.test(contentType) || raw.trim().startsWith('<')) {
        throw new Error(`Nominatim search blocked with HTTP ${response.status}`)
      }
      return JSON.parse(raw)
    } catch (error) {
      lastError = error
      if (isNominatimBlockError(error) && attempt === retries) throw error
      await sleep(1200 * (attempt + 1))
    }
  }
  throw lastError
}

async function nominatimSearch(query, countryCodes, limit = 8) {
  if (nominatimBlocked) return null
  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.searchParams.set('q', query)
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('addressdetails', '1')
  url.searchParams.set('limit', String(limit))
  if (countryCodes.length) {
    url.searchParams.set('countrycodes', countryCodes.map((code) => String(code).toLowerCase()).join(','))
  }

  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(12000),
    })
    if (response.status === 429 || response.status === 629 || response.status >= 500) {
      throw new Error(`HTTP ${response.status} for ${url}`)
    }
    const hits = await readNominatimSearchHits(response)
    await sleep(1100)
    return { source: 'nominatim', hits }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (isNominatimBlockError(error) || /HTTP 429|HTTP 629|blocked/i.test(message)) {
      nominatimBlocked = true
    }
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
    hits: features
      .map(photonFeatureToHit)
      .filter((hit) => Number.isFinite(Number(hit.lat)) && Number.isFinite(Number(hit.lon))),
  }
}

async function geocodeSearch(query, countryCodes, limit = 8) {
  const nominatim = await nominatimSearch(query, countryCodes, limit)
  if (nominatim) return nominatim
  return photonSearch(query, countryCodes, limit)
}

async function readCache(cacheDir) {
  const path = cacheDir ? join(cacheDir, 'geocode-search.json') : ''
  const legacyPath = cacheDir ? join(cacheDir, 'nominatim-search.json') : ''
  if (path && (await fileExists(path))) return { path, cache: await readJson(path) }
  if (legacyPath && (await fileExists(legacyPath))) {
    const legacy = await readJson(legacyPath)
    const cache = Object.fromEntries(
      Object.entries(legacy).filter(([, value]) => value && value.ok === true),
    )
    return { path: path || legacyPath, cache }
  }
  return { path, cache: {} }
}

export async function searchGravelPlace({
  query,
  countryCodes = [],
  countryNames = [],
  cacheDir,
  refresh = false,
  limit = 8,
  region = '',
  preferCountryCode = '',
}) {
  const trimmed = String(query || '').trim()
  if (!trimmed) throw new Error('Gravel geocode search needs a country-qualified query.')
  const { path, cache } = await readCache(cacheDir)
  const key = searchCacheKey(trimmed, countryCodes)
  if (!refresh && cache[key]) return cache[key]

  const { source, hits } = await geocodeSearch(trimmed, countryCodes, limit)
  const expected = { countryCodes, countryNames, region, preferCountryCode }
  const requireCountry = Boolean(countryCodes.length || countryNames.length)
  const picked = requireCountry
    ? pickNominatimHit(hits, expected)
    : (Array.isArray(hits) && hits.length ? hits[0] : null)
  if (!picked) {
    const miss = {
      ok: false,
      query: trimmed,
      source,
      reason: hits.length ? 'no hit matched the expected country' : `no ${source} hits`,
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

  const place = {
    ok: true,
    query: trimmed,
    source,
    lat: Number(picked.lat),
    lon: Number(picked.lon),
    displayName: picked.display_name || '',
    name: picked.name || '',
    country: picked.address?.country || '',
    countryCode: String(picked.address?.country_code || '').toLowerCase(),
    osmType: picked.osm_type || '',
    osmId: picked.osm_id ?? null,
  }
  cache[key] = place
  if (path) await writeJson(path, cache)
  return place
}

export function resetGravelNominatimBlock() {
  nominatimBlocked = false
}

export { nominatimHitMatchesCountry }
