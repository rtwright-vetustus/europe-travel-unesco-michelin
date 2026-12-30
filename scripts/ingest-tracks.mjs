import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { nominatimHitMatchesCountry } from './sources/nominatim.mjs'
import { WIKI_UA, fetchWithRetry, fileExists, readJson, sleep, writeJson } from './sources/http.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const seedPath = join(root, 'scripts', 'tracks-seed.json')
const cacheDir = join(root, 'data', 'raw', 'tracks')
const publicDir = join(root, 'public', 'data')
const refresh = process.argv.includes('--refresh')

const TOWN_TYPES = new Set([
  'city',
  'town',
  'village',
  'hamlet',
  'municipality',
  'administrative',
  'suburb',
  'county',
  'state',
  'country',
  'postcode',
])

const MOTORSPORT_RE =
  /\b(circuit|raceway|racetrack|race track|motorsport|motor sport|autodrome|speedway|grand prix|gp-strecke|rennstre)/i

const WIKIDATA_IDS = {
  'nurburgring-gp': 'Q152207',
  ctmp: 'Q171570',
  tsukuba: 'Q2097263',
  'hampton-downs': 'Q2487357',
  'mondello-park': 'Q1888287',
  killarney: 'Q173766',
}

const EXTRA_QUERIES = {
  silverstone: ['Silverstone Circuit'],
  'anglesey-circuit': ['Anglesey Circuit', 'Trac Môn'],
  'mondello-park': ['Mondello Park'],
  'nurburgring-gp': ['Nürburgring GP-Strecke', 'Nürburgring Grand Prix circuit'],
  'road-atlanta': ['Road Atlanta', 'Michelin Raceway Road Atlanta'],
  'watkins-glen': ['Watkins Glen International'],
  ctmp: ['Canadian Tire Motorsport Park', 'Mosport International Raceway'],
  tsukuba: ['Tsukuba Circuit'],
  'mount-panorama': ['Mount Panorama Circuit', 'Mount Panorama'],
  'hampton-downs': ['Hampton Downs Motorsport Park'],
  killarney: ['Killarney International Raceway', 'Killarney Raceway Cape Town'],
}

function unique(values) {
  return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))]
}

function looksLikeMotorsport(text) {
  return MOTORSPORT_RE.test(String(text || ''))
}

async function wikidataJson(url) {
  const response = await fetchWithRetry(url, { headers: { 'User-Agent': WIKI_UA } }, 4, { retry403: true })
  const body = await response.json()
  await sleep(1100)
  return body
}

async function wikidataEntityCoordinate(id, query) {
  const entityUrl = new URL('https://www.wikidata.org/w/api.php')
  entityUrl.searchParams.set('action', 'wbgetentities')
  entityUrl.searchParams.set('ids', id)
  entityUrl.searchParams.set('props', 'claims|labels|descriptions')
  entityUrl.searchParams.set('languages', 'en')
  entityUrl.searchParams.set('format', 'json')
  const entityBody = await wikidataJson(entityUrl)
  const entity = entityBody.entities?.[id]
  const claim = entity?.claims?.P625?.[0]?.mainsnak?.datavalue?.value
  if (!claim || !Number.isFinite(claim.latitude) || !Number.isFinite(claim.longitude)) return null
  return {
    ok: true,
    lat: claim.latitude,
    lon: claim.longitude,
    source: 'wikidata',
    wikidataId: id,
    label: entity?.labels?.en?.value || query,
  }
}

async function wikidataCoordinate(track) {
  if (WIKIDATA_IDS[track.id]) {
    const known = await wikidataEntityCoordinate(WIKIDATA_IDS[track.id], track.name)
    if (known) return known
  }
  const queries = unique([
    ...(EXTRA_QUERIES[track.id] || []),
    track.wikidataQuery,
    track.name,
    `${track.name} circuit`,
  ])
  for (const query of queries) {
    const searchUrl = new URL('https://www.wikidata.org/w/api.php')
    searchUrl.searchParams.set('action', 'wbsearchentities')
    searchUrl.searchParams.set('search', query)
    searchUrl.searchParams.set('language', 'en')
    searchUrl.searchParams.set('type', 'item')
    searchUrl.searchParams.set('limit', '8')
    searchUrl.searchParams.set('format', 'json')
    const searchBody = await wikidataJson(searchUrl)
    const hits = Array.isArray(searchBody.search) ? searchBody.search : []
    const ranked = [...hits].sort((a, b) => {
      const aScore = looksLikeMotorsport(`${a.label} ${a.description}`) ? 1 : 0
      const bScore = looksLikeMotorsport(`${b.label} ${b.description}`) ? 1 : 0
      return bScore - aScore
    })
    for (const hit of ranked) {
      const description = `${hit.label || ''} ${hit.description || ''}`
      if (hits.length > 1 && !looksLikeMotorsport(description) && looksLikeMotorsport(query) === false) {
        continue
      }
      if (!looksLikeMotorsport(description) && /locality|village|town|city|weather station|school|college/i.test(description)) {
        continue
      }
      const entityUrl = new URL('https://www.wikidata.org/w/api.php')
      entityUrl.searchParams.set('action', 'wbgetentities')
      entityUrl.searchParams.set('ids', hit.id)
      entityUrl.searchParams.set('props', 'claims|labels|descriptions')
      entityUrl.searchParams.set('languages', 'en')
      entityUrl.searchParams.set('format', 'json')
      const entityBody = await wikidataJson(entityUrl)
      const entity = entityBody.entities?.[hit.id]
      const entityDescription = entity?.descriptions?.en?.value || hit.description || ''
      const entityLabel = entity?.labels?.en?.value || hit.label || query
      if (!looksLikeMotorsport(`${entityLabel} ${entityDescription}`) && !looksLikeMotorsport(query)) {
        continue
      }
      const claim = entity?.claims?.P625?.[0]?.mainsnak?.datavalue?.value
      if (!claim || !Number.isFinite(claim.latitude) || !Number.isFinite(claim.longitude)) continue
      return {
        ok: true,
        lat: claim.latitude,
        lon: claim.longitude,
        source: 'wikidata',
        wikidataId: hit.id,
        label: entityLabel,
      }
    }
  }
  return { ok: false, reason: 'no Wikidata coordinate' }
}

function nominatimLooksLikeTown(hit) {
  const type = String(hit?.addresstype || hit?.type || '').toLowerCase()
  const klass = String(hit?.class || '').toLowerCase()
  if (TOWN_TYPES.has(type)) return true
  if (klass === 'place' && TOWN_TYPES.has(type)) return true
  if (klass === 'boundary') return true
  if (klass === 'amenity' && /school|college|university|townhall/i.test(type)) return true
  return false
}

function nominatimLooksLikeTrack(hit) {
  const haystack = `${hit?.display_name || ''} ${hit?.name || ''} ${hit?.type || ''} ${hit?.class || ''} ${hit?.addresstype || ''}`
  if (looksLikeMotorsport(haystack)) return true
  const klass = String(hit?.class || '').toLowerCase()
  const type = String(hit?.type || '').toLowerCase()
  return klass === 'leisure' && (type === 'track' || type === 'sports_centre' || type === 'stadium')
}

async function nominatimSearch(query, countryCodes) {
  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.searchParams.set('q', query)
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('addressdetails', '1')
  url.searchParams.set('limit', '8')
  if (countryCodes.length) {
    url.searchParams.set('countrycodes', countryCodes.map((code) => String(code).toLowerCase()).join(','))
  }
  const response = await fetchWithRetry(url, { headers: { 'User-Agent': WIKI_UA } }, 4, { retry403: true })
  const hits = await response.json()
  await sleep(1100)
  return Array.isArray(hits) ? hits : []
}

async function nominatimTrack(track) {
  const queries = unique([
    `${track.name}, ${track.locality}, ${track.country}`,
    `${track.wikidataQuery}, ${track.country}`,
    `${track.name} circuit, ${track.country}`,
    `${track.name} raceway, ${track.country}`,
  ])
  for (const query of queries) {
    let hits = []
    try {
      hits = await nominatimSearch(query, [track.countryCode])
    } catch (error) {
      console.warn(`Nominatim failed for ${track.id}: ${error instanceof Error ? error.message : error}`)
      continue
    }
    const countryHits = hits.filter((hit) =>
      nominatimHitMatchesCountry(hit, {
        countryCodes: [track.countryCode],
        countryNames: [track.country],
      }),
    )
    const trackHit = countryHits.find((hit) => nominatimLooksLikeTrack(hit) && !nominatimLooksLikeTown(hit))
    if (!trackHit) continue
    const lat = Number(trackHit.lat)
    const lon = Number(trackHit.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
    return {
      ok: true,
      lat,
      lon,
      source: 'nominatim',
      displayName: trackHit.display_name || query,
    }
  }
  return { ok: false, reason: 'no circuit Nominatim hit' }
}

async function locateTrack(track) {
  const cachePath = join(cacheDir, `${track.id}.json`)
  if (!refresh && (await fileExists(cachePath))) {
    const cached = await readJson(cachePath)
    if (cached?.ok) return cached
  }

  let located = await wikidataCoordinate(track)
  if (!located.ok) located = await nominatimTrack(track)
  await writeJson(cachePath, located)
  return located
}

async function main() {
  const seed = await readJson(seedPath)
  if (!Array.isArray(seed) || seed.length !== 58) {
    throw new Error(`Expected 58 seed tracks, found ${Array.isArray(seed) ? seed.length : 'invalid seed'}`)
  }

  const tracks = []
  const failures = []
  for (const item of seed) {
    const located = await locateTrack(item)
    const mapped = Boolean(located.ok && Number.isFinite(located.lat) && Number.isFinite(located.lon))
    const record = {
      id: item.id,
      name: item.name,
      locality: item.locality,
      country: item.country,
      region: item.region,
      lengthKm: item.lengthKm,
      officialUrl: item.officialUrl,
      note: item.note,
      lat: mapped ? located.lat : null,
      lon: mapped ? located.lon : null,
      mapped,
      coordinateSource: mapped ? located.source : null,
      wikidataId: located.wikidataId || null,
    }
    tracks.push(record)
    if (!mapped) failures.push({ id: item.id, reason: located.reason || 'unmapped' })
    console.log(`${mapped ? 'mapped' : 'UNMAPPED'} ${item.id}${mapped ? ` ${located.source}` : ` ${located.reason}`}`)
  }

  const geojson = {
    type: 'FeatureCollection',
    features: tracks
      .filter((track) => track.mapped)
      .map((track) => ({
        type: 'Feature',
        properties: { id: track.id, name: track.name, region: track.region, country: track.country },
        geometry: { type: 'Point', coordinates: [track.lon, track.lat] },
      })),
  }

  const report = {
    retrievedAt: new Date().toISOString(),
    trackCount: tracks.length,
    mappedCount: tracks.filter((track) => track.mapped).length,
    unmappedCount: failures.length,
    failures,
    regions: {
      europe: tracks.filter((track) => track.region === 'europe').length,
      'north-america': tracks.filter((track) => track.region === 'north-america').length,
      'asia-middle-east': tracks.filter((track) => track.region === 'asia-middle-east').length,
      oceania: tracks.filter((track) => track.region === 'oceania').length,
      africa: tracks.filter((track) => track.region === 'africa').length,
    },
  }

  await writeJson(join(publicDir, 'tracks.core.json'), tracks)
  await writeJson(join(publicDir, 'tracks.geojson'), geojson)
  await writeJson(join(publicDir, 'tracks-report.json'), report)
  console.log(`Wrote ${report.mappedCount}/${report.trackCount} mapped tracks`)
  if (failures.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
