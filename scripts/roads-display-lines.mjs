import { roundCoord, simplifyLine } from './sources/geojson-utils.mjs'

// Vercel rejects function responses over 4.5 MB. Leave room for the road records and points.
export const DISPLAY_LINES_BUDGET_BYTES = 2_000_000
const START_TOLERANCE_DEG = 0.00003
const MAX_PASSES = 12

function byteSize(value) {
  return Buffer.byteLength(JSON.stringify(value))
}

function simplifyCoords(coords, tolerance) {
  return simplifyLine(coords, tolerance).map(([lon, lat]) => [roundCoord(lon), roundCoord(lat)])
}

function simplifyGeometry(geometry, tolerance) {
  if (!Array.isArray(geometry?.coordinates)) return geometry
  if (geometry.type === 'LineString') {
    return { ...geometry, coordinates: simplifyCoords(geometry.coordinates, tolerance) }
  }
  if (geometry.type === 'MultiLineString') {
    return { ...geometry, coordinates: geometry.coordinates.map((line) => simplifyCoords(line, tolerance)) }
  }
  return geometry
}

/**
 * Returns map lines small enough for one API response. The stored lines are not changed,
 * because GPX export reads them at full detail.
 */
export function displayLineCollection(lines, budgetBytes = DISPLAY_LINES_BUDGET_BYTES) {
  if (!Array.isArray(lines?.features) || byteSize(lines) <= budgetBytes) return lines
  let tolerance = START_TOLERANCE_DEG
  let result = lines
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    result = {
      ...lines,
      features: lines.features.map((feature) => (
        feature?.geometry ? { ...feature, geometry: simplifyGeometry(feature.geometry, tolerance) } : feature
      )),
    }
    if (byteSize(result) <= budgetBytes) break
    tolerance *= 2
  }
  return result
}
