import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { WIKI_UA } from '../scripts/sources/http.mjs'
import {
  buildUnescoEnrichmentQuery,
  buildUnescoMatchIndex,
  convertAreaToHa,
  extractQid,
  extractWhsId,
  loadWikidata,
  matchUnescoSite,
  parseAreaQuantity,
  parseUnescoBaseBindings,
  parseUnescoEnrichmentBindings,
} from '../scripts/sources/wikidata.mjs'

const WD = 'http://www.wikidata.org/entity/'

function binding(value) {
  return { value: String(value) }
}

test('extractQid normalizes Wikidata URIs, wd: prefixes, and bare QIDs while rejecting blank nodes', () => {
  assert.equal(extractQid(`${WD}Q587584`), 'Q587584')
  assert.equal(extractQid('https://www.wikidata.org/entity/q43332'), 'Q43332')
  assert.equal(extractQid('wd:Q7698713'), 'Q7698713')
  assert.equal(extractQid(' Q237128 '), 'Q237128')
  assert.equal(extractQid('_:b0'), null)
  assert.equal(extractQid('http://www.wikidata.org/.well-known/genid/abc123'), null)
  assert.equal(extractQid('P757'), null)
  assert.equal(extractQid(null), null)
})

test('extractWhsId parses leading numeric UNESCO IDs including bis/component suffixes', () => {
  assert.equal(extractWhsId('373'), '373')
  assert.equal(extractWhsId('829-001'), '829')
  assert.equal(extractWhsId('829bis-001'), '829')
  assert.equal(extractWhsId('829ter-002'), '829')
  assert.equal(extractWhsId(' 027 '), '27')
  assert.equal(extractWhsId(491), '491')
  assert.equal(extractWhsId('not-a-number'), null)
  assert.equal(extractWhsId(null), null)
})

test('P2046 area conversion handles ha, km2, and m2 while ignoring unitless and invalid values', () => {
  // Hectares (Q35852)
  assert.equal(convertAreaToHa('98.05', `${WD}Q35852`), 98.05)
  assert.equal(convertAreaToHa(12, 'Q35852'), 12)

  // Square kilometres (Q712226) -> * 100 ha
  assert.equal(convertAreaToHa('1.15', `${WD}Q712226`), 115)
  assert.equal(convertAreaToHa(112.6, 'Q712226'), 11260)

  // Square metres (Q25343) -> / 10000 ha
  assert.equal(convertAreaToHa('500', `${WD}Q25343`), 0.05)
  assert.equal(convertAreaToHa(2500, 'Q25343'), 0.25)

  // Unitless quantities must be ignored
  assert.equal(convertAreaToHa('42', null), null)
  assert.equal(convertAreaToHa('42', undefined), null)
  assert.equal(convertAreaToHa('42', ''), null)
  assert.equal(convertAreaToHa('42', 'Q199'), null)
  assert.equal(convertAreaToHa('42', `${WD}Q199`), null)
  assert.equal(parseAreaQuantity('42', null), null)
  assert.equal(parseAreaQuantity('42', `${WD}Q199`), null)

  // Non-positive, non-numeric, and non-area units
  assert.equal(convertAreaToHa('0', 'Q35852'), null)
  assert.equal(convertAreaToHa('-5', 'Q35852'), null)
  assert.equal(convertAreaToHa('NaN', 'Q35852'), null)
  assert.equal(convertAreaToHa('10', 'Q11573'), null) // metre, not an area unit
  assert.deepEqual(parseAreaQuantity('10', `${WD}Q11573`), {
    areaValue: 10,
    areaUnitQid: 'Q11573',
    areaHa: null,
  })
  assert.deepEqual(parseAreaQuantity('98.05', `${WD}Q35852`), {
    areaValue: 98.05,
    areaUnitQid: 'Q35852',
    areaHa: 98.05,
  })
})

test('parseUnescoBaseBindings preserves P757 lookup semantics and initializes enrichment fields', () => {
  const bindings = [
    {
      item: binding(`${WD}Q587584`),
      whs: binding('373'),
      coord: binding('Point(-1.8262 51.1789)'),
    },
    {
      item: binding(`${WD}Q587584`),
      whs: binding('373'),
      image: binding('http://commons.wikimedia.org/wiki/Special:FilePath/Stonehenge%202007.jpg'),
      article: binding('https://en.wikipedia.org/wiki/Stonehenge%2C_Avebury_and_Associated_Sites'),
    },
    {
      // Component P757 with hyphen must still be skipped in base P757 lookup
      item: binding(`${WD}Q18222399`),
      whs: binding('829-001'),
    },
    {
      // Out-of-scope UNESCO site must be ignored
      item: binding(`${WD}Q9999`),
      whs: binding('999'),
    },
  ]

  const byId = parseUnescoBaseBindings(bindings, ['373', '829'])
  assert.deepEqual(Object.keys(byId), ['373'])
  assert.equal(byId['373'].wikidataId, 'Q587584')
  assert.equal(byId['373'].imageFile, 'Stonehenge 2007.jpg')
  assert.deepEqual(byId['373'].coord, { lon: -1.8262, lat: 51.1789 })
  assert.equal(byId['373'].wikipediaTitle, 'Stonehenge, Avebury and Associated Sites')
  assert.equal(byId['373'].pleiadesId, null)
  assert.deepEqual(byId['373'].periods, [])
  assert.deepEqual(byId['373'].partOfQids, [])
  assert.deepEqual(byId['373'].hasPartQids, [])
})

test('parseUnescoEnrichmentBindings parses all properties, deduplicates labels/QIDs, and ignores unitless areas', () => {
  const bindings = [
    // Pompeian item with Roman archaeological site class Q21752084, Pleiades, unitless + valid area
    { item: binding(`${WD}Q16920958`), pleiades: binding(' 433032 ') },
    { item: binding(`${WD}Q16920958`), sitelinks: binding('44') },
    {
      item: binding(`${WD}Q16920958`),
      areaValue: binding('999'),
      areaUnit: binding(`${WD}Q199`), // unitless: ignored
    },
    {
      item: binding(`${WD}Q16920958`),
      areaValue: binding('98.05'),
      areaUnit: binding(`${WD}Q35852`),
    },
    {
      item: binding(`${WD}Q16920958`),
      period: binding(`${WD}Q1747689`),
      periodLabel: binding('Ancient Rome'),
    },
    {
      // Duplicate period row should be deduplicated
      item: binding(`${WD}Q16920958`),
      period: binding(`${WD}Q1747689`),
      periodLabel: binding('Ancient Rome'),
    },
    {
      item: binding(`${WD}Q16920958`),
      culture: binding(`${WD}Q2277`),
      cultureLabel: binding('Roman Empire'),
    },
    {
      item: binding(`${WD}Q16920958`),
      class: binding(`${WD}Q21752084`),
      classLabel: binding('Roman archaeological site'),
    },
    {
      item: binding(`${WD}Q16920958`),
      class: binding(`${WD}Q839954`),
      classLabel: binding('archaeological site'),
    },
    {
      item: binding(`${WD}Q16920958`),
      designation: binding(`${WD}Q9259`),
      designationLabel: binding('World Heritage Site'),
    },
    { item: binding(`${WD}Q16920958`), hasPart: binding(`${WD}Q43332`) },
    { item: binding(`${WD}Q16920958`), hasPart: binding(`${WD}Q18222399`) },

    // Stonehenge serial property with unitless-only area, 0 sitelinks, raw-QID fallback label, and part links
    {
      item: binding(`${WD}Q587584`),
      sitelinks: binding('0'),
      areaValue: binding('2600'),
      // missing areaUnit -> unitless, must be ignored
      period: binding(`${WD}Q36422`),
      periodLabel: binding('Q36422'), // raw QID label fallback must not pollute labels
      partOf: binding(`${WD}Q23183`),
      hasPart: binding(`${WD}Q39671`),
    },
    // Blank node item should be ignored safely
    { item: binding('_:b1'), pleiades: binding('12345') },
  ]

  const byQid = parseUnescoEnrichmentBindings(bindings)
  assert.deepEqual(Object.keys(byQid).sort(), ['Q16920958', 'Q587584'])

  const pompeii = byQid.Q16920958
  assert.equal(pompeii.pleiadesId, '433032')
  assert.equal(pompeii.sitelinks, 44)
  assert.equal(pompeii.areaValue, 98.05)
  assert.equal(pompeii.areaUnitQid, 'Q35852')
  assert.equal(pompeii.areaHa, 98.05)
  assert.deepEqual(pompeii.periods, ['Ancient Rome'])
  assert.deepEqual(pompeii.periodQids, ['Q1747689'])
  assert.deepEqual(pompeii.cultures, ['Roman Empire'])
  assert.deepEqual(pompeii.cultureQids, ['Q2277'])
  assert.deepEqual(pompeii.classes, ['Roman archaeological site', 'archaeological site'])
  assert.deepEqual(pompeii.classQids, ['Q21752084', 'Q839954'])
  assert.deepEqual(pompeii.designations, ['World Heritage Site'])
  assert.deepEqual(pompeii.designationQids, ['Q9259'])
  assert.deepEqual(pompeii.hasPartQids, ['Q43332', 'Q18222399'])
  assert.deepEqual(pompeii.partOfQids, [])

  const stonehenge = byQid.Q587584
  assert.equal(stonehenge.sitelinks, 0)
  assert.equal(stonehenge.areaValue, null)
  assert.equal(stonehenge.areaUnitQid, null)
  assert.equal(stonehenge.areaHa, null)
  assert.deepEqual(stonehenge.periodQids, ['Q36422'])
  assert.deepEqual(stonehenge.periods, [])
  assert.deepEqual(stonehenge.partOfQids, ['Q23183'])
  assert.deepEqual(stonehenge.hasPartQids, ['Q39671'])
})

test('buildUnescoEnrichmentQuery builds a chunked UNION query covering all required Wikidata properties', () => {
  assert.equal(buildUnescoEnrichmentQuery([]), null)
  const query = buildUnescoEnrichmentQuery(['Q587584', `${WD}Q587584`, 'Q16920958'])
  assert.match(query, /VALUES \?item \{ wd:Q587584 wd:Q16920958 \}/)
  for (const token of [
    'wdt:P1584',
    'wdt:P2348',
    'wdt:P2596',
    'wdt:P31',
    'p:P2046',
    'psv:P2046',
    'wikibase:BestRank',
    'wdt:P1435',
    'wikibase:sitelinks',
    'wdt:P361',
    'wdt:P527',
  ]) {
    assert.ok(query.includes(token), `expected query to include ${token}`)
  }
})

test('loadWikidata fetches base P757 + chunked enrichment, sends WIKI_UA, and upgrades legacy cache', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'unesco-wikidata-test-'))
  try {
    // Seed a legacy v1 cache without schemaVersion: 2; loadWikidata should re-fetch to enrich it
    await writeFile(
      join(dir, 'sites.json'),
      JSON.stringify({ retrievedAt: '2025-01-01T00:00:00.000Z', byId: { '373': { wikidataId: 'Q587584' } } }),
      'utf8',
    )

    const calls = []
    const mockFetch = async (url, options) => {
      const query = options.body.get('query')
      calls.push({ url, userAgent: options.headers['User-Agent'], query })
      if (query.includes('wdt:P757')) {
        return {
          json: async () => ({
            results: {
              bindings: [
                {
                  item: binding(`${WD}Q587584`),
                  whs: binding('373'),
                  coord: binding('Point(-1.8262 51.1789)'),
                },
                {
                  item: binding(`${WD}Q237128`),
                  whs: binding('27'),
                  coord: binding('Point(-108.4887 37.1838)'),
                },
              ],
            },
          }),
        }
      }
      if (query.includes('wd:Q587584')) {
        return {
          json: async () => ({
            results: {
              bindings: [
                { item: binding(`${WD}Q587584`), sitelinks: binding('45'), hasPart: binding(`${WD}Q39671`) },
                {
                  item: binding(`${WD}Q587584`),
                  period: binding(`${WD}Q36422`),
                  periodLabel: binding('Neolithic'),
                },
              ],
            },
          }),
        }
      }
      return {
        json: async () => ({
          results: {
            bindings: [
              {
                item: binding(`${WD}Q237128`),
                sitelinks: binding('61'),
                areaValue: binding('212.4'),
                areaUnit: binding(`${WD}Q712226`),
              },
            ],
          },
        }),
      }
    }

    const first = await loadWikidata({
      rawDir: dir,
      refresh: false,
      siteIds: ['373', '27'],
      fetchFn: mockFetch,
      delayMs: 0,
      chunkSize: 1,
    })

    // 1 base query + 2 chunked enrichment queries
    assert.equal(calls.length, 3)
    assert.ok(calls.every((call) => call.userAgent === WIKI_UA))
    assert.equal(first.schemaVersion, 2)
    assert.deepEqual(first.byId['373'].hasPartQids, ['Q39671'])
    assert.deepEqual(first.byId['373'].periods, ['Neolithic'])
    assert.equal(first.byId['373'].sitelinks, 45)
    assert.equal(first.byId['27'].sitelinks, 61)
    assert.equal(first.byId['27'].areaHa, 21240)

    // Second call with refresh=false must use v2 cache without additional network calls
    const second = await loadWikidata({
      rawDir: dir,
      refresh: false,
      siteIds: ['373', '27'],
      fetchFn: mockFetch,
      delayMs: 0,
      chunkSize: 1,
    })
    assert.equal(calls.length, 3)
    assert.deepEqual(second, first)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('matchUnescoSite implements all 3 exact matching rules and never matches on name alone', () => {
  const unescoIndex = buildUnescoMatchIndex([
    {
      id: '373',
      name: 'Stonehenge, Avebury and Associated Sites',
      wikidataId: 'Q587584',
      hasPartQids: ['Q39671'],
      partOfQids: [],
    },
    {
      id_number: '829',
      name: 'Archaeological Areas of Pompei, Herculaneum and Torre Annunziata',
      wikidataId: 'Q16920958',
      hasPartQids: ['Q43332'],
      partOfQids: [],
    },
    {
      id: '491',
      name: 'Sanctuary of Asklepios at Epidaurus',
      wikidataId: 'Q7698713',
      hasPartQids: [],
      partOfQids: ['Q233576'],
    },
    {
      id: '27',
      name: 'Mesa Verde National Park',
      wikidataId: 'Q237128',
      hasPartQids: [],
      partOfQids: [],
    },
  ])

  // Rule 1: Direct wikidataId match (Mesa Verde Q237128 -> 27, Epidaurus Q7698713 -> 491)
  assert.deepEqual(matchUnescoSite({ id: 'Q237128', name: 'Mesa Verde National Park' }, unescoIndex), {
    unescoId: '27',
    wikidataId: 'Q237128',
    matchedBy: 'wikidataId',
  })
  assert.deepEqual(
    matchUnescoSite({ id: 'Q7698713', name: 'Sanctuary of Asklepios at Epidaurus' }, unescoIndex),
    {
      unescoId: '491',
      wikidataId: 'Q7698713',
      matchedBy: 'wikidataId',
    },
  )

  // Rule 2: Leading P757 / whsIds match, including component IDs 829-001 and 829bis-001 -> 829
  assert.deepEqual(
    matchUnescoSite({ id: 'Q18222399', name: 'Pompeii excavations', whsIds: ['829-001'] }, unescoIndex),
    {
      unescoId: '829',
      wikidataId: 'Q16920958',
      matchedBy: 'whsId',
    },
  )
  assert.deepEqual(
    matchUnescoSite({ id: 'Q18222399', name: 'Pompeii excavations', whsIds: ['9999-001', '829bis-001'] }, unescoIndex),
    {
      unescoId: '829',
      wikidataId: 'Q16920958',
      matchedBy: 'whsId',
    },
  )

  // Rule 3a: Arch P361 (partOfQids) -> UNESCO wikidataId (Stonehenge Q39671 -> Q587584 / 373)
  assert.deepEqual(
    matchUnescoSite({ id: 'Q39671', name: 'Stonehenge', partOfQids: ['Q587584'] }, unescoIndex),
    {
      unescoId: '373',
      wikidataId: 'Q587584',
      matchedBy: 'arch-partOf',
    },
  )

  // Rule 3a: Pompeii ancient city Q43332 (no P757) with partOfQids -> Q16920958 / 829
  assert.deepEqual(
    matchUnescoSite({ id: 'Q43332', name: 'Pompeii', whsIds: [], partOfQids: ['Q16920958'] }, unescoIndex),
    {
      unescoId: '829',
      wikidataId: 'Q16920958',
      matchedBy: 'arch-partOf',
    },
  )

  // Rule 3c: UNESCO P527 (hasPartQids) -> Arch QID (works even when archRow has no partOfQids)
  assert.deepEqual(matchUnescoSite({ id: 'Q39671', name: 'Stonehenge' }, unescoIndex), {
    unescoId: '373',
    wikidataId: 'Q587584',
    matchedBy: 'unesco-hasPart',
  })
  assert.deepEqual(matchUnescoSite({ id: 'Q43332', name: 'Pompeii', whsIds: [] }, unescoIndex), {
    unescoId: '829',
    wikidataId: 'Q16920958',
    matchedBy: 'unesco-hasPart',
  })

  // Rule 3b & 3d: Epidaurus polis Q233576 <-> UNESCO Q7698713 (491)
  assert.deepEqual(
    matchUnescoSite({ id: 'Q233576', name: 'Epidaurus', hasPartQids: ['Q7698713'] }, unescoIndex),
    {
      unescoId: '491',
      wikidataId: 'Q7698713',
      matchedBy: 'arch-hasPart',
    },
  )
  assert.deepEqual(matchUnescoSite({ id: 'Q233576', name: 'Epidaurus' }, unescoIndex), {
    unescoId: '491',
    wikidataId: 'Q7698713',
    matchedBy: 'unesco-partOf',
  })

  // Never match on name alone
  assert.equal(
    matchUnescoSite(
      {
        id: 'Q99999991',
        name: 'Stonehenge, Avebury and Associated Sites',
        whsIds: [],
        partOfQids: [],
        hasPartQids: [],
      },
      unescoIndex,
    ),
    null,
  )
  assert.equal(
    matchUnescoSite({ id: 'Q99999992', name: 'Pompeii' }, unescoIndex),
    null,
  )
  assert.equal(
    matchUnescoSite({ id: 'Q99999993', name: 'Mesa Verde National Park' }, unescoIndex),
    null,
  )

  // Two-hop link through a shared unrelated intermediate QID must NOT match
  const twoHopIndex = buildUnescoMatchIndex([
    { id: '373', wikidataId: 'Q587584', partOfQids: ['Q23183'], hasPartQids: [] },
  ])
  assert.equal(
    matchUnescoSite({ id: 'Q189652', name: 'Zennor Quoit', partOfQids: ['Q23183'] }, twoHopIndex),
    null,
  )

  // Non-local UNESCO P757 must NOT match
  assert.equal(
    matchUnescoSite({ id: 'Q123456', name: 'Remote site', whsIds: ['1234-001'] }, unescoIndex),
    null,
  )
})

test('matchUnescoSite respects precedence: Rule 1 > Rule 2 > Rule 3 and accepts byId object maps', () => {
  const index = buildUnescoMatchIndex({
    '27': { wikidataId: 'Q237128', partOfQids: [], hasPartQids: [] },
    '373': { wikidataId: 'Q587584', partOfQids: [], hasPartQids: [] },
    '829': { wikidataId: 'Q16920958', partOfQids: [], hasPartQids: [] },
  })

  // Rule 1 beats Rule 2 and Rule 3
  assert.deepEqual(
    matchUnescoSite(
      { id: 'Q237128', whsIds: ['829-001'], partOfQids: ['Q587584'] },
      index,
    ),
    { unescoId: '27', wikidataId: 'Q237128', matchedBy: 'wikidataId' },
  )

  // Rule 2 beats Rule 3
  assert.deepEqual(
    matchUnescoSite(
      { id: 'Q18222399', whsIds: ['829bis-001'], partOfQids: ['Q587584'] },
      index,
    ),
    { unescoId: '829', wikidataId: 'Q16920958', matchedBy: 'whsId' },
  )

  // Safe null handling
  assert.equal(matchUnescoSite(null, index), null)
  assert.equal(matchUnescoSite({ id: 'Q237128' }, null), null)
})
