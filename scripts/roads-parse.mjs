const SEASON_MARKS = Object.freeze({
  '✅': 'best',
  '⚠️': 'care',
  '⛔': 'avoid',
})

const COUNTRY_SEARCH = Object.freeze({
  Austria: { queryName: 'Austria', iso2: ['at'], matchNames: ['Austria'] },
  Croatia: { queryName: 'Croatia', iso2: ['hr'], matchNames: ['Croatia'] },
  France: { queryName: 'France', iso2: ['fr'], matchNames: ['France'] },
  Germany: { queryName: 'Germany', iso2: ['de'], matchNames: ['Germany'] },
  Greece: { queryName: 'Greece', iso2: ['gr'], matchNames: ['Greece'] },
  'Isle of Man': {
    queryName: 'Isle of Man',
    iso2: ['im', 'gb'],
    matchNames: ['Isle of Man', 'United Kingdom'],
  },
  Italy: { queryName: 'Italy', iso2: ['it'], matchNames: ['Italy'] },
  Montenegro: { queryName: 'Montenegro', iso2: ['me'], matchNames: ['Montenegro'] },
  Norway: { queryName: 'Norway', iso2: ['no'], matchNames: ['Norway'] },
  Portugal: { queryName: 'Portugal', iso2: ['pt'], matchNames: ['Portugal'] },
  Romania: { queryName: 'Romania', iso2: ['ro'], matchNames: ['Romania'] },
  Slovenia: { queryName: 'Slovenia', iso2: ['si'], matchNames: ['Slovenia'] },
  Spain: { queryName: 'Spain', iso2: ['es'], matchNames: ['Spain'] },
  Switzerland: { queryName: 'Switzerland', iso2: ['ch'], matchNames: ['Switzerland'] },
  UK: { queryName: 'United Kingdom', iso2: ['gb'], matchNames: ['United Kingdom'] },
})

export function cellValue(cell) {
  const value = cell?.value
  if (value == null) return null
  if (typeof value === 'object') {
    if (value.result !== undefined) return value.result
    if (value.text !== undefined) return value.text
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('')
    if (value.hyperlink) return value.text || value.hyperlink
    if (value instanceof Date) return value.toISOString()
  }
  return value
}

export function slugifyRoadName(name) {
  return String(name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function parseSeasonMark(mark) {
  const key = String(mark || '').trim()
  return SEASON_MARKS[key] || null
}

export function splitCountries(country) {
  return String(country || '')
    .split(/\s*\/\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
}

export function searchCountryName(country) {
  const parts = splitCountries(country)
  if (parts.length === 1 && COUNTRY_SEARCH[parts[0]]) return COUNTRY_SEARCH[parts[0]].queryName
  if (parts[0] === 'UK') return 'United Kingdom'
  return parts[0] || String(country || '')
}

export function countrySearchSpec(country) {
  const parts = splitCountries(country)
  const specs = parts.map((part) => COUNTRY_SEARCH[part] || {
    queryName: part === 'UK' ? 'United Kingdom' : part,
    iso2: [],
    matchNames: [part === 'UK' ? 'United Kingdom' : part],
  })
  return {
    parts,
    queryNames: specs.map((spec) => spec.queryName),
    iso2: [...new Set(specs.flatMap((spec) => spec.iso2))],
    matchNames: [...new Set(specs.flatMap((spec) => spec.matchNames))],
  }
}

export function parseStartEnd(value) {
  const raw = String(value || '').trim()
  if (!raw) {
    return { kind: 'unknown', raw, startName: '', endName: '', viaNames: [], loop: false }
  }
  if (/^loop\b/i.test(raw)) {
    return { kind: 'loop', raw, startName: '', endName: '', viaNames: [], loop: true }
  }
  const parts = raw.split(/\s*→\s*/).map((part) => part.trim()).filter(Boolean)
  if (parts.length < 2) {
    return { kind: 'unknown', raw, startName: raw, endName: '', viaNames: [], loop: false }
  }
  return {
    kind: parts.length > 2 ? 'via' : 'path',
    raw,
    startName: parts[0],
    endName: parts[parts.length - 1],
    viaNames: parts.slice(1, -1),
    loop: false,
  }
}

export function kmMismatch(sheetKm, routeKm) {
  const sheet = Number(sheetKm)
  const route = Number(routeKm)
  if (!Number.isFinite(sheet) || !Number.isFinite(route) || sheet <= 0) {
    return { mismatch: true, absKm: null, rel: null }
  }
  const absKm = Math.abs(route - sheet)
  const rel = absKm / sheet
  return {
    mismatch: absKm > 15 || rel > 0.2,
    absKm,
    rel,
  }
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

export function normalizeRoadRow(row, { sheet, slugCounts }) {
  const name = text(row.name)
  const baseSlug = slugifyRoadName(name) || 'road'
  const seen = slugCounts.get(baseSlug) || 0
  slugCounts.set(baseSlug, seen + 1)
  const id = seen ? `${baseSlug}-${seen + 1}` : baseSlug
  const route = parseStartEnd(row.startEnd)
  const countries = splitCountries(row.country)
  return {
    id,
    rank: numberOrNull(row.rank),
    name,
    sheet,
    country: text(row.country),
    countries,
    searchCountries: countrySearchSpec(row.country),
    score: numberOrNull(row.score),
    seasons: {
      spring: parseSeasonMark(row.spring),
      summer: parseSeasonMark(row.summer),
      autumn: parseSeasonMark(row.autumn),
      winter: parseSeasonMark(row.winter),
    },
    startEnd: route.raw,
    startName: route.startName,
    endName: route.endName,
    viaNames: route.viaNames,
    loop: route.loop,
    routeKind: route.kind,
    miles: numberOrNull(row.miles),
    km: numberOrNull(row.km),
    lengthBasis: text(row.lengthBasis),
    character: text(row.character),
    surface: text(row.surface),
    bestTimeOfDay: text(row.bestTimeOfDay),
    cost: text(row.cost),
    drawback: text(row.drawback),
    nearbyAlternative: text(row.nearbyAlternative),
    pairsWith: text(row.pairsWith),
    region: text(row.region),
    subScores: {
      driving: numberOrNull(row.driving),
      lowTraffic: numberOrNull(row.lowTraffic),
      surface: numberOrNull(row.surfaceScore),
      scenery: numberOrNull(row.scenery),
    },
    evidence: text(row.evidence),
    sourceUrl: text(row.sourceUrl),
  }
}

export function headerIndex(headers) {
  const index = {}
  headers.forEach((header, i) => {
    index[String(header || '').trim()] = i
  })
  return index
}

export function roadRowFromSheet(values, headers) {
  const col = headerIndex(headers)
  const at = (label) => values[col[label]]
  return {
    rank: at('Rank'),
    name: at('Road'),
    country: at('Country'),
    score: at('Score'),
    spring: at('🌸 Spring') ?? at('Spring'),
    summer: at('☀️ Summer') ?? at('Summer'),
    autumn: at('🍂 Autumn') ?? at('Autumn'),
    winter: at('❄️ Winter') ?? at('Winter'),
    startEnd: at('Start → end'),
    miles: at('Miles'),
    character: at('Character'),
    surface: at('Surface'),
    bestTimeOfDay: at('Best time of day'),
    cost: at('Cost'),
    drawback: at('Main drawback'),
    nearbyAlternative: at('Quieter or better option nearby'),
    pairsWith: at('Pairs with'),
    region: at('Region'),
    km: at('Km'),
    lengthBasis: at('Length basis'),
    driving: at('Driving /10'),
    lowTraffic: at('Low traffic /10'),
    surfaceScore: at('Surface /10'),
    scenery: at('Scenery /10'),
    evidence: at('Evidence'),
    sourceUrl: at('Source'),
  }
}

export function geocodeQuery(place, region, countryQueryName) {
  return [place, region, countryQueryName].map((part) => String(part || '').trim()).filter(Boolean).join(', ')
}

export function geocodeQueries(place, region, countryQueryNames) {
  const queries = []
  for (const countryName of countryQueryNames) {
    queries.push(geocodeQuery(place, region, countryName))
    queries.push(geocodeQuery(place, '', countryName))
  }
  return [...new Set(queries.filter(Boolean))]
}
