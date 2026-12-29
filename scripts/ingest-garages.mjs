import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GARAGE_SEED } from './garages-seed.mjs'
import { ensureDir, writeJson } from './sources/http.mjs'
import { searchGaragePlace, searchGarageTown } from './sources/garage-nominatim.mjs'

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

async function geocodeSeed(seed, refresh) {
  const query = `${seed.name}, ${seed.city}, ${seed.country}`
  const business = await searchGaragePlace({
    query,
    countryCodes: [seed.countryCode],
    countryNames: seed.countryNames,
    cacheDir: CACHE_DIR,
    refresh,
    businessName: seed.name,
    city: seed.city,
    preferCountryCode: seed.countryCode,
  })

  if (business.ok && business.precision === 'confirmed') {
    return { geo: business, fallback: false, mismatch: false }
  }

  if (business.ok && business.precision === 'city-only') {
    return { geo: { ...business, precision: 'city-only' }, fallback: true, mismatch: false }
  }

  if (business.countryMismatch) {
    return { geo: business, fallback: false, mismatch: true }
  }

  const town = await searchGarageTown({
    city: seed.city,
    country: seed.country,
    countryCodes: [seed.countryCode],
    countryNames: seed.countryNames,
    cacheDir: CACHE_DIR,
    refresh,
  })
  if (town.ok) {
    return { geo: { ...town, precision: 'city-only' }, fallback: true, mismatch: false }
  }
  return { geo: town.countryMismatch ? town : business, fallback: false, mismatch: Boolean(town.countryMismatch || business.countryMismatch) }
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

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
