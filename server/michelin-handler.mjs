import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CATALOGUE_KEY, isCatalogue, queryCatalogue } from '../scripts/michelin-catalogue.mjs'
import {
  attachVenueCoordinates,
  geocodeVenue,
  townsFromCatalogue,
} from '../scripts/michelin-venue-geocode.mjs'
import { isCompleteGuideCache, loadNearbyMichelin } from '../scripts/sources/michelin.mjs'
import {
  readServerEnv,
  sanitizeErrorMessage,
  sendJson,
} from './boundary.mjs'
import { createPrivateStoreFromEnv } from './private-storage.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const NUMERIC_ID_PATTERN = /^\d+$/
const CATALOGUE_TTL_MS = 10 * 60 * 1000
// Recheck a missing catalogue sooner, so a first upload appears quickly.
const MISSING_TTL_MS = 30 * 1000
// Town centres can sit a few kilometres from a venue, so small radii still search 5 km.
const MIN_TOWN_RADIUS_KM = 5
const MAX_AREA_RADIUS_KM = 200
let sharedCatalogue = null

function createCatalogueReader(store, shared) {
  let local = null
  return async function readCatalogue() {
    const hit = shared ? sharedCatalogue : local
    if (hit && Date.now() - hit.at < (hit.value ? CATALOGUE_TTL_MS : MISSING_TTL_MS)) return hit.value
    let value = null
    try {
      const stored = await store.getJson(CATALOGUE_KEY)
      value = isCatalogue(stored) ? stored : null
    } catch (error) {
      // A storage error must not trigger paid live lookups.
      if (hit) return hit.value
      throw error
    }
    const entry = { at: Date.now(), value }
    if (shared) sharedCatalogue = entry
    else local = entry
    return value
  }
}

function siteFromCatalogue(catalogue, site, componentIndex) {
  const origin = (componentIndex != null ? site.components?.[componentIndex] : null) || site.representative
  if (!origin) return null
  const limits = { restaurants: 8, hotels: 5, tourism: 4, siteId: site.id }
  const close = queryCatalogue(catalogue, { lat: origin.lat, lon: origin.lon, km: 15 }, limits)
  const hasListings = ({ totals }) => totals.restaurants || totals.hotels
  if (hasListings(close)) return close
  const wide = queryCatalogue(catalogue, { lat: origin.lat, lon: origin.lon, km: 50 }, limits)
  return hasListings(wide) ? wide : { ...wide, note: 'No MICHELIN Guide listings within 50 km of this site.' }
}

function areaFromParams(params) {
  const read = (name) => (params.get(name)?.trim() ? Number(params.get(name)) : Number.NaN)
  const lat = read('lat')
  const lon = read('lon')
  const km = read('km')
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && km > 0 && km <= MAX_AREA_RADIUS_KM)) return null
  return { lat, lon, km: Math.max(km, MIN_TOWN_RADIUS_KM) }
}

async function defaultReadSites() {
  const path = join(root, 'public', 'data', 'sites.core.json')
  return JSON.parse(await readFile(path, 'utf8'))
}

export function createMichelinHandler(options = {}) {
  const {
    env = process.env,
    apiKey,
    store: providedStore = null,
    readSites = defaultReadSites,
    loadNearbyMichelinImpl = loadNearbyMichelin,
    geocodeVenueImpl = geocodeVenue,
    attachVenueCoordinatesImpl = attachVenueCoordinates,
  } = options

  const config = readServerEnv(env)
  const effectiveApiKey = apiKey ?? config.anakinApiKey
  const store = providedStore || createPrivateStoreFromEnv(env, { rootDir: root })
  const readCatalogue = createCatalogueReader(store, !providedStore && store.driver !== 'fs')
  const secrets = [
    effectiveApiKey,
    config.privateApiToken,
    config.privateSessionSecret,
    config.blobReadWriteToken,
    config.kvRestApiToken,
  ]

  async function withVenueCoordinates(guide, catalogue, origin) {
    if (!guide) return guide
    return attachVenueCoordinatesImpl(guide, {
      store,
      origin,
      towns: catalogue ? townsFromCatalogue(catalogue) : null,
      geocodeVenueImpl,
    })
  }

  return async function handleMichelinRequest(req, res, next) {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const cached = url.pathname === '/api/michelin/cached'
    const nearby = url.pathname === '/api/michelin/nearby'
    const area = url.pathname === '/api/michelin/area'
    if (!cached && !nearby && !area) {
      if (typeof next === 'function') next()
      return false
    }

    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Use GET.' })
      return true
    }

    if (store.driver === 'unconfigured') {
      sendJson(res, 503, {
        error: 'Private storage is not configured on this deployment.',
        code: 'PRIVATE_STORAGE_UNCONFIGURED',
      })
      return true
    }

    if (area) {
      const target = areaFromParams(url.searchParams)
      if (!target) {
        sendJson(res, 400, { error: 'Pass lat, lon and km (up to 200).' })
        return true
      }
      try {
        const catalogue = await readCatalogue()
        if (!catalogue) sendJson(res, 404, { error: 'No MICHELIN catalogue is loaded.', code: 'NO_CATALOGUE' })
        else sendJson(res, 200, await withVenueCoordinates(queryCatalogue(catalogue, target), catalogue, target))
      } catch (error) {
        sendJson(res, 500, { error: sanitizeErrorMessage(error, 'Could not read the MICHELIN catalogue.', secrets) })
      }
      return true
    }

    if (cached) {
      const rawIds = (url.searchParams.get('ids') || '').trim()
      if (!rawIds) {
        sendJson(res, 400, { error: 'Pass up to 40 numeric site IDs.' })
        return true
      }
      const ids = [...new Set(rawIds.split(',').map((item) => item.trim()))]
      if (ids.length > 40 || ids.some((id) => !NUMERIC_ID_PATTERN.test(id))) {
        sendJson(res, 400, { error: 'Pass up to 40 numeric site IDs.' })
        return true
      }
      try {
        const catalogue = await readCatalogue()
        if (catalogue) {
          const sites = await readSites()
          const byId = new Map((Array.isArray(sites) ? sites : []).map((site) => [String(site.id), site]))
          const guides = []
          for (const id of ids) {
            if (!byId.has(id)) continue
            const site = byId.get(id)
            const guide = siteFromCatalogue(catalogue, site, null)
            if (!guide) continue
            const origin = site.representative || site.components?.[0] || null
            guides.push(await withVenueCoordinates(guide, catalogue, origin))
          }
          sendJson(res, 200, guides)
          return true
        }
        const guides = await Promise.all(ids.map((id) => store.getJson(`michelin/${id}.json`)))
        const complete = guides.filter((guide) => isCompleteGuideCache(guide))
        sendJson(res, 200, await Promise.all(complete.map((guide) => withVenueCoordinates(guide, null, null))))
      } catch (error) {
        const message = sanitizeErrorMessage(error, 'Could not read the private Guide listings.', secrets)
        sendJson(res, 500, { error: message })
      }
      return true
    }

    const siteId = (url.searchParams.get('id') || '').trim()
    if (!siteId || !NUMERIC_ID_PATTERN.test(siteId)) {
      sendJson(res, 400, { error: 'Pass a numeric site id.' })
      return true
    }

    const rawComponent = url.searchParams.get('c')
    let componentIndex = null
    if (rawComponent != null && rawComponent !== '') {
      if (!/^\d+$/.test(rawComponent)) {
        sendJson(res, 400, { error: 'Pass a numeric component index.' })
        return true
      }
      componentIndex = Number(rawComponent)
    }

    try {
      const sites = await readSites()
      const site = Array.isArray(sites) ? sites.find((item) => String(item.id) === siteId) : null
      if (!site) {
        sendJson(res, 404, { error: 'Unknown site id.' })
        return true
      }
      if (
        componentIndex != null &&
        (!Array.isArray(site.components) || !site.components[componentIndex])
      ) {
        sendJson(res, 400, { error: 'Unknown component index.' })
        return true
      }
      const catalogue = await readCatalogue()
      const stored = catalogue && siteFromCatalogue(catalogue, site, componentIndex)
      const origin = (componentIndex != null ? site.components?.[componentIndex] : null) || site.representative || null
      if (stored) {
        sendJson(res, 200, await withVenueCoordinates(stored, catalogue, origin))
        return true
      }
      const result = await loadNearbyMichelinImpl({
        site,
        apiKey: effectiveApiKey,
        store,
        refresh: url.searchParams.get('refresh') === '1',
        componentIndex,
      })
      sendJson(res, 200, await withVenueCoordinates(result, catalogue, origin))
      return true
    } catch (error) {
      const message = sanitizeErrorMessage(error, 'Michelin lookup failed.', secrets)
      const missingKey = /ANAKIN_API_KEY|API key|PRIVATE_STORAGE_UNCONFIGURED/i.test(message)
      sendJson(res, missingKey ? 503 : 502, { error: message })
      return true
    }
  }
}
