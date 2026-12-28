import { createReadStream, createWriteStream } from 'node:fs'
import { rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { StringDecoder } from 'node:string_decoder'
import { createGunzip } from 'node:zlib'
import { WIKI_UA, ensureDir, fileExists, readJson, sleep } from './http.mjs'

export const PLEIADES_DUMP_URL =
  'https://atlantides.org/downloads/pleiades/json/pleiades-places-latest.json.gz'
export const COORD_MISMATCH_KM = 25

const DEFAULT_CACHE_DIR = 'data/raw/pleiades'
const DUMP_GZ_FILE = 'pleiades-places-latest.json.gz'
const DUMP_JSON_FILE = 'pleiades-places-latest.json'
const COMPACT_INDEX_FILE = 'pleiades-index.json'
const INDEX_VERSION = 1
const MAX_CONNECTS_WITH = 8
const EARTH_RADIUS_KM = 6371

const STATE = {
  SEEK_ROOT: 0,
  ROOT_EXPECT_KEY_OR_END: 1,
  ROOT_READ_KEY: 2,
  ROOT_EXPECT_COLON: 3,
  SKIP_VALUE: 4,
  GRAPH_EXPECT_ARRAY: 5,
  GRAPH_SEEK_ITEM: 6,
  GRAPH_READ_OBJECT: 7,
  GRAPH_SKIP_ITEM: 8,
  DONE: 9,
}

function isWhitespace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n'
}

function toFiniteNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function cleanText(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim()
}

export function normalizePleiadesId(value) {
  if (value == null) return null
  if (typeof value === 'number') {
    return Number.isInteger(value) && value > 0 ? String(value) : null
  }
  if (typeof value === 'object') {
    const nested = value.id ?? value.uri ?? value.connectsTo
    if (nested != null && typeof nested !== 'object') {
      return normalizePleiadesId(nested)
    }
    return null
  }
  const text = String(value).trim()
  if (!text) return null
  if (/^\d+$/.test(text)) return text
  const urlMatch = text.match(/\/places\/(\d+)(?:[/?#]|$)/i)
  return urlMatch ? urlMatch[1] : null
}

function parseReprPoint(raw) {
  if (!Array.isArray(raw) || raw.length < 2) return null
  const lon = toFiniteNumber(raw[0])
  const lat = toFiniteNumber(raw[1])
  if (lon == null || lat == null) return null
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return null
  return [lon, lat]
}

function extractNames(rawNames) {
  if (!Array.isArray(rawNames)) return []
  const seen = new Set()
  for (const item of rawNames) {
    if (typeof item === 'string') {
      const text = cleanText(item)
      if (text) seen.add(text)
      continue
    }
    if (!item || typeof item !== 'object') continue
    const romanized = cleanText(item.romanized)
    if (romanized) seen.add(romanized)
    const attested = cleanText(item.attested)
    if (attested) seen.add(attested)
  }
  return [...seen]
}

function extractPlaceTypes(rawTypes) {
  if (!Array.isArray(rawTypes)) return []
  const seen = new Set()
  for (const item of rawTypes) {
    const text = cleanText(item)
    if (text) seen.add(text)
  }
  return [...seen]
}

function extractConnectsWithIds(rawConnectsWith, selfId) {
  if (!Array.isArray(rawConnectsWith)) return []
  const seen = new Set()
  for (const item of rawConnectsWith) {
    const targetId = normalizePleiadesId(item)
    if (targetId && targetId !== selfId) {
      seen.add(targetId)
    }
  }
  return [...seen]
}

function extractCompactPlace(place) {
  if (!place || typeof place !== 'object') return null
  const id = normalizePleiadesId(place.id ?? place.uri)
  if (!id) return null
  return {
    id,
    title: cleanText(place.title),
    names: extractNames(place.names),
    placeTypes: extractPlaceTypes(place.placeTypes),
    reprPoint: parseReprPoint(place.reprPoint),
    connectsWithIds: extractConnectsWithIds(place.connectsWith, id),
  }
}

function parseRetryAfterMs(headerValue, fallbackMs) {
  if (headerValue == null) return fallbackMs
  const text = String(headerValue).trim()
  if (!text) return fallbackMs
  const seconds = Number(text)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000)
  }
  const timestamp = Date.parse(text)
  if (Number.isFinite(timestamp)) {
    return Math.max(0, timestamp - Date.now())
  }
  return fallbackMs
}

function assertNotPerSiteUrl(url) {
  const text = String(url ?? '')
  if (/pleiades\.stoa\.org\/places\/\d+\/json/i.test(text)) {
    throw new Error(`Refusing per-site Pleiades API request (${text}); use the bulk dump instead.`)
  }
}

async function fetchStreamWithRetry(url, { fetchImpl = fetch, sleepImpl = sleep, retries = 4 } = {}) {
  assertNotPerSiteUrl(url)
  let lastError
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        headers: {
          'User-Agent': WIKI_UA,
          Accept: 'application/gzip, application/octet-stream, application/json, */*',
        },
      })
      if (response.status === 429 || response.status >= 500) {
        await response.body?.cancel?.().catch(() => {})
        lastError = new Error(`HTTP ${response.status} for ${url}`)
        if (attempt < retries) {
          const fallbackMs = 1000 * (attempt + 1)
          const waitMs = parseRetryAfterMs(response.headers?.get?.('retry-after'), fallbackMs)
          await sleepImpl(waitMs)
          continue
        }
        throw lastError
      }
      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {})
        throw new Error(`HTTP ${response.status} for ${url}`)
      }
      return response
    } catch (error) {
      lastError = error
      const isNonRetryableHttp = /^HTTP 4\d\d /.test(error?.message ?? '') && !/^HTTP 429 /.test(error?.message ?? '')
      if (isNonRetryableHttp || attempt >= retries) {
        throw error
      }
      await sleepImpl(800 * (attempt + 1))
    }
  }
  throw lastError
}

async function writeResponseBodyToFile(response, destPath) {
  const tmpPath = `${destPath}.part.${process.pid}.${Date.now()}`
  try {
    if (response.body && typeof response.body.getReader === 'function') {
      await pipeline(Readable.fromWeb(response.body), createWriteStream(tmpPath))
    } else if (response.body && typeof response.body.pipe === 'function') {
      await pipeline(response.body, createWriteStream(tmpPath))
    } else if (typeof response.arrayBuffer === 'function') {
      const buf = Buffer.from(await response.arrayBuffer())
      await writeFile(tmpPath, buf)
    } else {
      throw new Error('Download response did not provide a readable body stream')
    }
    await rename(tmpPath, destPath)
  } catch (error) {
    await unlink(tmpPath).catch(() => {})
    throw error
  }
}

async function unpackGzipFile(gzPath, jsonPath) {
  const tmpPath = `${jsonPath}.part.${process.pid}.${Date.now()}`
  try {
    await pipeline(createReadStream(gzPath), createGunzip(), createWriteStream(tmpPath))
    await rename(tmpPath, jsonPath)
  } catch (error) {
    await unlink(tmpPath).catch(() => {})
    throw error
  }
}

export async function parsePleiadesGraphStream(stream, onPlace) {
  const decoder = new StringDecoder('utf8')
  let state = STATE.SEEK_ROOT
  let foundGraph = false
  let keyBuf = ''
  let currentKey = ''
  let inString = false
  let escaped = false
  let skipStarted = false
  let skipDepth = 0
  let skipPrimitive = false
  let elemDepth = 0
  let objectParts = []
  let sliceStart = -1

  function processText(text) {
    const len = text.length
    if (len === 0 || state === STATE.DONE) return
    for (let i = 0; i < len; i += 1) {
      if (state === STATE.GRAPH_READ_OBJECT) {
        while (i < len) {
          const code = text.charCodeAt(i)
          if (inString) {
            if (escaped) {
              escaped = false
            } else if (code === 92) {
              escaped = true
            } else if (code === 34) {
              inString = false
            }
          } else if (code === 34) {
            inString = true
          } else if (code === 123 || code === 91) {
            elemDepth += 1
          } else if (code === 125 || code === 93) {
            elemDepth -= 1
            if (elemDepth === 0) {
              const piece = text.slice(sliceStart, i + 1)
              const jsonText = objectParts.length ? `${objectParts.join('')}${piece}` : piece
              objectParts = []
              sliceStart = -1
              state = STATE.GRAPH_SEEK_ITEM
              onPlace(JSON.parse(jsonText))
              break
            }
          }
          i += 1
        }
        continue
      }

      const ch = text[i]

      if (state === STATE.GRAPH_SEEK_ITEM) {
        if (isWhitespace(ch) || ch === ',') continue
        if (ch === ']') {
          state = STATE.DONE
          return
        }
        if (ch === '{') {
          state = STATE.GRAPH_READ_OBJECT
          elemDepth = 1
          inString = false
          escaped = false
          objectParts = []
          sliceStart = i
          continue
        }
        state = STATE.GRAPH_SKIP_ITEM
        skipDepth = ch === '[' ? 1 : 0
        inString = ch === '"'
        escaped = false
        skipPrimitive = ch !== '[' && ch !== '"'
        continue
      }

      if (state === STATE.GRAPH_SKIP_ITEM) {
        if (inString) {
          if (escaped) {
            escaped = false
          } else if (ch === '\\') {
            escaped = true
          } else if (ch === '"') {
            inString = false
            if (skipDepth === 0) state = STATE.GRAPH_SEEK_ITEM
          }
        } else if (skipDepth > 0) {
          if (ch === '"') {
            inString = true
            escaped = false
          } else if (ch === '{' || ch === '[') {
            skipDepth += 1
          } else if (ch === '}' || ch === ']') {
            skipDepth -= 1
            if (skipDepth === 0) state = STATE.GRAPH_SEEK_ITEM
          }
        } else if (skipPrimitive) {
          if (ch === ',' || isWhitespace(ch)) {
            state = STATE.GRAPH_SEEK_ITEM
          } else if (ch === ']') {
            state = STATE.DONE
            return
          }
        }
        continue
      }

      if (state === STATE.SEEK_ROOT) {
        if (isWhitespace(ch) || ch === '\uFEFF') continue
        if (ch === '{') {
          state = STATE.ROOT_EXPECT_KEY_OR_END
          continue
        }
        throw new Error('Pleiades JSON root must be an object')
      }

      if (state === STATE.ROOT_EXPECT_KEY_OR_END) {
        if (isWhitespace(ch) || ch === ',') continue
        if (ch === '}') {
          state = STATE.DONE
          return
        }
        if (ch === '"') {
          state = STATE.ROOT_READ_KEY
          keyBuf = ''
          escaped = false
          continue
        }
        throw new Error(`Unexpected token "${ch}" in Pleiades JSON root object`)
      }

      if (state === STATE.ROOT_READ_KEY) {
        if (escaped) {
          keyBuf += ch
          escaped = false
        } else if (ch === '\\') {
          keyBuf += ch
          escaped = true
        } else if (ch === '"') {
          currentKey = keyBuf.includes('\\') ? JSON.parse(`"${keyBuf}"`) : keyBuf
          state = STATE.ROOT_EXPECT_COLON
        } else {
          keyBuf += ch
        }
        continue
      }

      if (state === STATE.ROOT_EXPECT_COLON) {
        if (isWhitespace(ch)) continue
        if (ch === ':') {
          if (currentKey === '@graph') {
            foundGraph = true
            state = STATE.GRAPH_EXPECT_ARRAY
          } else {
            state = STATE.SKIP_VALUE
            skipStarted = false
            skipDepth = 0
            skipPrimitive = false
            inString = false
            escaped = false
          }
          continue
        }
        throw new Error(`Expected ":" after root key "${currentKey}"`)
      }

      if (state === STATE.SKIP_VALUE) {
        if (!skipStarted) {
          if (isWhitespace(ch)) continue
          skipStarted = true
          if (ch === '{' || ch === '[') {
            skipDepth = 1
          } else if (ch === '"') {
            inString = true
            escaped = false
          } else {
            skipPrimitive = true
          }
          continue
        }
        if (inString) {
          if (escaped) {
            escaped = false
          } else if (ch === '\\') {
            escaped = true
          } else if (ch === '"') {
            inString = false
            if (skipDepth === 0) state = STATE.ROOT_EXPECT_KEY_OR_END
          }
        } else if (skipDepth > 0) {
          if (ch === '"') {
            inString = true
            escaped = false
          } else if (ch === '{' || ch === '[') {
            skipDepth += 1
          } else if (ch === '}' || ch === ']') {
            skipDepth -= 1
            if (skipDepth === 0) state = STATE.ROOT_EXPECT_KEY_OR_END
          }
        } else if (skipPrimitive) {
          if (ch === ',' || isWhitespace(ch)) {
            state = STATE.ROOT_EXPECT_KEY_OR_END
          } else if (ch === '}') {
            state = STATE.DONE
            return
          }
        }
        continue
      }

      if (state === STATE.GRAPH_EXPECT_ARRAY) {
        if (isWhitespace(ch)) continue
        if (ch === '[') {
          state = STATE.GRAPH_SEEK_ITEM
          continue
        }
        throw new Error('Expected "@graph" property to be a JSON array')
      }
    }

    if (state === STATE.GRAPH_READ_OBJECT && sliceStart >= 0 && sliceStart < len) {
      objectParts.push(text.slice(sliceStart))
      sliceStart = 0
    }
  }

  for await (const chunk of stream) {
    if (state === STATE.DONE) continue
    const text = typeof chunk === 'string' ? chunk : decoder.write(chunk)
    processText(text)
  }

  const tail = decoder.end()
  if (tail && state !== STATE.DONE) {
    processText(tail)
  }

  if (!foundGraph) {
    throw new Error('Pleiades JSON dump is missing top-level "@graph" array')
  }
  if (state !== STATE.DONE) {
    throw new Error('Unexpected end of Pleiades JSON stream while parsing "@graph"')
  }
}

async function parseCompactIndexFromFile(filePath, { gzip = false } = {}) {
  const byId = Object.create(null)
  const fileStream = createReadStream(filePath)
  const sourceStream = gzip ? fileStream.pipe(createGunzip()) : fileStream
  if (gzip) {
    fileStream.on('error', (error) => sourceStream.destroy(error))
  }
  try {
    await parsePleiadesGraphStream(sourceStream, (place) => {
      const compact = extractCompactPlace(place)
      if (!compact) return
      byId[compact.id] = {
        title: compact.title,
        names: compact.names,
        placeTypes: compact.placeTypes,
        reprPoint: compact.reprPoint,
        connectsWithIds: compact.connectsWithIds,
      }
    })
  } finally {
    fileStream.destroy()
  }
  return byId
}

async function writeCompactIndex(indexPath, byId) {
  const tmpPath = `${indexPath}.tmp.${process.pid}.${Date.now()}`
  const payload = {
    version: INDEX_VERSION,
    source: PLEIADES_DUMP_URL,
    license: 'CC BY 3.0',
    builtAt: new Date().toISOString(),
    count: Object.keys(byId).length,
    byId,
  }
  try {
    await writeFile(tmpPath, JSON.stringify(payload), 'utf8')
    await rename(tmpPath, indexPath)
  } catch (error) {
    await unlink(tmpPath).catch(() => {})
    throw error
  }
}

function hydratePleiadesIndex(byId, { maxConnectsWith = MAX_CONNECTS_WITH } = {}) {
  const index = new Map()
  for (const [id, compact] of Object.entries(byId)) {
    if (!compact || typeof compact !== 'object') continue
    const connectsWith = []
    const seenTitles = new Set()
    for (const targetId of compact.connectsWithIds ?? []) {
      const target = byId[targetId]
      const title = cleanText(target?.title)
      if (!title || seenTitles.has(title)) continue
      seenTitles.add(title)
      connectsWith.push(title)
      if (connectsWith.length >= maxConnectsWith) break
    }
    index.set(id, {
      id,
      title: cleanText(compact.title),
      names: Array.isArray(compact.names) ? [...compact.names] : [],
      placeTypes: Array.isArray(compact.placeTypes) ? [...compact.placeTypes] : [],
      reprPoint: parseReprPoint(compact.reprPoint),
      connectsWith,
    })
  }
  return index
}

export async function ensurePleiadesDump({
  cacheDir = DEFAULT_CACHE_DIR,
  refresh = false,
  unpack = false,
  url = PLEIADES_DUMP_URL,
  fetchImpl = fetch,
  sleepImpl = sleep,
  retries = 4,
} = {}) {
  await ensureDir(cacheDir)
  const gzPath = join(cacheDir, DUMP_GZ_FILE)
  const jsonPath = join(cacheDir, DUMP_JSON_FILE)
  const indexPath = join(cacheDir, COMPACT_INDEX_FILE)

  let downloaded = false
  if (refresh || !(await fileExists(gzPath))) {
    const response = await fetchStreamWithRetry(url, { fetchImpl, sleepImpl, retries })
    await writeResponseBodyToFile(response, gzPath)
    downloaded = true
  }

  let unpacked = false
  if (unpack && (refresh || downloaded || !(await fileExists(jsonPath)))) {
    await unpackGzipFile(gzPath, jsonPath)
    unpacked = true
  }

  return {
    cacheDir,
    gzPath,
    jsonPath,
    indexPath,
    downloaded,
    unpacked,
  }
}

export async function loadPleiadesIndex({
  cacheDir = DEFAULT_CACHE_DIR,
  refresh = false,
  maxConnectsWith = MAX_CONNECTS_WITH,
  url = PLEIADES_DUMP_URL,
  fetchImpl = fetch,
  sleepImpl = sleep,
  retries = 4,
} = {}) {
  await ensureDir(cacheDir)
  const gzPath = join(cacheDir, DUMP_GZ_FILE)
  const jsonPath = join(cacheDir, DUMP_JSON_FILE)
  const indexPath = join(cacheDir, COMPACT_INDEX_FILE)

  if (!refresh && (await fileExists(indexPath))) {
    const cached = await readJson(indexPath)
    if (cached?.version === INDEX_VERSION && cached.byId && typeof cached.byId === 'object') {
      return hydratePleiadesIndex(cached.byId, { maxConnectsWith })
    }
  }

  let byId
  if (!refresh && (await fileExists(gzPath))) {
    byId = await parseCompactIndexFromFile(gzPath, { gzip: true })
  } else if (!refresh && (await fileExists(jsonPath))) {
    byId = await parseCompactIndexFromFile(jsonPath, { gzip: false })
  } else {
    const dump = await ensurePleiadesDump({
      cacheDir,
      refresh,
      unpack: false,
      url,
      fetchImpl,
      sleepImpl,
      retries,
    })
    byId = await parseCompactIndexFromFile(dump.gzPath, { gzip: true })
  }

  await writeCompactIndex(indexPath, byId)
  return hydratePleiadesIndex(byId, { maxConnectsWith })
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const coords = [lat1, lon1, lat2, lon2]
  if (!coords.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    return NaN
  }
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const rLat1 = toRad(lat1)
  const rLat2 = toRad(lat2)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, h)))
}

function lookupPleiadesEntry(pleiadesIndex, pleiadesId) {
  if (!pleiadesIndex) return null
  if (pleiadesIndex instanceof Map) {
    return pleiadesIndex.get(pleiadesId) ?? null
  }
  if (pleiadesIndex.byId && typeof pleiadesIndex.byId === 'object') {
    return pleiadesIndex.byId[pleiadesId] ?? null
  }
  return pleiadesIndex[pleiadesId] ?? null
}

function formatDistanceKm(rawDistanceKm, thresholdKm) {
  const rounded2 = Number(rawDistanceKm.toFixed(2))
  if (rawDistanceKm > thresholdKm && rounded2 <= thresholdKm) {
    return Number(rawDistanceKm.toFixed(4))
  }
  return rounded2
}

export function joinPleiadesRow(
  row,
  pleiadesIndex,
  { mismatchThresholdKm = COORD_MISMATCH_KM } = {},
) {
  const pleiadesId = normalizePleiadesId(row?.pleiadesId)
  if (!pleiadesId) {
    return { pleiades: null, mismatch: null }
  }

  const entry = lookupPleiadesEntry(pleiadesIndex, pleiadesId)
  if (!entry) {
    return { pleiades: null, mismatch: null }
  }

  const reprPoint = parseReprPoint(entry.reprPoint)
  const rowLat = toFiniteNumber(row?.lat)
  const rowLon = toFiniteNumber(row?.lon)

  let isMismatch = false
  let distanceKm = null
  if (reprPoint && rowLat != null && rowLon != null) {
    const rawDistanceKm = haversineKm(rowLat, rowLon, reprPoint[1], reprPoint[0])
    if (Number.isFinite(rawDistanceKm) && rawDistanceKm > mismatchThresholdKm) {
      isMismatch = true
      distanceKm = formatDistanceKm(rawDistanceKm, mismatchThresholdKm)
    }
  }

  const pleiades = {
    id: normalizePleiadesId(entry.id) ?? pleiadesId,
    title: cleanText(entry.title),
    names: Array.isArray(entry.names) ? [...entry.names] : [],
    placeTypes: Array.isArray(entry.placeTypes) ? [...entry.placeTypes] : [],
    reprPoint: reprPoint ? [reprPoint[0], reprPoint[1]] : null,
    connectsWith: Array.isArray(entry.connectsWith) ? [...entry.connectsWith] : [],
    coordMismatchKm: isMismatch ? distanceKm : null,
  }

  const mismatch = isMismatch
    ? {
        id: row?.id ?? null,
        name: row?.name ?? '',
        pleiadesId,
        wikidataCoord: [rowLon, rowLat],
        pleiadesReprPoint: [reprPoint[0], reprPoint[1]],
        distanceKm,
      }
    : null

  return { pleiades, mismatch }
}
