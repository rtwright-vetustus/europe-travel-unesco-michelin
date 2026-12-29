import { roundCoord, simplifyLine } from './sources/geojson-utils.mjs'

export const MEMBERS_ONLY_RANKS = Object.freeze([1, 6, 32, 34])
export const EXPECTED_GRAVEL_COUNT = 490
export const EXPECTED_GRAVEL_LINE_COUNT = 190
export const GRAVEL_PROFILE_SAMPLES = 48

const COUNTRY_SEARCH = Object.freeze({
  Austria: { queryName: 'Austria', iso2: ['at'], matchNames: ['Austria'] },
  Belgium: { queryName: 'Belgium', iso2: ['be'], matchNames: ['Belgium'] },
  'Bosnia and Herzegovina': {
    queryName: 'Bosnia and Herzegovina',
    iso2: ['ba'],
    matchNames: ['Bosnia and Herzegovina'],
  },
  Cyprus: { queryName: 'Cyprus', iso2: ['cy'], matchNames: ['Cyprus'] },
  Czechia: { queryName: 'Czechia', iso2: ['cz'], matchNames: ['Czechia', 'Czech Republic'] },
  Denmark: { queryName: 'Denmark', iso2: ['dk'], matchNames: ['Denmark'] },
  England: { queryName: 'England', iso2: ['gb'], matchNames: ['United Kingdom', 'England'] },
  Estonia: { queryName: 'Estonia', iso2: ['ee'], matchNames: ['Estonia'] },
  Finland: { queryName: 'Finland', iso2: ['fi'], matchNames: ['Finland'] },
  France: { queryName: 'France', iso2: ['fr'], matchNames: ['France'] },
  Germany: { queryName: 'Germany', iso2: ['de'], matchNames: ['Germany'] },
  Greece: { queryName: 'Greece', iso2: ['gr'], matchNames: ['Greece'] },
  Hungary: { queryName: 'Hungary', iso2: ['hu'], matchNames: ['Hungary'] },
  Iceland: { queryName: 'Iceland', iso2: ['is'], matchNames: ['Iceland'] },
  Ireland: { queryName: 'Ireland', iso2: ['ie'], matchNames: ['Ireland'] },
  Italy: { queryName: 'Italy', iso2: ['it'], matchNames: ['Italy'] },
  'Multi-country': { queryName: '', iso2: [], matchNames: [] },
  Netherlands: { queryName: 'Netherlands', iso2: ['nl'], matchNames: ['Netherlands'] },
  'Northern Ireland': {
    queryName: 'Northern Ireland',
    iso2: ['gb'],
    matchNames: ['United Kingdom', 'Northern Ireland'],
  },
  Norway: { queryName: 'Norway', iso2: ['no'], matchNames: ['Norway'] },
  Poland: { queryName: 'Poland', iso2: ['pl'], matchNames: ['Poland'] },
  Portugal: { queryName: 'Portugal', iso2: ['pt'], matchNames: ['Portugal'] },
  Scotland: { queryName: 'Scotland', iso2: ['gb'], matchNames: ['United Kingdom', 'Scotland'] },
  Slovakia: { queryName: 'Slovakia', iso2: ['sk'], matchNames: ['Slovakia'] },
  Slovenia: { queryName: 'Slovenia', iso2: ['si'], matchNames: ['Slovenia'] },
  Spain: { queryName: 'Spain', iso2: ['es'], matchNames: ['Spain'] },
  Sweden: { queryName: 'Sweden', iso2: ['se'], matchNames: ['Sweden'] },
  Switzerland: { queryName: 'Switzerland', iso2: ['ch'], matchNames: ['Switzerland'] },
  'United Kingdom': { queryName: 'United Kingdom', iso2: ['gb'], matchNames: ['United Kingdom'] },
  Wales: { queryName: 'Wales', iso2: ['gb'], matchNames: ['United Kingdom', 'Wales'] },
})

export function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  const src = String(text || '').replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
      continue
    }
    if (ch === ',') {
      row.push(field)
      field = ''
      continue
    }
    if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      continue
    }
    if (ch !== '\r') field += ch
  }
  if (field.length || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((item) => item.some((value) => String(value || '').trim()))
}

export function csvRecords(text) {
  const rows = parseCsv(text)
  if (!rows.length) return []
  const headers = rows[0].map((header) => String(header || '').trim())
  return rows.slice(1).map((values) => {
    const record = {}
    headers.forEach((header, index) => {
      record[header] = values[index] == null ? '' : String(values[index]).trim()
    })
    return record
  })
}

export function parseDataJs(source) {
  const text = String(source || '').trim()
  const match = text.match(/^(?:const|let|var)\s+D\s*=\s*(\[[\s\S]*\])\s*;?\s*$/)
  if (!match) {
    throw new Error('data.js must export const D = [...].')
  }
  const records = JSON.parse(match[1])
  if (!Array.isArray(records)) {
    throw new Error('data.js D must be an array.')
  }
  return records
}

export function gravelId(rank) {
  return `gravel-${Number(rank)}`
}

export function isMembersOnlyRank(rank) {
  return MEMBERS_ONLY_RANKS.includes(Number(rank))
}

export function countrySearchSpec(country) {
  const name = String(country || '').trim()
  return COUNTRY_SEARCH[name] || {
    queryName: name,
    iso2: [],
    matchNames: name ? [name] : [],
  }
}

export function countryHintsFromText(text) {
  const haystack = String(text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  const irelandHaystack = haystack.replace(/northern ireland/g, ' ')
  const iso2 = []
  const matchNames = []
  for (const [name, spec] of Object.entries(COUNTRY_SEARCH)) {
    if (name === 'Multi-country') continue
    const labels = [name, ...(spec.matchNames || [])]
    const matched = labels.some((label) => {
      const needle = String(label || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
      if (!needle) return false
      if (needle === 'ireland') return irelandHaystack.includes(needle)
      return haystack.includes(needle)
    })
    if (!matched) continue
    iso2.push(...spec.iso2)
    matchNames.push(...spec.matchNames)
  }
  return {
    iso2: [...new Set(iso2)],
    matchNames: [...new Set(matchNames)],
  }
}

export function geocodeCountrySpec(record = {}) {
  const spec = countrySearchSpec(record.country)
  if (spec.iso2.length || spec.matchNames.length) return spec
  const hints = countryHintsFromText(`${record.region || ''} ${record.startName || ''} ${record.name || ''}`)
  return {
    queryName: spec.queryName,
    iso2: hints.iso2,
    matchNames: hints.matchNames,
  }
}

function simplifiedStartName(start) {
  return String(start || '')
    .replace(/\([^)]*\)/g, ' ')
    .split(/,|\/|\bor\b|\band\b/i)[0]
    .replace(/\b(area|valley|station)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function parentheticalStarts(start) {
  return [...String(start || '').matchAll(/\(([^)]+)\)/g)]
    .flatMap((match) => match[1].split(/,|\/|\bor\b|\band\b/i))
    .map((part) => part.trim())
    .filter(Boolean)
}

export function geocodeQuery(start, region, country) {
  const spec = countrySearchSpec(country)
  const countryPart = spec.queryName || (String(country || '').trim() === 'Multi-country' ? '' : country)
  return [start, region, countryPart]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(', ')
}

export function geocodeQueries(start, region, country) {
  const primary = geocodeQuery(start, region, country)
  const fallback = geocodeQuery(start, '', country)
  const simple = simplifiedStartName(start)
  const simpleQuery = simple && simple !== String(start || '').trim() ? geocodeQuery(simple, '', country) : ''
  const extra = parentheticalStarts(start).map((part) => geocodeQuery(part, '', country))
  return [...new Set([primary, fallback, simpleQuery, ...extra].filter(Boolean))]
}

function numberOrNull(value) {
  if (value == null || value === '') return null
  const num = Number(String(value).replace(/,/g, ''))
  return Number.isFinite(num) ? num : null
}

export function latLonToLonLat(pair) {
  if (!Array.isArray(pair) || pair.length < 2) return null
  const lat = Number(pair[0])
  const lon = Number(pair[1])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return [roundCoord(lon), roundCoord(lat)]
}

export function lineFromDataJs(line) {
  if (!Array.isArray(line) || line.length < 2) return []
  const coords = []
  for (const pair of line) {
    const converted = latLonToLonLat(pair)
    if (!converted) continue
    const prev = coords[coords.length - 1]
    if (!prev || prev[0] !== converted[0] || prev[1] !== converted[1]) coords.push(converted)
  }
  return coords
}

export function simplifyDisplayLine(coords, toleranceDeg = 0.00035) {
  if (!Array.isArray(coords) || coords.length < 2) return []
  const simplified = simplifyLine(coords, toleranceDeg)
  return simplified.map((pair) => [roundCoord(pair[0]), roundCoord(pair[1])])
}

export function downsampleProfile(profile, samples = GRAVEL_PROFILE_SAMPLES) {
  if (!Array.isArray(profile) || !profile.length) return []
  const values = profile.map((value) => Number(value)).filter((value) => Number.isFinite(value))
  if (values.length <= samples) return values.map((value) => Math.round(value))
  const out = []
  for (let i = 0; i < samples; i += 1) {
    const index = Math.round((i * (values.length - 1)) / (samples - 1))
    out.push(Math.round(values[index]))
  }
  return out
}

export function climateTable(clim) {
  if (!clim || typeof clim !== 'object') return null
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const low = Array.isArray(clim.low?.m) ? clim.low.m : []
  const high = Array.isArray(clim.high?.m) ? clim.high.m : []
  if (!low.length && !high.length) return null
  return months.map((month, index) => ({
    month,
    lowC: numberOrNull(low[index]?.[0]),
    highC: numberOrNull(high[index]?.[0]),
    rainMm: numberOrNull(low[index]?.[2] ?? high[index]?.[2]),
  }))
}

export function boundsOfLine(coords) {
  if (!Array.isArray(coords) || !coords.length) return null
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  for (const pair of coords) {
    west = Math.min(west, pair[0])
    east = Math.max(east, pair[0])
    south = Math.min(south, pair[1])
    north = Math.max(north, pair[1])
  }
  if (!Number.isFinite(west)) return null
  return { south, west, north, east }
}

export function pointFromLonLat(pair, name = null) {
  if (!Array.isArray(pair) || pair.length < 2) return null
  return { name, lat: pair[1], lon: pair[0] }
}

export function joinCatalogue(csvRows, dataRecords) {
  const byRank = new Map()
  for (const record of dataRecords) {
    const rank = Number(record?.rank)
    if (!Number.isFinite(rank)) continue
    byRank.set(rank, record)
  }
  const joined = []
  for (const row of csvRows) {
    const rank = Number(row.Rank)
    if (!Number.isFinite(rank)) continue
    const extra = byRank.get(rank) || null
    joined.push({ csv: row, data: extra, rank })
  }
  return joined
}

export function catalogueFromJoin(item) {
  const { csv, data, rank } = item
  const membersOnly = isMembersOnlyRank(rank)
  const rawLine = membersOnly ? [] : lineFromDataJs(data?.line)
  const displayLine = membersOnly ? [] : simplifyDisplayLine(rawLine)
  const startFromLine = displayLine.length ? pointFromLonLat(displayLine[0], csv.Start || data?.start || null) : null
  const endFromLine = displayLine.length
    ? pointFromLonLat(displayLine[displayLine.length - 1], csv.Finish || data?.finish || null)
    : null
  const score = numberOrNull(csv['Score /100'] ?? data?.score)
  return {
    id: gravelId(rank),
    rank,
    name: csv.Name || data?.name || '',
    country: csv.Country || data?.country || '',
    region: csv.Region || data?.region || '',
    startName: csv.Start || data?.start || '',
    finishName: csv.Finish || data?.finish || '',
    shape: csv['Loop or point-to-point'] || data?.shape || '',
    loop: /loop/i.test(csv['Loop or point-to-point'] || data?.shape || ''),
    km: numberOrNull(csv['Distance km'] ?? data?.pkm ?? data?.km),
    band: csv['Distance band'] || data?.band || '',
    ascentM: numberOrNull(csv['Ascent m'] ?? data?.asc),
    unpavedPct: numberOrNull(csv['% unpaved'] ?? data?.unpt),
    surface: csv.Surface || data?.surface || '',
    technical: numberOrNull(csv['Technical difficulty 1-5 (est.)']),
    fitness: numberOrNull(csv['Fitness 1-5 (est.)']),
    days: csv['Typical days'] || data?.days || '',
    months: csv['Best months'] || data?.months || '',
    tyre: csv['Minimum tyre width (source opinion)'] || '',
    gaps: csv['Water/food gaps'] || data?.gaps || '',
    hazard: csv['Main hazard or restriction'] || data?.hazard || '',
    publisherUrl: csv['GPX/source link'] || data?.url || '',
    publisherGpxUrl: membersOnly ? '' : String(data?.gpx_link || '').trim(),
    dateChecked: csv['Date checked'] || '',
    confidence: csv.Confidence || data?.conf || '',
    score,
    reason: csv['One-line reason to ride it'] || data?.reason || '',
    ridingQuality: numberOrNull(csv['Riding quality /45 (opinion)']),
    scenery: numberOrNull(csv['Scenery /25 (opinion)']),
    lowTraffic: numberOrNull(csv['Low traffic /15']),
    reliability: numberOrNull(csv['Reliability /15']),
    unpavedPublished: csv['Unpaved figure published?'] || '',
    gravelCheck: csv['Gravel check'] || '',
    unconfirmed: Boolean(data?.unk) || /unconfirmed/i.test(csv['Gravel check'] || ''),
    membersOnly,
    flags: Array.isArray(data?.flags) ? data.flags.map((flag) => String(flag)) : [],
    osmUnpavedPct: numberOrNull(data?.unp),
    maxEle: numberOrNull(data?.max_ele),
    minEle: numberOrNull(data?.min_ele),
    climate: climateTable(data?.clim),
    profile: membersOnly ? [] : downsampleProfile(data?.profile),
    start: startFromLine,
    end: endFromLine,
    representative: startFromLine,
    mapped: Boolean(startFromLine),
    lineDrawn: displayLine.length >= 2,
    displayLine,
    bounds: boundsOfLine(displayLine),
    geometrySource: displayLine.length >= 2 ? 'publisher-track' : 'none',
  }
}

export function zipGpxRanks(entryNames) {
  const ranks = new Set()
  for (const name of entryNames) {
    const base = String(name || '').split(/[/\\]/).pop() || ''
    const match = base.match(/^(\d{1,3})\b/)
    if (match) ranks.add(Number(match[1]))
  }
  return ranks
}
