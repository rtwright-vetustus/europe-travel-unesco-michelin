/**
 * Convert ingest road records and workbook notes into the app dataset shape.
 * Spreadsheet km stays on the record. Personal scores stay in private storage.
 */

function coordOrNull(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function finitePoint(point) {
  if (!point || typeof point !== 'object') return null
  const lat = coordOrNull(point.lat)
  const lon = coordOrNull(point.lon)
  if (lat == null || lon == null) return null
  return {
    name: point.name == null || point.name === '' ? null : String(point.name),
    lat,
    lon,
  }
}

function namedAppPoint(point) {
  if (!point || typeof point !== 'object') return null
  const finite = finitePoint(point)
  if (finite) return finite
  const name = point.name == null || point.name === '' ? null : String(point.name)
  return name ? { name, lat: null, lon: null } : null
}

function lineCoordinates(geometry) {
  if (!geometry || typeof geometry !== 'object') return []
  if (geometry.type === 'LineString' && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates
  }
  if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates.flat()
  }
  return []
}

export function sampleRoutePoints(geometry, limit = 80) {
  const coords = lineCoordinates(geometry).filter(
    (pair) => Array.isArray(pair) && Number.isFinite(pair[0]) && Number.isFinite(pair[1]),
  )
  if (!coords.length) return []
  if (coords.length <= limit) {
    return coords.map(([lon, lat]) => ({ lat, lon }))
  }
  const sampled = []
  const last = coords.length - 1
  for (let i = 0; i < limit; i += 1) {
    const index = Math.round((i * last) / (limit - 1))
    const [lon, lat] = coords[index]
    sampled.push({ lat, lon })
  }
  return sampled
}

function text(value) {
  if (value == null) return ''
  return String(value).trim()
}

function numberOrNull(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function toAppRoad(record, geometry = null) {
  const viaSource = Array.isArray(record.via) ? record.via : Array.isArray(record.vias) ? record.vias : []
  const sub = record.subScores && typeof record.subScores === 'object' ? record.subScores : {}
  const evidence = text(record.evidence)
  const sheet = text(record.sheet)
  const lengthBasis = text(record.lengthBasis)
  const routePoints = Array.isArray(record.routePoints) && record.routePoints.length
    ? record.routePoints
        .map((point) => finitePoint(point))
        .filter(Boolean)
        .map(({ lat, lon }) => ({ lat, lon }))
    : sampleRoutePoints(geometry)
  const representative = finitePoint(record.representative)
    || finitePoint(record.start)
    || finitePoint(record.end)
    || finitePoint(record.coordinates)
    || viaSource.map((point) => finitePoint(point)).find(Boolean)
    || routePoints[0]
    || null

  const list = record.list === 'extra'
    ? 'extra'
    : record.list === 'justMissed' || /^just missed$/i.test(sheet)
      ? 'justMissed'
      : 'top100'
  const rank = list === 'extra' ? numberOrNull(record.rank) : (numberOrNull(record.rank) ?? 0)

  return {
    id: text(record.id),
    rank,
    name: text(record.name),
    country: text(record.country),
    countries: Array.isArray(record.countries) ? record.countries.map((part) => text(part)).filter(Boolean) : [],
    region: text(record.region),
    score: numberOrNull(record.score),
    seasons: record.seasons && typeof record.seasons === 'object'
      ? record.seasons
      : { spring: null, summer: null, autumn: null, winter: null },
    startName: text(record.startName),
    endName: text(record.endName),
    viaNames: Array.isArray(record.viaNames) ? record.viaNames.map((name) => text(name)).filter(Boolean) : [],
    start: namedAppPoint(record.start),
    end: namedAppPoint(record.end),
    via: viaSource.map((point) => namedAppPoint(point)).filter(Boolean),
    routePoints,
    representative: representative ? { lat: representative.lat, lon: representative.lon } : null,
    miles: numberOrNull(record.miles),
    km: numberOrNull(record.km ?? record.sheetKm),
    lengthEstimated: Boolean(record.lengthEstimated) || /^estimate$/i.test(lengthBasis),
    character: text(record.character),
    surface: text(record.surface),
    timeOfDay: text(record.timeOfDay || record.bestTimeOfDay),
    cost: text(record.cost),
    drawback: text(record.drawback),
    nearbyAlternative: text(record.nearbyAlternative),
    pairsWith: text(record.pairsWith),
    drivingScore: numberOrNull(record.drivingScore ?? sub.driving),
    trafficScore: numberOrNull(record.trafficScore ?? sub.lowTraffic),
    surfaceScore: numberOrNull(record.surfaceScore ?? sub.surface),
    sceneryScore: numberOrNull(record.sceneryScore ?? sub.scenery),
    evidence,
    sourceChecked: typeof record.sourceChecked === 'boolean'
      ? record.sourceChecked
      : evidence !== '' && !/^not source-checked$/i.test(evidence),
    sourceUrl: text(record.sourceUrl || record.officialUrl),
    mapped: Boolean(record.mapped),
    loop: Boolean(record.loop),
    list,
    highPoint: text(record.highPoint),
    drivingTime: list === 'extra' ? text(record.drivingTime) : text(record.drivingTime || record.bestTimeOfDay),
    toll: text(record.toll || record.cost),
    seasonWindow: text(record.seasonWindow),
    notes: text(record.notes),
    officialUrl: text(record.officialUrl || record.sourceUrl),
    porscheTrailsUrl: text(record.porscheTrailsUrl),
    relatedRankedIds: Array.isArray(record.relatedRankedIds)
      ? record.relatedRankedIds.map((id) => text(id)).filter(Boolean)
      : [],
  }
}

function methodLine(row) {
  if (typeof row === 'string') return row.trim()
  if (!row || typeof row !== 'object') return ''
  const values = Array.isArray(row.values) ? row.values : []
  return values.map((value) => text(value)).filter(Boolean).join(' — ')
}

function noteLine(row) {
  if (typeof row === 'string') return row.trim()
  if (!row || typeof row !== 'object') return ''
  const area = text(row.area)
  const note = text(row.note)
  if (area && note) return `${area}: ${note}`
  return area || note
}

export function toAppNotes(notes) {
  if (!notes || typeof notes !== 'object') {
    return { method: [], overhyped: [], notes: [] }
  }
  const method = Array.isArray(notes.method) ? notes.method.map(methodLine).filter(Boolean) : []
  const overhyped = Array.isArray(notes.overhyped)
    ? notes.overhyped.map((item) => ({
        name: text(item?.name),
        substitute: text(item?.substitute),
        note: text(item?.note || item?.reason),
      })).filter((item) => item.name)
    : []
  const tripNotes = Array.isArray(notes.notes) ? notes.notes.map(noteLine).filter(Boolean) : []
  return { method, overhyped, notes: tripNotes }
}

export function toAppReport(report) {
  if (!report || typeof report !== 'object') return null
  return {
    ...report,
    retrievedAt: text(report.retrievedAt),
    roadCount: numberOrNull(report.roadCount) ?? 0,
    mappedCount: numberOrNull(report.mappedCount) ?? 0,
    unmappedCount: numberOrNull(report.unmappedCount) ?? 0,
    mismatchCount: numberOrNull(report.mismatchCount) ?? (Array.isArray(report.mismatches) ? report.mismatches.length : 0),
  }
}

export function toAppRoads(records, lines) {
  const geometryById = new Map()
  for (const feature of lines?.features || []) {
    const id = text(feature?.properties?.id)
    if (id) geometryById.set(id, feature.geometry)
  }
  return (Array.isArray(records) ? records : []).map((record) => toAppRoad(record, geometryById.get(text(record?.id))))
}
