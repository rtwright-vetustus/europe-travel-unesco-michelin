/**
 * Downloads the whole MICHELIN Guide through Anakin, 1,000 listings per credit,
 * places each town with GeoNames, and writes a private catalogue.
 *
 *   npm run ingest:michelin
 *   npm run ingest:michelin -- --max-credits 200
 *   npm run ingest:michelin -- --refresh   (downloads everything again)
 *   npm run ingest:michelin -- --skip-venue-geocode
 */
import { mkdir, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createPrivateStoreFromEnv } from '../server/private-storage.mjs'
import { ATLAS_COUNTRIES, DEFAULT_MAX_CREDITS, countryCode, createPaidCache, fetchCatalogue, normalName } from './michelin-bulk.mjs'
import { CATALOGUE_KEY, CATALOGUE_VERSION, GUIDE_BASE, HOTEL_BASE, isCatalogue } from './michelin-catalogue.mjs'
import { geocodeCatalogueVenues } from './michelin-venue-geocode.mjs'
import { buildIndex, geocodeCountry, splitByState } from './michelin-geocode.mjs'
import { runWireAction } from './sources/anakin.mjs'
import { downloadCountry, loadCountryPlaces } from './sources/geonames.mjs'
import { fileExists, mapPool, writeJson } from './sources/http.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const RAW_DIR = join(root, 'data', 'raw', 'michelin-bulk')

// Guide listings filed under a parent country that GeoNames keeps separately.
const EXTRA_FILES = { gb: ['je', 'gg', 'im'], gp: ['mq', 'bl', 'mf'], no: ['sj'], dk: ['gl', 'fo'], fi: ['ax'], nl: ['bq'] }

const clean = (value) => String(value ?? '').replace(/[\u200b-\u200d\ufeff]/g, '').trim()
const slugText = (slug, country) => slug.replace(/_\d+$/, '').replace(new RegExp(`^${country}-`), '').replace(/-/g, ' ')

export function groupPlaces({ restaurants, hotels }) {
  const places = new Map()
  const skipped = { restaurants: 0, hotels: 0 }
  const group = (id, init) => {
    if (!places.has(id)) places.set(id, { id, restaurants: [], hotels: [], ...init })
    return places.get(id)
  }
  for (const item of restaurants) {
    const country = countryCode(item.country)
    const url = clean(item.url)
    const [region, citySlug, , slug] = url.startsWith(GUIDE_BASE) ? url.slice(GUIDE_BASE.length).split('/') : []
    if (!ATLAS_COUNTRIES.has(country) || !slug) {
      skipped.restaurants += 1
      continue
    }
    const city = clean(item.city)
    const place = group(`r:${country}:${region}/${citySlug}`, {
      city, countryName: clean(item.country), country, region, path: `${region}/${citySlug}`,
      names: [city, slugText(citySlug, country)],
    })
    const distinction = clean(item.distinction)
    place.restaurants.push([
      String(item.identifier || slug), clean(item.name),
      distinction === 'selected' ? 'Selected' : distinction,
      clean(item.cuisine), clean(item.price_band), slug,
    ])
  }
  for (const item of hotels) {
    const city = clean(item.city)
    const countryName = clean(item.country) || city
    const country = countryCode(countryName)
    const url = clean(item.url)
    if (!ATLAS_COUNTRIES.has(country) || !url.startsWith(HOTEL_BASE)) {
      skipped.hotels += 1
      continue
    }
    const link = url.slice(HOTEL_BASE.length)
    const citySlug = link.split('/')[0].replace(/-hotels$/, '')
    const place = group(`h:${country}:${normalName(city)}`, {
      city, countryName, country, region: '', path: '', names: [city, slugText(citySlug, country)], text: '', texts: [],
    })
    const text = clean(item.description)
    if (place.text.length < 20000) place.text += ` ${text}`
    place.texts.push(text)
    place.hotels.push([clean(item.slug) || link, clean(item.name), clean(item.distinction), link])
  }
  return { places: [...places.values()], skipped }
}

export async function buildCatalogue(source, { loadPlaces, prefetch = async () => {}, retrievedAt, log = () => {} }) {
  const { places, skipped } = groupPlaces(source)
  const byCountry = new Map()
  for (const place of places) {
    if (!byCountry.has(place.country)) byCountry.set(place.country, [])
    byCountry.get(place.country).push(place)
  }
  const files = [...new Set([...byCountry.keys()].flatMap((code) => [code, ...(EXTRA_FILES[code] || [])]))]
  await mapPool(files, 4, (code) => prefetch(code).catch(() => {}))

  const rows = []
  const missing = []
  const totals = { restaurants: 0, hotels: 0, missingRestaurants: 0, missingHotels: 0 }
  for (const [code, entries] of byCountry) {
    const gazetteer = []
    for (const file of [code, ...(EXTRA_FILES[code] || [])]) {
      try {
        for (const place of await loadPlaces(file)) gazetteer.push(place)
      } catch (error) {
        log(`No GeoNames file for ${file}: ${error.message}`)
      }
    }
    const index = buildIndex(gazetteer)
    const split = entries.flatMap((entry) => splitByState(index, entry))
    const points = geocodeCountry(index, split)
    for (const entry of split) {
      const point = points.get(entry.id)
      if (!point) {
        totals.missingRestaurants += entry.restaurants.length
        totals.missingHotels += entry.hotels.length
        missing.push({ city: entry.city, country: code, region: entry.region, count: entry.restaurants.length + entry.hotels.length })
        continue
      }
      totals.restaurants += entry.restaurants.length
      totals.hotels += entry.hotels.length
      rows.push([entry.city, entry.countryName, code, point.lat, point.lon, entry.path, entry.restaurants, entry.hotels])
    }
  }
  missing.sort((a, b) => b.count - a.count)
  return {
    catalogue: { version: CATALOGUE_VERSION, retrievedAt, places: rows },
    report: {
      retrievedAt,
      downloaded: { restaurants: source.restaurants.length, hotels: source.hotels.length },
      expected: source.expected,
      outsideAtlas: skipped,
      mapped: totals,
      countries: byCountry.size,
      missing,
    },
  }
}

function flag(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

async function writeCatalogue(store, catalogue) {
  if (store.driver === 'fs') {
    const path = join(store.baseDir, CATALOGUE_KEY)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, JSON.stringify(catalogue))
  } else {
    await store.putJson(CATALOGUE_KEY, catalogue)
  }
}

async function main() {
  const store = createPrivateStoreFromEnv(process.env, { rootDir: root })
  if (process.argv.includes('--venue-geocode-only')) {
    const existing = await store.getJson(CATALOGUE_KEY)
    if (!isCatalogue(existing)) throw new Error('No private MICHELIN catalogue is loaded.')
    await geocodeCatalogueVenues(existing, { store, log: console.log })
    await writeCatalogue(store, existing)
    return
  }

  const apiKey = process.env.ANAKIN_API_KEY || ''
  const maxCredits = Number(flag('--max-credits') ?? DEFAULT_MAX_CREDITS)
  if (!Number.isInteger(maxCredits) || maxCredits < 0) throw new Error('--max-credits must be a whole number.')
  const pages = join(RAW_DIR, 'pages')
  if (process.argv.includes('--refresh') && (await fileExists(pages))) {
    await rename(pages, join(RAW_DIR, `pages-${new Date().toISOString().replace(/[:.]/g, '-')}`))
  }
  const cache = createPaidCache({
    dir: pages,
    maxCredits,
    run: (request) => {
      if (!apiKey) throw Object.assign(new Error('Set ANAKIN_API_KEY in .env.'), { status: 401 })
      return runWireAction({ ...request, apiKey })
    },
  })
  let source
  try {
    source = await fetchCatalogue(cache, { log: console.log })
  } finally {
    const { spent, reused } = cache.stats()
    console.log(`Anakin calls this run: ${spent}. Saved pages reused: ${reused}.`)
  }

  const times = await Promise.all((await readdir(pages)).map(async (file) => (await stat(join(pages, file))).mtimeMs))
  const retrievedAt = new Date(Math.min(...times)).toISOString()
  await writeFile(join(RAW_DIR, 'world.json'), JSON.stringify({ retrievedAt, ...source }))

  const { catalogue, report } = await buildCatalogue(source, {
    retrievedAt,
    prefetch: (code) => downloadCountry(join(root, 'data', 'raw', 'geonames'), code),
    loadPlaces: (code) => loadCountryPlaces(join(root, 'data', 'raw', 'geonames'), code),
    log: console.log,
  })
  if (!catalogue.places.length) throw new Error('No places could be mapped. The existing catalogue was kept.')
  if (!process.argv.includes('--skip-venue-geocode')) {
    await geocodeCatalogueVenues(catalogue, { store, log: console.log })
  }
  await writeCatalogue(store, catalogue)
  await writeJson(join(RAW_DIR, 'report.json'), report)
  const { missing, ...summary } = report
  console.log(JSON.stringify(summary, null, 2))
  console.log(`${missing.length} towns not found. See data/raw/michelin-bulk/report.json.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
