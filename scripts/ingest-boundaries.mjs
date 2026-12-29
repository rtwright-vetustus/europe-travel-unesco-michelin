/**
 * Rights-cleared verified heritage boundary ingestion pipeline.
 *
 * Primary public source: OpenStreetMap `ref:whc` / `heritage` relations & ways (ODbL 1.0).
 * Optional local import: official UNESCO WH-GIS GeoJSON export via:
 *   node scripts/ingest-boundaries.mjs --wh-gis path/to/wh-gis.geojson --license-confirmed
 *
 * Never bulk-redistributes unpermitted WH-GIS files and NEVER infers official boundaries
 * from locator points.
 */

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  boundsOfPolygon,
  haversineKm,
  polygonAreaApproxKm2,
  representativePoint,
  simplifyToBudget,
} from './sources/geojson-utils.mjs'
import { WIKI_UA, readJson, sleep, writeJson } from './sources/http.mjs'
import { relationOrWayOutline } from './sources/osm-trails.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const OVERPASS_ENDPOINTS = [
  ...(process.env.OVERPASS_URL ? [process.env.OVERPASS_URL] : []),
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
]

/**
 * Curated OpenStreetMap (ODbL 1.0) verified heritage relations & ways covering key
 * acceptance destinations: estates, dense historic centres, serial properties, and mountain parks.
 * Precision is classified conservatively:
 *  - 'property-boundary': OSM relation/way explicitly carrying `ref:whc` / `heritage=1` matching the inscribed extent
 *  - 'buffer-zone': explicit heritage buffer zone relation
 *  - 'approximate-outline': community-mapped park/historic district outline where official cadastral WH-GIS is not in OSM
 */
export const CURATED_OSM_BOUNDARIES = [
  // Palace and Park of Versailles (83) — estate park & gardens outline
  {
    siteId: '83',
    osmType: 'relation',
    osmId: 6697690,
    precision: 'approximate-outline',
    source: 'OpenStreetMap (Parc de Versailles heritage outline)',
    note: 'Covers the Parc de Versailles estate grounds in OpenStreetMap; not an official UNESCO cadastral export.',
  },
  // Historic Centre of Rome (91) — Aurelian Walls ref:whc=91 core + Municipio I historic centre outline
  {
    siteId: '91',
    osmType: 'relation',
    osmId: 10129640,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=91, Mura Aureliane)',
    note: 'Aurelian Walls perimeter tagged ref:whc=91 and heritage=1 in OpenStreetMap.',
  },
  {
    siteId: '91',
    osmType: 'relation',
    osmId: 1458218,
    precision: 'approximate-outline',
    source: 'OpenStreetMap (Municipio Roma I)',
    note: 'Approximate historic centre administrative outline (Municipio Roma I) complementing ref:whc=91 monuments.',
  },
  // Historic Centre of Prague (616) — Praha 1 historic core outline
  {
    siteId: '616',
    osmType: 'relation',
    osmId: 15107966,
    precision: 'approximate-outline',
    source: 'OpenStreetMap (Praha 1 historic core)',
    note: 'Approximate outline of Prague 1 (Staré Město, Malá Strana, Hradčany, Josefov); official UNESCO buffer/cadastral lines require permitted WH-GIS.',
  },
  // The Dolomites (1237) — multi-location mountain serial property (component protected areas)
  {
    siteId: '1237',
    osmType: 'relation',
    osmId: 7761352,
    precision: 'property-boundary',
    source: 'OpenStreetMap (Parco Nazionale Dolomiti Bellunesi, heritage=1)',
    note: 'Dolomiti Bellunesi mountain component boundary mapped in OpenStreetMap.',
  },
  {
    siteId: '1237',
    osmType: 'relation',
    osmId: 6060186,
    precision: 'approximate-outline',
    source: 'OpenStreetMap (Parco Naturale Puez-Odle)',
    note: 'Puez-Odle Dolomites mountain nature park outline in OpenStreetMap.',
  },
  {
    siteId: '1237',
    osmType: 'relation',
    osmId: 7119254,
    precision: 'approximate-outline',
    source: 'OpenStreetMap (Parco Naturale Fanes-Sennes-Braies)',
    note: 'Fanes-Sennes-Braies Dolomites mountain nature park outline in OpenStreetMap.',
  },
  {
    siteId: '1237',
    osmType: 'relation',
    osmId: 9946823,
    precision: 'approximate-outline',
    source: 'OpenStreetMap (Parco Naturale Tre Cime / Drei Zinnen)',
    note: 'Tre Cime / Drei Zinnen Dolomites mountain nature park outline in OpenStreetMap.',
  },
  {
    siteId: '1237',
    osmType: 'relation',
    osmId: 15595792,
    precision: 'approximate-outline',
    source: 'OpenStreetMap (Parco Naturale Sciliar-Catinaccio)',
    note: 'Sciliar-Catinaccio / Schlern-Rosengarten mountain component outline in OpenStreetMap.',
  },
  {
    siteId: '1237',
    osmType: 'relation',
    osmId: 15597286,
    precision: 'approximate-outline',
    source: 'OpenStreetMap (Parco Naturale Dolomiti d’Ampezzo)',
    note: 'Dolomiti d’Ampezzo mountain component outline in OpenStreetMap.',
  },
  // Moravian Church Settlements (1468) — transcontinental serial site (partial coverage: Christiansfeld)
  {
    siteId: '1468',
    osmType: 'way',
    osmId: 978042138,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=1468, Christiansfeld)',
    note: 'Verified Christiansfeld component boundary in OpenStreetMap; other serial components remain locator points until mapped.',
  },
  // Stonehenge, Avebury and Associated Sites (373) — serial site
  {
    siteId: '373',
    osmType: 'relation',
    osmId: 9345787,
    precision: 'property-boundary',
    source: 'OpenStreetMap (Stonehenge, Avebury WHS, heritage=1)',
    note: 'Stonehenge & Avebury World Heritage Site boundary mapped in OpenStreetMap.',
  },
  // Alhambra, Generalife and Albayzín, Granada (314)
  {
    siteId: '314',
    osmType: 'relation',
    osmId: 7414731,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=314)',
    note: 'Alhambra, Generalife and Albayzín heritage boundary tagged ref:whc=314 in OpenStreetMap.',
  },
  // Acropolis, Athens (404)
  {
    siteId: '404',
    osmType: 'relation',
    osmId: 4423249,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=404)',
    note: 'Acropolis archaeological boundary tagged ref:whc=404 in OpenStreetMap.',
  },
  // Venice and its Lagoon (394)
  {
    siteId: '394',
    osmType: 'relation',
    osmId: 1163604,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=394)',
    note: 'Venice and its Lagoon boundary tagged ref:whc=394 in OpenStreetMap.',
  },
  // Palace and Gardens of Schönbrunn (786)
  {
    siteId: '786',
    osmType: 'relation',
    osmId: 5183571,
    precision: 'approximate-outline',
    source: 'OpenStreetMap (Schlosspark Schönbrunn)',
    note: 'Schlosspark Schönbrunn palace grounds outline mapped in OpenStreetMap.',
  },
  // Palace and Park of Fontainebleau (160)
  {
    siteId: '160',
    osmType: 'relation',
    osmId: 23143699,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=160)',
    note: 'Palais et Parc de Fontainebleau boundary tagged ref:whc=160 in OpenStreetMap.',
  },
  // Mont-Saint-Michel and its Bay (80)
  {
    siteId: '80',
    osmType: 'relation',
    osmId: 2832365,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=80-001)',
    note: 'Le Mont-Saint-Michel et sa Baie boundary tagged ref:whc=80-001 in OpenStreetMap.',
  },
  // Historic Centre of Avignon (228)
  {
    siteId: '228',
    osmType: 'relation',
    osmId: 9668352,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=228)',
    note: 'Historic Centre of Avignon boundary tagged ref:whc=228 in OpenStreetMap.',
  },
  // Historic Centre of Oporto / Porto (755)
  {
    siteId: '755',
    osmType: 'relation',
    osmId: 9745063,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=755)',
    note: 'Historic Centre of Porto boundary tagged ref:whc=755 in OpenStreetMap.',
  },
  // Old Town of Ávila (348)
  {
    siteId: '348',
    osmType: 'relation',
    osmId: 10001408,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=348bis)',
    note: 'Old Town of Ávila boundary tagged ref:whc=348bis in OpenStreetMap.',
  },
  // Vatican City (286)
  {
    siteId: '286',
    osmType: 'relation',
    osmId: 36989,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=286)',
    note: 'Vatican City boundary tagged ref:whc=286 in OpenStreetMap.',
  },
  // Plitvice Lakes National Park (98)
  {
    siteId: '98',
    osmType: 'relation',
    osmId: 10047860,
    precision: 'property-boundary',
    source: 'OpenStreetMap (Plitvice Lakes National Park, heritage=1)',
    note: 'Plitvice Lakes National Park boundary mapped in OpenStreetMap.',
  },
  // Vatnajökull National Park (1604) — mountain/glacier park
  {
    siteId: '1604',
    osmType: 'relation',
    osmId: 6149205,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=1604, Vatnajökull National Park)',
    note: 'Vatnajökull National Park boundary tagged ref:whc=1604 in OpenStreetMap.',
  },
  // Yosemite National Park (308) — mountain park
  {
    siteId: '308',
    osmType: 'relation',
    osmId: 1643367,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=308, Yosemite National Park)',
    note: 'Yosemite National Park boundary tagged ref:whc=308 in OpenStreetMap.',
  },
  // Yellowstone National Park (28)
  {
    siteId: '28',
    osmType: 'relation',
    osmId: 1453306,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=28, Yellowstone National Park)',
    note: 'Yellowstone National Park boundary tagged ref:whc=28 in OpenStreetMap.',
  },
  // Grand Canyon National Park (75)
  {
    siteId: '75',
    osmType: 'relation',
    osmId: 183377,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=75, Grand Canyon National Park)',
    note: 'Grand Canyon National Park boundary tagged ref:whc=75 in OpenStreetMap.',
  },
  // Garajonay National Park (380)
  {
    siteId: '380',
    osmType: 'relation',
    osmId: 10036362,
    precision: 'property-boundary',
    source: 'OpenStreetMap (ref:whc=380, Parque Nacional de Garajonay)',
    note: 'Garajonay National Park boundary tagged ref:whc=380 in OpenStreetMap.',
  },
]

function normalizeWhcId(raw) {
  if (raw == null) return ''
  const match = String(raw).match(/\d+/)
  return match ? String(Number(match[0])) : ''
}

export function matchWhGisFeatures(geojson, sitesById, options = {}) {
  const {
    source = 'UNESCO WH-GIS (permitted local export)',
    license = 'Permitted UNESCO WH-GIS export',
    lastVerified = new Date().toISOString().slice(0, 10),
  } = options
  const records = []
  for (const feature of geojson?.features ?? []) {
    const geom = feature?.geometry
    if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) continue
    const props = feature.properties ?? {}
    const siteId = normalizeWhcId(props.id_no ?? props.site_id ?? props.ref_whc ?? props.whc_id)
    if (!siteId || !sitesById.has(siteId)) continue
    const zoneRaw = String(props.zone ?? props.type ?? props.category ?? '').toLowerCase()
    const precision = zoneRaw.includes('buffer') ? 'buffer-zone' : 'property-boundary'
    const simplified = simplifyToBudget(geom, 600, 0.00008)
    if (!simplified) continue
    const bounds = boundsOfPolygon(simplified)
    if (!bounds) continue
    records.push({
      siteId,
      componentIndex: typeof props.componentIndex === 'number' ? props.componentIndex : null,
      componentName: props.name_en || props.component || null,
      precision,
      source,
      sourceUrl: 'https://whc.unesco.org/en/wh-gis',
      license,
      licenseUrl: 'https://whc.unesco.org/en/wh-gis',
      lastVerified,
      note: 'Imported from a locally supplied UNESCO WH-GIS export with confirmed reuse rights.',
      bounds,
      geometry: simplified,
    })
  }
  return records
}

function matchComponentIndex(geometry, site) {
  if (!site.components || site.components.length <= 1) return null
  const center = representativePoint(geometry)
  if (!center) return null
  let bestIdx = -1
  let bestDist = Infinity
  for (let i = 0; i < site.components.length; i += 1) {
    const d = haversineKm(center, site.components[i])
    if (d < bestDist) {
      bestDist = d
      bestIdx = i
    }
  }
  return bestDist <= 22 ? bestIdx : null
}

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
          signal: AbortSignal.timeout(65_000),
        })
        if (res.status === 429 || res.status === 504) {
          await sleep(6_000 * (attempt + 1))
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

async function fetchCuratedBoundaries(entries, sitesById, verifiedDate) {
  const records = []
  for (let i = 0; i < entries.length; i += 5) {
    const batch = entries.slice(i, i + 5)
    const clauses = batch.map((item) => `  ${item.osmType}(${item.osmId});`).join('\n')
    const query = `[out:json][timeout:45];\n(\n${clauses}\n);\nout geom;`
    try {
      const body = await queryOverpass(query)
      const byOsmKey = new Map((body.elements ?? []).map((el) => [`${el.type}/${el.id}`, el]))
      for (const spec of batch) {
        const site = sitesById.get(spec.siteId)
        const el = byOsmKey.get(`${spec.osmType}/${spec.osmId}`)
        if (!site || !el) {
          console.warn(`  !! Missing OSM element ${spec.osmType}/${spec.osmId} for site ${spec.siteId}`)
          continue
        }
        const outline = relationOrWayOutline(el)
        if (!outline?.geometry) {
          console.warn(`  !! Non-polygon OSM element ${spec.osmType}/${spec.osmId} for site ${spec.siteId}`)
          continue
        }
        const simplified = simplifyToBudget(outline.geometry, 320, 0.0001)
        if (!simplified) continue
        const bounds = boundsOfPolygon(simplified)
        if (!bounds) continue
        const areaKm2 = polygonAreaApproxKm2(simplified)
        if (areaKm2 < 0.0005) continue
        const compIdx = matchComponentIndex(simplified, site)
        records.push({
          siteId: spec.siteId,
          componentIndex: compIdx,
          componentName: el.tags?.['name:en'] || el.tags?.name || null,
          precision: spec.precision,
          source: spec.source,
          sourceUrl: `https://www.openstreetmap.org/${spec.osmType}/${spec.osmId}`,
          license: 'ODbL 1.0',
          licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
          lastVerified: verifiedDate,
          osmId: `${spec.osmType}/${spec.osmId}`,
          note: spec.note,
          bounds,
          geometry: simplified,
        })
        console.log(`  ok site ${spec.siteId} (${spec.precision}) <- ${spec.osmType}/${spec.osmId} [${areaKm2.toFixed(2)} km2]`)
      }
    } catch (err) {
      console.warn(`Batch ${i} failed: ${err instanceof Error ? err.message : err}`)
    }
    await sleep(1200)
  }
  return records
}

async function main() {
  const args = process.argv.slice(2)
  const whGisIdx = args.indexOf('--wh-gis')
  const whGisPath = whGisIdx >= 0 ? args[whGisIdx + 1] : null
  const licenseConfirmed = args.includes('--license-confirmed')
  const verifiedDate = new Date().toISOString().slice(0, 10)

  const sites = await readJson(join(root, 'public', 'data', 'sites.core.json'))
  const sitesById = new Map(sites.map((s) => [String(s.id), s]))

  let records = []
  if (whGisPath) {
    if (!licenseConfirmed) {
      throw new Error(
        'Refusing to ingest WH-GIS export without --license-confirmed. Confirm written UNESCO WH-GIS reuse permission before publishing.',
      )
    }
    const whGisGeo = await readJson(whGisPath)
    records = matchWhGisFeatures(whGisGeo, sitesById, { lastVerified: verifiedDate })
  } else {
    console.log(`Fetching ${CURATED_OSM_BOUNDARIES.length} verified OpenStreetMap heritage polygons...`)
    records = await fetchCuratedBoundaries(CURATED_OSM_BOUNDARIES, sitesById, verifiedDate)
  }

  records.sort((a, b) => {
    const idDiff = Number(a.siteId) - Number(b.siteId)
    if (idDiff !== 0) return idDiff
    return (a.componentIndex ?? -1) - (b.componentIndex ?? -1)
  })

  const outPath = join(root, 'public', 'data', 'heritage-boundaries.json')
  await writeJson(outPath, {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    attribution:
      'Heritage boundary outlines © OpenStreetMap contributors (ODbL 1.0). UNESCO locator points remain separate and are never inferred as official boundaries.',
    license: 'ODbL 1.0',
    licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
    records,
  })
  const covered = [...new Set(records.map((r) => r.siteId))]
  console.log(`Wrote ${records.length} records covering ${covered.length} sites to ${outPath}`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
