import { join } from 'node:path'
import { WIKI_UA, chunk, fileExists, readJson, sleep, writeJson } from './http.mjs'

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
]

export const EUROPE_BOUNDS = [
  [-25, 34],
  [42, 72],
]

export const NORTH_AMERICA_BOUNDS = [
  [-170, 24],
  [-50, 72],
]

export const DEFAULT_CACHE_DIR = 'data/raw/osm/archaeology'
export const DEFAULT_AREA_BATCH_SIZE = 200
export const DEFAULT_MIN_INTERVAL_MS = 1500
export const DEFAULT_TIMEOUT_MS = 110_000

const EARTH_RADIUS_M = 6_371_008.8
const DEG_TO_RAD = Math.PI / 180
const COORD_EPS = 1e-9
const QID_RE = /^Q\d+$/
const ISO2_RE = /^[A-Z]{2}$/
const RETRYABLE_STATUSES = new Set([406, 429, 500, 502, 503, 504])
const OSM_TYPE_RANK = { node: 0, way: 1, relation: 2 }

let queueChain = Promise.resolve()
let lastOverpassFinishedAt = 0

function enqueueOverpass(task) {
  const run = queueChain.then(task, task)
  queueChain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

export function parseRetryAfterMs(headerValue, fallbackMs = 30_000, now = Date.now()) {
  if (headerValue == null) return fallbackMs
  const raw = String(headerValue).trim()
  if (!raw) return fallbackMs

  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000)
  }

  const parsedDate = Date.parse(raw)
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - now)
  }

  return fallbackMs
}

export async function postOverpass(query, options = {}) {
  const {
    endpoints = OVERPASS_ENDPOINTS,
    minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxAttempts = Math.max(3, endpoints.length * 2),
    fetchImpl = fetch,
    sleepImpl = sleep,
    nowImpl = Date.now,
    userAgent = WIKI_UA,
  } = options

  if (!Array.isArray(endpoints) || endpoints.length === 0) {
    throw new Error('At least one Overpass endpoint is required.')
  }

  return enqueueOverpass(async () => {
    let lastError = null

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (attempt === 0 && lastOverpassFinishedAt > 0) {
        const elapsed = nowImpl() - lastOverpassFinishedAt
        if (elapsed < minIntervalMs) {
          await sleepImpl(minIntervalMs - elapsed)
        }
      }

      const endpoint = endpoints[attempt % endpoints.length]
      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'User-Agent': userAgent,
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            Accept: 'application/json',
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: AbortSignal.timeout(timeoutMs),
        })

        lastOverpassFinishedAt = nowImpl()

        if (response.status === 429) {
          const waitMs = parseRetryAfterMs(response.headers?.get?.('retry-after'), 30_000, nowImpl())
          lastError = new Error(`Overpass HTTP 429 from ${endpoint}`)
          if (attempt + 1 < maxAttempts) {
            await sleepImpl(waitMs)
            continue
          }
          break
        }

        if (RETRYABLE_STATUSES.has(response.status)) {
          const retryAfter = response.headers?.get?.('retry-after')
          const defaultWait = Math.min(30_000, 5_000 * (attempt + 1))
          const waitMs = parseRetryAfterMs(retryAfter, defaultWait, nowImpl())
          lastError = new Error(`Overpass HTTP ${response.status} from ${endpoint}`)
          if (attempt + 1 < maxAttempts) {
            await sleepImpl(waitMs)
            continue
          }
          break
        }

        if (!response.ok) {
          throw new Error(`Overpass HTTP ${response.status} from ${endpoint}`)
        }

        const body = await response.json()
        if (
          body?.remark &&
          /runtime error|timed out|out of memory/i.test(String(body.remark)) &&
          !(body.elements?.length > 0)
        ) {
          lastError = new Error(`Overpass runtime error from ${endpoint}: ${body.remark}`)
          if (attempt + 1 < maxAttempts) {
            await sleepImpl(Math.min(30_000, 5_000 * (attempt + 1)))
            continue
          }
          break
        }

        return body
      } catch (error) {
        lastOverpassFinishedAt = nowImpl()
        lastError = error
        if (error instanceof Error && /^Overpass HTTP 4\d\d /.test(error.message) && !error.message.includes('429') && !error.message.includes('406')) {
          throw error
        }
        if (attempt + 1 < maxAttempts) {
          await sleepImpl(Math.min(30_000, 4_000 * (attempt + 1)))
        }
      }
    }

    throw lastError ?? new Error('Overpass request failed after retries.')
  })
}

export function normalizeQid(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return QID_RE.test(trimmed) ? trimmed : null
}

export function extractQidsFromTag(value) {
  if (typeof value !== 'string') return []
  const seen = new Set()
  const result = []
  for (const part of value.split(';')) {
    const qid = normalizeQid(part)
    if (qid && !seen.has(qid)) {
      seen.add(qid)
      result.push(qid)
    }
  }
  return result
}

function normalizeIso2(iso2) {
  const code = String(iso2 ?? '').trim().toUpperCase()
  if (!ISO2_RE.test(code)) {
    throw new Error(`Invalid ISO 3166-1 alpha-2 code: ${iso2}`)
  }
  return code
}

function isPointInBox(lat, lon, [[west, south], [east, north]]) {
  return lon >= west && lon <= east && lat >= south && lat <= north
}

export function isInViewBounds(latOrPoint, maybeLon) {
  const lat = typeof latOrPoint === 'object' && latOrPoint !== null ? latOrPoint.lat : latOrPoint
  const lon = typeof latOrPoint === 'object' && latOrPoint !== null ? latOrPoint.lon : maybeLon
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false
  return isPointInBox(lat, lon, EUROPE_BOUNDS) || isPointInBox(lat, lon, NORTH_AMERICA_BOUNDS)
}

function toCoord(point) {
  if (!point || typeof point !== 'object') return null
  if (Array.isArray(point)) {
    const lon = point[0]
    const lat = point[1]
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
    return [lon, lat]
  }
  const lon = point.lon
  const lat = point.lat
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
  return [lon, lat]
}

function sameCoord(a, b) {
  return Boolean(a && b && Math.abs(a[0] - b[0]) <= COORD_EPS && Math.abs(a[1] - b[1]) <= COORD_EPS)
}

function isClosedRing(coords) {
  return Array.isArray(coords) && coords.length >= 4 && sameCoord(coords[0], coords[coords.length - 1])
}

function normalizeCoordSequence(points) {
  if (!Array.isArray(points) || points.length === 0) return null
  const coords = []
  for (const point of points) {
    const coord = toCoord(point)
    if (!coord) return null
    coords.push(coord)
  }
  return coords
}

function isPointLike(item) {
  if (!item || typeof item !== 'object') return false
  if (Array.isArray(item)) {
    return item.length >= 2 && typeof item[0] === 'number' && typeof item[1] === 'number'
  }
  return typeof item.lat === 'number' && typeof item.lon === 'number'
}

function wrapRadiansPi(delta) {
  let wrapped = delta
  while (wrapped > Math.PI) wrapped -= 2 * Math.PI
  while (wrapped < -Math.PI) wrapped += 2 * Math.PI
  return wrapped
}

// Spherical excess (Chamberlain-Duquette) shifted by the first vertex's sin(lat)
// to avoid floating-point cancellation on small archaeological polygons.
function closedRingAreaM2(coords) {
  if (!isClosedRing(coords)) return null

  const phi0 = coords[0][1] * DEG_TO_RAD
  let sum = 0

  for (let i = 0; i < coords.length - 1; i += 1) {
    const lam1 = coords[i][0] * DEG_TO_RAD
    const phi1 = coords[i][1] * DEG_TO_RAD
    const lam2 = coords[i + 1][0] * DEG_TO_RAD
    const phi2 = coords[i + 1][1] * DEG_TO_RAD

    const dLam = wrapRadiansPi(lam2 - lam1)
    const sinDiff1 = 2 * Math.cos((phi1 + phi0) / 2) * Math.sin((phi1 - phi0) / 2)
    const sinDiff2 = 2 * Math.cos((phi2 + phi0) / 2) * Math.sin((phi2 - phi0) / 2)
    sum += dLam * (sinDiff1 + sinDiff2)
  }

  const areaM2 = (Math.abs(sum) * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2
  return Number.isFinite(areaM2) && areaM2 > 0 ? areaM2 : null
}

function assembleClosedRings(segments) {
  const unused = segments
    .map(normalizeCoordSequence)
    .filter((segment) => segment && segment.length >= 2)
    .map((segment) => segment.map((point) => [...point]))

  const closedRings = []

  while (unused.length > 0) {
    let ring = unused.shift()
    let extended = true

    while (extended) {
      extended = false
      if (isClosedRing(ring)) break

      for (let i = 0; i < unused.length; i += 1) {
        const segment = unused[i]
        const start = ring[0]
        const end = ring[ring.length - 1]

        if (sameCoord(end, segment[0])) {
          ring = ring.concat(segment.slice(1))
        } else if (sameCoord(end, segment[segment.length - 1])) {
          ring = ring.concat(segment.slice(0, -1).reverse())
        } else if (sameCoord(start, segment[segment.length - 1])) {
          ring = segment.slice(0, -1).concat(ring)
        } else if (sameCoord(start, segment[0])) {
          ring = segment.slice(1).reverse().concat(ring)
        } else {
          continue
        }

        unused.splice(i, 1)
        extended = true
        break
      }
    }

    if (isClosedRing(ring)) {
      closedRings.push(ring)
    }
  }

  return closedRings
}

function areaHaFromOuterAndInnerRings(outerRings, innerRings = []) {
  if (!outerRings.length) return null

  let outerM2 = 0
  let hasValidOuter = false
  for (const ring of outerRings) {
    const area = closedRingAreaM2(ring)
    if (area != null) {
      outerM2 += area
      hasValidOuter = true
    }
  }
  if (!hasValidOuter) return null

  let innerM2 = 0
  for (const ring of innerRings) {
    const area = closedRingAreaM2(ring)
    if (area != null) {
      innerM2 += area
    }
  }

  const netM2 = outerM2 - innerM2
  return netM2 > 0 ? netM2 / 10_000 : null
}

function normalizeRingListInput(value) {
  if (!Array.isArray(value) || value.length === 0) return []
  if (isPointLike(value[0])) {
    const ring = normalizeCoordSequence(value)
    return ring ? [ring] : []
  }
  return value.map(normalizeCoordSequence).filter(Boolean)
}

export function computePolygonAreaHa(geometryOrRings) {
  if (!geometryOrRings || typeof geometryOrRings !== 'object') return null

  if (Array.isArray(geometryOrRings)) {
    if (geometryOrRings.length === 0) return null
    if (isPointLike(geometryOrRings[0])) {
      const ring = normalizeCoordSequence(geometryOrRings)
      if (!ring) return null
      const areaM2 = closedRingAreaM2(ring)
      return areaM2 != null ? areaM2 / 10_000 : null
    }
    const rings = geometryOrRings.map(normalizeCoordSequence).filter(Boolean)
    if (rings.length === 0 || !isClosedRing(rings[0])) return null
    return areaHaFromOuterAndInnerRings([rings[0]], rings.slice(1))
  }

  if (geometryOrRings.type === 'Feature') {
    return computePolygonAreaHa(geometryOrRings.geometry)
  }

  if (
    geometryOrRings.type === 'node' ||
    geometryOrRings.type === 'Point' ||
    geometryOrRings.type === 'MultiPoint' ||
    geometryOrRings.type === 'LineString' ||
    geometryOrRings.type === 'MultiLineString'
  ) {
    return null
  }

  if (geometryOrRings.type === 'way') {
    if (!Array.isArray(geometryOrRings.geometry)) return null
    const ring = normalizeCoordSequence(geometryOrRings.geometry)
    if (!ring) return null
    const areaM2 = closedRingAreaM2(ring)
    return areaM2 != null ? areaM2 / 10_000 : null
  }

  if (geometryOrRings.type === 'relation') {
    if (!Array.isArray(geometryOrRings.members) || geometryOrRings.members.length === 0) return null
    const outerSegments = []
    const innerSegments = []
    for (const member of geometryOrRings.members) {
      if (member?.type && member.type !== 'way') continue
      if (!Array.isArray(member?.geometry) || member.geometry.length < 2) continue
      const role = member.role ?? ''
      if (role === 'inner') {
        innerSegments.push(member.geometry)
      } else if (role === 'outer' || role === '') {
        outerSegments.push(member.geometry)
      }
    }
    const outerRings = assembleClosedRings(outerSegments)
    if (!outerRings.length) return null
    const innerRings = assembleClosedRings(innerSegments)
    return areaHaFromOuterAndInnerRings(outerRings, innerRings)
  }

  if (geometryOrRings.type === 'Polygon') {
    const rings = normalizeRingListInput(geometryOrRings.coordinates)
    if (!rings.length || !isClosedRing(rings[0])) return null
    return areaHaFromOuterAndInnerRings([rings[0]], rings.slice(1))
  }

  if (geometryOrRings.type === 'MultiPolygon') {
    if (!Array.isArray(geometryOrRings.coordinates) || geometryOrRings.coordinates.length === 0) return null
    let totalHa = 0
    let validPolygons = 0
    for (const polygon of geometryOrRings.coordinates) {
      const rings = normalizeRingListInput(polygon)
      if (!rings.length || !isClosedRing(rings[0])) continue
      const areaHa = areaHaFromOuterAndInnerRings([rings[0]], rings.slice(1))
      if (areaHa != null) {
        totalHa += areaHa
        validPolygons += 1
      }
    }
    return validPolygons > 0 && totalHa > 0 ? totalHa : null
  }

  if ('outer' in geometryOrRings || 'outers' in geometryOrRings) {
    const rawOuter = geometryOrRings.outers ?? geometryOrRings.outer
    const rawInner = geometryOrRings.inners ?? geometryOrRings.inner ?? []
    const outerRings = assembleClosedRings(normalizeRingListInput(rawOuter))
    if (!outerRings.length) return null
    const innerRings = assembleClosedRings(normalizeRingListInput(rawInner))
    return areaHaFromOuterAndInnerRings(outerRings, innerRings)
  }

  return null
}

function extractElementCoordinates(element) {
  if (!element || typeof element !== 'object') return null

  if (Number.isFinite(element.lat) && Number.isFinite(element.lon)) {
    return { lat: element.lat, lon: element.lon }
  }

  if (Number.isFinite(element.center?.lat) && Number.isFinite(element.center?.lon)) {
    return { lat: element.center.lat, lon: element.center.lon }
  }

  if (
    element.bounds &&
    Number.isFinite(element.bounds.minlat) &&
    Number.isFinite(element.bounds.maxlat) &&
    Number.isFinite(element.bounds.minlon) &&
    Number.isFinite(element.bounds.maxlon)
  ) {
    return {
      lat: (element.bounds.minlat + element.bounds.maxlat) / 2,
      lon: (element.bounds.minlon + element.bounds.maxlon) / 2,
    }
  }

  const points = []
  if (Array.isArray(element.geometry)) {
    for (const point of element.geometry) {
      if (Number.isFinite(point?.lat) && Number.isFinite(point?.lon)) points.push(point)
    }
  }
  if (Array.isArray(element.members)) {
    for (const member of element.members) {
      if (Number.isFinite(member?.lat) && Number.isFinite(member?.lon)) {
        points.push({ lat: member.lat, lon: member.lon })
      }
      if (Array.isArray(member?.geometry)) {
        for (const point of member.geometry) {
          if (Number.isFinite(point?.lat) && Number.isFinite(point?.lon)) points.push(point)
        }
      }
    }
  }

  if (!points.length) return null

  let minLat = Infinity
  let maxLat = -Infinity
  let minLon = Infinity
  let maxLon = -Infinity
  for (const point of points) {
    if (point.lat < minLat) minLat = point.lat
    if (point.lat > maxLat) maxLat = point.lat
    if (point.lon < minLon) minLon = point.lon
    if (point.lon > maxLon) maxLon = point.lon
  }
  return {
    lat: (minLat + maxLat) / 2,
    lon: (minLon + maxLon) / 2,
  }
}

function isBetterAreaCandidate(existing, candidate) {
  if (!existing) return true
  if (candidate.osmAreaHa != null) {
    if (existing.osmAreaHa == null) return true
    return candidate.osmAreaHa > existing.osmAreaHa
  }
  if (existing.osmAreaHa != null) return false
  return (OSM_TYPE_RANK[candidate.osmType] ?? -1) > (OSM_TYPE_RANK[existing.osmType] ?? -1)
}

export function normalizeOsmArchaeologyElement(element, { iso2 = null, country = null } = {}) {
  if (!element || typeof element !== 'object') return null
  if (element.type !== 'node' && element.type !== 'way' && element.type !== 'relation') return null
  if (element.id == null) return null

  const tags = element.tags ?? {}
  const name = String(tags.name ?? tags['name:en'] ?? '').trim()
  if (!name) return null

  const qids = extractQidsFromTag(tags.wikidata)
  if (!qids.length) return null

  const coord = extractElementCoordinates(element)
  if (!coord) return null

  const siteType = typeof tags.site_type === 'string' && tags.site_type.trim() ? tags.site_type.trim() : null
  const osmAreaHa = computePolygonAreaHa(element)

  return {
    qid: qids[0],
    name,
    country: country ?? null,
    iso2: iso2 ? normalizeIso2(iso2) : null,
    lat: coord.lat,
    lon: coord.lon,
    osmType: element.type,
    osmId: element.id,
    osmAreaHa,
    siteType,
  }
}

export function normalizeOsmArchaeologyElements(elements, context = {}) {
  const byQid = new Map()
  for (const element of elements ?? []) {
    const row = normalizeOsmArchaeologyElement(element, context)
    if (!row) continue
    const existing = byQid.get(row.qid)
    if (isBetterAreaCandidate(existing, row)) {
      byQid.set(row.qid, {
        ...row,
        siteType: row.siteType ?? existing?.siteType ?? null,
      })
    } else if (existing && !existing.siteType && row.siteType) {
      byQid.set(row.qid, { ...existing, siteType: row.siteType })
    }
  }
  return [...byQid.values()]
}

export function buildOsmArchaeologyQuery(iso2, { timeoutSec = 90 } = {}) {
  const code = normalizeIso2(iso2)
  return `[out:json][timeout:${timeoutSec}];
area["ISO3166-1"="${code}"][admin_level=2]->.searchArea;
(
  nwr["historic"="archaeological_site"]["name"]["wikidata"~"^Q"](area.searchArea);
);
out body geom;`
}

export function buildQidBatchRegex(qids) {
  const valid = [...new Set((qids ?? []).map(normalizeQid).filter(Boolean))]
  if (!valid.length) return null
  return `^(${valid.join('|')})$`
}

export function buildOsmAreasQuery({ iso2, qids, bounds = null, timeoutSec = 90 } = {}) {
  const regex = buildQidBatchRegex(qids)
  if (!regex) {
    throw new Error('At least one valid Wikidata QID is required to build an Overpass area query.')
  }

  if (bounds) {
    const { south, west, north, east } = bounds
    return `[out:json][timeout:${timeoutSec}];
(
  nwr["wikidata"~"${regex}"](${south},${west},${north},${east});
);
out body geom;`
  }

  const code = normalizeIso2(iso2)
  return `[out:json][timeout:${timeoutSec}];
area["ISO3166-1"="${code}"][admin_level=2]->.searchArea;
(
  nwr["wikidata"~"${regex}"](area.searchArea);
);
out body geom;`
}

export function mergeOsmAreasFromElements(elements, targetQids = null, initialMap = {}) {
  const targetSet = targetQids ? new Set([...targetQids].map(normalizeQid).filter(Boolean)) : null
  const result = { ...initialMap }

  for (const element of elements ?? []) {
    if (!element || (element.type !== 'node' && element.type !== 'way' && element.type !== 'relation')) continue
    const qids = extractQidsFromTag(element.tags?.wikidata)
    if (!qids.length) continue

    const osmAreaHa = computePolygonAreaHa(element)
    const candidate = {
      osmAreaHa,
      osmType: element.type,
      osmId: element.id,
    }

    for (const qid of qids) {
      if (targetSet && !targetSet.has(qid)) continue
      if (isBetterAreaCandidate(result[qid], candidate)) {
        result[qid] = candidate
      }
    }
  }

  return result
}

export async function fetchOsmArchaeologyForCountry({
  iso2,
  country = null,
  cacheDir = DEFAULT_CACHE_DIR,
  refresh = false,
  overpassOptions = {},
} = {}) {
  const code = normalizeIso2(iso2)
  const cachePath = join(cacheDir, `${code}.json`)

  if (!refresh && (await fileExists(cachePath))) {
    const cached = await readJson(cachePath)
    if (Array.isArray(cached?.rows)) {
      return cached.rows
    }
    if (Array.isArray(cached?.elements)) {
      return normalizeOsmArchaeologyElements(cached.elements, { iso2: code, country: country ?? cached.country ?? null })
    }
  }

  const query = buildOsmArchaeologyQuery(code)
  const body = await postOverpass(query, overpassOptions)
  const elements = Array.isArray(body?.elements) ? body.elements : []
  const rows = normalizeOsmArchaeologyElements(elements, { iso2: code, country })

  const payload = {
    retrievedAt: new Date().toISOString(),
    license: 'ODbL 1.0',
    source: 'OpenStreetMap Overpass API',
    iso2: code,
    country,
    rawElementCount: elements.length,
    rows,
  }
  await writeJson(cachePath, payload)
  return rows
}

export async function fetchOsmAreasForCountry({
  iso2,
  country = null,
  qids = [],
  bounds = null,
  cacheDir = DEFAULT_CACHE_DIR,
  refresh = false,
  batchSize = DEFAULT_AREA_BATCH_SIZE,
  overpassOptions = {},
} = {}) {
  const code = normalizeIso2(iso2)
  const uniqueQids = [...new Set((qids ?? []).map(normalizeQid).filter(Boolean))].sort()
  if (!uniqueQids.length) return {}

  const cachePath = join(cacheDir, `${code}-areas.json`)
  let cachedAreas = {}
  let cachedQueriedQids = new Set()

  if (!refresh && (await fileExists(cachePath))) {
    const cached = await readJson(cachePath)
    if (cached && typeof cached === 'object') {
      cachedAreas = { ...(cached.areas ?? {}) }
      cachedQueriedQids = new Set(Array.isArray(cached.queriedQids) ? cached.queriedQids : Object.keys(cachedAreas))
    }
  }

  const missingQids = refresh ? uniqueQids : uniqueQids.filter((qid) => !cachedQueriedQids.has(qid))

  if (missingQids.length > 0) {
    const safeBatchSize = Math.max(1, Math.min(300, Math.floor(batchSize) || DEFAULT_AREA_BATCH_SIZE))
    const batches = chunk(missingQids, safeBatchSize)
    const nextAreas = refresh ? {} : { ...cachedAreas }

    for (const batch of batches) {
      const query = buildOsmAreasQuery({ iso2: code, qids: batch, bounds })
      const body = await postOverpass(query, overpassOptions)
      const elements = Array.isArray(body?.elements) ? body.elements : []
      const merged = mergeOsmAreasFromElements(elements, batch, nextAreas)
      Object.assign(nextAreas, merged)
    }

    const queriedQids = refresh
      ? uniqueQids
      : [...new Set([...cachedQueriedQids, ...missingQids])].sort()

    cachedAreas = nextAreas
    await writeJson(cachePath, {
      retrievedAt: new Date().toISOString(),
      license: 'ODbL 1.0',
      source: 'OpenStreetMap Overpass API',
      iso2: code,
      country,
      queriedQids,
      areas: cachedAreas,
    })
  }

  const output = {}
  for (const qid of uniqueQids) {
    if (cachedAreas[qid]) {
      output[qid] = cachedAreas[qid]
    }
  }
  return output
}

function toQidSet(input) {
  if (!input) return new Set()
  if (input instanceof Set) return input
  if (Array.isArray(input)) return new Set(input)
  if (typeof input[Symbol.iterator] === 'function') return new Set(input)
  if (typeof input === 'object') return new Set(Object.keys(input))
  return new Set()
}

function lookupMeta(metaByQid, qid) {
  if (!metaByQid) return null
  if (metaByQid instanceof Map) return metaByQid.get(qid) ?? null
  return metaByQid[qid] ?? null
}

function isEnglishWikipediaUrl(value) {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed) return false
  try {
    const url = new URL(trimmed)
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.hostname === 'en.wikipedia.org' &&
      url.pathname.length > 1
    )
  } catch {
    return false
  }
}

export function filterOsmFillCandidates(
  osmRows,
  { existingQids = new Set(), wikidataMetaByQid = {}, isInBounds = isInViewBounds } = {},
) {
  const rows = Array.isArray(osmRows) ? osmRows : Array.isArray(osmRows?.rows) ? osmRows.rows : []
  const existing = toQidSet(existingQids)
  const checkBounds = typeof isInBounds === 'function' ? isInBounds : isInViewBounds
  const acceptedByQid = new Map()

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue

    const name = typeof row.name === 'string' ? row.name.trim() : ''
    if (!name) continue

    const qid = normalizeQid(row.qid ?? row.id ?? row.wikidata)
    if (!qid) continue

    if (existing.has(qid)) continue

    const meta = lookupMeta(wikidataMetaByQid, qid)
    if (!meta || !isEnglishWikipediaUrl(meta.wikipediaUrl)) continue

    if (!Number.isFinite(row.lat) || !Number.isFinite(row.lon)) continue
    if (!checkBounds(row.lat, row.lon)) continue

    const candidate = {
      ...row,
      qid,
      name,
      wikipediaUrl: meta.wikipediaUrl.trim(),
      source: 'osm',
    }

    const previous = acceptedByQid.get(qid)
    if (!previous || isBetterAreaCandidate(previous, candidate)) {
      acceptedByQid.set(qid, candidate)
    }
  }

  return [...acceptedByQid.values()]
}
