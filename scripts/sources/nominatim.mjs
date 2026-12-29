import { join } from 'node:path'
import { WIKI_UA, fileExists, readJson, sleep, writeJson } from './http.mjs'

function cacheKey(lat, lon) {
  return `${lat.toFixed(3)},${lon.toFixed(3)}`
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
  url.searchParams.set('zoom', '10')
  url.searchParams.set('addressdetails', '1')
  if (language) url.searchParams.set('accept-language', language)

  const response = await fetch(url, { headers: { 'User-Agent': WIKI_UA } })
  if (!response.ok) {
    throw new Error(`Nominatim reverse lookup failed with HTTP ${response.status}`)
  }
  const body = await response.json()
  const address = body.address ?? {}
  const place = {
    city:
      address.city ||
      address.town ||
      address.village ||
      address.municipality ||
      address.county ||
      '',
    country: address.country || '',
    countryCode: String(address.country_code || '').toLowerCase(),
    displayName: body.display_name || '',
  }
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
