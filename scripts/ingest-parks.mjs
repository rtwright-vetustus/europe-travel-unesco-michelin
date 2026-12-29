import { access } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPrivateStoreFromEnv } from '../server/private-storage.mjs'
import { loadOsmOutlines, boundsOfGeometry } from './sources/osm-trails.mjs'
import { createProtectedPlanetClient, readReleaseTitle } from './sources/protected-planet.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const refresh = process.argv.includes('--refresh')

const ISO3_TO_ISO2 = {
  ALB: 'al', AND: 'ad', AUT: 'at', BEL: 'be', BIH: 'ba', BGR: 'bg', BLR: 'by', CHE: 'ch',
  CYP: 'cy', CZE: 'cz', DEU: 'de', DNK: 'dk', ESP: 'es', EST: 'ee', FIN: 'fi', FRA: 'fr',
  GBR: 'gb', GRC: 'gr', HRV: 'hr', HUN: 'hu', IRL: 'ie', ISL: 'is', ITA: 'it', LIE: 'li',
  LTU: 'lt', LUX: 'lu', LVA: 'lv', MCO: 'mc', MDA: 'md', MKD: 'mk', MLT: 'mt', MNE: 'me',
  NLD: 'nl', NOR: 'no', POL: 'pl', PRT: 'pt', ROU: 'ro', RUS: 'ru', SMR: 'sm', SRB: 'rs',
  SVK: 'sk', SVN: 'si', SWE: 'se', TUR: 'tr', UKR: 'ua', VAT: 'va', XKX: 'xk',
}

const WELL_KNOWN = [
  'Lake District',
  'Peak District',
  'Vanoise',
  'Ordesa',
  'Picos de Europa',
]

async function requireEnvFile() {
  try {
    await access(join(root, '.env'))
  } catch {
    throw new Error('Missing .env. Copy .env.example to .env and set PROTECTED_PLANET_TOKEN.')
  }
}

function ringContains(ring, lon, lat) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0]
    const yi = ring[i][1]
    const xj = ring[j][0]
    const yj = ring[j][1]
    const intersect = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 0.0) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function polygonContains(polygon, lon, lat) {
  if (!polygon?.[0] || !ringContains(polygon[0], lon, lat)) return false
  return polygon.slice(1).every((hole) => !ringContains(hole, lon, lat))
}

function geometryContains(geometry, lon, lat) {
  if (!geometry) return false
  if (geometry.type === 'Polygon') return polygonContains(geometry.coordinates, lon, lat)
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.some((polygon) => polygonContains(polygon, lon, lat))
  }
  return false
}

function centroidOf(geometry) {
  const bounds = boundsOfGeometry(geometry)
  if (!bounds) return null
  return { lon: (bounds.west + bounds.east) / 2, lat: (bounds.south + bounds.north) / 2 }
}

function pointInside(geometry) {
  if (!geometry) return null
  if (geometry.type === 'Point') {
    return { lon: geometry.coordinates[0], lat: geometry.coordinates[1] }
  }
  const center = centroidOf(geometry)
  if (center && geometryContains(geometry, center.lon, center.lat)) return center
  const bounds = boundsOfGeometry(geometry)
  if (!bounds) return center
  for (let y = 1; y <= 8; y += 1) {
    for (let x = 1; x <= 8; x += 1) {
      const lon = bounds.west + ((bounds.east - bounds.west) * x) / 9
      const lat = bounds.south + ((bounds.north - bounds.south) * y) / 9
      if (geometryContains(geometry, lon, lat)) return { lon, lat }
    }
  }
  const ring =
    geometry.type === 'Polygon'
      ? geometry.coordinates[0]
      : geometry.coordinates[0]?.[0]
  if (ring?.[0]) return { lon: ring[0][0], lat: ring[0][1] }
  return center
}

function isPolygon(geometry) {
  return geometry?.type === 'Polygon' || geometry?.type === 'MultiPolygon'
}

async function pageAll(client, path, listKey, cachePrefix) {
  const rows = []
  let page = 1
  let totalPages = 1
  while (page <= totalPages) {
    const joinChar = path.includes('?') ? '&' : '?'
    const body = await client.get(
      `${path}${joinChar}page=${page}&per_page=50`,
      refresh ? null : `${cachePrefix}-p${page}.json`,
    )
    rows.push(...(body[listKey] ?? []))
    totalPages = body.pagination?.total_pages ?? 1
    page += 1
  }
  return rows
}

async function main() {
  if (!process.env.PROTECTED_PLANET_TOKEN) {
    await requireEnvFile()
  }
  const token = process.env.PROTECTED_PLANET_TOKEN || ''
  const rawDir = join(root, 'data', 'raw', 'protected-planet')
  const privateStore = createPrivateStoreFromEnv(process.env, { rootDir: root })
  if (privateStore.driver === 'unconfigured') {
    throw new Error('Private storage is not configured. Set PRIVATE_STORAGE_DRIVER or storage credentials.')
  }
  const client = createProtectedPlanetClient(token, rawDir)

  console.log('Confirming Protected Planet token...')
  await client.get('/test', refresh ? null : 'test.json')

  const release = await readReleaseTitle()
  const previous = !refresh ? await privateStore.getJson('parks/report.json') : null
  if (!refresh && previous && previous.releaseTitle === release.title && (await privateStore.has('parks/core.json'))) {
    console.log(`Parks already match ${release.title} in private store (${privateStore.driver}). Use --refresh to download again.`)
    console.log(JSON.stringify(previous, null, 2))
    return
  }

  console.log('Loading Protected Planet countries...')
  const countries = await pageAll(client, '/v4/countries?with_geometry=false', 'countries', 'countries')
  const kept = countries.filter((country) => country.region?.iso === 'EU' || country.iso_3 === 'GBR')
  if (!kept.some((country) => country.iso_3 === 'GBR')) {
    const gbr = countries.find((country) => country.iso_3 === 'GBR')
    if (gbr) kept.push(gbr)
  }

  const skipped = []
  const parksById = new Map()

  for (const country of kept) {
    const detail = await client.get(
      `/v4/countries/${country.iso_3}?with_geometry=false`,
      refresh ? null : `country-${country.iso_3}.json`,
    )
    const designations = detail.designations ?? country.designations ?? []
    const designation = designations.find((item) => item.name === 'National Park')
    if (!designation) {
      skipped.push({
        iso3: country.iso_3,
        name: country.name,
        designations: designations.map((item) => item.name),
      })
      continue
    }

    let page = 1
    let totalPages = 1
    while (page <= totalPages) {
      const path =
        `/v4/protected_areas/search?country=${country.iso_3}` +
        `&designation=${designation.id}&marine=false&with_geometry=true&per_page=50&page=${page}`
      let body
      try {
        body = await client.get(path, refresh ? null : `search-${country.iso_3}-p${page}.json`)
      } catch (error) {
        console.warn(`Geometry page failed for ${country.iso_3} p${page}: ${error instanceof Error ? error.message : error}`)
        body = await client.get(
          `/v4/protected_areas/search?country=${country.iso_3}&designation=${designation.id}&marine=false&with_geometry=false&per_page=50&page=${page}`,
          refresh ? null : `search-${country.iso_3}-p${page}-nogeom.json`,
        )
      }
      totalPages = body.pagination?.total_pages ?? 1
      for (const area of body.protected_areas ?? []) {
        if (area.designation?.name !== 'National Park') continue
        let geometry = area.geojson?.geometry ?? null
        if (!geometry) {
          try {
            const full = await client.get(
              `/v4/protected_areas/${area.site_id}?with_geometry=true`,
              refresh ? null : `pa-${area.site_id}.json`,
            )
            geometry = full.protected_area?.geojson?.geometry ?? full.geojson?.geometry ?? null
          } catch {
            geometry = null
          }
        }
        const countriesList = (area.countries ?? []).map((item) => item.name).filter(Boolean)
        const iso3s = (area.countries ?? []).map((item) => item.iso_3).filter(Boolean)
        parksById.set(String(area.site_id), {
          id: String(area.site_id),
          name: area.name,
          nameEnglish: area.name_english || area.name,
          parentIso3: area.parent_iso3 || country.iso_3,
          countries: countriesList.length ? countriesList : [country.name],
          iso3s: iso3s.length ? iso3s : [country.iso_3],
          iso2Codes: (iso3s.length ? iso3s : [country.iso_3]).map((iso3) => ISO3_TO_ISO2[iso3]).filter(Boolean),
          designation: area.designation?.name ?? 'National Park',
          iucnCategory: area.iucn_category?.name ?? '',
          legalStatus: area.legal_status?.name ?? '',
          legalStatusUpdatedAt: area.legal_status_updated_at ?? '',
          reportedArea: area.reported_area ?? null,
          gisArea: area.gis_area ?? null,
          protectedPlanetUrl: area.links?.protected_planet || `https://www.protectedplanet.net/${area.site_id}`,
          realm: area.realm ?? null,
          geometry,
        })
      }
      page += 1
    }
  }

  const parks = [...parksById.values()]
  if (!parks.length) {
    throw new Error('Ingest stopped because no National Park records were returned.')
  }
  const missingKnown = WELL_KNOWN.filter(
    (label) => !parks.some((park) => `${park.name} ${park.nameEnglish}`.toLowerCase().includes(label.toLowerCase())),
  )
  if (parks.length && missingKnown.length) {
    throw new Error(
      `Ingest stopped because well-known parks were missing: ${missingKnown.join(', ')}. marine=false was kept.`,
    )
  }

  const core = parks.map((park) => {
    const representative = pointInside(park.geometry)
    return {
      id: park.id,
      name: park.name,
      nameEnglish: park.nameEnglish,
      parentIso3: park.parentIso3,
      countries: park.countries,
      iso3s: park.iso3s,
      iso2Codes: park.iso2Codes,
      designation: park.designation,
      iucnCategory: park.iucnCategory,
      legalStatus: park.legalStatus,
      legalStatusUpdatedAt: park.legalStatusUpdatedAt,
      reportedArea: park.reportedArea,
      gisArea: park.gisArea,
      protectedPlanetUrl: park.protectedPlanetUrl,
      realm: park.realm,
      representative,
      bounds: boundsOfGeometry(park.geometry) || (representative
        ? {
            south: representative.lat,
            west: representative.lon,
            north: representative.lat,
            east: representative.lon,
          }
        : null),
      hasPolygon: isPolygon(park.geometry),
      geometrySource: isPolygon(park.geometry) || park.geometry?.type === 'Point' ? 'Protected Planet' : 'Unavailable',
      boundaryAvailable: isPolygon(park.geometry),
    }
  })

  const polygons = {
    type: 'FeatureCollection',
    features: parks
      .filter((park) => isPolygon(park.geometry))
      .map((park) => ({
        type: 'Feature',
        properties: { id: park.id, name: park.name },
        geometry: park.geometry,
      })),
  }
  const points = {
    type: 'FeatureCollection',
    features: core
      .filter((park) => park.representative)
      .map((park) => ({
        type: 'Feature',
        properties: { id: park.id, name: park.name, hasPolygon: park.hasPolygon ? 1 : 0 },
        geometry: { type: 'Point', coordinates: [park.representative.lon, park.representative.lat] },
      })),
  }

  console.log('Matching OSM fallback outlines...')
  await loadOsmOutlines({
    parks: core,
    cachePath: join(root, 'data', 'raw', 'osm', 'outlines.geojson'),
    store: privateStore,
    refresh,
  })

  const realmCounts = {}
  for (const park of core) {
    const key = park.realm || 'unknown'
    realmCounts[key] = (realmCounts[key] || 0) + 1
  }

  const report = {
    retrievedAt: new Date().toISOString(),
    releaseTitle: release.title,
    month: release.month,
    year: release.year,
    parkCount: core.length,
    ukCount: core.filter((park) => park.iso3s.includes('GBR') || park.countries.includes('United Kingdom')).length,
    polygonCount: core.filter((park) => park.hasPolygon).length,
    pointOnlyCount: core.filter((park) => !park.hasPolygon).length,
    skippedCountries: skipped,
    realmCounts,
  }

  await privateStore.putJson('parks/core.json', core)
  await privateStore.putJson('parks/polygons.geojson', polygons)
  await privateStore.putJson('parks/points.geojson', points)
  await privateStore.putJson('parks/report.json', report)
  console.log(`Saved private park dataset to ${privateStore.driver} store (excluded from public/).`)
  console.log(JSON.stringify(report, null, 2))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
