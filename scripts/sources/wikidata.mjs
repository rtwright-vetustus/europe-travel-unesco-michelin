import { join } from 'node:path'
import {
  WIKI_UA,
  chunk,
  ensureDir,
  fetchWithRetry,
  fileExists,
  readJson,
  sleep,
  writeJson,
} from './http.mjs'

const SPARQL = 'https://query.wikidata.org/sparql'
const SCHEMA_VERSION = 2
const DEFAULT_CHUNK_SIZE = 50
const DEFAULT_DELAY_MS = 350
const UNITLESS_QID = 'Q199'

export const AREA_UNIT_TO_HA = Object.freeze({
  Q35852: 1, // hectare
  Q712226: 100, // square kilometre
  Q25343: 0.0001, // square metre
  Q185078: 0.01, // are
  Q81292: 0.40468564224, // acre
  Q232291: 258.9988110336, // square mile
})

function roundClean(value) {
  return Number(value.toPrecision(12))
}

function parsePoint(value) {
  if (!value) return null
  const match = String(value).match(/Point\(([-\d.]+) ([-\d.]+)\)/)
  if (!match) return null
  return { lon: Number(match[1]), lat: Number(match[2]) }
}

function commonsFileFromImage(imageUrl) {
  if (!imageUrl) return null
  const decoded = decodeURIComponent(String(imageUrl))
  const parts = decoded.split('/')
  return parts[parts.length - 1] || null
}

export function extractQid(value) {
  if (!value) return null
  const match = String(value)
    .trim()
    .match(/^(?:https?:\/\/www\.wikidata\.org\/entity\/|wd:)?(Q\d+)$/i)
  return match ? match[1].toUpperCase() : null
}

export function extractWhsId(rawWhs) {
  if (rawWhs === null || rawWhs === undefined) return null
  const match = String(rawWhs).trim().match(/^0*(\d+)/)
  return match ? match[1] : null
}

export function convertAreaToHa(rawValue, rawUnit) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return null
  const amount = Number(rawValue)
  if (!Number.isFinite(amount) || amount <= 0) return null
  const unitQid = extractQid(rawUnit)
  if (!unitQid || unitQid === UNITLESS_QID) return null
  const factor = AREA_UNIT_TO_HA[unitQid]
  if (!factor) return null
  return roundClean(amount * factor)
}

export function parseAreaQuantity(rawValue, rawUnit) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return null
  const amount = Number(rawValue)
  if (!Number.isFinite(amount) || amount <= 0) return null
  const unitQid = extractQid(rawUnit)
  if (!unitQid || unitQid === UNITLESS_QID) return null
  return {
    areaValue: amount,
    areaUnitQid: unitQid,
    areaHa: convertAreaToHa(amount, unitQid),
  }
}

function emptyEnrichmentFields() {
  return {
    pleiadesId: null,
    periods: [],
    periodQids: [],
    cultures: [],
    cultureQids: [],
    classes: [],
    classQids: [],
    areaValue: null,
    areaUnitQid: null,
    areaHa: null,
    designations: [],
    designationQids: [],
    sitelinks: null,
    partOfQids: [],
    hasPartQids: [],
  }
}

function pushUnique(list, value) {
  if (value && !list.includes(value)) list.push(value)
}

function cleanLabel(rawLabel) {
  if (!rawLabel) return null
  const trimmed = String(rawLabel).trim()
  if (!trimmed || /^Q\d+$/i.test(trimmed)) return null
  return trimmed
}

function parseSitelinks(rawValue) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return null
  const num = Number(rawValue)
  if (!Number.isInteger(num) || num < 0) return null
  return num
}

export function buildUnescoEnrichmentQuery(qids) {
  const uniqueQids = [...new Set((qids ?? []).map(extractQid).filter(Boolean))]
  if (!uniqueQids.length) return null
  const values = uniqueQids.map((qid) => `wd:${qid}`).join(' ')
  return `
    SELECT ?item ?pleiades ?sitelinks ?areaValue ?areaUnit ?period ?periodLabel ?culture ?cultureLabel ?class ?classLabel ?designation ?designationLabel ?partOf ?hasPart WHERE {
      VALUES ?item { ${values} }
      {
        ?item wikibase:sitelinks ?sitelinks .
      } UNION {
        ?item wdt:P1584 ?pleiades .
      } UNION {
        ?item p:P2046 ?areaStmt .
        ?areaStmt a wikibase:BestRank ;
                  psv:P2046 [
                    wikibase:quantityAmount ?areaValue ;
                    wikibase:quantityUnit ?areaUnit
                  ] .
      } UNION {
        ?item wdt:P2348 ?period .
        OPTIONAL { ?period rdfs:label ?periodLabel . FILTER(LANG(?periodLabel) = "en") }
      } UNION {
        ?item wdt:P2596 ?culture .
        OPTIONAL { ?culture rdfs:label ?cultureLabel . FILTER(LANG(?cultureLabel) = "en") }
      } UNION {
        ?item wdt:P31 ?class .
        OPTIONAL { ?class rdfs:label ?classLabel . FILTER(LANG(?classLabel) = "en") }
      } UNION {
        ?item wdt:P1435 ?designation .
        OPTIONAL { ?designation rdfs:label ?designationLabel . FILTER(LANG(?designationLabel) = "en") }
      } UNION {
        ?item wdt:P361 ?partOf .
      } UNION {
        ?item wdt:P527 ?hasPart .
      }
    }
  `
}

export function parseUnescoBaseBindings(bindings, siteIds) {
  const wanted = siteIds ? new Set(siteIds.map((id) => extractWhsId(id) ?? String(id))) : null
  const byId = {}
  for (const row of bindings ?? []) {
    const rawId = String(row.whs?.value ?? '')
    if (rawId.includes('-')) continue
    const id = extractWhsId(rawId)
    if (!id || (wanted && !wanted.has(id))) continue
    const imageFile = commonsFileFromImage(row.image?.value)
    const next = {
      wikidataId: extractQid(row.item?.value),
      imageFile,
      coord: parsePoint(row.coord?.value),
      wikipediaTitle: row.article?.value
        ? decodeURIComponent(row.article.value.split('/wiki/')[1] ?? '').replace(/_/g, ' ')
        : null,
      wikipediaUrl: row.article?.value ?? null,
    }
    const current = byId[id]
    if (!current) {
      byId[id] = { ...next, ...emptyEnrichmentFields() }
    } else if ((!current.imageFile && next.imageFile) || (!current.wikipediaTitle && next.wikipediaTitle)) {
      byId[id] = {
        ...current,
        ...next,
        wikidataId: current.wikidataId || next.wikidataId,
        imageFile: next.imageFile || current.imageFile,
        coord: next.coord || current.coord,
        wikipediaTitle: next.wikipediaTitle || current.wikipediaTitle,
        wikipediaUrl: next.wikipediaUrl || current.wikipediaUrl,
      }
    }
  }
  return byId
}

export function parseUnescoEnrichmentBindings(bindings) {
  const byQid = {}
  for (const row of bindings ?? []) {
    const qid = extractQid(row.item?.value)
    if (!qid) continue
    if (!byQid[qid]) byQid[qid] = emptyEnrichmentFields()
    const target = byQid[qid]

    const pleiades = row.pleiades?.value ? String(row.pleiades.value).trim() : null
    if (pleiades && !target.pleiadesId) target.pleiadesId = pleiades

    const sitelinks = parseSitelinks(row.sitelinks?.value)
    if (sitelinks !== null && target.sitelinks === null) target.sitelinks = sitelinks

    const periodQid = extractQid(row.period?.value)
    if (periodQid) pushUnique(target.periodQids, periodQid)
    pushUnique(target.periods, cleanLabel(row.periodLabel?.value))

    const cultureQid = extractQid(row.culture?.value)
    if (cultureQid) pushUnique(target.cultureQids, cultureQid)
    pushUnique(target.cultures, cleanLabel(row.cultureLabel?.value))

    const classQid = extractQid(row.class?.value)
    if (classQid) pushUnique(target.classQids, classQid)
    pushUnique(target.classes, cleanLabel(row.classLabel?.value))

    const designationQid = extractQid(row.designation?.value)
    if (designationQid) pushUnique(target.designationQids, designationQid)
    pushUnique(target.designations, cleanLabel(row.designationLabel?.value))

    const partOfQid = extractQid(row.partOf?.value ?? row.parent?.value)
    if (partOfQid) pushUnique(target.partOfQids, partOfQid)

    const hasPartQid = extractQid(row.hasPart?.value)
    if (hasPartQid) pushUnique(target.hasPartQids, hasPartQid)

    const area = parseAreaQuantity(
      row.areaValue?.value ?? row.area?.value,
      row.areaUnit?.value ?? row.areaUnitQid?.value,
    )
    if (area) {
      if (target.areaValue === null || (target.areaHa === null && area.areaHa !== null)) {
        target.areaValue = area.areaValue
        target.areaUnitQid = area.areaUnitQid
        target.areaHa = area.areaHa
      }
    }
  }
  return byQid
}

async function querySparql(query, fetchFn = fetchWithRetry) {
  const response = await fetchFn(SPARQL, {
    method: 'POST',
    headers: {
      Accept: 'application/sparql-results+json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': WIKI_UA,
    },
    body: new URLSearchParams({ query, format: 'json' }),
  })
  return response.json()
}

export async function loadWikidataEnrichment(
  qids,
  { fetchFn = fetchWithRetry, delayMs = DEFAULT_DELAY_MS, chunkSize = DEFAULT_CHUNK_SIZE } = {},
) {
  const uniqueQids = [...new Set((qids ?? []).map(extractQid).filter(Boolean))]
  const byQid = {}
  const groups = chunk(uniqueQids, chunkSize)
  for (let i = 0; i < groups.length; i += 1) {
    const query = buildUnescoEnrichmentQuery(groups[i])
    if (!query) continue
    const json = await querySparql(query, fetchFn)
    const parsed = parseUnescoEnrichmentBindings(json.results?.bindings)
    Object.assign(byQid, parsed)
    if (i < groups.length - 1 && delayMs > 0) {
      await sleep(delayMs)
    }
  }
  return byQid
}

export async function loadWikidata({
  rawDir,
  refresh = false,
  siteIds,
  fetchFn = fetchWithRetry,
  delayMs = DEFAULT_DELAY_MS,
  chunkSize = DEFAULT_CHUNK_SIZE,
}) {
  await ensureDir(rawDir)
  const cachePath = join(rawDir, 'sites.json')
  if (!refresh && (await fileExists(cachePath))) {
    const cached = await readJson(cachePath)
    if (cached?.schemaVersion === SCHEMA_VERSION) {
      return cached
    }
  }

  const query = `
    SELECT ?item ?whs ?image ?coord ?article WHERE {
      ?item wdt:P757 ?whs .
      FILTER(!CONTAINS(?whs, "-"))
      OPTIONAL { ?item wdt:P18 ?image }
      OPTIONAL { ?item wdt:P625 ?coord }
      OPTIONAL {
        ?article schema:about ?item ;
                 schema:isPartOf <https://en.wikipedia.org/> .
      }
    }
  `
  const json = await querySparql(query, fetchFn)
  const byId = parseUnescoBaseBindings(json.results?.bindings, siteIds)

  const qids = [...new Set(Object.values(byId).map((row) => row.wikidataId).filter(Boolean))]
  if (qids.length) {
    if (delayMs > 0) await sleep(delayMs)
    const enrichmentByQid = await loadWikidataEnrichment(qids, { fetchFn, delayMs, chunkSize })
    for (const [id, entry] of Object.entries(byId)) {
      const extra = entry.wikidataId ? enrichmentByQid[entry.wikidataId] : null
      if (!extra) continue
      byId[id] = {
        ...entry,
        pleiadesId: extra.pleiadesId,
        periods: [...extra.periods],
        periodQids: [...extra.periodQids],
        cultures: [...extra.cultures],
        cultureQids: [...extra.cultureQids],
        classes: [...extra.classes],
        classQids: [...extra.classQids],
        areaValue: extra.areaValue,
        areaUnitQid: extra.areaUnitQid,
        areaHa: extra.areaHa,
        designations: [...extra.designations],
        designationQids: [...extra.designationQids],
        sitelinks: extra.sitelinks,
        partOfQids: [...extra.partOfQids],
        hasPartQids: [...extra.hasPartQids],
      }
    }
  }

  const payload = {
    schemaVersion: SCHEMA_VERSION,
    retrievedAt: new Date().toISOString(),
    license: 'CC0 1.0',
    source: SPARQL,
    byId,
  }
  await writeJson(cachePath, payload)
  return payload
}

export async function loadWikidataParts(wikidataId) {
  if (!wikidataId) return []
  const query = `
    SELECT ?item ?itemLabel ?coord WHERE {
      wd:${wikidataId} wdt:P527 ?item .
      ?item wdt:P625 ?coord .
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }
  `
  const json = await querySparql(query)
  return (json.results?.bindings ?? [])
    .map((row) => {
      const point = parsePoint(row.coord?.value)
      if (!point) return null
      return {
        name: row.itemLabel?.value ?? null,
        lat: point.lat,
        lon: point.lon,
        iso2: null,
        inRegion: true,
      }
    })
    .filter(Boolean)
}

export async function searchWikidataCoordinate(name) {
  const searchUrl = new URL('https://www.wikidata.org/w/api.php')
  searchUrl.searchParams.set('action', 'wbsearchentities')
  searchUrl.searchParams.set('search', name)
  searchUrl.searchParams.set('language', 'en')
  searchUrl.searchParams.set('format', 'json')
  searchUrl.searchParams.set('limit', '5')
  const searchResponse = await fetchWithRetry(searchUrl, {
    headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
  })
  const searchJson = await searchResponse.json()
  const first = searchJson.search?.[0]
  if (!first?.id) return null

  const entityUrl = new URL('https://www.wikidata.org/w/api.php')
  entityUrl.searchParams.set('action', 'wbgetentities')
  entityUrl.searchParams.set('ids', first.id)
  entityUrl.searchParams.set('props', 'claims|sitelinks')
  entityUrl.searchParams.set('format', 'json')
  const entityResponse = await fetchWithRetry(entityUrl, {
    headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
  })
  const entityJson = await entityResponse.json()
  const entity = entityJson.entities?.[first.id]
  const coordClaim = entity?.claims?.P625?.[0]?.mainsnak?.datavalue?.value
  if (!coordClaim) return null
  return {
    lat: coordClaim.latitude,
    lon: coordClaim.longitude,
    wikidataId: first.id,
    wikipediaTitle: entity?.sitelinks?.enwiki?.title ?? null,
  }
}

function normalizeRows(enrichmentRows) {
  if (!enrichmentRows) return []
  if (Array.isArray(enrichmentRows)) return enrichmentRows
  if (typeof enrichmentRows === 'object') {
    return Object.entries(enrichmentRows).map(([id, row]) => ({ id, ...(row ?? {}) }))
  }
  return []
}

function normalizeQidList(values) {
  if (!Array.isArray(values)) return []
  const out = []
  for (const value of values) {
    const qid = extractQid(value)
    if (qid && !out.includes(qid)) out.push(qid)
  }
  return out
}

export function buildUnescoMatchIndex(enrichmentRows) {
  const byWikidataId = new Map()
  const byIdNumber = new Map()
  const byHasPartQid = new Map()
  const byPartOfQid = new Map()

  for (const row of normalizeRows(enrichmentRows)) {
    if (!row || typeof row !== 'object') continue
    const unescoId = extractWhsId(row.id_number ?? row.id ?? row.unescoId)
    if (!unescoId) continue
    const wikidataId = extractQid(row.wikidataId)
    const partOfQids = normalizeQidList(row.partOfQids)
    const hasPartQids = normalizeQidList(row.hasPartQids)
    const entry = { unescoId, wikidataId, partOfQids, hasPartQids }

    if (!byIdNumber.has(unescoId)) byIdNumber.set(unescoId, entry)
    if (wikidataId && !byWikidataId.has(wikidataId)) byWikidataId.set(wikidataId, entry)
    for (const qid of hasPartQids) {
      if (!byHasPartQid.has(qid)) byHasPartQid.set(qid, entry)
    }
    for (const qid of partOfQids) {
      if (!byPartOfQid.has(qid)) byPartOfQid.set(qid, entry)
    }
  }

  return {
    byWikidataId,
    byIdNumber,
    byHasPartQid,
    byPartOfQid,
  }
}

function formatMatch(entry, matchedBy) {
  return {
    unescoId: entry.unescoId,
    wikidataId: entry.wikidataId,
    matchedBy,
  }
}

export function matchUnescoSite(archRow, unescoIndex) {
  if (!archRow || !unescoIndex) return null
  const archQid = extractQid(archRow.id ?? archRow.wikidataId)

  // Rule 1: archaeology QID equals enrichment wikidataId
  if (archQid && unescoIndex.byWikidataId?.has(archQid)) {
    return formatMatch(unescoIndex.byWikidataId.get(archQid), 'wikidataId')
  }

  // Rule 2: archaeology P757 (whsIds) leading number equals local UNESCO id_number
  const rawWhs = archRow.whsIds ?? archRow.whs
  const whsList = Array.isArray(rawWhs) ? rawWhs : rawWhs != null ? [rawWhs] : []
  for (const raw of whsList) {
    const idNumber = extractWhsId(raw)
    if (idNumber && unescoIndex.byIdNumber?.has(idNumber)) {
      return formatMatch(unescoIndex.byIdNumber.get(idNumber), 'whsId')
    }
  }

  // Rule 3: one-hop P361 (partOfQids) or P527 (hasPartQids) in either direction
  for (const qid of normalizeQidList(archRow.partOfQids)) {
    if (unescoIndex.byWikidataId?.has(qid)) {
      return formatMatch(unescoIndex.byWikidataId.get(qid), 'arch-partOf')
    }
  }
  for (const qid of normalizeQidList(archRow.hasPartQids)) {
    if (unescoIndex.byWikidataId?.has(qid)) {
      return formatMatch(unescoIndex.byWikidataId.get(qid), 'arch-hasPart')
    }
  }
  if (archQid && unescoIndex.byHasPartQid?.has(archQid)) {
    return formatMatch(unescoIndex.byHasPartQid.get(archQid), 'unesco-hasPart')
  }
  if (archQid && unescoIndex.byPartOfQid?.has(archQid)) {
    return formatMatch(unescoIndex.byPartOfQid.get(archQid), 'unesco-partOf')
  }

  return null
}
