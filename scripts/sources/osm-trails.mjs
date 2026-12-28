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

function samePoint(a, b) {
  return Boolean(a && b && a[0] === b[0] && a[1] === b[1])
}

function closeRing(ring) {
  if (!ring || ring.length < 3) return null
  const closed = samePoint(ring[0], ring[ring.length - 1]) ? ring : [...ring, ring[0]]
  return closed.length >= 4 ? closed : null
}

export function assembleRings(segments) {
  const unused = segments.filter((segment) => segment.length >= 2).map((segment) => segment.map((point) => [...point]))
  const rings = []
  while (unused.length) {
    let ring = unused.shift()
    let extended = true
    while (extended) {
      extended = false
      if (samePoint(ring[0], ring[ring.length - 1]) && ring.length >= 4) break
      for (let i = 0; i < unused.length; i += 1) {
        const segment = unused[i]
        const start = ring[0]
        const end = ring[ring.length - 1]
        if (samePoint(end, segment[0])) {
          ring = ring.concat(segment.slice(1))
        } else if (samePoint(end, segment[segment.length - 1])) {
          ring = ring.concat(segment.slice(0, -1).reverse())
        } else if (samePoint(start, segment[segment.length - 1])) {
          ring = segment.slice(0, -1).concat(ring)
        } else if (samePoint(start, segment[0])) {
          ring = segment.slice(1).reverse().concat(ring)
        } else {
          continue
        }
        unused.splice(i, 1)
        extended = true
        break
      }
    }
    const closed = closeRing(ring)
    if (closed) rings.push(closed)
  }
  return rings
}

function memberLine(member) {
  if (!member.geometry?.length) return null
  return member.geometry.map((point) => [point.lon, point.lat])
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

export function geometryContains(geometry, lon, lat) {
  if (!geometry) return false
  if (geometry.type === 'Polygon') return polygonContains(geometry.coordinates, lon, lat)
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.some((polygon) => polygonContains(polygon, lon, lat))
  }
  return false
}

function polygonsFromRings(outers, inners) {
  return outers.map((outer) => {
    const holes = inners.filter((inner) => inner[0] && ringContains(outer, inner[0][0], inner[0][1]))
    return [outer, ...holes]
  })
}

export function relationOrWayOutline(element) {
  if (element.type === 'way' && element.geometry?.length) {
    const coordinates = element.geometry.map((point) => [point.lon, point.lat])
    const closed = closeRing(coordinates)
    if (!closed) return null
    return {
      type: 'Feature',
      properties: {
        name: element.tags?.name ?? element.tags?.['name:en'] ?? '',
        source: 'OpenStreetMap',
      },
      geometry: { type: 'Polygon', coordinates: [closed] },
    }
  }
  if (element.type === 'relation' && element.members?.length) {
    const outerRings = assembleRings(
      element.members.filter((member) => member.role === 'outer' || member.role === '').map(memberLine).filter(Boolean),
    )
    const innerRings = assembleRings(
      element.members.filter((member) => member.role === 'inner').map(memberLine).filter(Boolean),
    )
    if (!outerRings.length) return null
    const polygons = polygonsFromRings(outerRings, innerRings)
    return {
      type: 'Feature',
      properties: {
        name: element.tags?.name ?? element.tags?.['name:en'] ?? '',
        source: 'OpenStreetMap',
      },
      geometry: polygons.length === 1
        ? { type: 'Polygon', coordinates: polygons[0] }
        : { type: 'MultiPolygon', coordinates: polygons },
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

export function matchOutline(park, features) {
  if (!park.iso2Codes?.length) return null
  const names = [park.name, park.nameEnglish].map(normalizeName).filter(Boolean)
  const hits = features.filter((feature) => {
    const osmName = normalizeName(feature.properties?.name)
    if (!osmName) return false
    if (!feature.iso2 || !park.iso2Codes.includes(feature.iso2)) return false
    return names.includes(osmName)
  })
  return hits.length === 1 ? hits[0] : null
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

function clipTrails(features, geometry) {
  if (!geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) {
    return { features, clipped: false }
  }
  return {
    clipped: true,
    features: features.filter((feature) =>
      (feature.geometry?.coordinates ?? []).some((point) => geometryContains(geometry, point[0], point[1])),
    ),
  }
}

export async function loadParkTrails({ park, geometry = null, cacheDir, refresh = false }) {
  const cachePath = join(cacheDir, `${park.id}.json`)
  if (!refresh && (await fileExists(cachePath))) {
    const cached = await readJson(cachePath)
    if (cached.clipped === Boolean(geometry && (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon'))) {
      return cached
    }
  }
  const bounds = park.bounds
  if (!bounds) {
    const empty = { type: 'FeatureCollection', features: [], source: 'OpenStreetMap', clipped: false }
    await writeJson(cachePath, empty)
    return empty
  }
  const query = `[out:json][timeout:90];
(
  way["highway"~"path|footway|track|bridleway"](${bounds.south},${bounds.west},${bounds.north},${bounds.east});
);
out geom;`
  const body = await postOverpass(query)
  const clipped = clipTrails((body.elements ?? []).map(wayToFeature).filter(Boolean), geometry)
  const collection = {
    type: 'FeatureCollection',
    source: 'OpenStreetMap',
    clipped: clipped.clipped,
    features: clipped.features,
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
    const hit = matchOutline(park, features)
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
