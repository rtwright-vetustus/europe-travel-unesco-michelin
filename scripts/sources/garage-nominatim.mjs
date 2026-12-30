import { join } from 'node:path'
import { WIKI_UA, fileExists, readJson, sleep, writeJson } from './http.mjs'
import { nominatimHitMatchesCountry } from './nominatim.mjs'

const BUSINESS_CLASSES = new Set(['amenity', 'shop', 'craft', 'office'])
const TOWN_TYPES = new Set(['city', 'town', 'village', 'hamlet', 'municipality', 'isolated_dwelling', 'suburb'])
const GENERIC_BUSINESS_TOKENS = new Set([
  'porsche', 'centre', 'center', 'zentrum', 'centro', 'the', 'and', 'classic',
])
const CITY_ALIASES = {
  lisboa: ['lisbon'],
  lisbon: ['lisboa'],
  munchen: ['munich'],
  munich: ['munchen'],
  koln: ['cologne'],
  cologne: ['koln'],
  geneve: ['geneva'],
  geneva: ['geneve'],
  milan: ['milano'],
  milano: ['milan'],
}
const CITY_NATIVE_ALIASES = {
  yokohama: ['横浜', '横浜市'],
  tokyo: ['東京', '東京都'],
  dubai: ['دبي'],
  koshigaya: ['越谷', '越谷市'],
}
const DEALER_CENTRE_TOKENS = ['centre', 'center', 'zentrum', 'centro']
const DEALER_NAME_TOKENS = [...DEALER_CENTRE_TOKENS, 'studio', 'experience']
const IGNORABLE_POI_TOKENS = new Set([
  'gmbh', 'ltd', 'limited', 'inc', 'llc', 'ag', 'sa', 'co', 'kg', 'ug', 'plc',
  'bv', 'nv', 'ohg', 'gbr', 'ek', 'corp', 'corporation', 'company',
  'engineering', 'racing', 'specialist', 'specialists',
  'workshop', 'motorsport', 'motorsports', 'pre', 'owned',
  'werk', 'works', 'factory', 'plant',
  'show', 'room', 'showroom', 'sales', 'used', 'cars', 'car', 'auto', 'autos',
  'automobile', 'automobiles', 'garage', 'tuning', 'parts',
])
const CITY_MATCH_KM = 25

function normalizeText(value) {
  return String(value || '')
    .replace(/ß/g, 'ss')
    .replace(/ẞ/g, 'ss')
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
    .filter((token) => token.length >= 2 && !GENERIC_BUSINESS_TOKENS.has(token))
}

function poiNameText(hit) {
  const parts = [
    hit?.name,
    hit?.address?.shop,
    hit?.address?.amenity,
    hit?.address?.craft,
    hit?.address?.office,
  ].filter(Boolean)
  return normalizeText([...new Set(parts)].join(' '))
}

function cityTokenSet(city) {
  const expected = normalizeText(city)
  const tokens = new Set(expected.split(' ').filter(Boolean))
  for (const alias of CITY_ALIASES[expected] || []) {
    tokens.add(alias)
    for (const part of alias.split(' ')) {
      if (part) tokens.add(part)
    }
  }
  return tokens
}

function poiHasToken(poi, token) {
  return ` ${poi} `.includes(` ${token} `)
}

function hitMatchText(hit, poi) {
  return normalizeText([
    poi,
    hit?.name,
    hit?.display_name,
    hit?.address?.shop,
    hit?.address?.amenity,
    hit?.address?.craft,
    hit?.address?.office,
    hit?.address?.road,
    hit?.address?.street,
    hit?.address?.suburb,
    hit?.address?.city_district,
    hit?.address?.quarter,
    hit?.address?.neighbourhood,
    hit?.address?.city,
    hit?.address?.town,
    hit?.address?.village,
  ].filter(Boolean).join(' '))
}

function experienceCentreMayUseCircuitPlace(hit, poi, distinctive) {
  if (!poiHasToken(poi, 'experience')) return false
  if (!DEALER_CENTRE_TOKENS.some((token) => poiHasToken(poi, token))) return false
  const missing = distinctive.filter((token) => !poiHasToken(poi, token))
  if (missing.length !== 1 || missing[0] !== 'silverstone') return false
  return hitMatchText(hit, poi).includes('silverstone circuit')
}

function distinctiveTokensMatch(hit, poi, distinctive) {
  if (distinctive.every((token) => poiHasToken(poi, token))) return true
  return experienceCentreMayUseCircuitPlace(hit, poi, distinctive)
}

export function garageHitMatchesHouseNumber(hit, housenumber) {
  const expected = normalizeText(housenumber)
  if (!expected) return true
  const house = normalizeText(hit?.address?.house_number)
  if (house && poiHasToken(house, expected)) return true
  const hay = normalizeText([
    hit?.display_name,
    hit?.name,
    hit?.address?.house_number,
    hit?.address?.road,
  ].filter(Boolean).join(' '))
  return poiHasToken(hay, expected)
}

function cityPlaceFields(hit) {
  return [
    hit?.address?.city,
    hit?.address?.town,
    hit?.address?.village,
    hit?.address?.municipality,
  ].filter(Boolean)
}

function cityNameMatchesValue(value, expected) {
  const raw = String(value || '')
  if ((CITY_NATIVE_ALIASES[expected] || []).some((alias) => raw.includes(alias))) return true
  const hay = normalizeText(value)
  if (!hay) return false
  const aliases = [expected, ...(CITY_ALIASES[expected] || [])]
  return aliases.some((alias) => hay === alias || ` ${hay} `.includes(` ${alias} `))
}

function cityPartMatchesCity(value, expected) {
  const raw = String(value || '').trim()
  if (!raw) return false
  if ((CITY_NATIVE_ALIASES[expected] || []).some((alias) => raw === alias)) return true
  const hay = normalizeText(value)
  if (!hay) return false
  const aliases = [expected, ...(CITY_ALIASES[expected] || [])]
  return aliases.some((alias) => hay === alias)
}

function displayNameRawParts(hit) {
  return String(hit?.display_name || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
}

export function garageHitMatchesCity(hit, city) {
  const expected = normalizeText(city)
  if (!expected) return true
  const placeFields = cityPlaceFields(hit)
  if (placeFields.length && [...placeFields, hit?.address?.suburb].some((value) => cityNameMatchesValue(value, expected))) {
    return true
  }
  return [...displayNameRawParts(hit), hit?.name, hit?.address?.suburb]
    .some((value) => cityPartMatchesCity(value, expected))
}

function hitRegionValues(hit) {
  return [
    hit?.address?.state,
    hit?.address?.county,
    hit?.address?.region,
    hit?.address?.province,
    hit?.address?.state_district,
  ].map((value) => normalizeText(value)).filter(Boolean)
}

function regionMatchesExpected(region, expected) {
  return region === expected || poiHasToken(region, expected)
}

function displayNameParts(hit) {
  return String(hit?.display_name || '')
    .split(',')
    .map((part) => normalizeText(part))
    .filter(Boolean)
}

export function garageHitMatchesState(hit, state) {
  const expected = normalizeText(state)
  if (!expected) return true
  const regions = hitRegionValues(hit)
  if (!regions.length) return true
  if (regions.some((region) => regionMatchesExpected(region, expected))) return true
  return displayNameParts(hit).some((part) => regionMatchesExpected(part, expected))
}

function haversineKm(a, b) {
  const toRad = (value) => (value * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

export function garageHitNearPoint(hit, point, maxKm = CITY_MATCH_KM) {
  const lat = Number(hit?.lat)
  const lon = Number(hit?.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false
  if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lon)) return false
  return haversineKm({ lat, lon }, point) <= maxKm
}

function listingHasDealerCentre(expectedTokens) {
  return DEALER_CENTRE_TOKENS.some((token) => expectedTokens.has(token))
}

function leftoverNameTokens(tokens, businessName, city) {
  const expectedTokens = new Set(normalizeText(businessName).split(' ').filter(Boolean))
  const cityTokens = cityTokenSet(city)
  const centreSynonym = listingHasDealerCentre(expectedTokens)
  return tokens.filter((token) => (
    token
    && token.length >= 2
    && !expectedTokens.has(token)
    && !(centreSynonym && DEALER_CENTRE_TOKENS.includes(token))
    && !cityTokens.has(token)
    && !(GENERIC_BUSINESS_TOKENS.has(token) && !DEALER_NAME_TOKENS.includes(token))
    && !IGNORABLE_POI_TOKENS.has(token)
  ))
}

function extraBranchTokens(poi, businessName, city) {
  const expected = normalizeText(businessName)
  const index = poi.indexOf(expected)
  if (index >= 0) {
    const after = poi.slice(index + expected.length).trim()
    return after ? leftoverNameTokens(after.split(' '), businessName, city) : []
  }
  return leftoverNameTokens(poi.split(' '), businessName, city)
}

function firstTokenIndex(text, tokens) {
  const parts = normalizeText(text).split(' ')
  return parts.findIndex((token) => tokens.includes(token))
}

function listingPlaceTokens(businessName) {
  return normalizeText(businessName)
    .split(' ')
    .filter((token) => (
      token.length >= 2
      && token !== 'porsche'
      && !GENERIC_BUSINESS_TOKENS.has(token)
      && !DEALER_NAME_TOKENS.includes(token)
    ))
}

function dealerNameOrderMatches(poi, expected) {
  const poiPorsche = firstTokenIndex(poi, ['porsche'])
  const expectedPorsche = firstTokenIndex(expected, ['porsche'])
  const poiDealer = firstTokenIndex(poi, DEALER_NAME_TOKENS)
  const expectedDealer = firstTokenIndex(expected, DEALER_NAME_TOKENS)
  if (poiPorsche < 0 || expectedPorsche < 0 || poiDealer < 0 || expectedDealer < 0) return true
  if ((poiPorsche < poiDealer) === (expectedPorsche < expectedDealer)) return true
  const placeTokens = listingPlaceTokens(expected)
  return placeTokens.length > 0 && placeTokens.every((token) => poiHasToken(poi, token))
}

function listingDealerWordsMatch(poi, expected) {
  const listingDealerTokens = DEALER_NAME_TOKENS.filter((token) => poiHasToken(expected, token))
  if (!listingDealerTokens.length) return false
  if (listingDealerTokens.includes('studio') && !poiHasToken(poi, 'studio')) return false
  if (listingDealerTokens.includes('experience') && !poiHasToken(poi, 'experience')) return false
  if (listingDealerTokens.some((token) => DEALER_CENTRE_TOKENS.includes(token))) {
    return DEALER_CENTRE_TOKENS.some((token) => poiHasToken(poi, token))
  }
  return listingDealerTokens.some((token) => poiHasToken(poi, token))
}

function isGenericDealerWordHit(hit, businessName, city = '') {
  const expected = normalizeText(businessName)
  const poi = poiNameText(hit)
  if (!expected || !poi || !poiHasToken(poi, 'porsche')) return false
  if (!DEALER_NAME_TOKENS.some((token) => poiHasToken(poi, token))) return false
  const cityTokens = cityTokenSet(city)
  if ([...cityTokens].some((token) => token.length >= 2 && poiHasToken(poi, token))) return false
  const listingTokens = new Set(expected.split(' ').filter(Boolean))
  return poi.split(' ').every((token) => (
    token.length < 2
    || listingTokens.has(token)
    || cityTokens.has(token)
    || GENERIC_BUSINESS_TOKENS.has(token)
    || DEALER_NAME_TOKENS.includes(token)
    || IGNORABLE_POI_TOKENS.has(token)
  ))
}

export function garageHitMatchesListingPlace(hit, expected = {}) {
  const street = normalizeText(expected.street)
  const district = normalizeText(expected.district)
  if (!street && !district) return true
  const hay = normalizeText([
    hit?.display_name,
    hit?.name,
    hit?.address?.road,
    hit?.address?.street,
    hit?.address?.suburb,
    hit?.address?.city_district,
    hit?.address?.quarter,
    hit?.address?.neighbourhood,
    hit?.address?.borough,
  ].filter(Boolean).join(' '))
  if (street && hay.includes(street)) return true
  if (district && hay.includes(district)) return true
  return false
}

export function garageHitMatchesBusiness(hit, businessName, city = '') {
  const expected = normalizeText(businessName)
  if (!expected) return false
  const poi = poiNameText(hit)
  if (!poi) return false
  if (extraBranchTokens(poi, businessName, city).length) return false
  if (!dealerNameOrderMatches(poi, expected)) return false
  if (poi.includes(expected)) return true
  if (expected.includes('porsche') && !poi.includes('porsche')) return false

  const cityTokens = cityTokenSet(city)
  const distinctive = businessTokens(businessName).filter((token) => (
    token !== 'porsche' && !cityTokens.has(token)
  ))
  if (distinctive.length && distinctiveTokensMatch(hit, poi, distinctive)) {
    return true
  }

  const listingDealerTokens = DEALER_NAME_TOKENS.filter((token) => poiHasToken(expected, token))
  if (!distinctive.length && !listingDealerTokens.length) {
    const listingTokens = expected.split(' ').filter((token) => token.length >= 2)
    return listingTokens.every((token) => poiHasToken(poi, token))
  }

  const dealerLike = DEALER_NAME_TOKENS.some((token) => poiHasToken(poi, token))
  if (!poiHasToken(poi, 'porsche') || !dealerLike) return false
  if (!distinctive.length) {
    return listingDealerWordsMatch(poi, expected)
  }
  return distinctiveTokensMatch(hit, poi, distinctive)
}

export function garageHitMatchesBarePorscheDealer(hit, businessName) {
  const expected = normalizeText(businessName)
  if (!expected.includes('porsche')) return false
  if (poiNameText(hit) !== 'porsche') return false
  return DEALER_NAME_TOKENS.some((token) => poiHasToken(expected, token))
}

function garageHitScore(hit, expected) {
  const type = String(hit?.addresstype || hit?.type || '').toLowerCase()
  const klass = String(hit?.class || '').toLowerCase()
  let score = Number(hit?.importance || 0)
  if (garageHitMatchesBusiness(hit, expected?.businessName, expected?.city)) score += 12
  if (BUSINESS_CLASSES.has(klass) || BUSINESS_CLASSES.has(type)) score += 8
  if (TOWN_TYPES.has(type)) score += 1
  if (['administrative', 'county', 'state'].includes(type)) score -= 1
  if (klass === 'highway' || type === 'road' || type === 'residential') score -= 3
  const prefer = String(expected?.preferCountryCode || '').toLowerCase()
  const code = String(hit?.address?.country_code || '').toLowerCase()
  if (prefer && code === prefer) score += 5
  if (expected?.city && garageHitMatchesCity(hit, expected.city)) score += 8
  else if (expected?.city) score -= 6
  if (expected?.street || expected?.district) {
    if (garageHitMatchesListingPlace(hit, expected)) score += 10
    else score -= 8
  }
  return score
}

export function pickGarageNominatimHit(hits, expected) {
  const list = (Array.isArray(hits) ? hits : []).filter((hit) => nominatimHitMatchesCountry(hit, expected))
  if (!list.length) return null
  if (expected?.businessName) {
    const businessHits = list.filter((hit) => (
      (
        garageHitMatchesBusiness(hit, expected.businessName, expected.city)
        || (
          (expected.street || expected.district)
          && garageHitMatchesBarePorscheDealer(hit, expected.businessName)
        )
      )
      && !isTownCentroidHit(hit)
      && (!expected?.city || garageHitMatchesCity(hit, expected.city))
      && garageHitMatchesState(hit, expected?.state)
    ))
    const listingRequired = Boolean(expected.street || expected.district)
    const listingHits = listingRequired
      ? businessHits.filter((hit) => garageHitMatchesListingPlace(hit, expected))
      : businessHits
    const confirmableHits = listingRequired
      ? listingHits.filter((hit) => (
        !isGenericDealerWordHit(hit, expected.businessName, expected.city)
        || garageHitMatchesListingPlace(hit, expected)
      ))
      : listingHits
    if (confirmableHits.length) {
      return [...confirmableHits].sort((a, b) => garageHitScore(b, expected) - garageHitScore(a, expected))[0]
    }
    const townHits = list.filter((hit) => (
      isTownCentroidHit(hit)
      && (!expected?.city || garageHitMatchesCity(hit, expected.city))
      && garageHitMatchesState(hit, expected?.state)
    ))
    if (townHits.length) {
      return [...townHits].sort((a, b) => garageHitScore(b, expected) - garageHitScore(a, expected))[0]
    }
    return null
  }
  const townHits = list.filter((hit) => (
    isTownCentroidHit(hit)
    && (!expected?.city || garageHitMatchesCity(hit, expected.city))
    && garageHitMatchesState(hit, expected?.state)
  ))
  if (townHits.length) {
    return [...townHits].sort((a, b) => garageHitScore(b, expected) - garageHitScore(a, expected))[0]
  }
  return null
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
      state: props.state || '',
      county: props.county || '',
      street: props.street || '',
      road: props.street || '',
      house_number: props.housenumber || props.house_number || '',
      suburb: props.district || props.locality || '',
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
  url.searchParams.set('accept-language', 'en')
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

function candidateSummary(hits) {
  return hits.slice(0, 5).map((hit) => ({
    displayName: hit.display_name || '',
    country: hit.address?.country || '',
    countryCode: String(hit.address?.country_code || '').toLowerCase(),
    lat: Number(hit.lat),
    lon: Number(hit.lon),
  }))
}

function placeFromHits(hits, source, expected, query) {
  const countryHits = hits.filter((hit) => nominatimHitMatchesCountry(hit, expected))
  if (!countryHits.length) {
    return {
      ok: false,
      query,
      source,
      reason: hits.length ? 'no hit matched the expected country' : `no ${source} hits`,
      countryMismatch: Boolean(hits.length),
      candidates: candidateSummary(hits),
    }
  }

  const picked = pickGarageNominatimHit(countryHits, expected)
  if (!picked) {
    return {
      ok: false,
      query,
      source,
      reason: 'no business or town hit matched',
      countryMismatch: false,
      candidates: candidateSummary(countryHits),
    }
  }
  const cityMatch = garageHitMatchesCity(picked, expected.city) && garageHitMatchesState(picked, expected.state)
  const listingMatch = garageHitMatchesListingPlace(picked, expected)
  const businessMatch = Boolean(
    expected.businessName
    && (
      (
        garageHitMatchesBusiness(picked, expected.businessName, expected.city)
        && (
          !(expected.street || expected.district)
          || !isGenericDealerWordHit(picked, expected.businessName, expected.city)
          || listingMatch
        )
      )
      || (
        (expected.street || expected.district)
        && listingMatch
        && garageHitMatchesBarePorscheDealer(picked, expected.businessName)
      )
    )
    && !isTownCentroidHit(picked),
  )
  return {
    ok: true,
    query,
    source,
    lat: Number(picked.lat),
    lon: Number(picked.lon),
    displayName: picked.display_name || '',
    country: picked.address?.country || '',
    countryCode: String(picked.address?.country_code || '').toLowerCase(),
    osmType: picked.osm_type || '',
    osmId: picked.osm_id ?? null,
    precision: businessMatch && cityMatch && listingMatch ? 'confirmed' : 'city-only',
    businessMatch: Boolean(businessMatch),
    cityMatch: Boolean(cityMatch),
    listingMatch: Boolean(listingMatch),
  }
}

function isConfirmedPlace(place) {
  return Boolean(place?.ok && place.precision === 'confirmed')
}

export function preferGarageGeocodePlace(nominatimPlace, photonPlace) {
  if (isConfirmedPlace(photonPlace)) return photonPlace
  if (nominatimPlace?.ok && nominatimPlace.businessMatch) return nominatimPlace
  if (photonPlace?.ok) return photonPlace
  if (nominatimPlace?.ok) return nominatimPlace
  return photonPlace || nominatimPlace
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
  state = '',
  street = '',
  district = '',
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

  const expected = { countryCodes, countryNames, businessName, city, state, street, district, preferCountryCode }
  const nominatim = await nominatimSearch(trimmed, countryCodes, limit)
  const nominatimPlace = nominatim ? placeFromHits(nominatim.hits, nominatim.source, expected, trimmed) : null
  const nominatimReady = businessName
    ? isConfirmedPlace(nominatimPlace)
    : Boolean(nominatimPlace?.ok)
  if (nominatimReady) {
    cache[key] = nominatimPlace
    if (path) await writeJson(path, cache)
    return nominatimPlace
  }

  if (nominatim) {
    process.stderr.write(`Nominatim had no confirmed garage hit for ${trimmed}; falling back to Photon.\n`)
  }
  let photonPlace = null
  try {
    const photon = await photonSearch(trimmed, countryCodes, limit)
    photonPlace = placeFromHits(photon.hits, photon.source, expected, trimmed)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`Photon unavailable (${message}); keeping the Nominatim result for ${trimmed}.\n`)
    if (nominatimPlace) {
      cache[key] = nominatimPlace
      if (path) await writeJson(path, cache)
      return nominatimPlace
    }
    const miss = {
      ok: false,
      query: trimmed,
      source: 'photon',
      reason: message,
      countryMismatch: false,
    }
    cache[key] = miss
    if (path) await writeJson(path, cache)
    return miss
  }
  const place = preferGarageGeocodePlace(nominatimPlace, photonPlace)
  cache[key] = place
  if (path) await writeJson(path, cache)
  return place
}

export async function searchGarageTown({
  city,
  state = '',
  country,
  countryCodes = [],
  countryNames = [],
  cacheDir,
  refresh = false,
}) {
  const place = state ? `${city}, ${state}` : city
  return searchGaragePlace({
    query: `${place}, ${country}`,
    countryCodes,
    countryNames,
    cacheDir,
    refresh,
    businessName: '',
    city,
    state,
    preferCountryCode: countryCodes[0] || '',
  })
}

function garageStreetAddressMatchesPlace(hit, expected) {
  if (!garageHitMatchesState(hit, expected?.state)) return false
  if (garageHitMatchesCity(hit, expected.city)) return true
  if (!expected?.district) return false
  return garageHitMatchesCity(hit, expected.district) || garageHitMatchesListingPlace(hit, { district: expected.district })
}

function pickGarageStreetAddressHit(hits, expected, housenumber) {
  return hits.find((hit) => {
    if (!nominatimHitMatchesCountry(hit, expected)) return false
    if (!garageStreetAddressMatchesPlace(hit, expected)) return false
    if (!garageHitMatchesListingPlace(hit, expected)) return false
    if (!housenumber) return true
    return garageHitMatchesHouseNumber(hit, housenumber)
  }) || null
}

function streetAddressResult(match, query, source) {
  if (!match) {
    return { ok: false, streetAddress: true, query, source, reason: 'no street address hit' }
  }
  return {
    ok: true,
    streetAddress: true,
    query,
    source,
    lat: Number(match.lat),
    lon: Number(match.lon),
    displayName: match.display_name || '',
    house_number: match.address?.house_number || '',
  }
}

export async function searchGarageStreetAddress({
  street,
  housenumber = '',
  city,
  district = '',
  state = '',
  country,
  countryCodes = [],
  countryNames = [],
  cacheDir,
  refresh = false,
  lookups = {},
}) {
  const place = state ? `${city}, ${state}` : city
  const query = [`${street} ${housenumber}`.trim(), place, country].filter(Boolean).join(', ')
  const path = cacheDir ? join(cacheDir, 'geocode-search.json') : ''
  const cache = path && (await fileExists(path)) ? await readJson(path) : {}
  const key = searchCacheKey(query, countryCodes)
  if (!refresh && cache[key]?.ok && cache[key]?.streetAddress) return cache[key]

  const searchNominatim = lookups.nominatimSearch || nominatimSearch
  const searchPhoton = lookups.photonSearch || photonSearch
  const expected = { countryCodes, countryNames, city, state, street, district }
  const nominatim = await searchNominatim(query, countryCodes, 5)
  const nominatimMatch = pickGarageStreetAddressHit(nominatim?.hits || [], expected, housenumber)
  if (nominatimMatch) {
    const result = streetAddressResult(nominatimMatch, query, 'nominatim')
    cache[key] = result
    if (path) await writeJson(path, cache)
    return result
  }

  try {
    const photon = await searchPhoton(query, countryCodes, 5)
    const photonMatch = pickGarageStreetAddressHit(photon?.hits || [], expected, housenumber)
    const result = streetAddressResult(photonMatch, query, photonMatch ? 'photon' : (nominatim ? 'nominatim' : 'photon'))
    cache[key] = result
    if (path) await writeJson(path, cache)
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`Photon unavailable (${message}); keeping the Nominatim street result for ${query}.\n`)
    const result = streetAddressResult(null, query, 'nominatim')
    cache[key] = result
    if (path) await writeJson(path, cache)
    return result
  }
}
