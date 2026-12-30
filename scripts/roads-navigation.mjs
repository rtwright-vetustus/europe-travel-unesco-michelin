/**
 * Build private GPX and Google Maps navigation from stored ingest output.
 * Personal scores stay out of this asset.
 */

export const MAPS_URL_MAX_LENGTH = 2048
export const MAPS_WAYPOINT_MAX = 9
export const MAPS_MOBILE_WAYPOINT_MAX = 3

function finiteCoord(lat, lon) {
  if (lat == null || lon == null || lat === '' || lon === '') return null
  const nextLat = Number(lat)
  const nextLon = Number(lon)
  if (!Number.isFinite(nextLat) || !Number.isFinite(nextLon)) return null
  if (nextLat < -90 || nextLat > 90 || nextLon < -180 || nextLon > 180) return null
  return { lat: nextLat, lon: nextLon }
}

function namedPoint(point) {
  if (!point || typeof point !== 'object') return null
  const coord = finiteCoord(point.lat, point.lon)
  if (!coord) return null
  const name = point.name == null || point.name === '' ? null : String(point.name)
  return { name, lat: coord.lat, lon: coord.lon }
}

function coordText(point) {
  return `${point.lat},${point.lon}`
}

function xmlEscape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

export function lineCoordinates(geometry) {
  if (!geometry || typeof geometry !== 'object') return []
  const raw = geometry.type === 'LineString' && Array.isArray(geometry.coordinates)
    ? geometry.coordinates
    : geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)
      ? geometry.coordinates.flat()
      : []
  return raw
    .map((pair) => (Array.isArray(pair) ? finiteCoord(pair[1], pair[0]) : null))
    .filter(Boolean)
}

export function roadWaypoints(road) {
  const start = namedPoint(road?.start)
  const end = namedPoint(road?.end)
  const viaSource = Array.isArray(road?.via) ? road.via : Array.isArray(road?.vias) ? road.vias : []
  const via = viaSource.map(namedPoint).filter(Boolean)
  return { start, via, end }
}

export function mobileSafeVias(via) {
  if (via.length <= MAPS_MOBILE_WAYPOINT_MAX) return via
  const last = via.length - 1
  const picked = []
  for (let i = 0; i < MAPS_MOBILE_WAYPOINT_MAX; i += 1) {
    const index = Math.round((i * last) / (MAPS_MOBILE_WAYPOINT_MAX - 1))
    const point = via[index]
    if (!picked.includes(point)) picked.push(point)
  }
  return picked
}

export function mapsDirectionsUrl({ start, via = [], end, navigate = false }) {
  if (!start || !end) return null
  if (via.length > MAPS_WAYPOINT_MAX) return null
  const params = new URLSearchParams()
  params.set('api', '1')
  params.set('origin', coordText(start))
  params.set('destination', coordText(end))
  if (via.length) params.set('waypoints', via.map(coordText).join('|'))
  params.set('travelmode', 'driving')
  if (navigate) params.set('dir_action', 'navigate')
  const url = `https://www.google.com/maps/dir/?${params.toString()}`
  return url.length <= MAPS_URL_MAX_LENGTH ? url : null
}

function gpxPoint(tag, point) {
  const name = point.name ? `<name>${xmlEscape(point.name)}</name>` : ''
  return `    <${tag} lat="${point.lat}" lon="${point.lon}">${name}</${tag}>`
}

export function buildRoadGpx(road, geometry = null) {
  const { start, via, end } = roadWaypoints(road)
  const named = [start, ...via, end].filter(Boolean)
  const track = road?.mapped ? lineCoordinates(geometry) : []
  const useTrack = Boolean(road?.mapped && track.length >= 2)
  if (!useTrack && named.length < 2) return null

  const title = xmlEscape(road?.name || road?.id || 'Driving road')
  const body = useTrack
    ? [
        '  <trk>',
        `    <name>${title}</name>`,
        '    <trkseg>',
        ...track.map((point) => `      <trkpt lat="${point.lat}" lon="${point.lon}"></trkpt>`),
        '    </trkseg>',
        '  </trk>',
      ]
    : [
        '  <rte>',
        `    <name>${title}</name>`,
        ...named.map((point) => gpxPoint('rtept', point)),
        '  </rte>',
      ]

  return {
    kind: useTrack ? 'track' : 'route',
    gpx: [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="Wright Travel Guide" xmlns="http://www.topografix.com/GPX/1/1">',
      '  <metadata>',
      `    <name>${title}</name>`,
      '  </metadata>',
      ...body,
      '</gpx>',
      '',
    ].join('\n'),
  }
}

export function buildRoadNavigation(road, geometry = null) {
  const { start, via, end } = roadWaypoints(road)
  const mapsUrl = mapsDirectionsUrl({ start, via, end, navigate: true })
  const mobileVia = mobileSafeVias(via)
  const mapsUrlMobile = mapsDirectionsUrl({ start, via: mobileVia, end, navigate: true })
  const gpx = buildRoadGpx(road, geometry)
  return {
    id: String(road?.id || ''),
    name: String(road?.name || ''),
    mapped: Boolean(road?.mapped),
    loop: Boolean(road?.loop),
    mapsUrl,
    mapsUrlMobile,
    mobileSafe: Boolean(mapsUrl && mapsUrlMobile && mapsUrl !== mapsUrlMobile),
    gpxKind: gpx?.kind || null,
    gpx: gpx?.gpx || null,
  }
}

export function buildNavigationAsset(roads, lines) {
  const geometryById = new Map()
  for (const feature of lines?.features || []) {
    const id = feature?.properties?.id
    if (id) geometryById.set(String(id), feature.geometry)
  }
  const records = (Array.isArray(roads) ? roads : []).map((road) =>
    buildRoadNavigation(road, geometryById.get(String(road?.id))),
  )
  return {
    retrievedAt: new Date().toISOString(),
    roadCount: records.length,
    mapsCount: records.filter((road) => road.mapsUrl).length,
    trackCount: records.filter((road) => road.gpxKind === 'track').length,
    routeCount: records.filter((road) => road.gpxKind === 'route').length,
    mobileLimitedCount: records.filter((road) => road.mobileSafe).length,
    roads: records,
  }
}

export function navigationForClient(asset) {
  if (!asset || !Array.isArray(asset.roads)) return []
  return asset.roads.map((road) => ({
    id: road.id,
    name: road.name,
    mapped: Boolean(road.mapped),
    loop: Boolean(road.loop),
    mapsUrl: road.mapsUrl || null,
    mapsUrlMobile: road.mapsUrlMobile || null,
    mobileSafe: Boolean(road.mobileSafe),
    gpxKind: road.gpxKind || null,
  }))
}
