import { spawn } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import { decodeEntities, ensureDir, fileExists, stripHtml } from './http.mjs'

const XML_URL = 'https://whc.unesco.org/en/list/xml'
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const EUR_NA_ISO = new Set([
  'al', 'ad', 'am', 'at', 'az', 'by', 'be', 'ba', 'bg', 'ca', 'hr', 'cy', 'cz',
  'dk', 'ee', 'fi', 'fr', 'ge', 'de', 'gr', 'va', 'hu', 'is', 'ie', 'il', 'it',
  'lv', 'lt', 'lu', 'mt', 'md', 'mc', 'me', 'nl', 'mk', 'no', 'pl', 'pt', 'ro',
  'ru', 'sm', 'rs', 'sk', 'si', 'es', 'se', 'ch', 'tr', 'ua', 'gb', 'us',
])

function asArray(value) {
  if (!value) return []
  return Array.isArray(value) ? value : [value]
}

function downloadXml(dest) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'curl.exe',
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
      else reject(new Error(`curl.exe failed with code ${code}: ${stderr}`))
    })
  })
}

function parsePoint(poi) {
  const lat = Number(poi.latitude)
  const lon = Number(poi.longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const iso2 = poi.iso2 ? String(poi.iso2).toLowerCase() : null
  return {
    name: null,
    lat,
    lon,
    iso2,
    inRegion: iso2 ? EUR_NA_ISO.has(iso2) : true,
  }
}

function centroid(points) {
  if (!points.length) return null
  const sum = points.reduce(
    (acc, point) => ({ lat: acc.lat + point.lat, lon: acc.lon + point.lon }),
    { lat: 0, lon: 0 },
  )
  return { lat: sum.lat / points.length, lon: sum.lon / points.length }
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
  await writeFile(join(rawDir, 'retrieved.json'), JSON.stringify({
    source: XML_URL,
    retrievedAt: new Date().toISOString(),
    license: 'UNESCO/WHC syndication terms',
  }, null, 2))

  const parser = new XMLParser({
    ignoreAttributes: false,
    isArray: (name) => name === 'row' || name === 'poi',
  })
  const doc = parser.parse(xml)
  const rows = asArray(doc?.query?.row)
  const retrievedAt = new Date().toISOString()

  const sites = rows
    .filter((row) => String(row.regions ?? '').includes('Europe and North America'))
    .map((row) => {
      const components = asArray(row.geolocations?.poi).map(parsePoint).filter(Boolean)
      const inRegionPoints = components.filter((point) => point.inRegion)
      const representative = centroid(inRegionPoints.length ? inRegionPoints : components)
      return {
        id: String(row.id_number),
        name: stripHtml(row.site),
        states: decodeEntities(String(row.states ?? ''))
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
        isoCodes: String(row.iso_code ?? '')
          .split(',')
          .map((item) => item.trim().toLowerCase())
          .filter(Boolean),
        regions: String(row.regions ?? '')
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
        category: String(row.category ?? 'Cultural'),
        criteria: String(row.criteria_txt ?? ''),
        danger: String(row.danger) === '1',
        year: row.date_inscribed ? Number(row.date_inscribed) : null,
        unescoUrl: String(row.http_url ?? `https://whc.unesco.org/en/list/${row.id_number}`),
        unescoImageUrl: row.image_url ? String(row.image_url) : null,
        shortDescription: stripHtml(row.short_description),
        components,
        representative,
        coordinateSource: components.length ? 'unesco-xml' : 'none',
        mapped: Boolean(representative),
        retrievedAt,
      }
    })

  return { sites, xmlPath, retrievedAt, totalRows: rows.length }
}
