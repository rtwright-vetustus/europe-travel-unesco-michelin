import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { WIKI_UA, fileExists } from '../scripts/sources/http.mjs'
import {
  ARCHAEOLOGY_COUNTRIES,
  AREA_UNIT_TO_HA,
  ATLAS_BOUNDS,
  ERA_QIDS,
  aggregateArchaeologyBindings,
  buildCountryArchaeologyQuery,
  buildEntitiesByQidsQuery,
  convertAreaToHectares,
  countryCacheSlug,
  extractQid,
  fetchWikidataArchaeologyByCountry,
  fetchWikidataEntitiesByQids,
  isInAtlasBounds,
  mapArchaeologyEras,
  parsePoint,
  parseRetryAfterMs,
  regionForPoint,
} from '../scripts/sources/wikidata-archaeology.mjs'

function sparqlResponse(bindings, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    async json() {
      return { results: { bindings } }
    },
  }
}

function binding(value) {
  return { value: String(value) }
}

test('ATLAS_BOUNDS matches src/data/filters.ts and filters Europe, Türkiye/Caucasus, North America, and overseas territories', () => {
  assert.deepEqual(ATLAS_BOUNDS.europe, [[-25, 34], [42, 72]])
  assert.deepEqual(ATLAS_BOUNDS['north-america'], [[-170, 24], [-50, 72]])

  // Metropolitan Europe, Cyprus, Türkiye, and western Caucasus inside Europe bounds
  assert.equal(regionForPoint(47.584, -3.078), 'europe') // Carnac, metropolitan France
  assert.equal(regionForPoint(51.1789, -1.8262), 'europe') // Stonehenge, UK
  assert.equal(regionForPoint(40.7506, 14.4897), 'europe') // Pompeii, Italy
  assert.equal(regionForPoint(34.756, 32.404), 'europe') // Paphos, Cyprus
  assert.equal(regionForPoint(37.941, 27.341), 'europe') // Ephesus, Türkiye
  assert.equal(regionForPoint(37.223, 38.922), 'europe') // Göbekli Tepe, Türkiye
  assert.equal(regionForPoint(41.573, 41.573), 'europe') // Gonio Fortress, Georgia (Caucasus)
  assert.equal(isInAtlasBounds(41.573, 41.573), true)

  // French overseas territories dropped
  assert.equal(isInAtlasBounds(4.937, -52.326), false) // French Guiana
  assert.equal(isInAtlasBounds(-21.115, 55.536), false) // Réunion
  assert.equal(isInAtlasBounds(16.265, -61.551), false) // Guadeloupe
  assert.equal(isInAtlasBounds(-17.535, -149.569), false) // Tahiti
  assert.equal(isInAtlasBounds(-22.276, 166.458), false) // New Caledonia
  assert.equal(regionForPoint(4.937, -52.326), null)

  // East of Europe bounds (e.g. eastern Caucasus) and south of Europe bounds
  assert.equal(isInAtlasBounds(40.409, 49.867), false) // Baku
  assert.equal(isInAtlasBounds(30.044, 31.236), false) // Cairo

  // North America sites inside bounds
  assert.equal(regionForPoint(37.231, -108.462), 'north-america') // Mesa Verde, US
  assert.equal(regionForPoint(51.596, -55.533), 'north-america') // L'Anse aux Meadows, Canada
  assert.equal(regionForPoint(30.366, -107.948), 'north-america') // Paquimé, northern Mexico
  assert.equal(isInAtlasBounds(19.692, -98.844), false) // Southern Mexico below lat 24

  // Exact boundary corners are inclusive; invalid inputs return false/null
  assert.equal(regionForPoint(34, -25), 'europe')
  assert.equal(regionForPoint(72, 42), 'europe')
  assert.equal(regionForPoint(24, -170), 'north-america')
  assert.equal(regionForPoint(72, -50), 'north-america')
  assert.equal(isInAtlasBounds(Number.NaN, 10), false)
  assert.equal(isInAtlasBounds(null, 10), false)
  assert.equal(regionForPoint(50, Number.POSITIVE_INFINITY), null)
})

test('ARCHAEOLOGY_COUNTRIES covers Europe (parks + UNESCO states) and North America without duplicates', () => {
  const byIso = new Map(ARCHAEOLOGY_COUNTRIES.map((country) => [country.iso2, country]))
  assert.equal(byIso.size, ARCHAEOLOGY_COUNTRIES.length)

  const qids = new Set(ARCHAEOLOGY_COUNTRIES.map((country) => country.qid))
  assert.equal(qids.size, ARCHAEOLOGY_COUNTRIES.length)

  // Required Europe additions and core states
  for (const [iso2, qid, region] of [
    ['gb', 'Q145', 'europe'],
    ['fr', 'Q142', 'europe'],
    ['it', 'Q38', 'europe'],
    ['gr', 'Q41', 'europe'],
    ['de', 'Q183', 'europe'],
    ['tr', 'Q43', 'europe'],
    ['cy', 'Q229', 'europe'],
    ['ge', 'Q230', 'europe'],
    ['am', 'Q399', 'europe'],
    ['az', 'Q227', 'europe'],
    ['xk', 'Q1246', 'europe'],
    ['li', 'Q347', 'europe'],
    ['va', 'Q237', 'europe'],
    ['us', 'Q30', 'north-america'],
    ['ca', 'Q16', 'north-america'],
    ['mx', 'Q96', 'north-america'],
  ]) {
    const entry = byIso.get(iso2)
    assert.ok(entry, `Missing country ${iso2}`)
    assert.equal(entry.qid, qid)
    assert.equal(entry.region, region)
    assert.ok(entry.name.length > 0)
  }
})

test('mapArchaeologyEras uses fixed QIDs only, supports multi-era, and falls back to other', () => {
  // Core required QIDs are present in ERA_QIDS
  for (const qid of ['Q36422', 'Q11761', 'Q11764', 'Q11759', 'Q11756', 'Q164240', 'Q101659', 'Q34023', 'Q1035294', 'Q193475']) {
    assert.equal(ERA_QIDS.prehistoric.has(qid), true, `Expected prehistoric QID ${qid}`)
  }
  assert.equal(ERA_QIDS.greek.has('Q11772'), true)
  for (const qid of ['Q1747689', 'Q2277', 'Q21752084']) {
    assert.equal(ERA_QIDS.roman.has(qid), true, `Expected roman QID ${qid}`)
  }

  // Single era via period, culture, or class (including full entity URIs)
  assert.deepEqual(mapArchaeologyEras({ periodQids: ['Q36422'] }), ['prehistoric'])
  assert.deepEqual(mapArchaeologyEras({ classQids: ['http://www.wikidata.org/entity/Q101659'] }), ['prehistoric'])
  assert.deepEqual(mapArchaeologyEras({ classQids: ['Q1035294'] }), ['prehistoric'])
  assert.deepEqual(mapArchaeologyEras({ cultureQids: ['Q11772'] }), ['greek'])
  assert.deepEqual(mapArchaeologyEras({ classQids: ['Q21752084'] }), ['roman'])

  // Multi-era returns canonical order without duplicates
  assert.deepEqual(
    mapArchaeologyEras({
      periodQids: ['Q11764', 'Q36422'],
      cultureQids: ['Q1747689', 'Q11772'],
      classQids: ['Q21752084'],
    }),
    ['prehistoric', 'greek', 'roman'],
  )
  assert.deepEqual(
    mapArchaeologyEras({
      cultureQids: ['Q11772'],
      classQids: ['Q21752084'],
    }),
    ['greek', 'roman'],
  )

  // Fallback to ['other'] when unmatched or empty, and never matches free text
  assert.deepEqual(mapArchaeologyEras({}), ['other'])
  assert.deepEqual(mapArchaeologyEras({ classQids: ['Q839954'] }), ['other'])
  assert.deepEqual(
    mapArchaeologyEras({
      periodQids: ['Neolithic', 'Bronze Age'],
      cultureQids: ['Ancient Greece', 'Ancient Rome'],
      classQids: ['Roman archaeological site', 'dolmen'],
    }),
    ['other'],
  )
})

test('parsePoint parses WKT coordinates and rejects malformed or out-of-range values', () => {
  assert.deepEqual(parsePoint('Point(14.489722222 40.750555555)'), {
    lon: 14.489722222,
    lat: 40.750555555,
  })
  assert.deepEqual(parsePoint('Point(-1.826111 51.178889)'), {
    lon: -1.826111,
    lat: 51.178889,
  })
  assert.deepEqual(parsePoint('  POINT( 1.5e-3  -4.25 ) '), {
    lon: 0.0015,
    lat: -4.25,
  })

  assert.equal(parsePoint('Point(200 40)'), null)
  assert.equal(parsePoint('Point(10 95)'), null)
  assert.equal(parsePoint('Polygon((0 0, 1 1))'), null)
  assert.equal(parsePoint(''), null)
  assert.equal(parsePoint(null), null)
})

test('convertAreaToHectares converts known area units and ignores unitless or unknown units', () => {
  assert.equal(AREA_UNIT_TO_HA.Q35852, 1)
  assert.equal(convertAreaToHectares('98.05', 'http://www.wikidata.org/entity/Q35852'), 98.05) // hectare
  assert.equal(convertAreaToHectares(5000, 'Q25343'), 0.5) // m² -> ha
  assert.equal(convertAreaToHectares('1.25', 'http://www.wikidata.org/entity/Q712226'), 125) // km² -> ha
  assert.equal(convertAreaToHectares(10, 'Q81292'), 4.0468564224) // acre -> ha
  assert.equal(convertAreaToHectares(1, 'Q232291'), 258.998811034) // sq mi -> ha
  assert.equal(convertAreaToHectares(100, 'Q185078'), 1) // are -> ha
  assert.equal(convertAreaToHectares(10000, 'Q857027'), 0.09290304) // sq ft -> ha

  // Unitless (Q199), missing, unknown, or non-positive values must be ignored
  assert.equal(convertAreaToHectares(98.05, 'http://www.wikidata.org/entity/Q199'), null)
  assert.equal(convertAreaToHectares(98.05, 'Q199'), null)
  assert.equal(convertAreaToHectares(98.05, null), null)
  assert.equal(convertAreaToHectares(98.05, ''), null)
  assert.equal(convertAreaToHectares(98.05, 'http://www.wikidata.org/entity/Q11573'), null) // metre (not area)
  assert.equal(convertAreaToHectares(0, 'Q35852'), null)
  assert.equal(convertAreaToHectares(-5, 'Q35852'), null)
  assert.equal(convertAreaToHectares('not-a-number', 'Q35852'), null)
})

test('extractQid, countryCacheSlug, and parseRetryAfterMs handle edge cases cleanly', () => {
  assert.equal(extractQid('http://www.wikidata.org/entity/Q43332'), 'Q43332')
  assert.equal(extractQid('q39671'), 'Q39671')
  assert.equal(extractQid('not-a-qid'), null)

  assert.equal(countryCacheSlug({ name: 'Türkiye', iso2: 'TR' }), 'tr')
  assert.equal(countryCacheSlug({ name: 'United Kingdom' }), 'united-kingdom')

  assert.equal(parseRetryAfterMs('3', 1000), 3000)
  assert.equal(parseRetryAfterMs('0', 1000), 0)
  assert.equal(parseRetryAfterMs(null, 2500), 2500)
  assert.equal(parseRetryAfterMs('invalid', 2500), 2500)
  const futureDate = new Date(Date.now() + 4000).toUTCString()
  const parsedFuture = parseRetryAfterMs(futureDate, 1000)
  assert.ok(parsedFuture >= 2000 && parsedFuture <= 6000)
})

test('SPARQL builders use direct P31 Q839954 (never P279*), quantity psv:P2046, and proper pagination/VALUES', () => {
  const full = buildCountryArchaeologyQuery('Q145')
  assert.match(full, /wdt:P31 wd:Q839954/)
  assert.doesNotMatch(full, /P279/)
  assert.match(full, /wdt:P17 wd:Q145/)
  assert.match(full, /schema:isPartOf <https:\/\/en\.wikipedia\.org\/>/)
  assert.match(full, /p:P2046/)
  assert.match(full, /psv:P2046/)
  assert.match(full, /wdt:P527 \?part/)
  assert.doesNotMatch(full, /LIMIT/)

  const paged = buildCountryArchaeologyQuery('Q145', { limit: 150, offset: 300 })
  assert.match(paged, /hint:SubQuery hint:runOnce true/)
  assert.match(paged, /LIMIT 150 OFFSET 300/)
  assert.doesNotMatch(paged, /P279/)

  const byQids = buildEntitiesByQidsQuery(['Q39671', 'http://www.wikidata.org/entity/Q43332', 'Q39671'])
  assert.match(byQids, /VALUES \?site \{ wd:Q39671 wd:Q43332 \}/)
  assert.match(byQids, /OPTIONAL \{ \?site wdt:P625 \?coord \. \}/)
  assert.doesNotMatch(byQids, /wdt:P31 wd:Q839954/)
})

test('aggregateArchaeologyBindings deduplicates by QID, keeps first coordinate, ignores unitless P2046, and aggregates multi-valued fields', () => {
  const bindings = [
    {
      site: binding('http://www.wikidata.org/entity/Q39671'),
      siteLabel: binding('Stonehenge'),
      coord: binding('Point(-1.8262 51.1789)'),
      article: binding('https://en.wikipedia.org/wiki/Stonehenge'),
      period: binding('http://www.wikidata.org/entity/Q36422'),
      periodLabel: binding('Neolithic'),
      class: binding('http://www.wikidata.org/entity/Q1035294'),
      classLabel: binding('henge'),
      areaAmount: binding('50'),
      areaUnit: binding('http://www.wikidata.org/entity/Q199'), // unitless -> ignored
      designation: binding('http://www.wikidata.org/entity/Q219538'),
      designationLabel: binding('scheduled monument'),
      sitelinks: binding('137'),
      parent: binding('http://www.wikidata.org/entity/Q587584'),
      part: binding('http://www.wikidata.org/entity/Q1001'),
    },
    {
      site: binding('http://www.wikidata.org/entity/Q39671'),
      siteLabel: binding('Stonehenge'),
      coord: binding('Point(-99.0 10.0)'), // second coordinate -> must be ignored
      article: binding('https://en.wikipedia.org/wiki/Stonehenge'),
      period: binding('http://www.wikidata.org/entity/Q11761'),
      periodLabel: binding('Bronze Age'),
      class: binding('http://www.wikidata.org/entity/Q839954'),
      classLabel: binding('archaeological site'),
      areaAmount: binding('25000'),
      areaUnit: binding('http://www.wikidata.org/entity/Q25343'), // 25000 m² -> 2.5 ha
      whs: binding('373-001'),
      sitelinks: binding('137'),
      parent: binding('http://www.wikidata.org/entity/Q587584'),
      part: binding('http://www.wikidata.org/entity/Q1002'),
    },
    {
      site: binding('http://www.wikidata.org/entity/Q999999'),
      siteLabel: binding('Q999999'), // bare QID label falls back to decoded Wikipedia title
      coord: binding('Point(14.49 40.75)'),
      article: binding('https://en.wikipedia.org/wiki/Ancient_Site_%28Italy%29'),
      pleiades: binding('433032'),
      period: binding('http://www.wikidata.org/entity/Q17167'),
      periodLabel: binding('Q17167'), // bare QID fallback label should not pollute labels
      culture: binding('http://www.wikidata.org/entity/Q1747689'),
      cultureLabel: binding('Ancient Rome'),
      sitelinks: binding('12'),
    },
  ]

  const rows = aggregateArchaeologyBindings(bindings, {
    name: 'United Kingdom',
    iso2: 'gb',
    qid: 'Q145',
    region: 'europe',
  })

  assert.equal(rows.length, 2)

  const stonehenge = rows[0]
  assert.equal(stonehenge.id, 'Q39671')
  assert.equal(stonehenge.name, 'Stonehenge')
  assert.equal(stonehenge.country, 'United Kingdom')
  assert.equal(stonehenge.iso2, 'gb')
  assert.equal(stonehenge.region, 'europe')
  assert.equal(stonehenge.lat, 51.1789)
  assert.equal(stonehenge.lon, -1.8262)
  assert.equal(stonehenge.areaHa, 2.5)
  assert.deepEqual(stonehenge.eras, ['prehistoric'])
  assert.deepEqual(stonehenge.periodQids, ['Q36422', 'Q11761'])
  assert.deepEqual(stonehenge.periods, ['Neolithic', 'Bronze Age'])
  assert.deepEqual(stonehenge.classQids, ['Q1035294', 'Q839954'])
  assert.deepEqual(stonehenge.classes, ['henge', 'archaeological site'])
  assert.deepEqual(stonehenge.whsIds, ['373-001'])
  assert.deepEqual(stonehenge.designations, ['scheduled monument'])
  assert.deepEqual(stonehenge.parentQids, ['Q587584'])
  assert.deepEqual(stonehenge.partQids, ['Q1001', 'Q1002'])
  assert.equal(stonehenge.sitelinks, 137)
  assert.equal(stonehenge.hasEnglishWikipedia, true)

  const fallbackSite = rows[1]
  assert.equal(fallbackSite.name, 'Ancient Site (Italy)')
  assert.equal(fallbackSite.pleiadesId, '433032')
  assert.deepEqual(fallbackSite.periodQids, ['Q17167'])
  assert.deepEqual(fallbackSite.periods, [])
  assert.deepEqual(fallbackSite.eras, ['roman'])
  assert.equal(fallbackSite.areaHa, null)
})

test('fetchWikidataArchaeologyByCountry filters overseas territories, sends WIKI_UA, handles 429 Retry-After, and caches per country', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wd-arch-cache-'))
  try {
    const calls = []
    const sleeps = []
    let attempt = 0

    const fetchImpl = async (url, options) => {
      calls.push({ url, ua: options.headers['User-Agent'] })
      attempt += 1
      if (attempt === 1) {
        return sparqlResponse([], 429, { 'retry-after': '2' })
      }
      return sparqlResponse([
        {
          site: binding('http://www.wikidata.org/entity/Q101'),
          siteLabel: binding('Carnac stones'),
          coord: binding('Point(-3.078 47.584)'),
          article: binding('https://en.wikipedia.org/wiki/Carnac_stones'),
          class: binding('http://www.wikidata.org/entity/Q164240'),
          classLabel: binding('megalith'),
          sitelinks: binding('45'),
        },
        {
          site: binding('http://www.wikidata.org/entity/Q102'),
          siteLabel: binding('Guiana rock art'),
          coord: binding('Point(-52.326 4.937)'), // French Guiana -> outside bounds
          article: binding('https://en.wikipedia.org/wiki/Guiana_rock_art'),
          sitelinks: binding('2'),
        },
      ])
    }

    const france = { name: 'France', iso2: 'fr', qid: 'Q142', region: 'europe' }
    const result = await fetchWikidataArchaeologyByCountry({
      country: france,
      cacheDir: dir,
      paceMs: 0,
      fetchImpl,
      sleepImpl: async (ms) => sleeps.push(ms),
    })

    assert.equal(calls.length, 2)
    assert.equal(calls[0].ua, WIKI_UA)
    assert.deepEqual(sleeps, [2000])
    assert.equal(result.paginated, false)
    assert.equal(result.rawCount, 2)
    assert.equal(result.droppedOutOfBoundsCount, 1)
    assert.equal(result.sites.length, 1)
    assert.equal(result.sites[0].id, 'Q101')
    assert.deepEqual(result.sites[0].eras, ['prehistoric'])
    assert.equal(await fileExists(join(dir, 'fr.json')), true)

    // Second call uses cache with zero network requests
    const cached = await fetchWikidataArchaeologyByCountry({
      country: france,
      cacheDir: dir,
      paceMs: 0,
      fetchImpl: async () => {
        throw new Error('Should not hit network when cached')
      },
    })
    assert.equal(cached.sites.length, 1)
    assert.equal(cached.sites[0].id, 'Q101')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('fetchWikidataArchaeologyByCountry falls back to LIMIT/OFFSET pagination on HTTP 504', async () => {
  const queries = []
  const pageData = [
    [
      {
        site: binding('http://www.wikidata.org/entity/Q1'),
        siteLabel: binding('Site One'),
        coord: binding('Point(12.5 41.9)'),
        article: binding('https://en.wikipedia.org/wiki/Site_One'),
        sitelinks: binding('10'),
      },
      {
        site: binding('http://www.wikidata.org/entity/Q2'),
        siteLabel: binding('Site Two'),
        coord: binding('Point(12.6 41.8)'),
        article: binding('https://en.wikipedia.org/wiki/Site_Two'),
        sitelinks: binding('5'),
      },
    ],
    [
      {
        site: binding('http://www.wikidata.org/entity/Q3'),
        siteLabel: binding('Site Three'),
        coord: binding('Point(12.7 41.7)'),
        article: binding('https://en.wikipedia.org/wiki/Site_Three'),
        sitelinks: binding('3'),
      },
    ],
  ]

  let callCount = 0
  const fetchImpl = async (_url, options) => {
    const query = options.body.get('query')
    queries.push(query)
    callCount += 1
    if (callCount === 1) {
      return sparqlResponse([], 504)
    }
    if (query.includes('OFFSET 0')) return sparqlResponse(pageData[0])
    if (query.includes('OFFSET 2')) return sparqlResponse(pageData[1])
    return sparqlResponse([])
  }

  const result = await fetchWikidataArchaeologyByCountry({
    country: { name: 'Italy', iso2: 'it', qid: 'Q38', region: 'europe' },
    cacheDir: null,
    paceMs: 0,
    pageSize: 2,
    fetchImpl,
    sleepImpl: async () => {},
  })

  assert.equal(result.paginated, true)
  assert.equal(queries.length, 3)
  assert.match(queries[1], /LIMIT 2 OFFSET 0/)
  assert.match(queries[2], /LIMIT 2 OFFSET 2/)
  assert.deepEqual(
    result.sites.map((site) => site.id),
    ['Q1', 'Q2', 'Q3'],
  )
})

test('fetchWikidataEntitiesByQids batches VALUES queries, verifies English Wikipedia, and caches incrementally', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wd-arch-qids-'))
  try {
    const batchesSeen = []
    const fetchImpl = async (_url, options) => {
      const query = options.body.get('query')
      batchesSeen.push(query)
      const bindings = []
      if (query.includes('wd:Q43332')) {
        bindings.push({
          site: binding('http://www.wikidata.org/entity/Q43332'),
          siteLabel: binding('Pompeii'),
          coord: binding('Point(14.4897 40.7506)'),
          article: binding('https://en.wikipedia.org/wiki/Pompeii'),
          pleiades: binding('433032'),
          culture: binding('http://www.wikidata.org/entity/Q1747689'),
          cultureLabel: binding('Ancient Rome'),
          areaAmount: binding('98.05'),
          areaUnit: binding('http://www.wikidata.org/entity/Q35852'),
          sitelinks: binding('122'),
        })
      }
      if (query.includes('wd:Q777')) {
        bindings.push({
          site: binding('http://www.wikidata.org/entity/Q777'),
          siteLabel: binding('Local Barrow'),
          coord: binding('Point(-2.0 51.0)'),
          class: binding('http://www.wikidata.org/entity/Q34023'),
          classLabel: binding('tumulus'),
          sitelinks: binding('1'),
        })
      }
      if (query.includes('wd:Q888')) {
        bindings.push({
          site: binding('http://www.wikidata.org/entity/Q888'),
          siteLabel: binding('Epidaurus'),
          coord: binding('Point(23.079 37.596)'),
          article: binding('https://en.wikipedia.org/wiki/Epidaurus'),
          culture: binding('http://www.wikidata.org/entity/Q11772'),
          cultureLabel: binding('Ancient Greece'),
          sitelinks: binding('60'),
        })
      }
      return sparqlResponse(bindings)
    }

    const first = await fetchWikidataEntitiesByQids({
      qids: ['Q43332', 'Q777', 'Q43332'],
      cacheDir: dir,
      batchSize: 1,
      paceMs: 0,
      fetchImpl,
      sleepImpl: async () => {},
    })

    assert.equal(batchesSeen.length, 2)
    assert.equal(first.byId.Q43332.hasEnglishWikipedia, true)
    assert.equal(first.byId.Q43332.areaHa, 98.05)
    assert.equal(first.byId.Q43332.pleiadesId, '433032')
    assert.deepEqual(first.byId.Q43332.eras, ['roman'])
    assert.equal(first.byId.Q777.hasEnglishWikipedia, false)
    assert.deepEqual(first.byId.Q777.eras, ['prehistoric'])

    // Subsequent call with Q43332 (cached) + Q888 (new) only queries Q888
    batchesSeen.length = 0
    const second = await fetchWikidataEntitiesByQids({
      qids: ['Q43332', 'Q888'],
      cacheDir: dir,
      batchSize: 10,
      paceMs: 0,
      fetchImpl,
      sleepImpl: async () => {},
    })

    assert.equal(batchesSeen.length, 1)
    assert.match(batchesSeen[0], /wd:Q888/)
    assert.doesNotMatch(batchesSeen[0], /wd:Q43332/)
    assert.equal(second.byId.Q43332.name, 'Pompeii')
    assert.equal(second.byId.Q888.name, 'Epidaurus')
    assert.deepEqual(second.byId.Q888.eras, ['greek'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
