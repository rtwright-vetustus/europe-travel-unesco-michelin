import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  deduplicateWikidataSites,
  enrichUnescoRows,
  parseCliArgs,
  runArchaeologyIngest,
  selectCountries,
} from '../scripts/ingest-archaeology.mjs'
import { fetchOsmAreasForCountry } from '../scripts/sources/osm-archaeology.mjs'

async function createTempWorkspace() {
  const dir = await mkdtemp(join(tmpdir(), 'arch-ingest-test-'))
  const publicData = join(dir, 'public', 'data')
  await mkdir(publicData, { recursive: true })

  const coreSites = [
    {
      id: '373',
      name: 'Stonehenge, Avebury and Associated Sites',
      representative: { lat: 51.3037, lon: -1.8396 },
      components: [{ lat: 51.1789, lon: -1.8262 }, { lat: 51.4286, lon: -1.8542 }],
    },
    {
      id: '829',
      name: 'Archaeological Areas of Pompei, Herculaneum and Torre Annunziata',
      representative: { lat: 40.7771, lon: 14.416 },
      components: [{ lat: 40.7506, lon: 14.4897 }, { lat: 40.8058, lon: 14.3481 }],
    },
    {
      id: '491',
      name: 'Sanctuary of Asklepios at Epidaurus',
      representative: { lat: 37.6, lon: 23.0805 },
      components: [{ lat: 37.6, lon: 23.0805 }],
    },
    {
      id: '27',
      name: 'Mesa Verde National Park',
      representative: { lat: 37.2616, lon: -108.4855 },
      components: [{ lat: 37.2616, lon: -108.4855 }],
    },
  ]

  const enrichmentSites = [
    { id: '373', wikidataId: 'Q587584', image: { value: { thumbUrl: 'https://example.org/sh.jpg' } }, extract: null },
    { id: '829', wikidataId: 'Q16920958', image: null, extract: { value: { title: 'Pompeii' } } },
    { id: '491', wikidataId: 'Q7698713', image: null, extract: null },
    { id: '27', wikidataId: 'Q237128', image: null, extract: null },
  ]

  await writeFile(join(publicData, 'sites.core.json'), JSON.stringify(coreSites), 'utf8')
  await writeFile(join(publicData, 'sites.enrichment.json'), JSON.stringify(enrichmentSites), 'utf8')
  return dir
}

test('parseCliArgs parses all supported flags and defaults', () => {
  const defaults = parseCliArgs([])
  assert.equal(defaults.refresh, false)
  assert.equal(defaults.skipOsm, false)
  assert.equal(defaults.skipPleiades, false)
  assert.equal(defaults.enrichUnesco, true)
  assert.equal(defaults.countries, null)

  const parsed = parseCliArgs([
    '--refresh',
    '--skip-osm',
    '--skip-pleiades',
    '--countries=GB,it,US,gb',
    '--osm-countries=GB,IE,ch',
    '--overpass-endpoints=https://a.example/api,https://b.example/api',
    '--enrich-unesco',
  ])
  assert.equal(parsed.refresh, true)
  assert.equal(parsed.skipOsm, true)
  assert.equal(parsed.skipPleiades, true)
  assert.equal(parsed.enrichUnesco, true)
  assert.deepEqual(parsed.countries, ['gb', 'it', 'us'])
  assert.deepEqual(parsed.osmCountries, ['gb', 'ie', 'ch'])
  assert.deepEqual(parsed.overpassEndpoints, ['https://a.example/api', 'https://b.example/api'])
})

test('selectCountries filters valid ISO2 codes and rejects unknown codes', () => {
  const selected = selectCountries(['GB', 'US'])
  assert.deepEqual(
    selected.map((c) => c.iso2),
    ['gb', 'us'],
  )
  assert.throws(() => selectCountries(['ZZ']), /Unknown country ISO2/)
})

test('deduplicateWikidataSites keeps first coordinates and prefers metropolitan country', () => {
  const deduped = deduplicateWikidataSites([
    {
      country: { name: 'France', iso2: 'fr', qid: 'Q142', region: 'europe' },
      sites: [
        {
          id: 'Q999001',
          name: 'Q999001',
          country: 'France',
          iso2: 'fr',
          lat: 46.8,
          lon: -56.2,
          wikipediaUrl: 'https://en.wikipedia.org/wiki/Sample',
          periodQids: ['Q36422'],
          periods: ['Neolithic'],
          cultureQids: [],
          cultures: [],
          classQids: ['Q839954'],
          classes: ['archaeological site'],
          whsIds: [],
          areaHa: null,
          designationQids: [],
          designations: [],
          sitelinks: 4,
          parentQids: ['Q100'],
          partQids: [],
        },
      ],
    },
    {
      country: { name: 'Canada', iso2: 'ca', qid: 'Q16', region: 'north-america' },
      sites: [
        {
          id: 'Q999001',
          name: 'Sample Colonial Fort',
          country: 'Canada',
          iso2: 'ca',
          lat: 46.9,
          lon: -56.3,
          wikipediaUrl: 'https://en.wikipedia.org/wiki/Sample',
          periodQids: [],
          periods: [],
          cultureQids: [],
          cultures: [],
          classQids: ['Q1785071'],
          classes: ['fort'],
          whsIds: [],
          areaHa: 2.5,
          designationQids: ['Q1568567'],
          designations: ['National Historic Site of Canada'],
          sitelinks: 9,
          parentQids: [],
          partQids: ['Q200'],
        },
      ],
    },
  ])

  assert.equal(deduped.size, 1)
  const site = deduped.get('Q999001')
  assert.equal(site.country, 'Canada')
  assert.equal(site.iso2, 'ca')
  assert.equal(site.lat, 46.8)
  assert.equal(site.lon, -56.2)
  assert.equal(site.name, 'Sample Colonial Fort')
  assert.equal(site.areaHa, 2.5)
  assert.equal(site.sitelinks, 9)
  assert.deepEqual(site.classQids, ['Q839954', 'Q1785071'])
  assert.deepEqual(site.partOfQids, ['Q100'])
  assert.deepEqual(site.hasPartQids, ['Q200'])
})

test('runArchaeologyIngest runs full mocked assembly pipeline, enriches UNESCO, joins Pleiades/OSM, and passes benchmarks', async () => {
  const dir = await createTempWorkspace()
  try {
    const pleiadesIndex = new Map([
      [
        '433032',
        {
          id: '433032',
          title: 'Pompeii',
          names: ['Pompeii', 'Pompeia'],
          placeTypes: ['settlement'],
          reprPoint: [14.4897, 40.7506],
          connectsWith: ['Herculaneum', 'Neapolis'],
        },
      ],
      [
        '570127',
        {
          id: '570127',
          title: 'Asklepieion (Epidaurus)',
          names: ['Epidauros'],
          placeTypes: ['sanctuary'],
          reprPoint: [23.0744, 37.5986],
          connectsWith: ['Epidauros'],
        },
      ],
      [
        '999999',
        {
          id: '999999',
          title: 'Far Off Gazetteer Point',
          names: ['Far Place'],
          placeTypes: ['settlement'],
          reprPoint: [2.5, 51.2], // >25 km from Stonehenge
          connectsWith: [],
        },
      ],
    ])

    const unescoWdByQid = {
      Q587584: {
        pleiadesId: null,
        periods: ['Neolithic'],
        periodQids: ['Q36422'],
        cultures: [],
        cultureQids: [],
        classes: ['megalith'],
        classQids: ['Q164240'],
        areaHa: null,
        designations: ['World Heritage Site'],
        designationQids: ['Q9259'],
        sitelinks: 17,
        partOfQids: [],
        hasPartQids: [],
      },
      Q16920958: {
        pleiadesId: null,
        periods: [],
        periodQids: [],
        cultures: [],
        cultureQids: [],
        classes: ['group'],
        classQids: ['Q16887380'],
        areaHa: null,
        designations: ['World Heritage Site'],
        designationQids: ['Q9259'],
        sitelinks: 2,
        partOfQids: [],
        hasPartQids: ['Q18222399'],
      },
      Q7698713: {
        pleiadesId: '570127',
        periods: ['Classical Greece'],
        periodQids: ['Q843745'],
        cultures: ['Ancient Greece'],
        cultureQids: ['Q11772'],
        classes: ['hieron', 'archaeological site'],
        classQids: ['Q1617500', 'Q839954'],
        areaHa: null,
        designations: ['World Heritage Site'],
        designationQids: ['Q9259'],
        sitelinks: 14,
        partOfQids: ['Q233576'],
        hasPartQids: [],
      },
      Q237128: {
        pleiadesId: null,
        periods: [],
        periodQids: [],
        cultures: [],
        cultureQids: [],
        classes: ['archaeological site', 'national park'],
        classQids: ['Q839954', 'Q46169'],
        areaHa: 21043,
        designations: ['World Heritage Site'],
        designationQids: ['Q9259'],
        sitelinks: 61,
        partOfQids: [],
        hasPartQids: [],
      },
    }

    const wdByCountry = {
      gb: [
        {
          id: 'Q39671',
          name: 'Stonehenge',
          country: 'United Kingdom',
          iso2: 'gb',
          lat: 51.1789,
          lon: -1.8262,
          wikipediaUrl: 'https://en.wikipedia.org/wiki/Stonehenge',
          pleiadesId: '999999',
          periodQids: ['Q36422'],
          periods: ['Neolithic'],
          cultureQids: [],
          cultures: [],
          classQids: ['Q1035294', 'Q839954'],
          classes: ['henge', 'archaeological site'],
          whsIds: [],
          areaHa: null,
          designationQids: ['Q9259', 'Q219538'],
          designations: ['World Heritage Site', 'scheduled monument'],
          sitelinks: 137,
          parentQids: ['Q587584'],
          partQids: [],
        },
        {
          id: 'Q189652',
          name: 'Zennor Quoit',
          country: 'United Kingdom',
          iso2: 'gb',
          lat: 50.1879,
          lon: -5.5474,
          wikipediaUrl: 'https://en.wikipedia.org/wiki/Zennor_Quoit',
          pleiadesId: null,
          periodQids: [],
          periods: [],
          cultureQids: [],
          cultures: [],
          classQids: ['Q839954', 'Q101659'],
          classes: ['archaeological site', 'dolmen'],
          whsIds: [],
          areaHa: null,
          designationQids: [],
          designations: [],
          sitelinks: 3,
          parentQids: [],
          partQids: [],
        },
      ],
      it: [
        {
          id: 'Q43332',
          name: 'Pompeii',
          country: 'Italy',
          iso2: 'it',
          lat: 40.7506,
          lon: 14.4897,
          wikipediaUrl: 'https://en.wikipedia.org/wiki/Pompeii',
          pleiadesId: '433032',
          periodQids: ['Q2277'],
          periods: ['Roman Empire'],
          cultureQids: ['Q1747689'],
          cultures: ['Ancient Rome'],
          classQids: ['Q15661340', 'Q839954'],
          classes: ['ancient city', 'archaeological site'],
          whsIds: [],
          areaHa: 98.05,
          designationQids: [],
          designations: [],
          sitelinks: 122,
          parentQids: [],
          partQids: [],
        },
      ],
      gr: [
        {
          id: 'Q7698713',
          name: 'Sanctuary of Asclepius, Epidaurus',
          country: 'Greece',
          iso2: 'gr',
          lat: 37.5986,
          lon: 23.0744,
          wikipediaUrl: 'https://en.wikipedia.org/wiki/Sanctuary_of_Asclepius,_Epidaurus',
          pleiadesId: '570127',
          periodQids: ['Q843745'],
          periods: ['Classical Greece'],
          cultureQids: ['Q11772'],
          cultures: ['Ancient Greece'],
          classQids: ['Q1617500', 'Q839954'],
          classes: ['hieron', 'archaeological site'],
          whsIds: ['491'],
          areaHa: null,
          designationQids: ['Q9259'],
          designations: ['World Heritage Site'],
          sitelinks: 14,
          parentQids: ['Q233576'],
          partQids: [],
        },
      ],
      us: [
        {
          id: 'Q237128',
          name: 'Mesa Verde National Park',
          country: 'United States',
          iso2: 'us',
          lat: 37.2604,
          lon: -108.4944,
          wikipediaUrl: 'https://en.wikipedia.org/wiki/Mesa_Verde_National_Park',
          pleiadesId: null,
          periodQids: [],
          periods: [],
          cultureQids: [],
          cultures: [],
          classQids: ['Q839954'],
          classes: ['archaeological site'],
          whsIds: ['27'],
          areaHa: 21043,
          designationQids: ['Q9259'],
          designations: ['World Heritage Site'],
          sitelinks: 61,
          parentQids: [],
          partQids: [],
        },
      ],
    }

    const result = await runArchaeologyIngest(
      { countries: ['gb', 'it', 'gr', 'us'] },
      {
        rootDir: dir,
        logger: { log() {}, warn() {} },
        deps: {
          loadWikidataEnrichment: async () => unescoWdByQid,
          fetchUnescoComponentArchLinks: async () => ({ 829: ['Q18222399', 'Q43332'] }),
          loadPleiadesIndex: async () => pleiadesIndex,
          fetchWikidataArchaeologyByCountry: async ({ country }) => ({
            country,
            sites: wdByCountry[country.iso2] ?? [],
          }),
          fetchOsmArchaeologyForCountry: async ({ iso2 }) => {
            if (iso2.toLowerCase() === 'gb') {
              return [
                // OSM fill candidate: Chûn Quoit (not in mocked GB Wikidata set)
                {
                  qid: 'Q1091060',
                  name: 'Chûn Quoit',
                  country: 'United Kingdom',
                  iso2: 'GB',
                  lat: 50.1486,
                  lon: -5.6377,
                  osmType: 'node',
                  osmId: 12345,
                  osmAreaHa: null,
                  siteType: 'megalith',
                },
                // Rejected OSM fill candidate: no English Wikipedia
                {
                  qid: 'Q7777777',
                  name: 'Unlinked Barrow',
                  country: 'United Kingdom',
                  iso2: 'GB',
                  lat: 50.2,
                  lon: -5.5,
                  osmType: 'node',
                  osmId: 12346,
                  osmAreaHa: null,
                  siteType: 'tumulus',
                },
              ]
            }
            if (iso2.toLowerCase() === 'it') {
              throw new Error('Overpass HTTP 429 simulated timeout')
            }
            return []
          },
          fetchOsmAreasForCountry: async ({ iso2 }) => {
            if (iso2.toLowerCase() === 'gb') {
              return {
                Q39671: { osmAreaHa: 1.45678, osmType: 'way', osmId: 37118074 },
              }
            }
            return {}
          },
          fetchWikidataEntitiesByQids: async () => ({
            byId: {
              Q1091060: {
                id: 'Q1091060',
                name: 'Chûn Quoit',
                lat: 50.1486,
                lon: -5.6377,
                wikipediaUrl: 'https://en.wikipedia.org/wiki/Ch%C3%BBn_Quoit',
                pleiadesId: null,
                periodQids: [],
                periods: [],
                cultureQids: [],
                cultures: [],
                classQids: ['Q101659'],
                classes: ['dolmen'],
                whsIds: [],
                areaHa: null,
                designationQids: [],
                designations: [],
                sitelinks: 6,
                parentQids: [],
                partQids: [],
              },
              Q7777777: {
                id: 'Q7777777',
                name: 'Unlinked Barrow',
                lat: 50.2,
                lon: -5.5,
                wikipediaUrl: null,
                classQids: ['Q34023'],
                classes: ['tumulus'],
                sitelinks: 0,
              },
            },
          }),
        },
      },
    )

    // Verify outputs written to disk
    const coreWritten = JSON.parse(await readFile(result.corePath, 'utf8'))
    const reportWritten = JSON.parse(await readFile(result.reportPath, 'utf8'))
    const unescoWritten = JSON.parse(
      await readFile(join(dir, 'public', 'data', 'sites.enrichment.json'), 'utf8'),
    )

    // 5 wikidata sites + 1 accepted OSM fill (Chûn Quoit); Q7777777 rejected (no enwiki)
    assert.equal(coreWritten.length, 6)
    assert.equal(reportWritten.totals.wikidataSites, 5)
    assert.equal(reportWritten.totals.osmFillSites, 1)
    assert.equal(reportWritten.totals.osmAreaMatches, 1)
    assert.equal(reportWritten.totals.unescoOverlaps, 4)
    assert.equal(reportWritten.totals.pleiadesJoins, 3)

    // Overpass failure on Italy recorded as warning without crashing pipeline
    assert.equal(reportWritten.warnings.length, 1)
    assert.equal(reportWritten.warnings[0].stage, 'osm-fill')
    assert.equal(reportWritten.warnings[0].iso2, 'it')

    // Coordinate mismatch > 25km recorded on Stonehenge mock Pleiades point, keeping Wikidata coords
    const stonehenge = coreWritten.find((s) => s.id === 'Q39671')
    assert.equal(stonehenge.lat, 51.1789)
    assert.equal(stonehenge.lon, -1.8262)
    assert.equal(stonehenge.osmAreaHa, 1.4568)
    assert.equal(stonehenge.unescoId, '373')
    assert.ok(stonehenge.pleiades.coordMismatchKm > 25)
    assert.equal(reportWritten.coordMismatches.length, 1)

    // OSM fill row has source: 'osm' and merged Wikidata metadata
    const chun = coreWritten.find((s) => s.id === 'Q1091060')
    assert.equal(chun.source, 'osm')
    assert.deepEqual(chun.eras, ['prehistoric'])
    assert.equal(chun.tier, 2)

    // Stable sort: tier descending, name ascending
    for (let i = 1; i < coreWritten.length; i += 1) {
      const prev = coreWritten[i - 1]
      const curr = coreWritten[i]
      assert.ok(
        prev.tier > curr.tier ||
          (prev.tier === curr.tier && prev.name.localeCompare(curr.name, 'en') <= 0),
      )
    }

    // UNESCO enrichment preserved existing image/extract fields and added new fields
    const unescoStonehenge = unescoWritten.find((s) => s.id === '373')
    assert.equal(unescoStonehenge.image.value.thumbUrl, 'https://example.org/sh.jpg')
    assert.deepEqual(unescoStonehenge.eras, ['prehistoric'])
    assert.equal(unescoStonehenge.tier >= 4, true)
    const unescoPompeii = unescoWritten.find((s) => s.id === '829')
    assert.equal(unescoPompeii.extract.value.title, 'Pompeii')
    assert.ok(unescoPompeii.hasPartQids.includes('Q43332'))

    // All 5 benchmark checks pass
    assert.equal(reportWritten.benchmarks.checks.allPassed, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('runArchaeologyIngest with --refresh clears stale OSM area cache once and accumulates subsequent batches', async () => {
  const dir = await createTempWorkspace()
  try {
    const osmCacheDir = join(dir, 'data', 'raw', 'osm', 'archaeology')
    await mkdir(osmCacheDir, { recursive: true })
    const cachePath = join(osmCacheDir, 'GB-areas.json')

    // Pre-populate stale cache that should be cleared on refresh
    await writeFile(
      cachePath,
      JSON.stringify({
        iso2: 'GB',
        queriedQids: ['Q9999999'],
        areas: { Q9999999: { osmAreaHa: 99, osmType: 'way', osmId: 1 } },
      }),
      'utf8',
    )

    const wdSites = [
      { id: 'Q1001', name: 'Site One', lat: 51.1, lon: -1.8 },
      { id: 'Q1002', name: 'Site Two', lat: 51.2, lon: -1.8 },
      { id: 'Q1003', name: 'Site Three', lat: 51.3, lon: -1.8 },
      { id: 'Q1004', name: 'Site Four', lat: 51.4, lon: -1.8 },
      { id: 'Q1005', name: 'Site Five', lat: 51.5, lon: -1.8 },
    ].map((s) => ({
      ...s,
      country: 'United Kingdom',
      iso2: 'gb',
      wikipediaUrl: `https://en.wikipedia.org/wiki/${s.id}`,
      pleiadesId: null,
      periodQids: [],
      periods: [],
      cultureQids: [],
      cultures: [],
      classQids: ['Q839954'],
      classes: ['archaeological site'],
      whsIds: [],
      areaHa: null,
      designationQids: [],
      designations: [],
      sitelinks: 5,
      parentQids: [],
      partQids: [],
    }))

    function squareWay(id, qid, baseLat, baseLon, delta = 0.001) {
      return {
        type: 'way',
        id,
        tags: { wikidata: qid },
        geometry: [
          { lat: baseLat, lon: baseLon },
          { lat: baseLat, lon: baseLon + delta },
          { lat: baseLat + delta, lon: baseLon + delta },
          { lat: baseLat + delta, lon: baseLon },
          { lat: baseLat, lon: baseLon },
        ],
      }
    }

    const wayByQid = {
      Q1001: squareWay(101, 'Q1001', 51.1, -1.8),
      Q1002: squareWay(102, 'Q1002', 51.2, -1.8),
      Q1003: squareWay(103, 'Q1003', 51.3, -1.8),
      Q1004: squareWay(104, 'Q1004', 51.4, -1.8),
      Q1005: squareWay(105, 'Q1005', 51.5, -1.8),
    }

    const seenRefreshFlags = []
    await runArchaeologyIngest(
      { countries: ['gb'], refresh: true, skipPleiades: true, enrichUnesco: false, areaBatchSize: 2 },
      {
        rootDir: dir,
        logger: { log() {}, warn() {} },
        deps: {
          fetchWikidataArchaeologyByCountry: async ({ country }) => ({ country, sites: wdSites }),
          fetchOsmArchaeologyForCountry: async () => [],
          fetchOsmAreasForCountry: async (args) => {
            seenRefreshFlags.push(args.refresh)
            return fetchOsmAreasForCountry({
              ...args,
              overpassOptions: {
                endpoints: ['https://overpass.test/api'],
                maxAttempts: 1,
                minIntervalMs: 0,
                sleepImpl: async () => {},
                fetchImpl: async (_url, init) => {
                  const bodyText = decodeURIComponent(String(init?.body ?? ''))
                  const elements = Object.entries(wayByQid)
                    .filter(([qid]) => bodyText.includes(qid))
                    .map(([, el]) => el)
                  return {
                    ok: true,
                    status: 200,
                    json: async () => ({ elements }),
                  }
                },
              },
            })
          },
        },
      },
    )

    // Refresh should only be true on the first batch, then false so later batches accumulate
    assert.deepEqual(seenRefreshFlags, [true, false, false])

    const persisted = JSON.parse(await readFile(cachePath, 'utf8'))
    assert.equal(persisted.areas.Q9999999, undefined, 'Stale pre-refresh cache entry should be cleared')
    assert.deepEqual(persisted.queriedQids, ['Q1001', 'Q1002', 'Q1003', 'Q1004', 'Q1005'])
    assert.deepEqual(Object.keys(persisted.areas).sort(), ['Q1001', 'Q1002', 'Q1003', 'Q1004', 'Q1005'])
    for (const qid of ['Q1001', 'Q1002', 'Q1003', 'Q1004', 'Q1005']) {
      assert.ok(persisted.areas[qid].osmAreaHa > 0, `Expected accumulated OSM area for ${qid}`)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('enrichUnescoRows and runArchaeologyIngest preserve existing UNESCO pleiades metadata and size boost when Pleiades is skipped or fails', async () => {
  const existingPleiades = {
    id: '570127',
    title: 'Asklepieion (Epidaurus)',
    names: ['Epidauros'],
    placeTypes: ['settlement'],
    reprPoint: [23.0744, 37.5986],
    connectsWith: ['Epidauros'],
  }

  const coreRows = [
    {
      id: '491',
      name: 'Sanctuary of Asklepios at Epidaurus',
      representative: { lat: 37.6, lon: 23.0805 },
      components: [{ lat: 37.6, lon: 23.0805 }],
    },
  ]

  const enrichmentRows = [
    {
      id: '491',
      wikidataId: 'Q7698713',
      pleiadesId: '570127',
      pleiades: existingPleiades,
      periods: ['Classical Greece'],
      periodQids: ['Q843745'],
      cultures: ['Ancient Greece'],
      cultureQids: ['Q11772'],
      classes: ['archaeological site'],
      classQids: ['Q839954'],
      areaHa: null,
      designations: ['World Heritage Site'],
      designationQids: ['Q9259'],
      sitelinks: 14,
      image: null,
      extract: null,
    },
  ]

  // Compare scoring with a live Pleiades index vs null pleiadesIndex
  const liveIndex = new Map([['570127', existingPleiades]])
  const withIndex = enrichUnescoRows({
    enrichmentRows,
    coreRows,
    wikidataByQid: {},
    componentLinksByUnescoId: {},
    pleiadesIndex: liveIndex,
  })
  const withoutIndex = enrichUnescoRows({
    enrichmentRows,
    coreRows,
    wikidataByQid: {},
    componentLinksByUnescoId: {},
    pleiadesIndex: null,
  })

  assert.equal(withoutIndex.stats.withPleiades, 1)
  assert.deepEqual(withoutIndex.enriched[0].pleiades, existingPleiades)
  assert.equal(withoutIndex.enriched[0].pleiadesId, '570127')
  assert.equal(withoutIndex.enriched[0].sizeScore, withIndex.enriched[0].sizeScore)
  assert.equal(withoutIndex.enriched[0].tier, withIndex.enriched[0].tier)
  assert.ok(
    withoutIndex.enriched[0].tierReasons.some((reason) => reason.includes('Pleiades')),
    'Expected preserved Pleiades +1 size boost reason',
  )

  // Verify end-to-end with both --skip-pleiades and loadPleiadesIndex error fallback
  for (const mode of ['skip', 'error']) {
    const dir = await createTempWorkspace()
    try {
      const enrichPath = join(dir, 'public', 'data', 'sites.enrichment.json')
      const rows = JSON.parse(await readFile(enrichPath, 'utf8'))
      const epidaurus = rows.find((r) => r.id === '491')
      epidaurus.pleiadesId = '570127'
      epidaurus.pleiades = existingPleiades
      epidaurus.classQids = ['Q839954']
      epidaurus.classes = ['archaeological site']
      await writeFile(enrichPath, JSON.stringify(rows), 'utf8')

      await runArchaeologyIngest(
        {
          countries: ['gr'],
          skipOsm: true,
          skipPleiades: mode === 'skip',
          enrichUnesco: true,
        },
        {
          rootDir: dir,
          logger: { log() {}, warn() {} },
          deps: {
            loadWikidataEnrichment: async () => ({
              Q7698713: {
                pleiadesId: '570127',
                periods: ['Classical Greece'],
                periodQids: ['Q843745'],
                cultures: ['Ancient Greece'],
                cultureQids: ['Q11772'],
                classes: ['archaeological site'],
                classQids: ['Q839954'],
                areaHa: null,
                designations: ['World Heritage Site'],
                designationQids: ['Q9259'],
                sitelinks: 14,
                partOfQids: [],
                hasPartQids: [],
              },
            }),
            fetchUnescoComponentArchLinks: async () => ({}),
            loadPleiadesIndex: async () => {
              throw new Error('Simulated Pleiades download failure')
            },
            fetchWikidataArchaeologyByCountry: async ({ country }) => ({ country, sites: [] }),
          },
        },
      )

      const written = JSON.parse(await readFile(enrichPath, 'utf8'))
      const updated = written.find((r) => r.id === '491')
      assert.deepEqual(updated.pleiades, existingPleiades, `Mode ${mode}: should preserve row.pleiades`)
      assert.equal(updated.pleiadesId, '570127')
      assert.equal(updated.sizeScore, withIndex.enriched[0].sizeScore, `Mode ${mode}: should preserve Pleiades size boost`)
      assert.equal(updated.tier, withIndex.enriched[0].tier)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
})
