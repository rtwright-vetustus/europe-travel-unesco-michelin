import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  WIKI_UA,
  chunk,
  ensureDir,
  fetchWithRetry,
  fileExists,
  readJson,
  writeJson,
} from './sources/http.mjs'
import {
  DEFAULT_AREA_BATCH_SIZE,
  OVERPASS_ENDPOINTS,
  fetchOsmArchaeologyForCountry,
  fetchOsmAreasForCountry,
  filterOsmFillCandidates,
  isInViewBounds,
} from './sources/osm-archaeology.mjs'
import { joinPleiadesRow, loadPleiadesIndex } from './sources/pleiades.mjs'
import { scoreArchaeologySite } from './sources/tier.mjs'
import {
  ARCHAEOLOGY_COUNTRIES,
  SPARQL_ENDPOINT,
  fetchWikidataArchaeologyByCountry,
  fetchWikidataEntitiesByQids,
  isInAtlasBounds,
  mapArchaeologyEras,
  regionForPoint,
} from './sources/wikidata-archaeology.mjs'
import {
  buildUnescoMatchIndex,
  extractQid,
  extractWhsId,
  loadWikidataEnrichment,
  matchUnescoSite,
} from './sources/wikidata.mjs'

const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const OSM_TYPE_RANK = { node: 0, way: 1, relation: 2 }
const DEFAULT_OSM_TIMEOUT_MS = 60_000
const DEFAULT_OSM_MAX_ATTEMPTS = 4
const DEFAULT_OVERPASS_ENDPOINTS = [
  ...OVERPASS_ENDPOINTS,
  'https://overpass.private.coffee/api/interpreter',
]
const REGIONAL_OVERPASS_ENDPOINTS = Object.freeze({
  gb: ['https://overpass.atownsend.org.uk/api/interpreter'],
  ie: ['https://overpass.atownsend.org.uk/api/interpreter'],
  ch: ['https://overpass.osm.ch/api/interpreter'],
})

function pushUnique(target, values) {
  if (!Array.isArray(values)) return
  for (const value of values) {
    if (value != null && value !== '' && !target.includes(value)) {
      target.push(value)
    }
  }
}

function isBareQid(value) {
  return /^Q\d+$/i.test(String(value ?? '').trim())
}

function roundNumber(value, decimals) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

function formatPleiadesForOutput(pleiades) {
  if (!pleiades) return null
  const out = {
    id: pleiades.id,
    title: pleiades.title ?? '',
    names: Array.isArray(pleiades.names) ? pleiades.names : [],
    placeTypes: Array.isArray(pleiades.placeTypes) ? pleiades.placeTypes : [],
    reprPoint: Array.isArray(pleiades.reprPoint) ? pleiades.reprPoint : null,
    connectsWith: Array.isArray(pleiades.connectsWith) ? pleiades.connectsWith : [],
  }
  if (typeof pleiades.coordMismatchKm === 'number' && Number.isFinite(pleiades.coordMismatchKm)) {
    out.coordMismatchKm = pleiades.coordMismatchKm
  }
  return out
}

function isBetterOsmGeometry(existing, candidate) {
  if (!candidate) return false
  if (!existing) return true
  if (candidate.osmAreaHa != null) {
    if (existing.osmAreaHa == null) return true
    return candidate.osmAreaHa > existing.osmAreaHa
  }
  if (existing.osmAreaHa != null) return false
  return (OSM_TYPE_RANK[candidate.osmType] ?? -1) > (OSM_TYPE_RANK[existing.osmType] ?? -1)
}

export function parseCliArgs(argv = process.argv.slice(2)) {
  const options = {
    refresh: false,
    skipOsm: false,
    skipPleiades: false,
    enrichUnesco: true,
    explicitEnrichUnesco: false,
    countries: null,
    osmCountries: null,
    osmTimeoutMs: DEFAULT_OSM_TIMEOUT_MS,
    osmMaxAttempts: DEFAULT_OSM_MAX_ATTEMPTS,
    overpassEndpoints: null,
  }

  for (const arg of argv) {
    if (arg === '--refresh') {
      options.refresh = true
    } else if (arg === '--skip-osm') {
      options.skipOsm = true
    } else if (arg === '--skip-pleiades') {
      options.skipPleiades = true
    } else if (arg === '--enrich-unesco') {
      options.enrichUnesco = true
      options.explicitEnrichUnesco = true
    } else if (arg === '--skip-unesco') {
      options.enrichUnesco = false
    } else if (arg.startsWith('--countries=')) {
      const raw = arg.slice('--countries='.length)
      const list = raw
        .split(',')
        .map((code) => code.trim().toLowerCase())
        .filter(Boolean)
      options.countries = list.length ? [...new Set(list)] : null
    } else if (arg.startsWith('--osm-countries=')) {
      const raw = arg.slice('--osm-countries='.length)
      const list = raw
        .split(',')
        .map((code) => code.trim().toLowerCase())
        .filter(Boolean)
      options.osmCountries = list.length ? [...new Set(list)] : null
    } else if (arg.startsWith('--osm-timeout-ms=')) {
      const parsed = Number(arg.slice('--osm-timeout-ms='.length))
      if (Number.isFinite(parsed) && parsed > 0) options.osmTimeoutMs = parsed
    } else if (arg.startsWith('--osm-max-attempts=')) {
      const parsed = Number(arg.slice('--osm-max-attempts='.length))
      if (Number.isInteger(parsed) && parsed > 0) options.osmMaxAttempts = parsed
    } else if (arg.startsWith('--overpass-endpoints=')) {
      const raw = arg.slice('--overpass-endpoints='.length)
      const list = raw
        .split(',')
        .map((ep) => ep.trim())
        .filter(Boolean)
      options.overpassEndpoints = list.length ? list : null
    }
  }

  return options
}

export function selectCountries(countryIsoList, allCountries = ARCHAEOLOGY_COUNTRIES) {
  if (!countryIsoList || countryIsoList.length === 0) {
    return [...allCountries]
  }
  const byIso = new Map(allCountries.map((country) => [country.iso2.toLowerCase(), country]))
  const selected = []
  const unknown = []
  for (const raw of countryIsoList) {
    const iso2 = String(raw).trim().toLowerCase()
    const match = byIso.get(iso2)
    if (match) {
      if (!selected.includes(match)) selected.push(match)
    } else {
      unknown.push(raw)
    }
  }
  if (unknown.length) {
    throw new Error(`Unknown country ISO2 code(s): ${unknown.join(', ')}`)
  }
  return selected
}

export function deduplicateWikidataSites(countryPayloads) {
  const byId = new Map()

  for (const payload of countryPayloads ?? []) {
    const countryMeta = payload?.country ?? {}
    const countryRegion = countryMeta.region ?? null
    const sites = Array.isArray(payload?.sites) ? payload.sites : []

    for (const site of sites) {
      const id = extractQid(site?.id)
      if (!id) continue
      if (typeof site.lat !== 'number' || typeof site.lon !== 'number') continue
      if (!isInAtlasBounds(site.lat, site.lon)) continue

      const pointRegion = regionForPoint(site.lat, site.lon)
      const incomingIso2 = (site.iso2 ?? countryMeta.iso2 ?? '').toLowerCase()
      const incomingCountry = site.country ?? countryMeta.name ?? ''
      const incomingMatchesRegion = Boolean(countryRegion && pointRegion && countryRegion === pointRegion)

      const existing = byId.get(id)
      if (!existing) {
        byId.set(id, {
          id,
          name: site.name ?? id,
          country: incomingCountry,
          iso2: incomingIso2,
          countryRegion,
          matchesPointRegion: incomingMatchesRegion,
          lat: site.lat,
          lon: site.lon,
          wikipediaUrl: site.wikipediaUrl ?? null,
          pleiadesId: site.pleiadesId ?? null,
          pleiadesIds: [...(site.pleiadesIds ?? (site.pleiadesId ? [site.pleiadesId] : []))],
          periodQids: [...(site.periodQids ?? [])],
          periods: [...(site.periods ?? [])],
          cultureQids: [...(site.cultureQids ?? [])],
          cultures: [...(site.cultures ?? [])],
          classQids: [...(site.classQids ?? [])],
          classes: [...(site.classes ?? [])],
          whsIds: [...(site.whsIds ?? [])],
          areaHa: site.areaHa ?? null,
          designationQids: [...(site.designationQids ?? [])],
          designations: [...(site.designations ?? [])],
          sitelinks: Number.isFinite(Number(site.sitelinks)) ? Number(site.sitelinks) : 0,
          partOfQids: [...(site.partOfQids ?? site.parentQids ?? [])],
          hasPartQids: [...(site.hasPartQids ?? site.partQids ?? [])],
          source: 'wikidata',
        })
        continue
      }

      // Prefer metropolitan country when a site appears under both an overseas/colonial state and its own region
      if (!existing.matchesPointRegion && incomingMatchesRegion) {
        existing.country = incomingCountry
        existing.iso2 = incomingIso2
        existing.countryRegion = countryRegion
        existing.matchesPointRegion = true
      }

      if (isBareQid(existing.name) && site.name && !isBareQid(site.name)) {
        existing.name = site.name
      }
      if (!existing.wikipediaUrl && site.wikipediaUrl) {
        existing.wikipediaUrl = site.wikipediaUrl
      }
      if (!existing.pleiadesId && site.pleiadesId) {
        existing.pleiadesId = site.pleiadesId
      }
      if (existing.areaHa == null && site.areaHa != null) {
        existing.areaHa = site.areaHa
      }
      const incomingSitelinks = Number.isFinite(Number(site.sitelinks)) ? Number(site.sitelinks) : 0
      if (incomingSitelinks > existing.sitelinks) {
        existing.sitelinks = incomingSitelinks
      }

      pushUnique(existing.pleiadesIds, site.pleiadesIds ?? (site.pleiadesId ? [site.pleiadesId] : []))
      pushUnique(existing.periodQids, site.periodQids)
      pushUnique(existing.periods, site.periods)
      pushUnique(existing.cultureQids, site.cultureQids)
      pushUnique(existing.cultures, site.cultures)
      pushUnique(existing.classQids, site.classQids)
      pushUnique(existing.classes, site.classes)
      pushUnique(existing.whsIds, site.whsIds)
      pushUnique(existing.designationQids, site.designationQids)
      pushUnique(existing.designations, site.designations)
      pushUnique(existing.partOfQids, site.partOfQids ?? site.parentQids)
      pushUnique(existing.hasPartQids, site.hasPartQids ?? site.partQids)
    }
  }

  return byId
}

export async function fetchUnescoComponentArchLinks({
  localUnescoIds,
  cachePath,
  refresh = false,
  fetchFn = fetchWithRetry,
} = {}) {
  if (cachePath && !refresh && (await fileExists(cachePath))) {
    const cached = await readJson(cachePath)
    if (cached && typeof cached.byUnescoId === 'object') {
      return cached.byUnescoId
    }
  }

  const localSet = new Set([...(localUnescoIds ?? [])].map((id) => extractWhsId(id) ?? String(id)))
  const query = `
    SELECT DISTINCT ?comp ?whs ?partOf WHERE {
      ?comp wdt:P757 ?whs .
      FILTER(CONTAINS(?whs, "-"))
      ?comp wdt:P361 ?partOf .
      ?partOf wdt:P31 wd:Q839954 .
    }
  `

  const response = await fetchFn(SPARQL_ENDPOINT, {
    method: 'POST',
    headers: {
      Accept: 'application/sparql-results+json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': WIKI_UA,
    },
    body: new URLSearchParams({ query, format: 'json' }),
  })
  const json = await response.json()
  const byUnescoId = {}

  for (const row of json?.results?.bindings ?? []) {
    const unescoId = extractWhsId(row.whs?.value)
    if (!unescoId || (localSet.size > 0 && !localSet.has(unescoId))) continue
    const compQid = extractQid(row.comp?.value)
    const partOfQid = extractQid(row.partOf?.value)
    if (!byUnescoId[unescoId]) byUnescoId[unescoId] = []
    if (compQid && !byUnescoId[unescoId].includes(compQid)) byUnescoId[unescoId].push(compQid)
    if (partOfQid && !byUnescoId[unescoId].includes(partOfQid)) byUnescoId[unescoId].push(partOfQid)
  }

  if (cachePath) {
    await writeJson(cachePath, {
      retrievedAt: new Date().toISOString(),
      license: 'CC0 1.0',
      source: SPARQL_ENDPOINT,
      byUnescoId,
    })
  }

  return byUnescoId
}

export function enrichUnescoRows({
  enrichmentRows,
  coreRows = [],
  wikidataByQid = {},
  componentLinksByUnescoId = {},
  pleiadesIndex = null,
} = {}) {
  const coreById = new Map((coreRows ?? []).map((site) => [String(site.id), site]))
  const mismatches = []
  let withPleiades = 0
  let withArchaeologyClass = 0

  const enriched = (enrichmentRows ?? []).map((row) => {
    const id = String(row.id)
    const qid = extractQid(row.wikidataId)
    const wd = qid ? wikidataByQid[qid] ?? null : null
    const core = coreById.get(id) ?? null

    const pleiadesId = wd?.pleiadesId ?? row.pleiadesId ?? null
    const periods = [...(wd?.periods ?? row.periods ?? [])]
    const periodQids = [...(wd?.periodQids ?? row.periodQids ?? [])]
    const cultures = [...(wd?.cultures ?? row.cultures ?? [])]
    const cultureQids = [...(wd?.cultureQids ?? row.cultureQids ?? [])]
    const classes = [...(wd?.classes ?? row.classes ?? [])]
    const classQids = [...(wd?.classQids ?? row.classQids ?? [])]
    const areaHa = wd?.areaHa ?? row.areaHa ?? null
    const designations = [...(wd?.designations ?? row.designations ?? [])]
    const designationQids = [...(wd?.designationQids ?? row.designationQids ?? [])]
    const sitelinks = wd?.sitelinks ?? row.sitelinks ?? null
    const partOfQids = [...(wd?.partOfQids ?? row.partOfQids ?? [])]
    const hasPartQids = [...(wd?.hasPartQids ?? row.hasPartQids ?? [])]
    pushUnique(hasPartQids, componentLinksByUnescoId[id] ?? [])

    if (classQids.includes('Q839954')) withArchaeologyClass += 1

    const eras = mapArchaeologyEras({ periodQids, cultureQids, classQids })

    let pleiades = null
    if (pleiadesIndex) {
      if (pleiadesId) {
        const joined = joinPleiadesRow(
          {
            id: qid ?? id,
            name: core?.name ?? '',
            lat: core?.representative?.lat,
            lon: core?.representative?.lon,
            pleiadesId,
          },
          pleiadesIndex,
        )
        pleiades = formatPleiadesForOutput(joined.pleiades)
        if (pleiades) withPleiades += 1
        if (joined.mismatch) {
          mismatches.push({ ...joined.mismatch, scope: 'unesco', unescoId: id })
        }
      }
    } else if (
      row.pleiades &&
      (!pleiadesId || String(row.pleiades.id) === String(pleiadesId))
    ) {
      pleiades = formatPleiadesForOutput(row.pleiades)
      if (pleiades) withPleiades += 1
    }

    const isSerialWhs = (core?.components?.length ?? 0) > 1
    const scoring = scoreArchaeologySite({
      areaHa,
      osmAreaHa: null,
      osmType: null,
      classQids,
      pleiadesPlaceTypes: pleiades?.placeTypes ?? [],
      isSerialWhs,
      isUnesco: true,
      sitelinks: sitelinks ?? 0,
      designations,
      designationQids,
    })

    return {
      ...row,
      pleiadesId: pleiades?.id ?? pleiadesId,
      pleiades,
      eras,
      periods,
      periodQids,
      cultures,
      cultureQids,
      classes,
      classQids,
      areaHa,
      designations,
      sitelinks,
      partOfQids,
      hasPartQids,
      sizeScore: scoring.sizeScore,
      materialityScore: scoring.materialityScore,
      tier: scoring.tier,
      tierReasons: scoring.tierReasons,
    }
  })

  return {
    enriched,
    stats: {
      total: enriched.length,
      withPleiades,
      withArchaeologyClass,
      coordMismatches: mismatches.length,
    },
    mismatches,
  }
}

export function sortArchaeologyCoreRows(rows) {
  return [...rows].sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier
    const byName = a.name.localeCompare(b.name, 'en')
    if (byName !== 0) return byName
    return a.id.localeCompare(b.id, 'en')
  })
}

export function buildBenchmarkSummary(archaeologySites, unescoEnrichment = []) {
  const archById = new Map((archaeologySites ?? []).map((site) => [site.id, site]))
  const unescoByQid = new Map(
    (unescoEnrichment ?? [])
      .filter((row) => row?.wikidataId)
      .map((row) => [extractQid(row.wikidataId), row]),
  )

  function summarize(qid) {
    const arch = archById.get(qid) ?? null
    const unesco = unescoByQid.get(qid) ?? null
    if (!arch && !unesco) {
      return { id: qid, presentInArchaeology: false, presentInUnesco: false }
    }
    return {
      id: qid,
      presentInArchaeology: Boolean(arch),
      presentInUnesco: Boolean(unesco),
      name: arch?.name ?? null,
      source: arch?.source ?? null,
      unescoId: arch?.unescoId ?? (unesco ? String(unesco.id) : null),
      tier: arch?.tier ?? unesco?.tier ?? null,
      sizeScore: arch?.sizeScore ?? unesco?.sizeScore ?? null,
      materialityScore: arch?.materialityScore ?? unesco?.materialityScore ?? null,
      tierReasons: arch?.tierReasons ?? unesco?.tierReasons ?? [],
      areaHa: arch?.areaHa ?? unesco?.areaHa ?? null,
      osmAreaHa: arch?.osmAreaHa ?? null,
      pleiadesId: arch?.pleiadesId ?? unesco?.pleiadesId ?? null,
      eras: arch?.eras ?? unesco?.eras ?? [],
      sitelinks: arch?.sitelinks ?? unesco?.sitelinks ?? null,
    }
  }

  const stonehenge = summarize('Q39671')
  const pompeii = summarize('Q43332')
  const epidaurusSanctuary = summarize('Q7698713')
  const epidaurusPolis = summarize('Q233576')
  const mesaVerde = summarize('Q237128')
  const zennorQuoit = summarize('Q189652')
  const chunQuoit = summarize('Q1091060')

  const stonehengeOk =
    stonehenge.presentInArchaeology &&
    stonehenge.unescoId === '373' &&
    (stonehenge.tier === 4 || stonehenge.tier === 5)

  const pompeiiOk =
    pompeii.presentInArchaeology &&
    pompeii.unescoId === '829' &&
    pompeii.tier === 5

  const epidaurusOk =
    (epidaurusSanctuary.presentInArchaeology && epidaurusSanctuary.unescoId === '491') ||
    (epidaurusPolis.presentInArchaeology && epidaurusPolis.unescoId === '491')

  const mesaVerdeOk = mesaVerde.presentInArchaeology && mesaVerde.tier === 5

  const quoitsOk =
    stonehenge.presentInArchaeology &&
    zennorQuoit.presentInArchaeology &&
    chunQuoit.presentInArchaeology &&
    typeof stonehenge.tier === 'number' &&
    typeof zennorQuoit.tier === 'number' &&
    typeof chunQuoit.tier === 'number' &&
    stonehenge.tier - zennorQuoit.tier >= 2 &&
    stonehenge.tier - chunQuoit.tier >= 2

  return {
    stonehenge,
    pompeii,
    epidaurus: {
      sanctuary: epidaurusSanctuary,
      polis: epidaurusPolis,
    },
    mesaVerde,
    zennorQuoit,
    chunQuoit,
    checks: {
      stonehengeLinksUnesco373AndTier4Or5: stonehengeOk,
      pompeiiLinksUnesco829AndTier5: pompeiiOk,
      epidaurusLinksUnesco491: epidaurusOk,
      mesaVerdeTier5: mesaVerdeOk,
      quoitsAtLeastTwoTiersBelowStonehenge: quoitsOk,
      allPassed: stonehengeOk && pompeiiOk && epidaurusOk && mesaVerdeOk && quoitsOk,
    },
  }
}

export function assembleArchaeologyRows({
  wikidataById,
  osmFillCandidates = [],
  osmWikidataMetaByQid = {},
  osmGeometryByQid = {},
  unescoIndex,
  pleiadesIndex = null,
} = {}) {
  const combined = new Map()

  for (const [id, site] of wikidataById.entries()) {
    combined.set(id, { ...site, source: 'wikidata' })
  }

  for (const candidate of osmFillCandidates) {
    const id = extractQid(candidate.qid ?? candidate.id)
    if (!id || combined.has(id)) continue

    const meta = osmWikidataMetaByQid[id] ?? null
    const useWdCoord =
      meta &&
      typeof meta.lat === 'number' &&
      typeof meta.lon === 'number' &&
      isInAtlasBounds(meta.lat, meta.lon)

    const lat = useWdCoord ? meta.lat : candidate.lat
    const lon = useWdCoord ? meta.lon : candidate.lon
    if (!isInAtlasBounds(lat, lon)) continue

    const metaName = meta?.name && !isBareQid(meta.name) ? meta.name : null
    combined.set(id, {
      id,
      name: metaName ?? candidate.name,
      country: candidate.country ?? meta?.country ?? '',
      iso2: String(candidate.iso2 ?? meta?.iso2 ?? '').toLowerCase(),
      lat,
      lon,
      wikipediaUrl: candidate.wikipediaUrl ?? meta?.wikipediaUrl ?? null,
      pleiadesId: meta?.pleiadesId ?? null,
      periodQids: [...(meta?.periodQids ?? [])],
      periods: [...(meta?.periods ?? [])],
      cultureQids: [...(meta?.cultureQids ?? [])],
      cultures: [...(meta?.cultures ?? [])],
      classQids: [...(meta?.classQids ?? [])],
      classes: [...(meta?.classes ?? [])],
      whsIds: [...(meta?.whsIds ?? [])],
      areaHa: meta?.areaHa ?? null,
      designationQids: [...(meta?.designationQids ?? [])],
      designations: [...(meta?.designations ?? [])],
      sitelinks: Number.isFinite(Number(meta?.sitelinks)) ? Number(meta.sitelinks) : 0,
      partOfQids: [...(meta?.partOfQids ?? meta?.parentQids ?? [])],
      hasPartQids: [...(meta?.hasPartQids ?? meta?.partQids ?? [])],
      osmAreaHa: candidate.osmAreaHa ?? null,
      osmType: candidate.osmType ?? null,
      source: 'osm',
    })
  }

  const rows = []
  const coordMismatches = []
  const unescoMatchesByRule = {}
  let pleiadesJoins = 0
  let osmAreaMatches = 0

  for (const item of combined.values()) {
    const geom = osmGeometryByQid[item.id] ?? null
    const rawOsmAreaHa =
      item.osmAreaHa != null
        ? item.osmAreaHa
        : geom?.osmAreaHa != null
          ? geom.osmAreaHa
          : null
    const osmAreaHa = rawOsmAreaHa != null && rawOsmAreaHa > 0 ? roundNumber(rawOsmAreaHa, 4) : null
    const osmType = item.osmType ?? geom?.osmType ?? null
    if (osmAreaHa != null) osmAreaMatches += 1

    const unescoMatch = matchUnescoSite(
      {
        id: item.id,
        whsIds: item.whsIds,
        partOfQids: item.partOfQids,
        hasPartQids: item.hasPartQids,
      },
      unescoIndex,
    )
    if (unescoMatch) {
      unescoMatchesByRule[unescoMatch.matchedBy] =
        (unescoMatchesByRule[unescoMatch.matchedBy] ?? 0) + 1
    }

    let pleiades = null
    if (pleiadesIndex && item.pleiadesId) {
      const joined = joinPleiadesRow(item, pleiadesIndex)
      pleiades = formatPleiadesForOutput(joined.pleiades)
      if (pleiades) pleiadesJoins += 1
      if (joined.mismatch) {
        coordMismatches.push({ ...joined.mismatch, scope: 'archaeology' })
      }
    }

    const eras = mapArchaeologyEras({
      periodQids: item.periodQids,
      cultureQids: item.cultureQids,
      classQids: item.classQids,
    })

    const scoring = scoreArchaeologySite({
      areaHa: item.areaHa,
      osmAreaHa,
      osmType,
      classQids: item.classQids,
      pleiadesPlaceTypes: pleiades?.placeTypes ?? [],
      isSerialWhs: false,
      isUnesco: Boolean(unescoMatch),
      sitelinks: item.sitelinks ?? 0,
      designations: item.designations ?? [],
      designationQids: item.designationQids ?? [],
    })

    rows.push({
      id: item.id,
      name: item.name,
      country: item.country,
      iso2: String(item.iso2 ?? '').toLowerCase(),
      lat: roundNumber(item.lat, 6),
      lon: roundNumber(item.lon, 6),
      eras,
      periods: item.periods ?? [],
      cultures: item.cultures ?? [],
      classes: item.classes ?? [],
      classQids: item.classQids ?? [],
      areaHa: item.areaHa != null ? roundNumber(item.areaHa, 4) : null,
      osmAreaHa,
      designations: item.designations ?? [],
      sitelinks: item.sitelinks ?? 0,
      sizeScore: scoring.sizeScore,
      materialityScore: scoring.materialityScore,
      tier: scoring.tier,
      tierReasons: scoring.tierReasons,
      pleiadesId: pleiades?.id ?? item.pleiadesId ?? null,
      pleiades,
      unescoId: unescoMatch?.unescoId ?? null,
      wikipediaUrl: item.wikipediaUrl ?? null,
      source: item.source === 'osm' ? 'osm' : 'wikidata',
    })
  }

  return {
    rows: sortArchaeologyCoreRows(rows),
    coordMismatches,
    unescoMatchesByRule,
    pleiadesJoins,
    osmAreaMatches,
  }
}

export function buildArchaeologyReport({
  options,
  rows,
  unescoEnrichment,
  unescoStats,
  unescoMismatches = [],
  archMismatches = [],
  unescoMatchesByRule = {},
  pleiadesJoins = 0,
  osmAreaMatches = 0,
  warnings = [],
  timingsMs = {},
} = {}) {
  const byTier = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  const byEra = { prehistoric: 0, greek: 0, roman: 0, other: 0 }
  const byCountry = {}

  let wikidataSites = 0
  let osmFillSites = 0
  let unescoOverlaps = 0

  for (const row of rows ?? []) {
    byTier[row.tier] = (byTier[row.tier] ?? 0) + 1
    for (const era of row.eras ?? ['other']) {
      byEra[era] = (byEra[era] ?? 0) + 1
    }
    if (row.source === 'osm') osmFillSites += 1
    else wikidataSites += 1
    if (row.unescoId) unescoOverlaps += 1

    const countryName = row.country || row.iso2 || 'Unknown'
    if (!byCountry[countryName]) {
      byCountry[countryName] = {
        iso2: row.iso2,
        total: 0,
        wikidata: 0,
        osm: 0,
        unesco: 0,
        pleiades: 0,
      }
    }
    const bucket = byCountry[countryName]
    bucket.total += 1
    if (row.source === 'osm') bucket.osm += 1
    else bucket.wikidata += 1
    if (row.unescoId) bucket.unesco += 1
    if (row.pleiades) bucket.pleiades += 1
  }

  const sortedByCountry = Object.fromEntries(
    Object.entries(byCountry).sort(([a], [b]) => a.localeCompare(b, 'en')),
  )

  const coordMismatches = [...archMismatches, ...unescoMismatches].sort(
    (a, b) => (b.distanceKm ?? 0) - (a.distanceKm ?? 0),
  )

  return {
    retrievedAt: new Date().toISOString(),
    options: {
      refresh: Boolean(options?.refresh),
      skipOsm: Boolean(options?.skipOsm),
      skipPleiades: Boolean(options?.skipPleiades),
      enrichUnesco: Boolean(options?.enrichUnesco),
      countries: options?.countries ?? null,
      osmCountries: options?.osmCountries ?? null,
    },
    totals: {
      sites: rows.length,
      wikidataSites,
      osmFillSites,
      osmAreaMatches,
      pleiadesJoins,
      unescoOverlaps,
      coordMismatches: coordMismatches.length,
      unescoEnriched: unescoStats?.total ?? unescoEnrichment.length,
      unescoWithPleiades: unescoStats?.withPleiades ?? 0,
      unescoWithArchaeologyClass: unescoStats?.withArchaeologyClass ?? 0,
    },
    byTier,
    byEra,
    byCountry: sortedByCountry,
    unescoMatchesByRule,
    coordMismatches,
    warnings,
    timingsMs,
    benchmarks: buildBenchmarkSummary(rows, unescoEnrichment),
  }
}

export async function runArchaeologyIngest(
  options = {},
  {
    rootDir = ROOT_DIR,
    countriesList = ARCHAEOLOGY_COUNTRIES,
    logger = console,
    deps = {},
  } = {},
) {
  const startedAt = Date.now()
  const timingsMs = {}
  const warnings = []

  const publicDataDir = join(rootDir, 'public', 'data')
  const rawRoot = join(rootDir, 'data', 'raw')
  const wikidataRawDir = join(rawRoot, 'wikidata')
  const wikidataArchCacheDir = join(wikidataRawDir, 'archaeology')
  const pleiadesCacheDir = join(rawRoot, 'pleiades')
  const osmCacheDir = join(rawRoot, 'osm', 'archaeology')

  const loadWikidataEnrichmentImpl = deps.loadWikidataEnrichment ?? loadWikidataEnrichment
  const fetchUnescoComponentArchLinksImpl =
    deps.fetchUnescoComponentArchLinks ?? fetchUnescoComponentArchLinks
  const loadPleiadesIndexImpl = deps.loadPleiadesIndex ?? loadPleiadesIndex
  const fetchWikidataArchaeologyByCountryImpl =
    deps.fetchWikidataArchaeologyByCountry ?? fetchWikidataArchaeologyByCountry
  const fetchWikidataEntitiesByQidsImpl =
    deps.fetchWikidataEntitiesByQids ?? fetchWikidataEntitiesByQids
  const fetchOsmArchaeologyForCountryImpl =
    deps.fetchOsmArchaeologyForCountry ?? fetchOsmArchaeologyForCountry
  const fetchOsmAreasForCountryImpl = deps.fetchOsmAreasForCountry ?? fetchOsmAreasForCountry

  const selectedCountries = selectCountries(options.countries, countriesList)
  const refresh = Boolean(options.refresh)
  const skipOsm = Boolean(options.skipOsm)
  const skipPleiades = Boolean(options.skipPleiades)
  const enrichUnesco = options.enrichUnesco !== false

  await mkdir(publicDataDir, { recursive: true })
  await ensureDir(wikidataArchCacheDir)

  // Load Pleiades index first so both UNESCO enrichment and archaeology rows can join against it
  let pleiadesIndex = null
  if (!skipPleiades) {
    const t0 = Date.now()
    logger.log?.('Loading Pleiades dump index...')
    try {
      pleiadesIndex = await loadPleiadesIndexImpl({
        cacheDir: pleiadesCacheDir,
        refresh,
      })
      logger.log?.(`Loaded Pleiades index (${pleiadesIndex?.size ?? 0} places).`)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      warnings.push({ stage: 'pleiades', error: msg })
      logger.warn?.(`Pleiades load failed (continuing without Pleiades): ${msg}`)
    }
    timingsMs.pleiades = Date.now() - t0
  }

  // Step 1: Load and enrich UNESCO sites.enrichment.json
  const tUnesco = Date.now()
  const sitesEnrichmentPath = join(publicDataDir, 'sites.enrichment.json')
  const sitesCorePath = join(publicDataDir, 'sites.core.json')
  const rawUnescoEnrichment = (await fileExists(sitesEnrichmentPath))
    ? await readJson(sitesEnrichmentPath)
    : []
  const unescoCoreRows = (await fileExists(sitesCorePath)) ? await readJson(sitesCorePath) : []

  let unescoEnrichment = rawUnescoEnrichment
  let unescoStats = { total: rawUnescoEnrichment.length, withPleiades: 0, withArchaeologyClass: 0 }
  let unescoMismatches = []

  if (enrichUnesco && rawUnescoEnrichment.length > 0) {
    logger.log?.(`Enriching ${rawUnescoEnrichment.length} UNESCO sites from Wikidata...`)
    const unescoWdCachePath = join(wikidataRawDir, 'unesco-enrichment.json')
    let unescoWdByQid = null
    if (!refresh && (await fileExists(unescoWdCachePath))) {
      const cached = await readJson(unescoWdCachePath)
      if (cached?.byQid && typeof cached.byQid === 'object') {
        unescoWdByQid = cached.byQid
      }
    }
    if (!unescoWdByQid) {
      const qids = rawUnescoEnrichment.map((row) => row.wikidataId).filter(Boolean)
      unescoWdByQid = await loadWikidataEnrichmentImpl(qids)
      await writeJson(unescoWdCachePath, {
        retrievedAt: new Date().toISOString(),
        license: 'CC0 1.0',
        source: SPARQL_ENDPOINT,
        byQid: unescoWdByQid,
      })
    }

    let componentLinksByUnescoId = {}
    try {
      componentLinksByUnescoId = await fetchUnescoComponentArchLinksImpl({
        localUnescoIds: rawUnescoEnrichment.map((row) => row.id),
        cachePath: join(wikidataRawDir, 'unesco-component-links.json'),
        refresh,
      })
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      warnings.push({ stage: 'unesco-component-links', error: msg })
      logger.warn?.(`UNESCO component links lookup failed: ${msg}`)
    }

    const result = enrichUnescoRows({
      enrichmentRows: rawUnescoEnrichment,
      coreRows: unescoCoreRows,
      wikidataByQid: unescoWdByQid,
      componentLinksByUnescoId,
      pleiadesIndex,
    })
    unescoEnrichment = result.enriched
    unescoStats = result.stats
    unescoMismatches = result.mismatches

    await writeFile(sitesEnrichmentPath, JSON.stringify(unescoEnrichment), 'utf8')
    logger.log?.(
      `Updated sites.enrichment.json (${unescoStats.total} rows, ${unescoStats.withPleiades} Pleiades joins, ${unescoStats.withArchaeologyClass} Q839954).`,
    )
  }
  timingsMs.unescoEnrichment = Date.now() - tUnesco

  // Step 2: Build UNESCO match index
  const unescoIndex = buildUnescoMatchIndex(unescoEnrichment)

  // Step 3: Fetch Wikidata archaeology per country
  const tWdArch = Date.now()
  logger.log?.(`Fetching Wikidata archaeology for ${selectedCountries.length} countries...`)
  const countryPayloads = []
  for (let i = 0; i < selectedCountries.length; i += 1) {
    const country = selectedCountries[i]
    try {
      const payload = await fetchWikidataArchaeologyByCountryImpl({
        country,
        cacheDir: wikidataArchCacheDir,
        refresh,
      })
      countryPayloads.push(payload)
      logger.log?.(
        `  [WD ${i + 1}/${selectedCountries.length}] ${country.name} (${country.iso2}): ${payload?.sites?.length ?? 0} sites${payload?.paginated ? ' (paginated)' : ''}`,
      )
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      warnings.push({
        stage: 'wikidata-archaeology',
        country: country.name,
        iso2: country.iso2,
        error: msg,
      })
      logger.warn?.(`  [WD ${i + 1}/${selectedCountries.length}] ${country.name} failed: ${msg}`)
    }
  }
  const wikidataById = deduplicateWikidataSites(countryPayloads)
  logger.log?.(`Deduplicated Wikidata archaeology sites: ${wikidataById.size}`)
  timingsMs.wikidataArchaeology = Date.now() - tWdArch

  // Step 5: Serial OSM Overpass fill and batched polygon areas
  const osmGeometryByQid = {}
  let osmFillCandidates = []
  let osmWikidataMetaByQid = {}

  if (!skipOsm) {
    const tOsm = Date.now()
    const baseEndpoints = options.overpassEndpoints ?? DEFAULT_OVERPASS_ENDPOINTS
    const osmFilterSet = options.osmCountries ? new Set(options.osmCountries.map((c) => c.toLowerCase())) : null
    const osmCountries = osmFilterSet
      ? selectedCountries.filter((country) => osmFilterSet.has(country.iso2.toLowerCase()))
      : selectedCountries
    if (osmFilterSet) {
      const skippedOsmCountries = selectedCountries
        .filter((country) => !osmFilterSet.has(country.iso2.toLowerCase()))
        .map((country) => country.iso2.toLowerCase())
      if (skippedOsmCountries.length > 0) {
        warnings.push({
          stage: 'osm-skipped',
          skippedCount: skippedOsmCountries.length,
          skippedIso2: skippedOsmCountries,
          reason: `OSM Overpass restricted via --osm-countries=${options.osmCountries.join(',')}`,
        })
      }
    }
    const rawOsmCandidates = []

    logger.log?.(`Running serial OSM Overpass fill & area lookups for ${osmCountries.length} countries...`)
    for (let i = 0; i < osmCountries.length; i += 1) {
      const country = osmCountries[i]
      const isoLower = country.iso2.toLowerCase()
      const regional = options.overpassEndpoints ? [] : (REGIONAL_OVERPASS_ENDPOINTS[isoLower] ?? [])
      const overpassOptions = {
        endpoints: [...new Set([...regional, ...baseEndpoints])],
        timeoutMs: options.osmTimeoutMs ?? DEFAULT_OSM_TIMEOUT_MS,
        maxAttempts: options.osmMaxAttempts ?? DEFAULT_OSM_MAX_ATTEMPTS,
        minIntervalMs: 2500,
      }

      try {
        const osmRows = await fetchOsmArchaeologyForCountryImpl({
          iso2: country.iso2,
          country: country.name,
          cacheDir: osmCacheDir,
          refresh,
          overpassOptions,
        })
        let newCandidates = 0
        for (const row of osmRows ?? []) {
          const qid = extractQid(row.qid)
          if (!qid) continue
          const geom = {
            osmAreaHa: row.osmAreaHa ?? null,
            osmType: row.osmType ?? null,
            osmId: row.osmId ?? null,
          }
          if (isBetterOsmGeometry(osmGeometryByQid[qid], geom)) {
            osmGeometryByQid[qid] = geom
          }
          if (!wikidataById.has(qid) && row.name && isInViewBounds(row.lat, row.lon)) {
            rawOsmCandidates.push(row)
            newCandidates += 1
          }
        }
        logger.log?.(
          `  [OSM fill ${i + 1}/${osmCountries.length}] ${country.name} (${country.iso2}): ${osmRows?.length ?? 0} rows (${newCandidates} fill candidates)`,
        )
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        warnings.push({
          stage: 'osm-fill',
          country: country.name,
          iso2: isoLower,
          error: msg,
        })
        logger.warn?.(`  [OSM fill ${i + 1}/${osmCountries.length}] ${country.name} failed: ${msg}`)
      }

      // Batched OSM polygon area lookup for Wikidata rows in this country lacking areaHa and polygon osmAreaHa
      const missingAreaQids = []
      for (const site of wikidataById.values()) {
        if (site.iso2 !== isoLower) continue
        if (site.areaHa != null) continue
        if (osmGeometryByQid[site.id]?.osmAreaHa != null) continue
        missingAreaQids.push(site.id)
      }

      if (missingAreaQids.length > 0) {
        const areaBatchSize =
          Number.isInteger(options.areaBatchSize) && options.areaBatchSize > 0
            ? options.areaBatchSize
            : DEFAULT_AREA_BATCH_SIZE
        const batches = chunk(missingAreaQids, areaBatchSize)
        let countryAreasFound = 0
        let resetAreaCache = refresh
        for (let b = 0; b < batches.length; b += 1) {
          try {
            const areaMap = await fetchOsmAreasForCountryImpl({
              iso2: country.iso2,
              country: country.name,
              qids: batches[b],
              cacheDir: osmCacheDir,
              refresh: resetAreaCache,
              batchSize: areaBatchSize,
              overpassOptions,
            })
            resetAreaCache = false
            for (const [qid, geom] of Object.entries(areaMap ?? {})) {
              if (isBetterOsmGeometry(osmGeometryByQid[qid], geom)) {
                osmGeometryByQid[qid] = geom
                if (geom?.osmAreaHa != null) countryAreasFound += 1
              }
            }
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error)
            warnings.push({
              stage: 'osm-areas',
              country: country.name,
              iso2: isoLower,
              batchIndex: b,
              batchSize: batches[b].length,
              error: msg,
            })
            logger.warn?.(
              `  [OSM areas ${i + 1}/${osmCountries.length}] ${country.name} batch ${b + 1}/${batches.length} failed: ${msg}`,
            )
          }
        }
        logger.log?.(
          `  [OSM areas ${i + 1}/${osmCountries.length}] ${country.name}: queried ${missingAreaQids.length} QIDs in ${batches.length} batch(es), ${countryAreasFound} polygon areas`,
        )
      }
    }

    const candidateQids = [...new Set(rawOsmCandidates.map((row) => extractQid(row.qid)).filter(Boolean))]
    if (candidateQids.length > 0) {
      logger.log?.(`Looking up Wikidata metadata for ${candidateQids.length} OSM fill candidates...`)
      try {
        const wdMeta = await fetchWikidataEntitiesByQidsImpl({
          qids: candidateQids,
          cacheDir: wikidataArchCacheDir,
          refresh,
        })
        osmWikidataMetaByQid = wdMeta?.byId ?? {}
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        warnings.push({ stage: 'osm-wikidata-lookup', candidateCount: candidateQids.length, error: msg })
        logger.warn?.(`Wikidata metadata lookup for OSM candidates failed: ${msg}`)
      }
    }

    osmFillCandidates = filterOsmFillCandidates(rawOsmCandidates, {
      existingQids: new Set(wikidataById.keys()),
      wikidataMetaByQid: osmWikidataMetaByQid,
    })
    logger.log?.(`Accepted OSM fill sites: ${osmFillCandidates.length}`)
    timingsMs.osm = Date.now() - tOsm
  }

  // Step 6 & 7: Assemble, match UNESCO, join Pleiades, score, sort, and emit
  const tAssemble = Date.now()
  const assembled = assembleArchaeologyRows({
    wikidataById,
    osmFillCandidates,
    osmWikidataMetaByQid,
    osmGeometryByQid,
    unescoIndex,
    pleiadesIndex,
  })
  timingsMs.assemble = Date.now() - tAssemble
  timingsMs.total = Date.now() - startedAt

  const report = buildArchaeologyReport({
    options: { ...options, enrichUnesco },
    rows: assembled.rows,
    unescoEnrichment,
    unescoStats,
    unescoMismatches,
    archMismatches: assembled.coordMismatches,
    unescoMatchesByRule: assembled.unescoMatchesByRule,
    pleiadesJoins: assembled.pleiadesJoins,
    osmAreaMatches: assembled.osmAreaMatches,
    warnings,
    timingsMs,
  })

  const corePath = join(publicDataDir, 'archaeology.core.json')
  const reportPath = join(publicDataDir, 'archaeology-report.json')
  await writeFile(corePath, JSON.stringify(assembled.rows), 'utf8')
  await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8')

  return {
    rows: assembled.rows,
    report,
    unescoEnrichment,
    corePath,
    reportPath,
  }
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2))
  const { report } = await runArchaeologyIngest(options)
  console.log(
    JSON.stringify(
      {
        totals: report.totals,
        byTier: report.byTier,
        byEra: report.byEra,
        unescoMatchesByRule: report.unescoMatchesByRule,
        warningsCount: report.warnings.length,
        timingsMs: report.timingsMs,
        benchmarkChecks: report.benchmarks.checks,
      },
      null,
      2,
    ),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error)
    process.exit(1)
  })
}
