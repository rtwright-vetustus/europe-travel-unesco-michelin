import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  WIKI_UA,
  chunk,
  ensureDir,
  fileExists,
  readJson,
  sleep,
  writeJson,
} from './http.mjs'

export const SPARQL_ENDPOINT = 'https://query.wikidata.org/sparql'

const DEFAULT_CACHE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'data',
  'raw',
  'wikidata',
  'archaeology',
)

const DEFAULT_PACE_MS = 1200
const DEFAULT_TIMEOUT_MS = 70_000
const DEFAULT_PAGE_SIZE = 200
const MIN_PAGE_SIZE = 20
const DEFAULT_BATCH_SIZE = 100
const MIN_BATCH_SIZE = 10
const MAX_RATE_LIMIT_RETRIES = 4

export const ATLAS_BOUNDS = Object.freeze({
  europe: Object.freeze([
    Object.freeze([-25, 34]),
    Object.freeze([42, 72]),
  ]),
  'north-america': Object.freeze([
    Object.freeze([-170, 24]),
    Object.freeze([-50, 72]),
  ]),
})

function pointInBounds(lat, lon, bounds) {
  const [[west, south], [east, north]] = bounds
  return lon >= west && lon <= east && lat >= south && lat <= north
}

export function regionForPoint(lat, lon) {
  if (typeof lat !== 'number' || typeof lon !== 'number') return null
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (pointInBounds(lat, lon, ATLAS_BOUNDS.europe)) return 'europe'
  if (pointInBounds(lat, lon, ATLAS_BOUNDS['north-america'])) return 'north-america'
  return null
}

export function isInAtlasBounds(lat, lon) {
  return regionForPoint(lat, lon) !== null
}

export const ARCHAEOLOGY_COUNTRIES = Object.freeze([
  // Europe (all parks-ingest European states + European UNESCO states in the atlas)
  { name: 'Albania', iso2: 'al', qid: 'Q222', region: 'europe' },
  { name: 'Andorra', iso2: 'ad', qid: 'Q228', region: 'europe' },
  { name: 'Armenia', iso2: 'am', qid: 'Q399', region: 'europe' },
  { name: 'Austria', iso2: 'at', qid: 'Q40', region: 'europe' },
  { name: 'Azerbaijan', iso2: 'az', qid: 'Q227', region: 'europe' },
  { name: 'Belarus', iso2: 'by', qid: 'Q184', region: 'europe' },
  { name: 'Belgium', iso2: 'be', qid: 'Q31', region: 'europe' },
  { name: 'Bosnia and Herzegovina', iso2: 'ba', qid: 'Q225', region: 'europe' },
  { name: 'Bulgaria', iso2: 'bg', qid: 'Q219', region: 'europe' },
  { name: 'Croatia', iso2: 'hr', qid: 'Q224', region: 'europe' },
  { name: 'Cyprus', iso2: 'cy', qid: 'Q229', region: 'europe' },
  { name: 'Czechia', iso2: 'cz', qid: 'Q213', region: 'europe' },
  { name: 'Denmark', iso2: 'dk', qid: 'Q35', region: 'europe' },
  { name: 'Estonia', iso2: 'ee', qid: 'Q191', region: 'europe' },
  { name: 'Finland', iso2: 'fi', qid: 'Q33', region: 'europe' },
  { name: 'France', iso2: 'fr', qid: 'Q142', region: 'europe' },
  { name: 'Georgia', iso2: 'ge', qid: 'Q230', region: 'europe' },
  { name: 'Germany', iso2: 'de', qid: 'Q183', region: 'europe' },
  { name: 'Greece', iso2: 'gr', qid: 'Q41', region: 'europe' },
  { name: 'Hungary', iso2: 'hu', qid: 'Q28', region: 'europe' },
  { name: 'Iceland', iso2: 'is', qid: 'Q189', region: 'europe' },
  { name: 'Ireland', iso2: 'ie', qid: 'Q27', region: 'europe' },
  { name: 'Italy', iso2: 'it', qid: 'Q38', region: 'europe' },
  { name: 'Kosovo', iso2: 'xk', qid: 'Q1246', region: 'europe' },
  { name: 'Latvia', iso2: 'lv', qid: 'Q211', region: 'europe' },
  { name: 'Liechtenstein', iso2: 'li', qid: 'Q347', region: 'europe' },
  { name: 'Lithuania', iso2: 'lt', qid: 'Q37', region: 'europe' },
  { name: 'Luxembourg', iso2: 'lu', qid: 'Q32', region: 'europe' },
  { name: 'Malta', iso2: 'mt', qid: 'Q233', region: 'europe' },
  { name: 'Moldova', iso2: 'md', qid: 'Q217', region: 'europe' },
  { name: 'Monaco', iso2: 'mc', qid: 'Q235', region: 'europe' },
  { name: 'Montenegro', iso2: 'me', qid: 'Q236', region: 'europe' },
  { name: 'Netherlands', iso2: 'nl', qid: 'Q55', region: 'europe' },
  { name: 'North Macedonia', iso2: 'mk', qid: 'Q221', region: 'europe' },
  { name: 'Norway', iso2: 'no', qid: 'Q20', region: 'europe' },
  { name: 'Poland', iso2: 'pl', qid: 'Q36', region: 'europe' },
  { name: 'Portugal', iso2: 'pt', qid: 'Q45', region: 'europe' },
  { name: 'Romania', iso2: 'ro', qid: 'Q218', region: 'europe' },
  { name: 'Russia', iso2: 'ru', qid: 'Q159', region: 'europe' },
  { name: 'San Marino', iso2: 'sm', qid: 'Q238', region: 'europe' },
  { name: 'Serbia', iso2: 'rs', qid: 'Q403', region: 'europe' },
  { name: 'Slovakia', iso2: 'sk', qid: 'Q214', region: 'europe' },
  { name: 'Slovenia', iso2: 'si', qid: 'Q215', region: 'europe' },
  { name: 'Spain', iso2: 'es', qid: 'Q29', region: 'europe' },
  { name: 'Sweden', iso2: 'se', qid: 'Q34', region: 'europe' },
  { name: 'Switzerland', iso2: 'ch', qid: 'Q39', region: 'europe' },
  { name: 'Türkiye', iso2: 'tr', qid: 'Q43', region: 'europe' },
  { name: 'Ukraine', iso2: 'ua', qid: 'Q212', region: 'europe' },
  { name: 'United Kingdom', iso2: 'gb', qid: 'Q145', region: 'europe' },
  { name: 'Vatican City', iso2: 'va', qid: 'Q237', region: 'europe' },
  // North America
  { name: 'United States', iso2: 'us', qid: 'Q30', region: 'north-america' },
  { name: 'Canada', iso2: 'ca', qid: 'Q16', region: 'north-america' },
  { name: 'Mexico', iso2: 'mx', qid: 'Q96', region: 'north-america' },
])

export const ERA_QIDS = Object.freeze({
  prehistoric: new Set([
    'Q36422',   // Neolithic
    'Q11761',   // Bronze Age
    'Q11764',   // Iron Age
    'Q11759',   // Stone Age
    'Q11756',   // prehistory
    'Q40203',   // Paleolithic
    'Q44155',   // Mesolithic
    'Q130253',  // Chalcolithic
    'Q164240',  // megalith
    'Q101659',  // dolmen
    'Q34023',   // tumulus / barrow
    'Q1652352', // long barrow
    'Q2046325', // round barrow
    'Q1035294', // henge
    'Q193475',  // menhir / standing stone
    'Q1935728', // stone circle
    'Q935773',  // cromlech
    'Q1426772', // passage grave
    'Q10521078', // megalithic tomb
  ]),
  greek: new Set([
    'Q11772',    // Ancient Greece
    'Q843745',   // Classical Greece
    'Q271834',   // Archaic Greece
    'Q428995',   // Hellenistic period
    'Q181264',   // Mycenaean Greece
    'Q134178',   // Minoan civilization
    'Q93342462', // Ancient Greek archaeological site
    'Q148837',   // polis
    'Q267596',   // ancient Greek temple
    'Q2860319',  // Greek theatre
    'Q69391739', // Greek colony
  ]),
  roman: new Set([
    'Q1747689',  // Ancient Rome
    'Q2277',     // Roman Empire
    'Q21752084', // Roman archaeological site
    'Q17167',    // Roman Republic
    'Q201038',   // Roman Kingdom
    'Q185103',   // Roman Britain
    'Q879466',   // Roman Gaul
    'Q2497438',  // Roman Greece
    'Q918230',   // Roman villa
    'Q7362268',  // Roman amphitheatre
    'Q88205',    // castrum / Roman fort
    'Q867143',   // Roman temple
    'Q19757',    // Roman theatre
    'Q6581615',  // thermae / Roman bath
    'Q194029',   // Roman road
    'Q2202509',  // Roman city
  ]),
})

const ERA_ORDER = ['prehistoric', 'greek', 'roman']

export const AREA_UNIT_TO_HA = Object.freeze({
  Q35852: 1,              // hectare
  Q25343: 0.0001,         // square metre
  Q712226: 100,           // square kilometre
  Q81292: 0.40468564224,  // acre
  Q232291: 258.9988110336, // square mile
  Q857027: 0.000009290304, // square foot
  Q185078: 0.01,          // are
})

const UNITLESS_QID = 'Q199'

export function extractQid(value) {
  if (!value) return null
  const text = String(value).trim()
  const direct = text.match(/^(Q\d+)$/i)
  if (direct) return direct[1].toUpperCase()
  const tail = text.match(/\/(Q\d+)(?:[?#].*)?$/i)
  return tail ? tail[1].toUpperCase() : null
}

export function mapArchaeologyEras({ periodQids = [], cultureQids = [], classQids = [] } = {}) {
  const qids = new Set()
  for (const list of [periodQids, cultureQids, classQids]) {
    if (!list) continue
    for (const item of list) {
      const qid = extractQid(item)
      if (qid) qids.add(qid)
    }
  }
  const matched = []
  for (const era of ERA_ORDER) {
    const table = ERA_QIDS[era]
    for (const qid of qids) {
      if (table.has(qid)) {
        matched.push(era)
        break
      }
    }
  }
  return matched.length ? matched : ['other']
}

export function parsePoint(wkt) {
  if (!wkt) return null
  const match = String(wkt)
    .trim()
    .match(/^Point\s*\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*\)$/i)
  if (!match) return null
  const lon = Number(match[1])
  const lat = Number(match[2])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
  return { lat, lon }
}

export function convertAreaToHectares(amount, unit) {
  if (amount == null || amount === '' || !unit) return null
  const numeric = Number(amount)
  if (!Number.isFinite(numeric) || numeric <= 0) return null
  const unitQid = extractQid(unit)
  if (!unitQid || unitQid === UNITLESS_QID) return null
  const factor = AREA_UNIT_TO_HA[unitQid]
  if (!factor) return null
  return Number((numeric * factor).toPrecision(12))
}

export function parseRetryAfterMs(header, fallbackMs = 5000) {
  if (header == null) return fallbackMs
  const trimmed = String(header).trim()
  if (!trimmed) return fallbackMs
  const seconds = Number(trimmed)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000)
  }
  const dateMs = Date.parse(trimmed)
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now())
  }
  return fallbackMs
}

export function countryCacheSlug(country) {
  if (country?.iso2) {
    return String(country.iso2).trim().toLowerCase()
  }
  return String(country?.name ?? country?.qid ?? 'unknown')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

function wikipediaTitleFromUrl(url) {
  if (!url) return null
  const afterWiki = String(url).split('/wiki/')[1]
  if (!afterWiki) return null
  try {
    return decodeURIComponent(afterWiki).replace(/_/g, ' ')
  } catch {
    return afterWiki.replace(/_/g, ' ')
  }
}

const OPTIONAL_ARCHAEOLOGY_CLAUSES = `
  OPTIONAL { ?site wdt:P1584 ?pleiades . }
  OPTIONAL { ?site wdt:P2348 ?period . }
  OPTIONAL { ?site wdt:P2596 ?culture . }
  OPTIONAL { ?site wdt:P31 ?class . }
  OPTIONAL { ?site wdt:P757 ?whs . }
  OPTIONAL {
    ?site p:P2046 ?areaStmt .
    ?areaStmt a wikibase:BestRank ;
              psv:P2046 ?areaNode .
    ?areaNode wikibase:quantityAmount ?areaAmount ;
              wikibase:quantityUnit ?areaUnit .
  }
  OPTIONAL { ?site wdt:P1435 ?designation . }
  OPTIONAL { ?site wikibase:sitelinks ?sitelinks . }
  OPTIONAL { ?site wdt:P361 ?parent . }
  OPTIONAL { ?site wdt:P527 ?part . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
`

const SELECT_HEAD =
  'SELECT ?site ?siteLabel ?coord ?pleiades ?period ?periodLabel ?culture ?cultureLabel ?class ?classLabel ?article ?whs ?areaAmount ?areaUnit ?designation ?designationLabel ?sitelinks ?parent ?part WHERE {'

export function buildCountryArchaeologyQuery(countryQid, { limit = null, offset = 0 } = {}) {
  const qid = extractQid(countryQid)
  if (!qid) {
    throw new Error(`Invalid country QID: ${countryQid}`)
  }
  if (limit != null) {
    return `${SELECT_HEAD}
  {
    SELECT DISTINCT ?site ?coord ?article WHERE {
      hint:SubQuery hint:runOnce true .
      ?site wdt:P31 wd:Q839954 ;
            wdt:P625 ?coord ;
            wdt:P17 wd:${qid} .
      ?article schema:about ?site ;
               schema:isPartOf <https://en.wikipedia.org/> .
    }
    ORDER BY ?site ?coord ?article
    LIMIT ${limit} OFFSET ${offset}
  }${OPTIONAL_ARCHAEOLOGY_CLAUSES}}`
  }

  return `${SELECT_HEAD}
  ?site wdt:P31 wd:Q839954 ;
        wdt:P625 ?coord ;
        wdt:P17 wd:${qid} .
  ?article schema:about ?site ;
           schema:isPartOf <https://en.wikipedia.org/> .${OPTIONAL_ARCHAEOLOGY_CLAUSES}}`
}

export function buildEntitiesByQidsQuery(qids) {
  const clean = [...new Set(qids.map(extractQid).filter(Boolean))]
  if (!clean.length) {
    throw new Error('buildEntitiesByQidsQuery requires at least one valid QID.')
  }
  const values = clean.map((qid) => `wd:${qid}`).join(' ')
  return `${SELECT_HEAD}
  VALUES ?site { ${values} }
  OPTIONAL { ?site wdt:P625 ?coord . }
  OPTIONAL {
    ?article schema:about ?site ;
             schema:isPartOf <https://en.wikipedia.org/> .
  }${OPTIONAL_ARCHAEOLOGY_CLAUSES}}`
}

function addQidAndLabel(qidSet, labelSet, rawUri, rawLabel) {
  const qid = extractQid(rawUri)
  if (qid) qidSet.add(qid)
  const label = rawLabel ? String(rawLabel).trim() : ''
  if (label && label !== qid) {
    labelSet.add(label)
  }
}

function isBareQid(value) {
  return /^Q\d+$/i.test(String(value ?? '').trim())
}

export function aggregateArchaeologyBindings(bindings, country = null) {
  const byId = new Map()

  for (const row of bindings ?? []) {
    const id = extractQid(row?.site?.value)
    if (!id) continue

    let acc = byId.get(id)
    if (!acc) {
      acc = {
        id,
        siteLabel: null,
        lat: null,
        lon: null,
        wikipediaUrl: null,
        pleiadesIds: new Set(),
        periodQids: new Set(),
        periods: new Set(),
        cultureQids: new Set(),
        cultures: new Set(),
        classQids: new Set(),
        classes: new Set(),
        whsIds: new Set(),
        areaHa: null,
        designationQids: new Set(),
        designations: new Set(),
        sitelinks: 0,
        parentQids: new Set(),
        partQids: new Set(),
      }
      byId.set(id, acc)
    }

    const rawLabel = row.siteLabel?.value ? String(row.siteLabel.value).trim() : ''
    if (rawLabel && (!acc.siteLabel || (isBareQid(acc.siteLabel) && !isBareQid(rawLabel)))) {
      acc.siteLabel = rawLabel
    }

    if (acc.lat === null && row.coord?.value) {
      const point = parsePoint(row.coord.value)
      if (point) {
        acc.lat = point.lat
        acc.lon = point.lon
      }
    }

    if (!acc.wikipediaUrl && row.article?.value) {
      acc.wikipediaUrl = String(row.article.value)
    }

    const pleiades = row.pleiades?.value ? String(row.pleiades.value).trim() : ''
    if (pleiades) acc.pleiadesIds.add(pleiades)

    addQidAndLabel(acc.periodQids, acc.periods, row.period?.value, row.periodLabel?.value)
    addQidAndLabel(acc.cultureQids, acc.cultures, row.culture?.value, row.cultureLabel?.value)
    addQidAndLabel(acc.classQids, acc.classes, row.class?.value, row.classLabel?.value)
    addQidAndLabel(
      acc.designationQids,
      acc.designations,
      row.designation?.value,
      row.designationLabel?.value,
    )

    const whs = row.whs?.value ? String(row.whs.value).trim() : ''
    if (whs) acc.whsIds.add(whs)

    if (acc.areaHa === null && row.areaAmount?.value != null && row.areaUnit?.value) {
      const converted = convertAreaToHectares(row.areaAmount.value, row.areaUnit.value)
      if (converted !== null) {
        acc.areaHa = converted
      }
    }

    if (row.sitelinks?.value != null) {
      const count = Number.parseInt(String(row.sitelinks.value), 10)
      if (Number.isFinite(count) && count > acc.sitelinks) {
        acc.sitelinks = count
      }
    }

    const parentQid = extractQid(row.parent?.value)
    if (parentQid) acc.parentQids.add(parentQid)

    const partQid = extractQid(row.part?.value)
    if (partQid) acc.partQids.add(partQid)
  }

  const results = []
  for (const acc of byId.values()) {
    const wikipediaTitle = wikipediaTitleFromUrl(acc.wikipediaUrl)
    const name =
      (acc.siteLabel && !isBareQid(acc.siteLabel) ? acc.siteLabel : null) ??
      wikipediaTitle ??
      acc.siteLabel ??
      acc.id
    const periodQids = [...acc.periodQids]
    const cultureQids = [...acc.cultureQids]
    const classQids = [...acc.classQids]
    const pleiadesIds = [...acc.pleiadesIds]
    const region = acc.lat !== null && acc.lon !== null ? regionForPoint(acc.lat, acc.lon) : null

    results.push({
      id: acc.id,
      name,
      country: country?.name ?? null,
      iso2: country?.iso2 ? String(country.iso2).toLowerCase() : null,
      region,
      lat: acc.lat,
      lon: acc.lon,
      wikipediaUrl: acc.wikipediaUrl,
      wikipediaTitle,
      hasEnglishWikipedia: Boolean(acc.wikipediaUrl),
      eras: mapArchaeologyEras({ periodQids, cultureQids, classQids }),
      periodQids,
      periods: [...acc.periods],
      cultureQids,
      cultures: [...acc.cultures],
      classQids,
      classes: [...acc.classes],
      pleiadesId: pleiadesIds[0] ?? null,
      pleiadesIds,
      whsIds: [...acc.whsIds],
      areaHa: acc.areaHa,
      designationQids: [...acc.designationQids],
      designations: [...acc.designations],
      sitelinks: acc.sitelinks,
      parentQids: [...acc.parentQids],
      partQids: [...acc.partQids],
      source: 'wikidata',
    })
  }
  return results
}

let globalLastRequestAt = 0

function createPacer(paceMs, sleepImpl, useGlobal) {
  let localLastRequestAt = 0
  return async function pace() {
    if (!paceMs || paceMs <= 0) return
    const previous = useGlobal ? globalLastRequestAt : localLastRequestAt
    if (previous > 0) {
      const elapsed = Date.now() - previous
      if (elapsed < paceMs) {
        await sleepImpl(paceMs - elapsed)
      }
    }
    const now = Date.now()
    if (useGlobal) globalLastRequestAt = now
    else localLastRequestAt = now
  }
}

function isTimeoutError(error) {
  if (!error) return false
  if (error.isQueryTimeout) return true
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return true
  return /timeout|timed out|deadline/i.test(String(error.message ?? ''))
}

function isPaginatableError(error) {
  if (!error) return false
  if (error.status === 504 || error.status === 500) return true
  return isTimeoutError(error)
}

async function postSparql(
  query,
  {
    pace,
    fetchImpl = globalThis.fetch,
    sleepImpl = sleep,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    failFastOnServerTimeout = false,
  },
) {
  let lastError
  for (let attempt = 0; attempt <= MAX_RATE_LIMIT_RETRIES; attempt += 1) {
    await pace()
    try {
      const response = await fetchImpl(SPARQL_ENDPOINT, {
        method: 'POST',
        headers: {
          Accept: 'application/sparql-results+json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': WIKI_UA,
        },
        body: new URLSearchParams({ query, format: 'json' }),
        signal: AbortSignal.timeout(timeoutMs),
      })

      if (response.status === 429) {
        const waitMs = parseRetryAfterMs(
          response.headers?.get?.('retry-after'),
          5000 * (attempt + 1),
        )
        const error = new Error(`Wikidata SPARQL HTTP 429 (rate limited)`)
        error.status = 429
        lastError = error
        if (attempt < MAX_RATE_LIMIT_RETRIES) {
          await sleepImpl(waitMs)
          continue
        }
        throw error
      }

      if (response.status === 504 || response.status === 500) {
        const error = new Error(`Wikidata SPARQL HTTP ${response.status}`)
        error.status = response.status
        error.isQueryTimeout = true
        lastError = error
        if (failFastOnServerTimeout) {
          throw error
        }
        if (attempt < 2) {
          await sleepImpl(1500 * (attempt + 1))
          continue
        }
        throw error
      }

      if (response.status >= 500) {
        const waitMs = parseRetryAfterMs(
          response.headers?.get?.('retry-after'),
          1500 * (attempt + 1),
        )
        const error = new Error(`Wikidata SPARQL HTTP ${response.status}`)
        error.status = response.status
        lastError = error
        if (attempt < MAX_RATE_LIMIT_RETRIES) {
          await sleepImpl(waitMs)
          continue
        }
        throw error
      }

      if (!response.ok) {
        const error = new Error(`Wikidata SPARQL HTTP ${response.status}`)
        error.status = response.status
        throw error
      }

      const json = await response.json()
      return json?.results?.bindings ?? []
    } catch (error) {
      lastError = error
      if (error?.status && error.status < 500 && error.status !== 429) {
        throw error
      }
      if (isPaginatableError(error) && failFastOnServerTimeout) {
        throw error
      }
      if (attempt < MAX_RATE_LIMIT_RETRIES && !error?.status) {
        await sleepImpl(1000 * (attempt + 1))
        continue
      }
      throw error
    }
  }
  throw lastError
}

function distinctSubqueryTupleCount(bindings) {
  const keys = new Set()
  for (const row of bindings) {
    keys.add(`${row?.site?.value ?? ''}|${row?.coord?.value ?? ''}|${row?.article?.value ?? ''}`)
  }
  return keys.size
}

async function fetchCountryPaginated(countryQid, { pace, fetchImpl, sleepImpl, timeoutMs, pageSize }) {
  const allBindings = []
  let offset = 0
  let limit = Math.max(1, pageSize)
  const minLimit = Math.min(MIN_PAGE_SIZE, limit)

  while (true) {
    const query = buildCountryArchaeologyQuery(countryQid, { limit, offset })
    let pageBindings
    try {
      pageBindings = await postSparql(query, {
        pace,
        fetchImpl,
        sleepImpl,
        timeoutMs,
        failFastOnServerTimeout: limit > minLimit,
      })
    } catch (error) {
      if (isPaginatableError(error) && limit > minLimit) {
        limit = Math.max(minLimit, Math.floor(limit / 2))
        continue
      }
      throw error
    }

    if (!pageBindings.length) break
    allBindings.push(...pageBindings)
    if (distinctSubqueryTupleCount(pageBindings) < limit) break
    offset += limit
  }

  return allBindings
}

export async function fetchWikidataArchaeologyByCountry({
  country,
  cacheDir = DEFAULT_CACHE_DIR,
  refresh = false,
  paceMs = DEFAULT_PACE_MS,
  pageSize = DEFAULT_PAGE_SIZE,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  sleepImpl = sleep,
} = {}) {
  if (!country?.qid) {
    throw new Error('fetchWikidataArchaeologyByCountry requires a country with a qid.')
  }

  const slug = countryCacheSlug(country)
  const cachePath = cacheDir ? join(cacheDir, `${slug}.json`) : null
  if (cachePath && !refresh && (await fileExists(cachePath))) {
    return readJson(cachePath)
  }

  const pace = createPacer(paceMs, sleepImpl, fetchImpl === globalThis.fetch)
  let bindings
  let paginated = false

  try {
    const fullQuery = buildCountryArchaeologyQuery(country.qid)
    bindings = await postSparql(fullQuery, {
      pace,
      fetchImpl,
      sleepImpl,
      timeoutMs,
      failFastOnServerTimeout: true,
    })
  } catch (error) {
    if (!isPaginatableError(error)) {
      throw error
    }
    paginated = true
    bindings = await fetchCountryPaginated(country.qid, {
      pace,
      fetchImpl,
      sleepImpl,
      timeoutMs,
      pageSize,
    })
  }

  const aggregated = aggregateArchaeologyBindings(bindings, country)
  const sites = aggregated.filter(
    (site) => site.lat !== null && site.lon !== null && isInAtlasBounds(site.lat, site.lon),
  )

  const payload = {
    retrievedAt: new Date().toISOString(),
    license: 'CC0 1.0',
    source: SPARQL_ENDPOINT,
    country: {
      name: country.name ?? null,
      iso2: country.iso2 ? String(country.iso2).toLowerCase() : null,
      qid: extractQid(country.qid),
      region: country.region ?? null,
    },
    paginated,
    rawCount: aggregated.length,
    droppedOutOfBoundsCount: aggregated.length - sites.length,
    sites,
  }

  if (cachePath) {
    await ensureDir(cacheDir)
    await writeJson(cachePath, payload)
  }

  return payload
}

async function fetchQidBatch(qids, { pace, fetchImpl, sleepImpl, timeoutMs }) {
  const query = buildEntitiesByQidsQuery(qids)
  try {
    return await postSparql(query, {
      pace,
      fetchImpl,
      sleepImpl,
      timeoutMs,
      failFastOnServerTimeout: qids.length > MIN_BATCH_SIZE,
    })
  } catch (error) {
    if (isPaginatableError(error) && qids.length > MIN_BATCH_SIZE) {
      const mid = Math.ceil(qids.length / 2)
      const left = await fetchQidBatch(qids.slice(0, mid), { pace, fetchImpl, sleepImpl, timeoutMs })
      const right = await fetchQidBatch(qids.slice(mid), { pace, fetchImpl, sleepImpl, timeoutMs })
      return [...left, ...right]
    }
    throw error
  }
}

export async function fetchWikidataEntitiesByQids({
  qids = [],
  cacheDir = null,
  refresh = false,
  paceMs = DEFAULT_PACE_MS,
  batchSize = DEFAULT_BATCH_SIZE,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  sleepImpl = sleep,
} = {}) {
  const normalizedQids = [...new Set(qids.map(extractQid).filter(Boolean))]
  const cachePath = cacheDir ? join(cacheDir, 'entities-by-qid.json') : null

  let cachedById = {}
  if (cachePath && (await fileExists(cachePath))) {
    const cached = await readJson(cachePath)
    cachedById = { ...(cached?.byId ?? {}) }
  }

  const missingQids = refresh
    ? normalizedQids
    : normalizedQids.filter((qid) => !(qid in cachedById))
  if (missingQids.length) {
    const pace = createPacer(paceMs, sleepImpl, fetchImpl === globalThis.fetch)
    const batches = chunk(missingQids, Math.max(1, batchSize))
    for (const batch of batches) {
      const bindings = await fetchQidBatch(batch, { pace, fetchImpl, sleepImpl, timeoutMs })
      const entities = aggregateArchaeologyBindings(bindings, null)
      const found = new Map(entities.map((entity) => [entity.id, entity]))
      for (const qid of batch) {
        cachedById[qid] = found.get(qid) ?? null
      }
    }

    if (cachePath) {
      await ensureDir(cacheDir)
      await writeJson(cachePath, {
        retrievedAt: new Date().toISOString(),
        license: 'CC0 1.0',
        source: SPARQL_ENDPOINT,
        byId: cachedById,
      })
    }
  }

  const byId = {}
  for (const qid of normalizedQids) {
    if (cachedById[qid]) {
      byId[qid] = cachedById[qid]
    }
  }

  return {
    retrievedAt: new Date().toISOString(),
    license: 'CC0 1.0',
    source: SPARQL_ENDPOINT,
    byId,
  }
}
