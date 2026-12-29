import { join } from 'node:path'
import { anchorComponent } from '../../src/data/area.ts'
import { classifyComponent, siteGeographicRegions } from '../../src/data/geography.ts'
import { ensureDir, fetchWithRetry, fileExists, readJson, stripHtml, writeJson } from './http.mjs'

const BASE =
  'https://data.unesco.org/api/explore/v2.1/catalog/datasets/whc001/records'

export const WHC001_SOURCE = {
  name: 'UNESCO World Heritage List (Open Data Hub whc001)',
  url: 'https://data.unesco.org/explore/dataset/whc001/',
  license: 'CC BY-SA 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  attribution:
    'UNESCO World Heritage List via UNESCO Open Data Hub (whc001), licensed CC BY-SA 4.0. Derived dataset published under CC BY-SA 4.0.',
}

/**
 * Per-component ISO-2 codes for multi-region transcontinental properties whose
 * whc001 components_list omits per-component country codes.
 */
const TRANSCONTINENTAL_REF_ISO2 = {
  '1468bis-001': 'dk',
  '1468bis-002': 'de',
  '1468bis-003': 'us',
  '1468bis-004': 'gb',
  '1321rev-001': 'fr',
  '1321rev-002': 'ch',
  '1321rev-003': 'fr',
  '1321rev-004': 'be',
  '1321rev-005': 'de',
  '1321rev-006': 'fr',
  '1321rev-007': 'ch',
  '1321rev-008': 'fr',
  '1321rev-009': 'fr',
  '1321rev-010': 'fr',
  '1321rev-011': 'ar',
  '1321rev-012': 'fr',
  '1321rev-013': 'fr',
  '1321rev-014': 'in',
  '1321rev-015': 'fr',
  '1321rev-016': 'jp',
  '1321rev-017': 'fr',
}

function parseComponents(record, fallbackIso2) {
  const raw = record.components_list
  if (!raw) return []
  const list = typeof raw === 'string' ? JSON.parse(raw) : raw
  if (!Array.isArray(list)) return []
  return list
    .map((item) => {
      const lat = Number(item.latitude)
      const lon = Number(item.longitude)
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
      const ref = item.ref ? String(item.ref).trim() : ''
      const iso2 = TRANSCONTINENTAL_REF_ISO2[ref] ?? fallbackIso2
      return classifyComponent({
        name: item.name ? stripHtml(item.name) : null,
        lat,
        lon,
        iso2,
      })
    })
    .filter(Boolean)
}

export function dataHubRecordToSite(record, retrievedAt = new Date().toISOString()) {
  const id = String(record.id_no)
  const isoCodes = (Array.isArray(record.iso_codes) ? record.iso_codes : [])
    .map((code) => String(code).trim().toLowerCase())
    .filter(Boolean)
  const fallbackIso2 = isoCodes.length === 1 ? isoCodes[0] : null
  const states = (Array.isArray(record.states_names) ? record.states_names : [])
    .map((name) => String(name).trim())
    .filter(Boolean)
  const regions = record.region
    ? String(record.region)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    : []
  let components = parseComponents(record, fallbackIso2)
  if (!components.length && record.geo_point_2d) {
    const lat = Number(record.geo_point_2d.lat)
    const lon = Number(record.geo_point_2d.lon)
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      components = [classifyComponent({
        name: record.name_en ? stripHtml(record.name_en) : null,
        lat,
        lon,
        iso2: fallbackIso2,
      })]
    }
  }
  const anchor = anchorComponent(components)
  const representative = anchor ? { lat: anchor.lat, lon: anchor.lon } : null
  return {
    id,
    name: stripHtml(record.name_en ?? record.name_fr ?? ''),
    states,
    isoCodes,
    regions,
    geographicRegions: siteGeographicRegions(components),
    category: String(record.category ?? 'Cultural'),
    criteria: String(record.criteria_txt ?? ''),
    danger: record.danger === true || String(record.danger).toLowerCase() === 'true' || String(record.danger) === '1',
    year: record.date_inscribed ? Number(record.date_inscribed) : null,
    unescoUrl: `https://whc.unesco.org/en/list/${id}`,
    shortDescription: stripHtml(record.short_description_en ?? ''),
    components,
    representative,
    coordinateSource: components.length ? 'unesco-datahub' : 'none',
    mapped: Boolean(representative),
    retrievedAt,
  }
}

export async function loadDataHub({ rawDir, refresh }) {
  await ensureDir(rawDir)
  const cachePath = join(rawDir, 'records.json')
  if (!refresh && (await fileExists(cachePath))) {
    const cached = await readJson(cachePath)
    if (cached.rawRecords && cached.license === WHC001_SOURCE.license) {
      const sitesById = {}
      const byId = {}
      for (const record of cached.rawRecords) {
        const site = dataHubRecordToSite(record, cached.retrievedAt)
        byId[site.id] = {
          components: site.components,
          coordinates: record.coordinates ?? null,
        }
        sitesById[site.id] = site
      }
      return { ...cached, byId, sitesById }
    }
  }

  const records = []
  let offset = 0
  let total = Infinity
  while (offset < total) {
    const url = `${BASE}?limit=100&offset=${offset}`
    const response = await fetchWithRetry(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'UnescoHeritageMap/1.0' },
    })
    const page = await response.json()
    total = page.total_count
    records.push(...page.results)
    offset += 100
  }

  const retrievedAt = new Date().toISOString()
  const byId = {}
  const sitesById = {}
  for (const record of records) {
    const site = dataHubRecordToSite(record, retrievedAt)
    byId[site.id] = {
      components: site.components,
      coordinates: record.coordinates ?? null,
    }
    sitesById[site.id] = site
  }

  const payload = {
    retrievedAt,
    license: WHC001_SOURCE.license,
    licenseUrl: WHC001_SOURCE.licenseUrl,
    source: WHC001_SOURCE.url,
    attribution: WHC001_SOURCE.attribution,
    totalRows: total,
    rawRecords: records,
    byId,
    sitesById,
  }
  await writeJson(cachePath, payload)
  return payload
}
