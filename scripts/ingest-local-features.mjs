/**
 * Rights-cleared local visitor access & feature ingestion from OpenStreetMap (ODbL 1.0).
 *
 * Collects confirmed entrances, accessible paths, parking, viewpoints, and nearby
 * attractions/landmarks for key UNESCO test destinations so travellers can immediately
 * answer "What is nearby?" and "How do I get in?", and Stage 3 routing can prefer
 * confirmed entrance coordinates.
 */

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { haversineKm, roundCoord, simplifyLine } from './sources/geojson-utils.mjs'
import { WIKI_UA, readJson, sleep, writeJson } from './sources/http.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const OVERPASS_ENDPOINTS = [
  ...(process.env.OVERPASS_URL ? [process.env.OVERPASS_URL] : []),
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
]

const TARGET_SITES = [
  { id: '83', radiusM: 1800 },   // Palace and Park of Versailles
  { id: '91', radiusM: 1200 },   // Historic Centre of Rome (Colosseum / Forum anchor)
  { id: '616', radiusM: 1200 },  // Historic Centre of Prague
  { id: '1237', radiusM: 2500 }, // The Dolomites (anchored component)
  { id: '1037', radiusM: 3000 }, // Swiss Alps Jungfrau-Aletsch
  { id: '1468', radiusM: 1200 }, // Moravian Church Settlements
  { id: '373', radiusM: 2000 },  // Stonehenge, Avebury
  { id: '314', radiusM: 1200 },  // Alhambra, Granada
  { id: '404', radiusM: 1000 },  // Acropolis, Athens
  { id: '786', radiusM: 1400 },  // Schönbrunn
  { id: '98', radiusM: 2500 },   // Plitvice Lakes
]

async function queryOverpass(query) {
  let lastErr
  for (const endpoint of OVERPASS_ENDPOINTS) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'User-Agent': WIKI_UA,
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: AbortSignal.timeout(60_000),
        })
        if (res.status === 429 || res.status === 504) {
          await sleep(8_000 * (attempt + 1))
          continue
        }
        if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`)
        return res.json()
      } catch (err) {
        lastErr = err
      }
    }
  }
  throw lastErr ?? new Error('Overpass request exhausted retries')
}

function classifyElement(el) {
  const tags = el.tags ?? {}
  if (
    tags.entrance === 'main' ||
    tags.entrance === 'yes' ||
    (tags.barrier === 'gate' && tags.name) ||
    tags.tourism === 'information'
  ) {
    return 'entrance'
  }
  if (
    el.type === 'way' &&
    /footway|path|pedestrian/.test(tags.highway || '') &&
    (tags.wheelchair === 'yes' || tags.wheelchair === 'designated')
  ) {
    return 'accessible-path'
  }
  if (tags.amenity === 'parking' && tags.access !== 'private') {
    return 'parking'
  }
  if (tags.tourism === 'viewpoint') {
    return 'viewpoint'
  }
  if (
    tags.tourism === 'attraction' ||
    tags.tourism === 'museum' ||
    /castle|palace|monument|ruins|archaeological_site|memorial|city_gate/.test(tags.historic || '')
  ) {
    return 'attraction'
  }
  return null
}

function defaultNameForKind(kind, tags) {
  const raw = tags['name:en'] || tags.name
  if (raw) return String(raw).trim()
  if (kind === 'entrance') {
    if (tags.entrance === 'main') return 'Main entrance'
    if (tags.tourism === 'information') return 'Visitor information'
    return 'Entrance'
  }
  if (kind === 'accessible-path') return 'Step-free path'
  if (kind === 'parking') return 'Visitor parking'
  if (kind === 'viewpoint') return 'Viewpoint'
  return ''
}

async function fetchSiteFeatures(site, radiusM, verifiedDate) {
  const center = site.representative
  if (!center) return []
  const around = `(around:${radiusM},${center.lat.toFixed(5)},${center.lon.toFixed(5)})`
  const query = `[out:json][timeout:45];
(
  node["entrance"~"main|yes"]${around};
  node["barrier"="gate"]["name"]${around};
  nwr["tourism"="information"]["information"~"office|visitor_centre"]${around};
  way["highway"~"footway|path|pedestrian"]["wheelchair"~"yes|designated"]${around};
  nwr["amenity"="parking"]["name"]["access"!="private"]${around};
  node["tourism"="viewpoint"]${around};
  nwr["tourism"~"attraction|museum"]["name"]${around};
  nwr["historic"~"castle|palace|monument|ruins|archaeological_site|city_gate"]["name"]${around};
);
out center geom 120;`
  const body = await queryOverpass(query)
  const perKindCap = {
    entrance: 6,
    'accessible-path': 6,
    parking: 5,
    viewpoint: 5,
    attraction: 8,
  }
  const byKind = {
    entrance: [],
    'accessible-path': [],
    parking: [],
    viewpoint: [],
    attraction: [],
  }
  const seen = new Set()

  for (const el of body.elements ?? []) {
    const kind = classifyElement(el)
    if (!kind) continue
    const tags = el.tags ?? {}
    const name = defaultNameForKind(kind, tags)
    if (!name) continue

    let point = null
    let geometry = null
    if (kind === 'accessible-path' && el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length >= 2) {
      const coords = simplifyLine(
        el.geometry.map((p) => [roundCoord(p.lon), roundCoord(p.lat)]),
        0.00004,
      )
      if (coords.length < 2) continue
      geometry = { type: 'LineString', coordinates: coords }
      const mid = coords[Math.floor(coords.length / 2)]
      point = { lon: mid[0], lat: mid[1] }
    } else {
      const pt = el.center ?? (el.lat != null && el.lon != null ? { lat: el.lat, lon: el.lon } : null)
      if (!pt) continue
      point = { lat: roundCoord(pt.lat), lon: roundCoord(pt.lon) }
      geometry = { type: 'Point', coordinates: [point.lon, point.lat] }
    }

    const distKm = haversineKm(center, point)
    if (distKm > radiusM / 1000 + 0.3) continue

    const dedupeKey = `${kind}:${name.toLowerCase()}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)

    byKind[kind].push({
      id: `osm:${el.type}:${el.id}`,
      siteId: String(site.id),
      kind,
      name,
      coordinatePrecision: 'confirmed',
      point,
      distanceKm: roundCoord(distKm, 2),
      isPrimaryEntrance: kind === 'entrance' && (tags.entrance === 'main' || /main|princip|honneur|grille/i.test(name)),
      wheelchair: tags.wheelchair || null,
      access: tags.access || tags.entrance || null,
      fee: tags.fee || null,
      source: 'OpenStreetMap',
      license: 'ODbL 1.0',
      lastVerified: verifiedDate,
      osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
      geometry,
    })
  }

  const out = []
  for (const kind of Object.keys(perKindCap)) {
    const sorted = byKind[kind].sort((a, b) => {
      if (kind === 'entrance' && a.isPrimaryEntrance !== b.isPrimaryEntrance) {
        return a.isPrimaryEntrance ? -1 : 1
      }
      return a.distanceKm - b.distanceKm
    })
    out.push(...sorted.slice(0, perKindCap[kind]))
  }
  return out
}

async function main() {
  const sites = await readJson(join(root, 'public', 'data', 'sites.core.json'))
  const sitesById = new Map(sites.map((s) => [String(s.id), s]))
  const verifiedDate = new Date().toISOString().slice(0, 10)
  const features = []

  for (const target of TARGET_SITES) {
    const site = sitesById.get(target.id)
    if (!site) continue
    console.log(`Fetching local features for ${site.id} (${site.name})...`)
    try {
      const items = await fetchSiteFeatures(site, target.radiusM, verifiedDate)
      console.log(`  -> ${items.length} features (${items.filter((f) => f.kind === 'entrance').length} entrances)`)
      features.push(...items)
    } catch (err) {
      console.warn(`  !! Failed for ${site.id}: ${err instanceof Error ? err.message : err}`)
    }
    await sleep(1800)
  }

  const outPath = join(root, 'public', 'data', 'local-features.json')
  await writeJson(outPath, {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: 'OpenStreetMap',
    attribution: 'Local entrances, paths, parking, viewpoints, and landmarks © OpenStreetMap contributors (ODbL 1.0).',
    license: 'ODbL 1.0',
    licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
    features,
  })
  console.log(`Wrote ${features.length} verified local features to ${outPath}`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
