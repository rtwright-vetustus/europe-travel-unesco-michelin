import { normalName } from './michelin-bulk.mjs'

// Resort areas and ambiguous names, pinned to a representative point.
const FIXED = {
  'us:new york city': [40.714, -74.006], 'us:washington d c': [38.895, -77.036], 'us:washington dc': [38.895, -77.036], 'us:washington': [38.895, -77.036], 'it:san lorenzo': [46.785, 11.905],
  'us:miramar beach': [30.374, -86.358], 'fr:belcastel': [44.388, 2.336], 'dk:nyborg': [55.313, 10.79],
  'us:los angeles area': [34.052, -118.244], 'us:san francisco bay area': [37.775, -122.419], 'us:napa valley': [38.297, -122.286],
  'us:sonoma county': [38.44, -122.714], 'us:the hamptons': [40.963, -72.185], 'us:the hamptons montauk': [41.0, -72.05],
  'us:north fork long island': [41.065, -72.426], 'us:jackson hole': [43.48, -110.762], 'us:big sur': [36.27, -121.808],
  'us:cape cod': [41.7, -70.3], 'us:finger lakes': [42.87, -76.98], 'us:lake tahoe': [39.1, -120.03],
  'us:orange county': [33.62, -117.93], 'us:hudson valley': [41.93, -74.0], 'us:catskills': [42.04, -74.12],
  'us:catskills and hudson valley': [41.93, -74.0], 'us:berkshires': [42.356, -73.285], 'us:the berkshires': [42.356, -73.285],
  'us:silicon valley': [37.44, -122.14], 'us:maui': [20.89, -156.47], 'us:island of maui': [20.89, -156.47],
  'us:kauai': [21.98, -159.37], 'us:island of kauai': [21.98, -159.37], 'us:big island': [19.64, -155.99],
  'us:island of hawaii': [19.64, -155.99], 'us:oahu': [21.31, -157.86], 'us:rest of island of oahu': [21.45, -158.0],
  'us:carmel monterey': [36.555, -121.923], 'us:carmel': [36.555, -121.923], 'us:yosemite': [37.745, -119.594],
  'us:scottsdale phoenix': [33.49, -111.93], 'us:lexington ky': [38.05, -84.5], 'us:mount rushmore': [43.88, -103.46],
  'us:mendocino coast': [39.31, -123.8], 'us:camden': [44.21, -69.065], 'us:florida keys': [24.71, -81.09],
  'mx:riviera maya': [20.63, -87.08], 'mx:los cabos': [22.89, -109.92], 'mx:valle de guadalupe': [32.09, -116.57],
  'mx:riviera nayarit': [20.75, -105.33], 'ca:tremblant': [46.21, -74.585], 'gt:la antigua': [14.559, -90.734],
  'ni:popoyo': [11.46, -86.12], 'cr:las catalinas': [10.48, -85.785],
  'gb:cotswolds': [51.93, -1.72], 'gb:the cotswolds': [51.93, -1.72], 'gb:lake district': [54.6, -3.13],
  'gb:scottish highlands': [57.48, -4.22], 'gb:isle of skye': [57.41, -6.19], 'gb:new forest': [50.87, -1.58],
  'it:amalfi coast': [40.634, 14.603], 'it:lake como': [45.81, 9.085], 'it:lake garda': [45.47, 10.54],
  'it:lake orta': [45.8, 8.41], 'it:cinque terre': [44.146, 9.654], 'it:chianti': [43.585, 11.316],
  'it:tuscany': [43.77, 11.25], 'it:umbria': [43.11, 12.39], 'it:puglia': [41.12, 16.87], 'it:sicily': [38.12, 13.36],
  'it:sardinia': [39.23, 9.12], 'it:dolomites': [46.54, 12.14], 'it:south tyrol': [46.5, 11.34],
  'it:averlengo': [46.645, 11.226], 'it:pizzo calabro': [38.735, 16.163], 'it:finalborgo': [44.176, 8.327],
  'fr:provence': [43.53, 5.45], 'fr:french riviera': [43.7, 7.27], 'fr:cote d azur': [43.7, 7.27],
  'fr:loire valley': [47.41, 0.98], 'fr:burgundy': [47.02, 4.84], 'fr:champagne': [49.26, 4.03], 'fr:dordogne': [44.89, 1.22],
  'pt:algarve': [37.02, -7.93], 'pt:douro valley': [41.19, -7.55], 'pt:alentejo': [38.57, -7.91], 'pt:madeira': [32.67, -16.92],
  'es:costa brava': [41.95, 3.2], 'es:costa del sol': [36.51, -4.89], 'es:ibiza': [38.91, 1.43], 'es:mallorca': [39.57, 2.65],
  'es:majorca': [39.57, 2.65], 'es:menorca': [39.89, 4.26], 'es:minorca': [39.89, 4.26], 'es:tenerife': [28.47, -16.25],
  'es:gran canaria': [28.1, -15.41], 'es:lanzarote': [28.96, -13.55], 'es:fuerteventura': [28.5, -13.86],
  'es:urdaitz': [43.267, -1.504], 'gr:santorini': [36.42, 25.43], 'gr:crete': [35.33, 25.14], 'gr:nikiti beach': [40.22, 23.67],
  'tr:cappadocia': [38.64, 34.83], 'tr:bodrum peninsula': [37.04, 27.43], 'de:black forest': [48.76, 8.24],
  'hr:istria': [45.08, 13.64], 'hr:dalmatia': [43.51, 16.44], 'hr:rab town': [44.757, 14.761],
  'me:portonovi': [42.435, 18.6], 'me:lustica bay': [42.39, 18.66], 'ch:canton of luzern': [47.05, 8.31],
  'ad:grandvalira': [42.54, 1.67], 'tc:turks and caicos': [21.78, -72.27],
}

// Regional hints found in hotel descriptions, mapped to a point inside that region.
const HINTS = {
  'south tyrol': [46.6, 11.4], 'alto adige': [46.6, 11.4], dolomites: [46.5, 11.8], tuscany: [43.5, 11.2],
  umbria: [43.0, 12.5], puglia: [40.8, 17.0], sicily: [37.6, 14.1], sardinia: [40.1, 9.0], piedmont: [45.0, 7.9],
  'lake como': [45.9, 9.2], 'lake garda': [45.6, 10.7], provence: [43.8, 5.8], normandy: [49.1, 0.0],
  brittany: [48.2, -2.9], alsace: [48.3, 7.4], burgundy: [47.1, 4.4], dordogne: [45.1, 0.7], corsica: [42.1, 9.1],
  bavaria: [48.9, 11.4], tyrol: [47.25, 11.4], cornwall: [50.4, -4.9], cotswolds: [51.9, -1.8],
  yorkshire: [54.0, -1.3], scotland: [56.8, -4.2], wales: [52.3, -3.7], devon: [50.7, -3.8],
  mallorca: [39.6, 2.9], majorca: [39.6, 2.9], ibiza: [38.98, 1.43], andalusia: [37.5, -4.6], catalonia: [41.8, 1.7],
  algarve: [37.2, -8.2], alentejo: [38.5, -8.0], crete: [35.25, 24.9], 'cape cod': [41.7, -70.3],
  'hudson valley': [41.9, -74.0], 'long island': [40.8, -73.1], catskills: [42.1, -74.4], adirondack: [44.0, -74.3],
}

export function placeKey(value) {
  return normalName(value)
    .replace(/\bsaint\b|\bsankt\b|\bsanct\b/g, 'st')
    .replace(/\bsainte\b/g, 'ste')
    .replace(/\bmount\b/g, 'mt')
    .replace(/^the /, '')
}

function looseKey(value) {
  return placeKey(value)
    .replace(/ue/g, 'u').replace(/oe/g, 'o').replace(/ae/g, 'a')
    .replace(/ (am|an der|im|in|bei|sur|en|del|de|di|d|upon|on|under|by|le|les|la)\b.*$/, '')
    .replace(/ /g, '')
}

function variants(names) {
  const out = []
  const add = (value) => {
    const key = placeKey(value)
    if (key && !out.includes(key)) out.push(key)
  }
  for (const raw of names) {
    if (!raw) continue
    const name = String(raw).replace(/[\u200b-\u200d\ufeff]/g, '').trim()
    add(name)
    const stripped = name.replace(/\s*\(.*?\)\s*/g, ' ').trim()
    add(stripped)
    for (const part of stripped.split(/\s*(?:\/|,| - | – )\s*/)) {
      add(part)
    }
    add(stripped.replace(/\s+(area|region|county|city|island|valley)$/i, ''))
    add(stripped.replace(/^(isle|island|city) of\s+/i, ''))
    add(stripped.replace(/\s+(beach|town|lido|insel)$/i, '').replace(/^ostseebad\s+/i, ''))
  }
  return out
}

function weight(place) {
  const base = Math.log10(place.population + 10)
  if (/^PPL(C|A\d?|G)?$/.test(place.code)) return base + 3
  if (place.code.startsWith('PPL')) return base + 1.5
  if (place.code.startsWith('ADM')) return base + 1
  if (place.code.startsWith('ISL')) return base + 1.5
  return base - 1
}

export function buildIndex(places) {
  const primary = new Map()
  const alternate = new Map()
  const loose = new Map()
  const push = (map, key, place) => {
    if (!key) return
    const list = map.get(key)
    if (!list) map.set(key, [place])
    else if (list[list.length - 1] !== place) list.push(place)
  }
  for (const place of places) {
    const a = placeKey(place.name)
    const b = placeKey(place.ascii)
    push(primary, a, place)
    if (b !== a) push(primary, b, place)
    if (place.code.startsWith('PPL') || place.code.startsWith('ADM')) push(loose, looseKey(place.name), place)
    if (!place.alternates) continue
    for (const alt of place.alternates.split(',')) {
      const key = placeKey(alt)
      if (key !== a && key !== b) push(alternate, key, place)
    }
  }
  const regions = places.filter((place) => place.code === 'ADM1' || place.code === 'ADM2').map((place) => ({
    place,
    keys: new Set([place.name, place.ascii, ...place.alternates.split(',')].map(regionKey).filter((key) => key.length > 2)),
  }))
  return { primary, alternate, loose, regions }
}

function regionKey(value) {
  return normalName(value)
    .replace(/^(be|gb|ch|at|de|fr|it|es|nl|us|pt|pl) /, '')
    .replace(/\b(region|province|provincia|provincie|county|canton|kanton|state|of|de|del|di|du|the|land|freistaat|comunidad|autonoma|foral|principado|regione|comtat)\b/g, ' ')
    .replace(/\s+/g, ' ').trim()
}

function namedRegion(index, slug) {
  const key = regionKey(slug)
  if (!key) return null
  const hits = index.regions.filter((region) => region.keys.has(key))
  return (hits.find((hit) => hit.place.code === 'ADM1') || hits[0])?.place || null
}

function candidates(index, names) {
  const found = new Map()
  variants(names).forEach((key, order) => {
    const penalty = order * 0.6
    for (const [map, bonus] of [[index.primary, 1], [index.alternate, 0]]) {
      for (const place of map.get(key) || []) {
        const score = weight(place) + bonus - penalty
        if (!found.has(place) || found.get(place) < score) found.set(place, score)
      }
    }
  })
  if (!found.size) {
    for (const name of names) {
      const key = looseKey(name)
      if (key.length < 5) continue
      for (const place of index.loose.get(key) || []) found.set(place, weight(place) - 2)
    }
  }
  return [...found].map(([place, score]) => ({ place, score })).sort((a, b) => b.score - a.score)
}

function km(a, b) {
  const rad = Math.PI / 180
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad)
  const y = (b.lat - a.lat) * rad
  return Math.hypot(x, y) * 6371
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

function learnRegions(entries, index) {
  const regions = new Map()
  for (const entry of entries) {
    if (!entry.region || !entry.found.length) continue
    const named = entry.country === 'gb' ? null : namedRegion(index, entry.region)
    const pool = named?.code === 'ADM1' ? entry.found.filter(({ place }) => place.admin === named.admin) : entry.found
    if (!pool.length) continue
    const [best, ...others] = pool
    const clear = others.every((other) => km(best.place, other.place) < 15 || best.score - other.score > 2)
    if (!clear) continue
    if (!regions.has(entry.region)) regions.set(entry.region, [])
    regions.get(entry.region).push(best.place)
  }
  const learned = new Map()
  for (const [region, places] of regions) {
    const centre = { lat: median(places.map((p) => p.lat)), lon: median(places.map((p) => p.lon)) }
    const near = places.filter((p) => km(p, centre) < 400)
    const admin = new Map()
    const admin2 = new Map()
    for (const p of near) {
      admin.set(p.admin, (admin.get(p.admin) || 0) + 1)
      admin2.set(p.admin2, (admin2.get(p.admin2) || 0) + 1)
    }
    const spread = near.length ? median(near.map((p) => km(p, centre))) : 50
    learned.set(region, { centre, admin, admin2, total: near.length, spread })
  }
  return learned
}

/** Finds regions mentioned in free text, for choosing between towns with the same name. */
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const NOISY = new Set(['Washington', 'New York', 'Georgia', 'Delaware', 'Kansas'])

export function regionHints(index, text, city = '', strict = false) {
  if (!text) return []
  const hints = []
  for (const { place } of index.regions) {
    if (place.code !== 'ADM1') continue
    const name = place.name.replace(/^(State|Province|Region|Canton) of /i, '')
    if (name.length <= 3 || name === city || !text.includes(name)) continue
    const paired = city && new RegExp(`${escape(city)},? ${escape(name)}\\b`).test(text)
    if (paired) hints.push({ admin: place.admin, weight: 8 })
    else if (!strict && !NOISY.has(name) && new RegExp(`(?<!New |West |North |South )\\b${escape(name)}\\b(?! (Street|Avenue|Ave|St)\\b)`).test(text)) {
      hints.push({ admin: place.admin, weight: 3 })
    }
  }
  if (strict) return hints
  const lower = text.toLowerCase()
  for (const [hint, [lat, lon]] of Object.entries(HINTS)) if (lower.includes(hint)) hints.push({ lat, lon, weight: 3 })
  return hints
}

const round = ({ lat, lon }) => ({ lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)) })

/**
 * Finds town-centre coordinates for every distinct place in one country.
 * `entries` are { id, names, region, country, text }.
 */
export function geocodeCountry(index, entries) {
  const result = new Map()
  const work = []
  for (const entry of entries) {
    const fixed = FIXED[`${entry.country}:${normalName(entry.names[0])}`]
    if (fixed) result.set(entry.id, round({ lat: fixed[0], lon: fixed[1] }))
    else work.push({ ...entry, found: candidates(index, entry.names) })
  }
  const regions = learnRegions(work, index)
  const known = new Map()
  const ordered = [...work].sort((a, b) => Number(Boolean(b.region)) - Number(Boolean(a.region)))
  for (const entry of ordered) {
    const ambiguous = entry.found.some(({ place }) => km(place, entry.found[0].place) > 50)
    const dominant = entry.found[0]?.place.population > 100000
    const hints = entry.admin ? [{ admin: entry.admin, weight: 12 }]
      : !entry.region && ambiguous ? regionHints(index, entry.text, entry.names[0], dominant) : []
    if (!entry.region && !hints.length) {
      const hit = entry.names.map((name) => known.get(placeKey(name))).find(Boolean)
      if (hit) {
        result.set(entry.id, hit)
        continue
      }
    }
    const region = regions.get(entry.region)
    let best = null
    let bestScore = -Infinity
    for (const { place, score } of entry.found) {
      let total = score
      const state = region?.named?.code === 'ADM1' && entry.country !== 'gb'
      if (region?.named) {
        if (state && place.admin === region.named.admin) total += 8
        if (region.named.code === 'ADM2' && place.admin2 === region.named.admin2) total += 4
      }
      if (region && region.total) {
        total += 6 * ((region.admin.get(place.admin) || 0) / region.total)
        total += (state ? 2 : 4) * ((region.admin2.get(place.admin2) || 0) / region.total)
        total -= km(place, region.centre) / (state ? Math.max(120, region.spread * 2) : Math.max(60, region.spread * 1.5))
      }
      for (const hint of hints) {
        if (hint.admin ? hint.admin === place.admin : km(place, hint) < 150) total += hint.weight
      }
      if (total > bestScore) {
        best = place
        bestScore = total
      }
    }
    if (!best) continue
    if (region && region.total >= 3 && !region.admin.has(best.admin) && best.admin !== region.named?.admin &&
      km(best, region.centre) > Math.max(250, region.spread * 4)) continue
    const point = round(best)
    result.set(entry.id, point)
    if (entry.region) {
      for (const key of entry.names.map(placeKey).filter(Boolean)) {
        const seen = known.get(key)
        if (seen === undefined) known.set(key, point)
        else if (seen && km(seen, point) > 25) known.set(key, null)
      }
    }
  }
  return result
}

/** Hotel search merges same-named US towns, such as Portland in Oregon and Maine. */
export function splitByState(index, entry) {
  if (entry.country !== 'us' || !entry.texts || entry.hotels.length < 2) return [entry]
  const states = new Set((index.primary.get(placeKey(entry.city)) || []).map((place) => place.admin))
  if (states.size < 2) return [entry]
  const groups = new Map()
  const unknown = []
  entry.hotels.forEach((hotel, i) => {
    const text = entry.texts[i]
    const found = regionHints(index, text, entry.city, true).filter((hint) => hint.admin && states.has(hint.admin))
    if (found.length !== 1) return unknown.push(i)
    const admin = found[0].admin
    if (!groups.has(admin)) groups.set(admin, [])
    groups.get(admin).push(i)
  })
  if (groups.size < 2 || FIXED[`us:${normalName(entry.city)}`]) return [entry]
  const sorted = [...groups].sort((a, b) => b[1].length - a[1].length)
  sorted[0][1].push(...unknown)
  return sorted.map(([admin, members]) => ({
    ...entry,
    id: `${entry.id}:${admin}`,
    admin,
    hotels: members.map((i) => entry.hotels[i]),
  }))
}
