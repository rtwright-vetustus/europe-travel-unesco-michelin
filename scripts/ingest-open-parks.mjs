/**
 * Rights-cleared public national park boundary ingestion from OpenStreetMap (ODbL 1.0).
 *
 * Protected Planet (WDPCA) data remains strictly private behind /api/parks/*.
 * This script builds a public, offline-safe dataset of European national parks from
 * OpenStreetMap `boundary=national_park` relations so public visitors and offline
 * region packs have cleared live park coverage with ODbL 1.0 attribution.
 */

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  boundsOfPolygon,
  polygonAreaApproxKm2,
  representativePoint,
  roundCoord,
  simplifyToBudget,
} from './sources/geojson-utils.mjs'
import { WIKI_UA, sleep, writeJson } from './sources/http.mjs'
import { relationOrWayOutline } from './sources/osm-trails.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const OVERPASS_ENDPOINTS = [
  ...(process.env.OVERPASS_URL ? [process.env.OVERPASS_URL] : []),
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]

// Representative European countries with well-mapped OSM boundary=national_park relations,
// covering Alpine/mountain parks, coastal parks, Nordic wilderness, and British/Iberian parks.
const TARGET_COUNTRIES = [
  { iso2: 'FR', iso3: 'FRA', name: 'France' },
  { iso2: 'IT', iso3: 'ITA', name: 'Italy' },
  { iso2: 'CH', iso3: 'CHE', name: 'Switzerland' },
  { iso2: 'AT', iso3: 'AUT', name: 'Austria' },
  { iso2: 'DE', iso3: 'DEU', name: 'Germany' },
  { iso2: 'SI', iso3: 'SVN', name: 'Slovenia' },
  { iso2: 'ES', iso3: 'ESP', name: 'Spain' },
  { iso2: 'GB', iso3: 'GBR', name: 'United Kingdom' },
  { iso2: 'HR', iso3: 'HRV', name: 'Croatia' },
  { iso2: 'NO', iso3: 'NOR', name: 'Norway' },
  { iso2: 'IS', iso3: 'ISL', name: 'Iceland' },
  { iso2: 'PL', iso3: 'POL', name: 'Poland' },
  { iso2: 'SE', iso3: 'SWE', name: 'Sweden' },
  { iso2: 'PT', iso3: 'PRT', name: 'Portugal' },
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
          signal: AbortSignal.timeout(70_000),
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

async function fetchCountryNationalParks(country) {
  const query = `[out:json][timeout:60];
area["ISO3166-1"="${country.iso2}"]["admin_level"="2"]->.a;
(
  relation(area.a)["boundary"="national_park"]["name"];
);
out geom;`
  const body = await queryOverpass(query)
  const items = []
  for (const el of body.elements ?? []) {
    const name = String(el.tags?.name || '').trim()
    if (!name) continue
    // Exclude non-national subzones / buffer zones / regional parks that accidentally carry boundary=national_park
    if (/buffer|zone d'adh|aire d'adh|periphery|vorzone/i.test(name)) continue
    const outline = relationOrWayOutline(el)
    if (!outline?.geometry) continue
    const areaKm2 = polygonAreaApproxKm2(outline.geometry)
    if (areaKm2 < 5) continue
    const simplified = simplifyToBudget(outline.geometry, 240, 0.0006)
    if (!simplified) continue
    const bounds = boundsOfPolygon(simplified)
    const rep = representativePoint(simplified)
    if (!bounds || !rep) continue
    const nameEnglish = String(el.tags?.['name:en'] || name).trim()
    items.push({
      id: `osm-rel-${el.id}`,
      osmId: `relation/${el.id}`,
      name,
      nameEnglish,
      parentIso3: country.iso3,
      countries: [country.name],
      iso3s: [country.iso3],
      iso2Codes: [country.iso2.toLowerCase()],
      designation: 'National Park (OpenStreetMap)',
      iucnCategory: String(el.tags?.protect_class === '2' ? 'II' : el.tags?.['protection_title'] || ''),
      legalStatus: 'Designated',
      legalStatusUpdatedAt: '',
      reportedArea: Math.round(areaKm2),
      gisArea: roundCoord(areaKm2, 1),
      protectedPlanetUrl: `https://www.openstreetmap.org/relation/${el.id}`,
      osmUrl: `https://www.openstreetmap.org/relation/${el.id}`,
      wikidataId: el.tags?.wikidata || null,
      openingHours: el.tags?.opening_hours || null,
      fee: el.tags?.fee || null,
      website: el.tags?.website || el.tags?.['contact:website'] || null,
      realm: 'Terrestrial',
      representative: rep,
      bounds,
      hasPolygon: true,
      geometrySource: 'OpenStreetMap (ODbL 1.0)',
      license: 'ODbL 1.0',
      licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
      boundaryAvailable: true,
      geometry: simplified,
    })
  }
  return items
}

async function main() {
  const byId = new Map()
  for (const country of TARGET_COUNTRIES) {
    console.log(`Fetching OSM boundary=national_park for ${country.name} (${country.iso2})...`)
    try {
      const items = await fetchCountryNationalParks(country)
      console.log(`  -> ${items.length} parks`)
      for (const item of items) {
        const existing = byId.get(item.id)
        if (existing) {
          if (!existing.countries.includes(country.name)) existing.countries.push(country.name)
          if (!existing.iso3s.includes(country.iso3)) existing.iso3s.push(country.iso3)
          if (!existing.iso2Codes.includes(country.iso2.toLowerCase())) {
            existing.iso2Codes.push(country.iso2.toLowerCase())
          }
        } else {
          byId.set(item.id, item)
        }
      }
    } catch (err) {
      console.warn(`  !! Failed for ${country.name}: ${err instanceof Error ? err.message : err}`)
    }
    await sleep(2000)
  }

  const all = [...byId.values()].sort((a, b) => a.nameEnglish.localeCompare(b.nameEnglish))
  const verifiedDate = new Date().toISOString().slice(0, 10)
  const parksMeta = all.map(({ geometry: _geom, ...meta }) => meta)
  const polygons = {
    type: 'FeatureCollection',
    source: 'OpenStreetMap (boundary=national_park)',
    license: 'ODbL 1.0',
    licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
    lastVerified: verifiedDate,
    features: all.map((park) => ({
      type: 'Feature',
      properties: {
        id: park.id,
        name: park.nameEnglish || park.name,
        osmId: park.osmId,
        source: 'OpenStreetMap',
        license: 'ODbL 1.0',
      },
      geometry: park.geometry,
    })),
  }

  const coreOut = join(root, 'public', 'data', 'open-national-parks.json')
  const geoOut = join(root, 'public', 'data', 'open-national-parks.geojson')

  await writeJson(coreOut, {
    schemaVersion: 1,
    source: 'OpenStreetMap (boundary=national_park)',
    attribution: 'National park boundaries © OpenStreetMap contributors (ODbL 1.0).',
    license: 'ODbL 1.0',
    licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
    lastVerified: verifiedDate,
    parkCount: parksMeta.length,
    polygonCount: parksMeta.length,
    parks: parksMeta,
  })
  await writeJson(geoOut, polygons)
  console.log(`Wrote ${parksMeta.length} public OSM national parks to ${coreOut} and ${geoOut}`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
