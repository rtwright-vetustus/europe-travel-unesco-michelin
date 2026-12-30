import { access, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ExcelJS from 'exceljs'
import { createPrivateStoreFromEnv } from '../server/private-storage.mjs'
import { searchPlace } from './sources/nominatim.mjs'
import { routeDriving } from './sources/osrm.mjs'
import {
  cellValue,
  countrySearchSpec,
  geocodeQuery,
  kmMismatch,
  normalizeRoadRow,
  roadRowFromSheet,
  splitCountries,
} from './roads-parse.mjs'
import { placeQueryOverride, routePlanForRoad } from './roads-route-config.mjs'
import { toAppNotes, toAppRoads } from './roads-app-shape.mjs'
import { buildNavigationAsset } from './roads-navigation.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const refresh = process.argv.includes('--refresh')
const WORKBOOK_NAME = 'Europe top 100 driving roads.xlsx'
const RAW_DIR = join(root, 'data', 'raw', 'roads')
const WINDOWS_WORKBOOK =
  'C:\\Users\\rtwri\\OneDrive - Vetustus\\Documents\\Travel\\Europe top 100 driving roads.xlsx'
const EXTRAS_PATH = join(root, 'scripts', 'roads-extras.json')

const PRIVATE_FILES = Object.freeze({
  core: 'roads/core.json',
  lines: 'roads/lines.geojson',
  points: 'roads/points.geojson',
  report: 'roads/report.json',
  notes: 'roads/notes.json',
  navigation: 'roads/navigation.json',
})

async function fileExists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function resolveWorkbookPath() {
  const localCopy = join(RAW_DIR, WORKBOOK_NAME)
  if (await fileExists(localCopy)) return localCopy
  if (await fileExists(WINDOWS_WORKBOOK)) return WINDOWS_WORKBOOK
  throw new Error(
    `Missing workbook. Copy "${WORKBOOK_NAME}" to data/raw/roads/ or read it from ${WINDOWS_WORKBOOK}. Do not commit the xlsx.`,
  )
}

function sheetRows(sheet) {
  const rows = []
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const values = []
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      values[col - 1] = cellValue(cell)
    })
    rows.push({ rowNumber, values })
  })
  return rows
}

export async function readWorkbook(path) {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(path)
  const required = ['Top 100', 'Just missed', 'Overhyped', 'Method', 'Notes']
  for (const name of required) {
    if (!workbook.getWorksheet(name)) {
      throw new Error(`Workbook is missing the ${name} sheet.`)
    }
  }

  const slugCounts = new Map()
  const roads = []
  for (const sheetName of ['Top 100', 'Just missed']) {
    const rows = sheetRows(workbook.getWorksheet(sheetName))
    const headers = rows[0]?.values || []
    for (const row of rows.slice(1)) {
      const parsed = roadRowFromSheet(row.values, headers)
      if (!parsed.name) continue
      roads.push(normalizeRoadRow(parsed, { sheet: sheetName, slugCounts }))
    }
  }

  const overhypedRows = sheetRows(workbook.getWorksheet('Overhyped'))
  const overhyped = overhypedRows.slice(1).map((row) => ({
    name: String(row.values[0] || '').trim(),
    country: String(row.values[1] || '').trim(),
    reason: String(row.values[2] || '').trim(),
    substitute: String(row.values[3] || '').trim(),
    source: String(row.values[4] || '').trim(),
  })).filter((row) => row.name)

  const methodRows = sheetRows(workbook.getWorksheet('Method')).map((row) => ({
    row: row.rowNumber,
    values: row.values.map((value) => (value == null ? null : value)),
  }))
  const notesRows = sheetRows(workbook.getWorksheet('Notes')).slice(1).map((row) => ({
    area: String(row.values[0] || '').trim(),
    note: String(row.values[1] || '').trim(),
    source: row.values[2] == null ? '' : String(row.values[2]).trim(),
  })).filter((row) => row.area || row.note)

  return { roads, overhyped, methodRows, notesRows }
}

function extraText(value) {
  if (value == null) return ''
  return String(value).trim()
}

function extraNumber(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function normalizeExtraRoad(extra) {
  const name = extraText(extra?.name)
  const id = extraText(extra?.id)
  if (!id || !name) {
    throw new Error('Each extra road needs an id and a name.')
  }
  const country = extraText(extra.country)
  const viaNames = Array.isArray(extra.via) ? extra.via.map(extraText).filter(Boolean) : []
  const startName = extraText(extra.start)
  const endName = extraText(extra.end)
  const seasons = extra.seasons && typeof extra.seasons === 'object' ? extra.seasons : {}
  return {
    id,
    rank: null,
    name,
    sheet: 'Extra',
    list: 'extra',
    country,
    countries: splitCountries(country),
    searchCountries: countrySearchSpec(country),
    score: extraNumber(extra.score),
    seasons: {
      spring: extraText(seasons.spring) || null,
      summer: extraText(seasons.summer) || null,
      autumn: extraText(seasons.autumn) || null,
      winter: extraText(seasons.winter) || null,
    },
    startEnd: [startName, ...viaNames, endName].filter(Boolean).join(' → '),
    startName,
    endName,
    viaNames,
    loop: Boolean(extra.loop),
    routeKind: extra.loop ? 'loop' : viaNames.length ? 'via' : 'path',
    miles: extraNumber(extra.miles),
    km: extraNumber(extra.km),
    lengthBasis: 'Published',
    character: extraText(extra.character),
    surface: extraText(extra.surface),
    bestTimeOfDay: '',
    cost: extraText(extra.cost || extra.toll),
    drawback: extraText(extra.drawback),
    nearbyAlternative: '',
    pairsWith: '',
    region: extraText(extra.region),
    subScores: { driving: null, lowTraffic: null, surface: null, scenery: null },
    evidence: extra.sourceChecked ? 'Source-checked' : 'Not source-checked',
    sourceChecked: Boolean(extra.sourceChecked),
    sourceUrl: extraText(extra.officialUrl),
    officialUrl: extraText(extra.officialUrl),
    porscheTrailsUrl: extraText(extra.porscheTrailsUrl),
    relatedRankedIds: Array.isArray(extra.relatedRankedIds)
      ? extra.relatedRankedIds.map(extraText).filter(Boolean)
      : [],
    notes: extraText(extra.notes),
    seasonWindow: extraText(extra.seasonWindow),
    toll: extraText(extra.toll),
    highPoint: extraText(extra.highPoint),
    drivingTime: extraText(extra.drivingTime),
    coordinates: extra.coordinates && typeof extra.coordinates === 'object' ? extra.coordinates : null,
  }
}

export async function readExtraRoads(path = EXTRAS_PATH) {
  const extras = JSON.parse(await readFile(path, 'utf8'))
  if (!Array.isArray(extras) || !extras.length) {
    throw new Error('scripts/roads-extras.json must contain the Europe extra roads.')
  }
  return extras.map(normalizeExtraRoad)
}

function representativePoint(geometry, fallback) {
  const coords = geometry?.coordinates
  if (Array.isArray(coords) && coords.length) {
    const mid = coords[Math.floor(coords.length / 2)]
    if (Array.isArray(mid) && mid.length >= 2) {
      return { lon: mid[0], lat: mid[1] }
    }
  }
  return fallback
}

function boundsOfLine(geometry) {
  const coords = geometry?.coordinates
  if (!Array.isArray(coords) || !coords.length) return null
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  for (const pair of coords) {
    west = Math.min(west, pair[0])
    east = Math.max(east, pair[0])
    south = Math.min(south, pair[1])
    north = Math.max(north, pair[1])
  }
  return { south, west, north, east }
}

async function geocodeStop({ place, road, cacheDir, role }) {
  const spec = road.searchCountries
  const countryNames = [...spec.queryNames]
  if (role === 'end' && countryNames.length > 1) countryNames.reverse()
  const queries = []
  for (const countryName of countryNames) {
    const override = placeQueryOverride(place, countryName)
    if (override) queries.push(override)
    queries.push(geocodeQuery(place, road.region, countryName))
    queries.push(geocodeQuery(place, '', countryName))
  }
  const preferCountryCode =
    role === 'end' && spec.iso2.length > 1
      ? spec.iso2[spec.iso2.length - 1]
      : spec.iso2[0] || ''
  let lastMiss = null
  for (const query of [...new Set(queries)]) {
    const hit = await searchPlace({
      waitOnRateLimit: true,
      query,
      countryCodes: spec.iso2,
      countryNames: spec.matchNames,
      cacheDir,
      refresh,
      region: road.region,
      preferCountryCode,
    })
    if (hit.ok) return { ...hit, place, query }
    lastMiss = { ...hit, place, query }
  }
  if (place === 'Iselle' || /Predel|Predil|Susa|Aosta|Prats-de-Mollo/i.test(place)) {
    const fallbackCountries = place === 'Iselle' || place === 'Susa' || place === 'Aosta' || /Predel|Predil/.test(place)
      ? { iso2: ['it'], names: ['Italy'], queryName: 'Italy' }
      : { iso2: ['fr'], names: ['France'], queryName: 'France' }
    const query = placeQueryOverride(place, fallbackCountries.queryName) || geocodeQuery(place, '', fallbackCountries.queryName)
    const hit = await searchPlace({
      waitOnRateLimit: true,
      query,
      countryCodes: fallbackCountries.iso2,
      countryNames: fallbackCountries.names,
      cacheDir,
      refresh,
      region: road.region,
      preferCountryCode: fallbackCountries.iso2[0],
    })
    if (hit.ok) return { ...hit, place, query }
    lastMiss = { ...hit, place, query }
  }
  return lastMiss || { ok: false, place, reason: 'geocode failed' }
}

function namedStop(place, hit, role) {
  if (hit?.ok) {
    return {
      name: place,
      query: hit.query,
      lat: hit.lat,
      lon: hit.lon,
      displayName: hit.displayName,
      country: hit.country,
      countryCode: hit.countryCode,
      role,
    }
  }
  return {
    name: place,
    query: hit?.query || '',
    lat: null,
    lon: null,
    displayName: '',
    country: '',
    countryCode: '',
    role,
  }
}

function stopRecord(stop) {
  if (!stop) return null
  return { name: stop.name, lat: stop.lat, lon: stop.lon }
}

function stopHasCoords(stop) {
  return Boolean(stop) && Number.isFinite(stop.lat) && Number.isFinite(stop.lon)
}

function storedStop(point, fallbackName) {
  if (!point) return null
  return {
    ok: true,
    name: point.name || fallbackName,
    query: 'stored coordinates',
    lat: point.lat,
    lon: point.lon,
    displayName: point.name || fallbackName,
    country: '',
    countryCode: '',
  }
}

export async function ingestRoad(road, cacheDir) {
  const plan = routePlanForRoad(road)
  const failures = []
  const stops = []
  const useStoredVias = plan.viaPoints.length > 0
  const names = useStoredVias
    ? [plan.startName, ...plan.viaPoints.map((point) => point.name), plan.endName].filter(Boolean)
    : [plan.startName, ...plan.viaNames, plan.endName].filter(Boolean)
  if (names.length < 2) {
    failures.push({ kind: 'parse', message: `Could not parse a start and end from "${road.startEnd}"` })
  }

  for (const [index, place] of names.entries()) {
    const role = index === 0 ? 'start' : index === names.length - 1 ? 'end' : 'via'
    const stored =
      role === 'start' ? storedStop(plan.startPoint, place)
        : role === 'end' ? storedStop(plan.endPoint, place)
          : useStoredVias ? storedStop(plan.viaPoints[index - 1], place)
            : null
    const hit = stored || await geocodeStop({ place, road, cacheDir, role })
    if (!hit?.ok) {
      failures.push({
        kind: 'geocode',
        place,
        query: hit?.query || '',
        message: hit?.reason || 'geocode failed',
        candidates: hit?.candidates || [],
      })
    }
    stops.push(namedStop(place, hit, role))
  }

  let route = null
  if (!failures.length && stops.length >= 2) {
    try {
      route = await routeDriving({
        points: stops.map((stop) => ({ lat: stop.lat, lon: stop.lon })),
        cacheDir,
        refresh,
      })
      if (!route.ok) {
        failures.push({ kind: 'route', message: route.reason || 'OSRM returned no route' })
        route = null
      }
    } catch (error) {
      failures.push({
        kind: 'route',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const mismatch = route ? kmMismatch(road.km, route.distanceKm) : { mismatch: false, absKm: null, rel: null }
  const lineDrawn = Boolean(route?.ok && !mismatch.mismatch && !failures.length)
  const mapped = lineDrawn
  const start = stopRecord(stops[0] || null)
  const end = stopRecord(stops.length ? stops[stops.length - 1] : null)
  const vias = stops.slice(1, -1).map(stopRecord)
  const representative = lineDrawn
    ? representativePoint(route.geometry, start)
    : start

  return {
    record: {
      ...road,
      startName: plan.startName,
      endName: plan.endName,
      viaNames: useStoredVias ? plan.viaPoints.map((point) => point.name) : plan.viaNames,
      loop: plan.loop,
      start,
      end,
      vias,
      stops,
      mapped,
      lineDrawn,
      routeKm: route ? Number(route.distanceKm.toFixed(2)) : null,
      sheetKm: road.km,
      mismatch: Boolean(route && mismatch.mismatch),
      mismatchAbsKm: mismatch.absKm == null ? null : Number(mismatch.absKm.toFixed(2)),
      mismatchRel: mismatch.rel == null ? null : Number(mismatch.rel.toFixed(3)),
      representative,
      bounds: lineDrawn ? boundsOfLine(route.geometry) : null,
      geometrySource: lineDrawn ? 'OSRM' : 'Unavailable',
    },
    line: lineDrawn
      ? {
          type: 'Feature',
          properties: { id: road.id, name: road.name, rank: road.rank },
          geometry: route.geometry,
        }
      : null,
    points: stops.filter(stopHasCoords).map((stop) => ({
      type: 'Feature',
      properties: {
        id: road.id,
        name: road.name,
        rank: road.rank,
        role: stop.role,
        place: stop.name,
        mapped,
      },
      geometry: { type: 'Point', coordinates: [stop.lon, stop.lat] },
    })),
    failures,
    review: route && mismatch.mismatch
      ? {
          id: road.id,
          name: road.name,
          sheetKm: road.km,
          routeKm: Number(route.distanceKm.toFixed(2)),
          absKm: Number(mismatch.absKm.toFixed(2)),
          rel: Number(mismatch.rel.toFixed(3)),
          vias: plan.viaNames,
          lineDrawn: false,
        }
      : null,
  }
}

export async function runRoadsIngest() {
  const workbookPath = await resolveWorkbookPath()
  const privateStore = createPrivateStoreFromEnv(process.env, { rootDir: root })
  if (privateStore.driver === 'unconfigured') {
    throw new Error('Private storage is not configured. Set PRIVATE_STORAGE_DRIVER or storage credentials.')
  }

  const parsed = await readWorkbook(workbookPath)
  if (parsed.roads.length !== 113) {
    throw new Error(`Expected 113 ranked roads, found ${parsed.roads.length}.`)
  }
  const extras = process.argv.includes('--ranked-only') ? [] : await readExtraRoads()
  const ingestRows = [...parsed.roads, ...extras]

  const records = []
  const lineFeatures = []
  const pointFeatures = []
  const geocodeFailures = []
  const routeFailures = []
  const parseFailures = []
  const mismatches = []

  for (const [index, road] of ingestRows.entries()) {
    const label = index < parsed.roads.length
      ? `${index + 1}/${parsed.roads.length}`
      : `extra ${index - parsed.roads.length + 1}/${extras.length}`
    console.log(`Roads ingest ${label}: ${road.name}`)
    const result = await ingestRoad(road, RAW_DIR)
    const { searchCountries: _searchCountries, ...saved } = result.record
  records.push(saved)
    if (result.line) lineFeatures.push(result.line)
    pointFeatures.push(...result.points)
    for (const failure of result.failures) {
      const entry = { id: road.id, name: road.name, ...failure }
      if (failure.kind === 'geocode') geocodeFailures.push(entry)
      else if (failure.kind === 'route') routeFailures.push(entry)
      else parseFailures.push(entry)
    }
    if (result.review) mismatches.push(result.review)
  }

  const drawnMismatches = records.filter((road) => road.lineDrawn && road.mismatch)
  const rankedRecords = records.filter((road) => road.list !== 'extra')
  const extraRecords = records.filter((road) => road.list === 'extra')
  const report = {
    retrievedAt: new Date().toISOString(),
    workbook: WORKBOOK_NAME,
    roadCount: records.length,
    rankedCount: rankedRecords.length,
    extraCount: extraRecords.length,
    mappedCount: records.filter((road) => road.mapped).length,
    unmappedCount: records.filter((road) => !road.mapped).length,
    mappedExtraCount: extraRecords.filter((road) => road.mapped).length,
    unmappedExtraCount: extraRecords.filter((road) => !road.mapped).length,
    lineCount: lineFeatures.length,
    geocodeFailures,
    routeFailures,
    parseFailures,
    mismatches,
    drawnMismatches,
    reviewRequired: mismatches.length > 0 || geocodeFailures.length > 0 || routeFailures.length > 0,
    notes: [
      'Spreadsheet km is kept. OSRM length is QA only.',
      'A line is drawn only when routing succeeded and the km check passed.',
      'Flagged mismatches stay in the list with mapped: false until a via-point or override is stored.',
      'Workbook ingest still requires 113 ranked roads. Extra coverage roads are appended after that check.',
    ],
  }

  const notes = toAppNotes({
    method: parsed.methodRows,
    overhyped: parsed.overhyped,
    notes: parsed.notesRows,
  })
  const lines = { type: 'FeatureCollection', features: lineFeatures }
  const appRecords = toAppRoads(records, lines)

  await privateStore.putJson(PRIVATE_FILES.core, appRecords)
  await privateStore.putJson(PRIVATE_FILES.lines, lines)
  await privateStore.putJson(PRIVATE_FILES.points, { type: 'FeatureCollection', features: pointFeatures })
  await privateStore.putJson(PRIVATE_FILES.report, report)
  await privateStore.putJson(PRIVATE_FILES.notes, notes)
  await privateStore.putJson(PRIVATE_FILES.navigation, buildNavigationAsset(appRecords, lines))

  if (drawnMismatches.length) {
    throw new Error('Ingest wrote a drawn line that still has an unresolved km mismatch.')
  }

  return { report, privateStore, files: PRIVATE_FILES }
}

async function main() {
  const { report, privateStore } = await runRoadsIngest()
  console.log(`Saved private roads dataset to ${privateStore.driver} store (excluded from public/).`)
  console.log(JSON.stringify({
    roadCount: report.roadCount,
    rankedCount: report.rankedCount,
    extraCount: report.extraCount,
    mappedCount: report.mappedCount,
    unmappedCount: report.unmappedCount,
    mappedExtraCount: report.mappedExtraCount,
    unmappedExtraCount: report.unmappedExtraCount,
    lineCount: report.lineCount,
    geocodeFailures: report.geocodeFailures.length,
    routeFailures: report.routeFailures.length,
    mismatches: report.mismatches.length,
    reviewRequired: report.reviewRequired,
  }, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error)
    process.exit(1)
  })
}
