import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { GARAGE_SEED } from './garages-seed.mjs'
import { ensureDir, writeJson } from './sources/http.mjs'
import { garageHitMatchesHouseNumber, garageHitNearPoint, searchGaragePlace, searchGarageStreetAddress, searchGarageTown } from './sources/garage-nominatim.mjs'

const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const CACHE_DIR = join(ROOT_DIR, 'data', 'raw', 'garages')
const PUBLIC_PATH = join(ROOT_DIR, 'public', 'data', 'garages.core.json')
const REPORT_PATH = join(CACHE_DIR, 'ingest-report.json')

function publicRecord(seed, geo) {
  const mapped = Boolean(geo?.ok && Number.isFinite(geo.lat) && Number.isFinite(geo.lon))
  const record = {
    id: seed.id,
    name: seed.name,
    kind: seed.kind,
    city: seed.city,
    country: seed.country,
    region: seed.region,
    lat: mapped ? geo.lat : null,
    lon: mapped ? geo.lon : null,
    mapped,
    coordinatePrecision: mapped ? geo.precision : 'city-only',
    note: seed.note,
  }
  if (seed.website) record.website = seed.website
  return record
}

function seedPlace(seed) {
  return seed.state ? `${seed.city}, ${seed.state}` : seed.city
}

function seedQuery(seed) {
  return [seed.name, seed.street, seed.district, seedPlace(seed), seed.country].filter(Boolean).join(', ')
}

async function townFallback(seed, refresh, searchTown = searchGarageTown) {
  return searchTown({
    city: seed.city,
    state: seed.state || '',
    country: seed.country,
    countryCodes: [seed.countryCode],
    countryNames: seed.countryNames,
    cacheDir: CACHE_DIR,
    refresh,
  })
}

async function snapConfirmedToStreetAddress(seed, geo, refresh) {
  if (!geo?.ok || geo.precision !== 'confirmed' || !seed.street || !seed.housenumber) return geo
  const streetPoint = await searchGarageStreetAddress({
    street: seed.street,
    housenumber: seed.housenumber,
    city: seed.city,
    district: seed.district || '',
    state: seed.state || '',
    country: seed.country,
    countryCodes: [seed.countryCode],
    countryNames: seed.countryNames,
    cacheDir: CACHE_DIR,
    refresh,
  })
  if (!streetPoint.ok || !garageHitNearPoint(streetPoint, geo, 2)) return geo
  return {
    ...geo,
    lat: streetPoint.lat,
    lon: streetPoint.lon,
    displayName: streetPoint.displayName || geo.displayName,
  }
}

const DEFAULT_LOOKUPS = {
  searchGaragePlace,
  searchGarageStreetAddress,
  searchGarageTown,
}

export async function geocodeSeed(seed, refresh, lookups = DEFAULT_LOOKUPS) {
  const searchPlace = lookups.searchGaragePlace || searchGaragePlace
  const searchStreetAddress = lookups.searchGarageStreetAddress || searchGarageStreetAddress
  const searchTown = lookups.searchGarageTown || searchGarageTown
  const query = seedQuery(seed)
  const business = await searchPlace({
    query,
    countryCodes: [seed.countryCode],
    countryNames: seed.countryNames,
    cacheDir: CACHE_DIR,
    refresh,
    businessName: seed.name,
    city: seed.city,
    state: seed.state || '',
    street: seed.street || '',
    district: seed.district || '',
    preferCountryCode: seed.countryCode,
  })

  if (business.ok && business.precision === 'confirmed' && business.cityMatch) {
    return { geo: await snapConfirmedToStreetAddress(seed, business, refresh), fallback: false, mismatch: false }
  }

  if (seed.street) {
    const streetQuery = ['Porsche', seed.street, seedPlace(seed), seed.country].filter(Boolean).join(', ')
    const streetHit = await searchPlace({
      query: streetQuery,
      countryCodes: [seed.countryCode],
      countryNames: seed.countryNames,
      cacheDir: CACHE_DIR,
      refresh,
      businessName: seed.name,
      city: seed.city,
      state: seed.state || '',
      street: seed.street || '',
      district: seed.district || '',
      preferCountryCode: seed.countryCode,
    })
    if (streetHit.ok && streetHit.precision === 'confirmed' && streetHit.cityMatch) {
      return { geo: await snapConfirmedToStreetAddress(seed, streetHit, refresh), fallback: false, mismatch: false }
    }
  }

  if (seed.street && seed.housenumber) {
    const streetPoint = await searchStreetAddress({
      street: seed.street,
      housenumber: seed.housenumber,
      city: seed.city,
      district: seed.district || '',
      state: seed.state || '',
      country: seed.country,
      countryCodes: [seed.countryCode],
      countryNames: seed.countryNames,
      cacheDir: CACHE_DIR,
      refresh,
    })
    if (
      streetPoint.ok &&
      garageHitMatchesHouseNumber(
        {
          display_name: streetPoint.displayName || '',
          address: { house_number: streetPoint.house_number || '' },
        },
        seed.housenumber,
      )
    ) {
      return {
        geo: {
          ...streetPoint,
          precision: 'confirmed',
          cityMatch: true,
        },
        fallback: false,
        mismatch: false,
      }
    }
  }

  if (business.countryMismatch && !business.ok) {
    const town = await townFallback(seed, refresh, searchTown)
    if (town.ok && town.cityMatch) {
      return { geo: { ...town, precision: 'city-only' }, fallback: true, mismatch: false }
    }
    return { geo: business, fallback: false, mismatch: true }
  }

  const town = await townFallback(seed, refresh, searchTown)
  if (business.ok && business.businessMatch && business.listingMatch !== false && town.ok && town.cityMatch && garageHitNearPoint(business, town)) {
    return { geo: await snapConfirmedToStreetAddress(seed, { ...business, precision: 'confirmed', cityMatch: true }, refresh), fallback: false, mismatch: false }
  }
  if (town.ok && town.cityMatch) {
    return { geo: { ...town, precision: 'city-only' }, fallback: true, mismatch: false }
  }
  if (business.countryMismatch || town.countryMismatch) {
    return { geo: town.countryMismatch ? town : business, fallback: false, mismatch: true }
  }
  if (business.ok && business.cityMatch) {
    return { geo: { ...business, precision: 'city-only' }, fallback: true, mismatch: false }
  }
  return {
    geo: { ok: false, reason: town.reason || business.reason || 'no city-matched geocode' },
    fallback: false,
    mismatch: false,
  }
}

async function main() {
  const refresh = process.argv.includes('--refresh')
  await ensureDir(CACHE_DIR)

  const kept = []
  const dropped = []
  const cityOnly = []
  const unmapped = []
  const countryMismatch = []

  for (const seed of GARAGE_SEED) {
    if (!seed?.id || !seed?.name || !seed?.city || !seed?.country) {
      dropped.push({ id: seed?.id || '', reason: 'seed row is incomplete' })
      continue
    }
    const result = await geocodeSeed(seed, refresh)
    const record = publicRecord(seed, result.mismatch ? { ok: false } : result.geo)
    kept.push(record)
    if (!record.mapped) {
      unmapped.push({ id: seed.id, name: seed.name, reason: result.geo?.reason || 'unmapped' })
    } else if (record.coordinatePrecision === 'city-only') {
      cityOnly.push({ id: seed.id, name: seed.name, query: result.geo?.query || '' })
    }
    if (result.mismatch) {
      countryMismatch.push({
        id: seed.id,
        name: seed.name,
        reason: result.geo?.reason || 'country mismatch',
        candidates: result.geo?.candidates || [],
      })
    }
    process.stdout.write(`${record.mapped ? record.coordinatePrecision : 'unmapped'} ${seed.id}\n`)
  }

  kept.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  const mappedCount = kept.filter((row) => row.mapped).length
  if (!kept.length || mappedCount === 0) {
    throw new Error(
      `Garage ingest refused to write public data: kept ${kept.length}, mapped ${mappedCount}.`,
    )
  }
  await writeJson(PUBLIC_PATH, kept)
  const report = {
    generatedAt: new Date().toISOString(),
    seedCount: GARAGE_SEED.length,
    kept: kept.length,
    dropped,
    cityOnly,
    unmapped,
    countryMismatch,
    official: kept.filter((row) => row.kind === 'official').length,
    specialist: kept.filter((row) => row.kind === 'specialist').length,
  }
  await writeJson(REPORT_PATH, report)
  process.stdout.write(
    `Wrote ${kept.length} garages (${report.official} official, ${report.specialist} specialist). ` +
      `Dropped ${dropped.length}. City-only ${cityOnly.length}. Unmapped ${unmapped.length}.\n`,
  )
}

const isDirectRun = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href
if (isDirectRun) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
