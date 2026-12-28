import { join } from 'node:path'
import { WIKI_UA, fileExists, readJson, sleep, writeJson } from './http.mjs'

const OVERPASS = 'https://overpass-api.de/api/interpreter'

let chain = Promise.resolve()

function enqueue(task) {
  const run = chain.then(task, task)
  chain = run.then(() => undefined, () => undefined)
  return run
}

async function postOverpass(query) {
  return enqueue(async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await fetch(OVERPASS, {
        method: 'POST',
        headers: {
          'User-Agent': WIKI_UA,
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(100_000),
      })
      if (response.status === 429 || response.status === 504 || response.status === 406) {
        if (attempt === 0) {
          await sleep(30_000)
          continue
        }
      }
      if (!response.ok) {
        throw new Error(`Overpass HTTP ${response.status}`)
      }
      return response.json()
    }
    throw new Error('Overpass request failed after retry.')
  })
}

function wayToFeature(element) {
  if (!element.geometry?.length) return null
  return {
    type: 'Feature',
    properties: {
      id: element.id,
      highway: element.tags?.highway ?? null,
      source: 'OpenStreetMap',
    },
    geometry: {
      type: 'LineString',
      coordinates: element.geometry.map((point) => [point.lon, point.lat]),
    },
  }
}

function relationOrWayOutline(element) {
  if (element.type === 'way' && element.geometry?.length) {
    const coordinates = element.geometry.map((point) => [point.lon, point.lat])
    const closed =
      coordinates.length > 3 &&
      coordinates[0][0] === coordinates[coordinates.length - 1][0] &&
      coordinates[0][1] === coordinates[coordinates.length - 1][1]
    return {
      type: 'Feature',
      properties: {
        name: element.tags?.name ?? element.tags?.['name:en'] ?? '',
        source: 'OpenStreetMap',
      },
      geometry: closed
        ? { type: 'Polygon', coordinates: [coordinates] }
        : { type: 'LineString', coordinates },
    }
  }
  if (element.type === 'relation' && element.members?.length) {
    const rings = element.members
      .filter((member) => member.role === 'outer' && member.geometry?.length)
      .map((member) => member.geometry.map((point) => [point.lon, point.lat]))
    if (!rings.length) return null
    return {
      type: 'Feature',
      properties: {
        name: element.tags?.name ?? element.tags?.['name:en'] ?? '',
        source: 'OpenStreetMap',
      },
      geometry: { type: 'Polygon', coordinates: rings },
    }
  }
  return null
}

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/national park/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function boundsOfGeometry(geometry) {
  const coords = []
  function walk(node) {
    if (!Array.isArray(node)) return
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      coords.push(node)
      return
    }
    node.forEach(walk)
  }
  walk(geometry?.coordinates)
  if (!coords.length) return null
  const lons = coords.map((item) => item[0])
  const lats = coords.map((item) => item[1])
  return {
    south: Math.min(...lats),
    west: Math.min(...lons),
    north: Math.max(...lats),
    east: Math.max(...lons),
  }
}

export async function loadParkTrails({ park, cacheDir, refresh = false }) {
  const cachePath = join(cacheDir, `${park.id}.json`)
  if (!refresh && (await fileExists(cachePath))) {
    return readJson(cachePath)
  }
  const bounds = park.bounds
  if (!bounds) {
    const empty = { type: 'FeatureCollection', features: [], source: 'OpenStreetMap' }
    await writeJson(cachePath, empty)
    return empty
  }
  const query = `[out:json][timeout:90];
(
  way["highway"~"path|footway|track|bridleway"](${bounds.south},${bounds.west},${bounds.north},${bounds.east});
);
out geom;`
  const body = await postOverpass(query)
  const collection = {
    type: 'FeatureCollection',
    source: 'OpenStreetMap',
    features: (body.elements ?? []).map(wayToFeature).filter(Boolean),
  }
  await writeJson(cachePath, collection)
  return collection
}

export async function loadOsmOutlines({ parks, cachePath, refresh = false }) {
  if (!refresh && (await fileExists(cachePath))) {
    return readJson(cachePath)
  }
  const missing = parks.filter((park) => !park.hasPolygon)
  const features = []
  const countries = [...new Set(missing.flatMap((park) => park.iso2Codes).filter(Boolean))]

  for (const iso2 of countries) {
    const query = `[out:json][timeout:90];
area["ISO3166-1"="${iso2.toUpperCase()}"]->.a;
(
  relation(area.a)["boundary"="national_park"];
  way(area.a)["boundary"="national_park"];
  relation(area.a)["boundary"="protected_area"]["protect_class"="2"];
  relation(area.a)["boundary"="protected_area"]["protection_title"~"[Nn]ational [Pp]ark"];
  relation(area.a)["boundary"="protected_area"]["designation"~"[Nn]ational [Pp]ark"];
);
out geom;`
    try {
      const body = await postOverpass(query)
      for (const element of body.elements ?? []) {
        const feature = relationOrWayOutline(element)
        if (feature) features.push({ ...feature, iso2 })
      }
    } catch (error) {
      console.warn(`OSM outline query failed for ${iso2}: ${error instanceof Error ? error.message : error}`)
    }
  }

  const matched = []
  for (const park of missing) {
    const names = [park.name, park.nameEnglish].map(normalizeName).filter(Boolean)
    const hit = features.find((feature) => {
      const osmName = normalizeName(feature.properties.name)
      if (!osmName) return false
      if (park.iso2Codes.length && feature.iso2 && !park.iso2Codes.includes(feature.iso2)) return false
      return names.some((name) => osmName === name || osmName.includes(name) || name.includes(osmName))
    })
    if (!hit) continue
    matched.push({
      type: 'Feature',
      properties: {
        id: park.id,
        name: park.name,
        source: 'OpenStreetMap',
      },
      geometry: hit.geometry,
    })
  }

  const collection = { type: 'FeatureCollection', features: matched }
  await writeJson(cachePath, collection)
  return collection
}
