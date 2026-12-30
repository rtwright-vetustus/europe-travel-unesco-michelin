import { access, copyFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createPrivateStoreFromEnv } from '../server/private-storage.mjs'
import { searchGravelPlace } from './sources/gravel-geocode.mjs'
import {
  EXPECTED_GRAVEL_COUNT,
  EXPECTED_GRAVEL_LINE_COUNT,
  catalogueFromJoin,
  csvRecords,
  geocodeCountrySpec,
  geocodeQueries,
  geocodeQuery,
  isMembersOnlyRank,
  joinCatalogue,
  parseDataJs,
  zipGpxRanks,
} from './gravel-parse.mjs'


const execFileAsync = promisify(execFile)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const refresh = process.argv.includes('--refresh')
const RAW_DIR = join(root, 'data', 'raw', 'gravel')
const SOURCE_DIR = 'C:\\Users\\rtwri\\OneDrive - Vetustus\\Documents\\Travel\\Gravel routes'
const CSV_NAME = 'European gravel routes.csv'
const DATA_JS_REL = join('Route site', 'data.js')
const ZIP_NAME = 'gravel.zip'

const PRIVATE_FILES = Object.freeze({
  core: 'gravel/core.json',
  lines: 'gravel/lines.geojson',
  points: 'gravel/points.geojson',
  report: 'gravel/report.json',
})

async function fileExists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function resolveSource(name, relative = name) {
  const localCopy = join(RAW_DIR, relative)
  if (await fileExists(localCopy)) return localCopy
  const source = join(SOURCE_DIR, relative)
  if (await fileExists(source)) return source
  throw new Error(
    `Missing ${name}. Copy it to data/raw/gravel/ or read it from ${SOURCE_DIR}. Do not commit the source files.`,
  )
}

async function copyWorkingExtracts() {
  await mkdir(RAW_DIR, { recursive: true })
  const copies = [
    [join(SOURCE_DIR, CSV_NAME), join(RAW_DIR, CSV_NAME)],
    [join(SOURCE_DIR, DATA_JS_REL), join(RAW_DIR, 'data.js')],
  ]
  for (const [from, to] of copies) {
    if ((await fileExists(from)) && !(await fileExists(to))) {
      await copyFile(from, to)
    }
  }
}

async function listZipEntries(zipPath) {
  if (!(await fileExists(zipPath))) return []
  try {
    const { stdout } = await execFileAsync('tar', ['-tf', zipPath], { windowsHide: true })
    return stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  } catch {
    return []
  }
}

function normalizePlace(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function startNameMatches(hit, start) {
  const needle = normalizePlace(start)
  if (!needle) return false
  const name = normalizePlace(hit?.name)
  const display = normalizePlace(hit?.displayName)
  return name === needle || display === needle || display.startsWith(`${needle} `)
}

export function gravelGeocodeHitAccepted(hit, start, query) {
  if (!hit?.ok) return false
  const queryStart = String(query || '').split(',')[0].trim()
  return startNameMatches(hit, start) || startNameMatches(hit, queryStart)
}

async function geocodeStart(record, cacheDir) {
  const start = String(record.startName || '').trim()
  if (!start) {
    return { ok: false, reason: 'missing start name', query: '' }
  }
  const spec = geocodeCountrySpec(record)
  const queries = geocodeQueries(start, record.region, record.country)
  let lastMiss = { ok: false, reason: 'geocode failed', query: queries[0] || '' }
  for (const query of queries) {
    const hit = await searchGravelPlace({
      query,
      countryCodes: spec.iso2,
      countryNames: spec.matchNames,
      cacheDir,
      refresh,
      region: record.region,
      preferCountryCode: spec.iso2[0] || '',
    })
    if (gravelGeocodeHitAccepted(hit, start, query)) {
      return { ...hit, query }
    }
    lastMiss = { ...hit, query }
  }
  return lastMiss
}

export async function runGravelIngest() {
  await copyWorkingExtracts()
  const csvPath = await resolveSource(CSV_NAME)
  const dataJsPath = (await fileExists(join(RAW_DIR, 'data.js')))
    ? join(RAW_DIR, 'data.js')
    : await resolveSource('data.js', DATA_JS_REL)
  const zipPath = (await fileExists(join(RAW_DIR, ZIP_NAME)))
    ? join(RAW_DIR, ZIP_NAME)
    : join(SOURCE_DIR, ZIP_NAME)

  const privateStore = createPrivateStoreFromEnv(process.env, { rootDir: root })
  if (privateStore.driver === 'unconfigured') {
    throw new Error('Private storage is not configured. Set PRIVATE_STORAGE_DRIVER or storage credentials.')
  }

  const csvRows = csvRecords(await readFile(csvPath, 'utf8'))
  const dataRecords = parseDataJs(await readFile(dataJsPath, 'utf8'))
  if (csvRows.length !== EXPECTED_GRAVEL_COUNT) {
    throw new Error(`Expected ${EXPECTED_GRAVEL_COUNT} CSV rows, found ${csvRows.length}.`)
  }
  if (dataRecords.length !== EXPECTED_GRAVEL_COUNT) {
    throw new Error(`Expected ${EXPECTED_GRAVEL_COUNT} data.js records, found ${dataRecords.length}.`)
  }

  const joined = joinCatalogue(csvRows, dataRecords)
  const zipRanks = zipGpxRanks(await listZipEntries(zipPath))
  const records = []
  const lineFeatures = []
  const pointFeatures = []
  const geocodeFailures = []
  const joinMismatches = []
  const zipMismatches = []

  for (const [index, item] of joined.entries()) {
    const record = catalogueFromJoin(item)
    if (item.data && item.data.name && item.csv.Name && item.data.name !== item.csv.Name) {
      joinMismatches.push({ rank: record.rank, csv: item.csv.Name, dataJs: item.data.name })
    }
    if (!item.data) {
      joinMismatches.push({ rank: record.rank, csv: item.csv.Name, dataJs: null })
    }

    const zipHasGpx = zipRanks.has(record.rank)
    if (record.membersOnly && (record.lineDrawn || zipHasGpx)) {
      zipMismatches.push({ rank: record.rank, reason: 'members-only rank has a track' })
    }
    if (record.lineDrawn && zipRanks.size && !zipHasGpx) {
      zipMismatches.push({ rank: record.rank, reason: 'mapped line missing from zip GPX check' })
    }

    if (record.membersOnly) {
      record.start = null
      record.end = null
      record.representative = null
      record.mapped = false
      record.lineDrawn = false
      record.bounds = null
      record.geometrySource = null
      console.log(`Gravel ingest ${index + 1}/${joined.length}: members-only ${record.name}`)
    } else if (!record.mapped) {
      console.log(`Gravel ingest ${index + 1}/${joined.length}: geocode ${record.name}`)
      try {
        const hit = await geocodeStart(record, RAW_DIR)
        if (hit.ok) {
          record.start = { name: record.startName || null, lat: hit.lat, lon: hit.lon }
          record.representative = record.start
          record.mapped = true
          record.geometrySource = hit.source === 'photon' ? 'photon-start' : 'nominatim-start'
        } else {
          geocodeFailures.push({
            id: record.id,
            rank: record.rank,
            name: record.name,
            query: hit.query || '',
            message: hit.reason || 'geocode failed',
          })
        }
      } catch (error) {
        geocodeFailures.push({
          id: record.id,
          rank: record.rank,
          name: record.name,
          query: geocodeQuery(record.startName, record.region, record.country),
          message: error instanceof Error ? error.message : 'geocode failed',
        })
      }
    } else {
      console.log(`Gravel ingest ${index + 1}/${joined.length}: ${record.name}`)
    }

    const { displayLine, ...saved } = record
    records.push(saved)
    if (record.lineDrawn && displayLine.length >= 2 && !isMembersOnlyRank(record.rank)) {
      lineFeatures.push({
        type: 'Feature',
        properties: { id: record.id, name: record.name, rank: record.rank },
        geometry: { type: 'LineString', coordinates: displayLine },
      })
    }
    if (record.start && !record.membersOnly) {
      pointFeatures.push({
        type: 'Feature',
        properties: {
          id: record.id,
          name: record.name,
          rank: record.rank,
          role: 'start',
          mapped: record.mapped,
        },
        geometry: { type: 'Point', coordinates: [record.start.lon, record.start.lat] },
      })
    }
  }

  if (lineFeatures.length !== EXPECTED_GRAVEL_LINE_COUNT) {
    throw new Error(`Expected ${EXPECTED_GRAVEL_LINE_COUNT} mapped lines, found ${lineFeatures.length}.`)
  }

  const report = {
    retrievedAt: new Date().toISOString(),
    csv: CSV_NAME,
    recordCount: records.length,
    mappedCount: records.filter((item) => item.mapped).length,
    unmappedCount: records.filter((item) => !item.mapped).length,
    lineCount: lineFeatures.length,
    membersOnly: records.filter((item) => item.membersOnly).map((item) => item.rank),
    geocodeFailures,
    joinMismatches,
    zipMismatches,
    zipGpxCount: zipRanks.size,
    notes: [
      'CSV is the catalogue source of truth. data.js is joined on rank for tracks and profiles.',
      'GeoJSON stores [lon, lat]. data.js lines are [lat, lon].',
      'Members-only ranks 1, 6, 32, and 34 keep catalogue and publisher link only. They have no line.',
      'Unmapped starts are geocoded as start, region, country. Failed geocodes stay in the list without a marker.',
      'Publisher tracks stay private. Scores are a personal opinion.',
    ],
  }

  await privateStore.putJson(PRIVATE_FILES.core, records)
  await privateStore.putJson(PRIVATE_FILES.lines, { type: 'FeatureCollection', features: lineFeatures })
  await privateStore.putJson(PRIVATE_FILES.points, { type: 'FeatureCollection', features: pointFeatures })
  await privateStore.putJson(PRIVATE_FILES.report, report)
  return { report, privateStore, files: PRIVATE_FILES }
}

async function main() {
  const { report, privateStore } = await runGravelIngest()
  console.log(`Saved private gravel dataset to ${privateStore.driver} store (excluded from public/).`)
  console.log(JSON.stringify({
    recordCount: report.recordCount,
    mappedCount: report.mappedCount,
    unmappedCount: report.unmappedCount,
    lineCount: report.lineCount,
    geocodeFailures: report.geocodeFailures.length,
    joinMismatches: report.joinMismatches.length,
    zipMismatches: report.zipMismatches.length,
  }, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error)
    process.exit(1)
  })
}
