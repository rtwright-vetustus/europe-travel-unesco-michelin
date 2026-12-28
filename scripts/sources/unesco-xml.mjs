import { spawn } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import { anchorComponent } from '../../src/data/area.ts'
import { classifyComponent, isInGeographicScope, siteGeographicRegions } from '../../src/data/geography.ts'
import { decodeEntities, ensureDir, fileExists, stripHtml } from './http.mjs'

const XML_URL = 'https://whc.unesco.org/en/list/xml'
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/**
 * Legacy UNESCO administrative "Europe and North America" ISO-2 membership.
 * Retained so all 591 original administrative records remain in "All sites"
 * (including overseas territories) while regional views classify by coordinates.
 */
export const EUR_NA_ISO = new Set([
  'al', 'ad', 'am', 'at', 'az', 'by', 'be', 'ba', 'bg', 'ca', 'hr', 'cy', 'cz',
  'dk', 'ee', 'fi', 'fr', 'ge', 'de', 'gr', 'va', 'hu', 'is', 'ie', 'il', 'it',
  'lv', 'lt', 'lu', 'mt', 'md', 'mc', 'me', 'nl', 'mk', 'no', 'pl', 'pt', 'ro',
  'ru', 'sm', 'rs', 'sk', 'si', 'es', 'se', 'ch', 'tr', 'ua', 'gb', 'us',
])

/**
 * Sovereign Mexico, Central America, and Caribbean ISO-2 codes placed in
 * UNESCO's "Latin America and the Caribbean" administrative group but
 * geographically part of North America.
 */
export const NORTH_AMERICA_EXTENDED_ISO = new Set([
  'ag', 'bb', 'bs', 'bz', 'cr', 'cu', 'dm', 'do', 'gd', 'gt',
  'hn', 'ht', 'jm', 'kn', 'lc', 'mx', 'ni', 'pa', 'sv', 'tt', 'vc',
])

function asArray(value) {
  if (!value) return []
  return Array.isArray(value) ? value : [value]
}

function downloadXml(dest) {
  const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl'
  return new Promise((resolve, reject) => {
    const child = spawn(
      curlBin,
      [
        '-sS',
        '-L',
        '--fail',
        '--max-time',
        '90',
        '-A',
        BROWSER_UA,
        '-H',
        'Accept: application/xml,text/xml,*/*',
        '-o',
        dest,
        XML_URL,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${curlBin} failed with code ${code}: ${stderr}`))
    })
  })
}

function parsePoint(poi, fallbackIso2) {
  const lat = Number(poi.latitude)
  const lon = Number(poi.longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const iso2 = poi.iso2 ? String(poi.iso2).trim().toLowerCase() : fallbackIso2
  return classifyComponent({
    name: poi.name ? stripHtml(poi.name) : null,
    lat,
    lon,
    iso2,
  })
}

export function shouldIncludeRow({ regions, isoCodes, components }) {
  if (regions.some((region) => region.includes('Europe and North America'))) {
    return true
  }
  if (isoCodes.some((code) => EUR_NA_ISO.has(code))) {
    return true
  }
  if (components.some((point) => isInGeographicScope(point.region))) {
    return true
  }
  if (!components.length) {
    return isoCodes.some((code) => NORTH_AMERICA_EXTENDED_ISO.has(code))
  }
  return false
}

export function parseUnescoXml(xml, retrievedAt = new Date().toISOString()) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    isArray: (name) => name === 'row' || name === 'poi',
  })
  const doc = parser.parse(xml)
  const rows = asArray(doc?.query?.row)

  const sites = []
  for (const row of rows) {
    const isoCodes = String(row.iso_code ?? '')
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)
    const fallbackIso2 = isoCodes.length === 1 ? isoCodes[0] : null
    const regions = String(row.regions ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    const components = asArray(row.geolocations?.poi)
      .map((poi) => parsePoint(poi, fallbackIso2))
      .filter(Boolean)

    if (!shouldIncludeRow({ regions, isoCodes, components })) continue

    const anchor = anchorComponent(components)
    const representative = anchor ? { lat: anchor.lat, lon: anchor.lon } : null
    sites.push({
      id: String(row.id_number),
      name: stripHtml(row.site),
      states: decodeEntities(String(row.states ?? ''))
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
      isoCodes,
      regions,
      geographicRegions: siteGeographicRegions(components),
      category: String(row.category ?? 'Cultural'),
      criteria: String(row.criteria_txt ?? ''),
      danger: String(row.danger) === '1',
      year: row.date_inscribed ? Number(row.date_inscribed) : null,
      unescoUrl: String(row.http_url ?? `https://whc.unesco.org/en/list/${row.id_number}`),
      shortDescription: stripHtml(row.short_description),
      components,
      representative,
      coordinateSource: components.length ? 'unesco-xml' : 'none',
      mapped: Boolean(representative),
      retrievedAt,
    })
  }

  return { sites, totalRows: rows.length }
}

export async function loadUnescoXml({ rawDir, refresh }) {
  await ensureDir(rawDir)
  const xmlPath = join(rawDir, 'whc-list.xml')
  if (refresh || !(await fileExists(xmlPath))) {
    await downloadXml(xmlPath)
  }
  const xml = await readFile(xmlPath, 'utf8')
  if (!xml.includes('<query') || xml.includes('Just a moment')) {
    throw new Error('UNESCO XML download returned HTML or a Cloudflare challenge. Retry ingest.')
  }
  const retrievedAt = new Date().toISOString()
  await writeFile(join(rawDir, 'retrieved.json'), JSON.stringify({
    source: XML_URL,
    retrievedAt,
    license: 'UNESCO/WHC syndication terms',
  }, null, 2))

  const { sites, totalRows } = parseUnescoXml(xml, retrievedAt)
  return { sites, xmlPath, retrievedAt, totalRows }
}
