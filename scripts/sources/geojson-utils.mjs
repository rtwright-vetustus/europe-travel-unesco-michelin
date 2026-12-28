/**
 * Geometry validation, simplification, rounding, and point-in-polygon helpers
 * for rights-cleared public GeoJSON datasets.
 */

export function roundCoord(value, decimals = 5) {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

function perpDistanceSq(point, start, end) {
  const dx = end[0] - start[0]
  const dy = end[1] - start[1]
  if (dx === 0 && dy === 0) {
    return (point[0] - start[0]) ** 2 + (point[1] - start[1]) ** 2
  }
  const t = Math.max(
    0,
    Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / (dx * dx + dy * dy)),
  )
  const projX = start[0] + t * dx
  const projY = start[1] + t * dy
  return (point[0] - projX) ** 2 + (point[1] - projY) ** 2
}

export function simplifyLine(points, toleranceDeg = 0.00015) {
  if (!Array.isArray(points) || points.length <= 3) return points ?? []
  const tolSq = toleranceDeg * toleranceDeg
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  const stack = [[0, points.length - 1]]

  while (stack.length) {
    const [first, last] = stack.pop()
    let maxDistSq = 0
    let index = -1
    for (let i = first + 1; i < last; i += 1) {
      const distSq = perpDistanceSq(points[i], points[first], points[last])
      if (distSq > maxDistSq) {
        maxDistSq = distSq
        index = i
      }
    }
    if (maxDistSq > tolSq && index !== -1) {
      keep[index] = 1
      stack.push([first, index], [index, last])
    }
  }

  const out = []
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) out.push(points[i])
  }
  return out
}

export function simplifyRing(ring, toleranceDeg = 0.00015, decimals = 5) {
  if (!Array.isArray(ring) || ring.length < 4) return null
  const open =
    ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
      ? ring.slice(0, -1)
      : ring
  if (open.length < 3) return null
  // Split ring into two halves so Douglas-Peucker keeps overall loop shape
  const mid = Math.floor(open.length / 2)
  const firstHalf = simplifyLine(open.slice(0, mid + 1), toleranceDeg)
  const secondHalf = simplifyLine([...open.slice(mid), open[0]], toleranceDeg)
  const merged = [...firstHalf.slice(0, -1), ...secondHalf]
  const rounded = []
  for (const pt of merged) {
    const next = [roundCoord(pt[0], decimals), roundCoord(pt[1], decimals)]
    const prev = rounded[rounded.length - 1]
    if (!prev || prev[0] !== next[0] || prev[1] !== next[1]) {
      rounded.push(next)
    }
  }
  if (rounded.length < 3) return null
  const first = rounded[0]
  const last = rounded[rounded.length - 1]
  if (first[0] !== last[0] || first[1] !== last[1]) {
    rounded.push([first[0], first[1]])
  }
  return rounded.length >= 4 ? rounded : null
}

export function simplifyPolygonGeometry(geometry, toleranceDeg = 0.00015, decimals = 5) {
  if (!geometry) return null
  if (geometry.type === 'Polygon') {
    const outer = simplifyRing(geometry.coordinates?.[0], toleranceDeg, decimals)
    if (!outer) return null
    const holes = (geometry.coordinates ?? [])
      .slice(1)
      .map((ring) => simplifyRing(ring, toleranceDeg, decimals))
      .filter(Boolean)
    return { type: 'Polygon', coordinates: [outer, ...holes] }
  }
  if (geometry.type === 'MultiPolygon') {
    const polygons = []
    for (const poly of geometry.coordinates ?? []) {
      const outer = simplifyRing(poly?.[0], toleranceDeg, decimals)
      if (!outer) continue
      const holes = poly
        .slice(1)
        .map((ring) => simplifyRing(ring, toleranceDeg, decimals))
        .filter(Boolean)
      polygons.push([outer, ...holes])
    }
    if (!polygons.length) return null
    return polygons.length === 1
      ? { type: 'Polygon', coordinates: polygons[0] }
      : { type: 'MultiPolygon', coordinates: polygons }
  }
  return null
}

export function countGeometryVertices(geometry) {
  let total = 0
  const walk = (node) => {
    if (!Array.isArray(node)) return
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      total += 1
      return
    }
    for (const child of node) walk(child)
  }
  walk(geometry?.coordinates)
  return total
}

export function simplifyToBudget(geometry, maxVertices = 600, initialTolerance = 0.00008) {
  let tol = initialTolerance
  let current = simplifyPolygonGeometry(geometry, tol)
  while (current && countGeometryVertices(current) > maxVertices && tol < 0.05) {
    tol *= 1.8
    const next = simplifyPolygonGeometry(geometry, tol)
    if (!next) break
    current = next
  }
  return current
}

export function boundsOfPolygon(geometry) {
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  let count = 0
  const walk = (node) => {
    if (!Array.isArray(node)) return
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      if (node[0] < west) west = node[0]
      if (node[0] > east) east = node[0]
      if (node[1] < south) south = node[1]
      if (node[1] > north) north = node[1]
      count += 1
      return
    }
    for (const child of node) walk(child)
  }
  walk(geometry?.coordinates)
  if (!count) return null
  return {
    west: roundCoord(west),
    south: roundCoord(south),
    east: roundCoord(east),
    north: roundCoord(north),
  }
}

export function ringAreaApproxKm2(ring) {
  if (!ring || ring.length < 4) return 0
  let sum = 0
  let avgLat = 0
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [x1, y1] = ring[i]
    const [x2, y2] = ring[i + 1]
    sum += x1 * y2 - x2 * y1
    avgLat += y1
  }
  avgLat /= Math.max(1, ring.length - 1)
  const degLatKm = 111.32
  const degLonKm = 111.32 * Math.max(0.1, Math.cos((avgLat * Math.PI) / 180))
  return Math.abs(sum / 2) * degLatKm * degLonKm
}

export function polygonAreaApproxKm2(geometry) {
  if (!geometry) return 0
  if (geometry.type === 'Polygon') {
    const outer = ringAreaApproxKm2(geometry.coordinates?.[0])
    const holes = (geometry.coordinates ?? []).slice(1).reduce((acc, r) => acc + ringAreaApproxKm2(r), 0)
    return Math.max(0, outer - holes)
  }
  if (geometry.type === 'MultiPolygon') {
    return (geometry.coordinates ?? []).reduce(
      (acc, poly) => acc + polygonAreaApproxKm2({ type: 'Polygon', coordinates: poly }),
      0,
    )
  }
  return 0
}

export function representativePoint(geometry) {
  const bounds = boundsOfPolygon(geometry)
  if (!bounds) return null
  return {
    lat: roundCoord((bounds.south + bounds.north) / 2),
    lon: roundCoord((bounds.west + bounds.east) / 2),
  }
}

export function haversineKm(a, b) {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, h)))
}
