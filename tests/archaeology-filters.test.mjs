import assert from 'node:assert/strict'
import test from 'node:test'
import {
  archaeologyInArea,
  countHiddenLowerTierSites,
  distanceKm,
  filterArchaeologySites,
  filterVisibleArchaeologyForZoom,
  formatAreaHa,
  minTierForZoom,
  sortArchaeologySites,
  uniqueArchaeologyCountries,
} from '../src/data/archaeologyFilters.ts'
import { DEFAULT_ARCHAEOLOGY_FILTERS } from '../src/data/archaeologyTypes.ts'
import {
  DEFAULT_FILTERS,
  activeDataset,
  applyArchaeologyOverlayTransition,
  archaeologyVisible,
  archaeologyVisitOwnsOverlay,
  filtersFromSearch,
  parksVisible,
  searchFromFilters,
} from '../src/data/filters.ts'
import { loadArchaeology, MISSING_ARCHAEOLOGY_MESSAGE } from '../src/data/loadArchaeology.ts'

function makeSite(overrides) {
  return {
    id: 'Q1',
    name: 'Sample Site',
    country: 'United Kingdom',
    iso2: 'GB',
    lat: 51.1789,
    lon: -1.8262,
    eras: ['prehistoric'],
    periods: ['Neolithic'],
    cultures: [],
    classes: ['archaeological site'],
    areaHa: null,
    osmAreaHa: null,
    designations: [],
    sitelinks: 5,
    sizeScore: 3,
    materialityScore: 3,
    tier: 3,
    tierReasons: [],
    pleiadesId: null,
    pleiades: null,
    unescoId: null,
    wikipediaUrl: 'https://en.wikipedia.org/wiki/Sample_Site',
    source: 'wikidata',
    ...overrides,
  }
}

const fixtures = [
  makeSite({
    id: 'Q43332',
    name: 'Pompeii',
    country: 'Italy',
    iso2: 'IT',
    lat: 40.7509,
    lon: 14.4869,
    eras: ['roman'],
    periods: ['Roman Empire'],
    cultures: ['Ancient Rome'],
    classes: ['ancient city'],
    areaHa: 98.05,
    sitelinks: 120,
    sizeScore: 5,
    materialityScore: 5,
    tier: 5,
    pleiadesId: '433032',
    pleiades: {
      id: '433032',
      title: 'Pompeii',
      names: ['Pompeii', 'Pompeia'],
      placeTypes: ['settlement'],
      reprPoint: [14.4869, 40.7509],
      connectsWith: ['Herculaneum', 'Neapolis'],
    },
    unescoId: '829',
  }),
  makeSite({
    id: 'Q39671',
    name: 'Stonehenge',
    country: 'United Kingdom',
    iso2: 'GB',
    lat: 51.1789,
    lon: -1.8262,
    eras: ['prehistoric'],
    periods: ['Neolithic', 'Bronze Age'],
    classes: ['henge'],
    osmAreaHa: 2.1,
    sitelinks: 137,
    sizeScore: 3,
    materialityScore: 5,
    tier: 4,
    unescoId: '373',
  }),
  makeSite({
    id: 'Q188694',
    name: 'Butrint',
    country: 'Albania',
    iso2: 'AL',
    lat: 39.7456,
    lon: 20.0206,
    eras: ['greek', 'roman'],
    periods: ['Classical antiquity'],
    cultures: ['Ancient Greece', 'Ancient Rome'],
    classes: ['ancient city'],
    tier: 5,
    pleiadesId: '481776',
    pleiades: {
      id: '481776',
      title: 'Bouthroton',
      names: ['Bouthroton', 'Buthrotum'],
      placeTypes: ['settlement'],
      reprPoint: [20.0206, 39.7456],
      connectsWith: ['Corcyra'],
    },
    unescoId: '570',
  }),
  makeSite({
    id: 'Q200001',
    name: 'Hadrianic Villa',
    country: 'Italy',
    iso2: 'IT',
    lat: 41.9428,
    lon: 12.7747,
    eras: ['roman'],
    classes: ['Roman villa'],
    tier: 3,
    unescoId: null,
  }),
  makeSite({
    id: 'Q1091060',
    name: 'Chûn Quoit',
    country: 'United Kingdom',
    iso2: 'GB',
    lat: 50.1502,
    lon: -5.6352,
    eras: ['prehistoric'],
    classes: ['dolmen'],
    sizeScore: 2,
    materialityScore: 2,
    tier: 2,
    unescoId: null,
  }),
  makeSite({
    id: 'Q999001',
    name: 'Roadside Roman Brick Findspot',
    country: 'United Kingdom',
    iso2: 'GB',
    lat: 51.18,
    lon: -1.82,
    eras: ['roman'],
    classes: ['findspot'],
    sizeScore: 1,
    materialityScore: 1,
    tier: 1,
    unescoId: null,
    source: 'osm',
  }),
  makeSite({
    id: 'Q237128',
    name: 'Mesa Verde',
    country: 'United States',
    iso2: 'US',
    lat: 37.1853,
    lon: -108.4887,
    eras: ['prehistoric'],
    periods: ['Ancestral Puebloan'],
    cultures: ['Ancestral Puebloans'],
    classes: ['archaeological site'],
    sitelinks: 61,
    sizeScore: 5,
    materialityScore: 5,
    tier: 5,
    unescoId: '27',
  }),
  makeSite({
    id: 'Q172613',
    name: 'Teotihuacan',
    country: 'Mexico',
    iso2: 'MX',
    lat: 19.6925,
    lon: -98.8438,
    eras: ['other'],
    classes: ['ancient city'],
    tier: 5,
    unescoId: '414',
  }),
  makeSite({
    id: 'Q200002',
    name: 'Cahokia Mounds',
    country: 'United States',
    iso2: 'US',
    lat: 38.6551,
    lon: -90.0618,
    eras: ['prehistoric'],
    classes: ['archaeological site'],
    tier: 4,
    unescoId: null,
  }),
  makeSite({
    id: 'Q200003',
    name: 'Bandelier Cliff Dwellings',
    country: 'United States',
    iso2: 'US',
    lat: 35.7789,
    lon: -106.2709,
    eras: ['prehistoric'],
    tier: 3,
    unescoId: null,
  }),
]

test('sortArchaeologySites orders by tier descending, then name ascending, without mutating input', () => {
  const input = [
    makeSite({ id: 'Q3', name: 'B Site', tier: 3 }),
    makeSite({ id: 'Q5b', name: 'Pompeii', tier: 5 }),
    makeSite({ id: 'Q5a', name: 'Butrint', tier: 5 }),
    makeSite({ id: 'Q1', name: 'A Findspot', tier: 1 }),
    makeSite({ id: 'Q3a', name: 'A Site', tier: 3 }),
    makeSite({ id: 'Q5c', name: 'Butrint', tier: 5 }),
  ]
  const snapshot = input.map((site) => site.id)
  const sorted = sortArchaeologySites(input)

  assert.deepEqual(
    sorted.map((site) => site.id),
    ['Q5a', 'Q5c', 'Q5b', 'Q3a', 'Q3', 'Q1'],
  )
  assert.deepEqual(input.map((site) => site.id), snapshot)
})

test('filterArchaeologySites defaults to minTier 3 and supports revealing tiers 1 and 2', () => {
  const defaultEurope = filterArchaeologySites(fixtures, DEFAULT_ARCHAEOLOGY_FILTERS, 'europe')
  assert.deepEqual(
    defaultEurope.map((site) => site.id),
    ['Q43332', 'Q39671', 'Q188694', 'Q200001'],
  )

  const allTiersEurope = filterArchaeologySites(fixtures, { ...DEFAULT_ARCHAEOLOGY_FILTERS, minTier: 1 }, 'europe')
  assert.deepEqual(
    allTiersEurope.map((site) => site.id),
    ['Q43332', 'Q39671', 'Q188694', 'Q200001', 'Q1091060', 'Q999001'],
  )

  assert.equal(countHiddenLowerTierSites(fixtures, DEFAULT_ARCHAEOLOGY_FILTERS, 'europe'), 2)
  assert.equal(countHiddenLowerTierSites(fixtures, { ...DEFAULT_ARCHAEOLOGY_FILTERS, minTier: 1 }, 'europe'), 0)
})

test('filterArchaeologySites keeps archaeology available in North America, Europe, and All views', () => {
  const northAmerica = filterArchaeologySites(fixtures, { ...DEFAULT_ARCHAEOLOGY_FILTERS, minTier: 1 }, 'north-america')
  // Stage 1 coordinate geography includes Mexico (Teotihuacan Q172613) inside North America.
  assert.deepEqual(
    northAmerica.map((site) => site.id),
    ['Q237128', 'Q172613', 'Q200002', 'Q200003'],
  )

  // Anatolia (Troy Q22647) is outside physical Europe and North America, retained in All view.
  const troy = makeSite({
    id: 'Q22647',
    name: 'Troy',
    country: 'Türkiye',
    iso2: 'TR',
    lat: 39.9575,
    lon: 26.2389,
    eras: ['greek', 'roman'],
    tier: 5,
  })
  const withOther = [...fixtures, troy]
  const europeOnly = filterArchaeologySites(withOther, { ...DEFAULT_ARCHAEOLOGY_FILTERS, minTier: 1 }, 'europe')
  assert.equal(europeOnly.some((site) => site.id === 'Q22647'), false)

  const allView = filterArchaeologySites(withOther, { ...DEFAULT_ARCHAEOLOGY_FILTERS, minTier: 1 }, 'all')
  assert.equal(allView.length, withOther.length)
  assert.ok(allView.some((site) => site.id === 'Q172613'))
  assert.ok(allView.some((site) => site.id === 'Q22647'))
})

test('filterArchaeologySites supports query (with diacritics and Pleiades names), country, and multi-era filters', () => {
  const diacriticMatch = filterArchaeologySites(fixtures, { query: 'chun', minTier: 1 }, 'europe')
  assert.deepEqual(diacriticMatch.map((site) => site.id), ['Q1091060'])

  const pleiadesMatch = filterArchaeologySites(fixtures, { query: 'bouthroton', minTier: 1 }, 'europe')
  assert.deepEqual(pleiadesMatch.map((site) => site.id), ['Q188694'])

  const greekSites = filterArchaeologySites(fixtures, { era: 'greek', minTier: 1 }, 'all')
  assert.deepEqual(greekSites.map((site) => site.id), ['Q188694'])

  const romanInItaly = filterArchaeologySites(
    fixtures,
    { era: 'roman', country: 'Italy', minTier: 3 },
    'europe',
  )
  assert.deepEqual(romanInItaly.map((site) => site.id), ['Q43332', 'Q200001'])

  const countries = uniqueArchaeologyCountries(fixtures)
  assert.deepEqual(countries, ['Albania', 'Italy', 'Mexico', 'United Kingdom', 'United States'])
})

test('filterVisibleArchaeologyForZoom enforces zoom-tier thresholds cleanly', () => {
  const nonUnesco = [1, 2, 3, 4, 5].map((tier) =>
    makeSite({ id: `Q${tier}`, name: `Tier ${tier}`, tier, unescoId: null }),
  )

  assert.equal(minTierForZoom(3), 4)
  assert.equal(minTierForZoom(5.99), 4)
  assert.equal(minTierForZoom(6), 3)
  assert.equal(minTierForZoom(8.99), 3)
  assert.equal(minTierForZoom(9), 1)
  assert.equal(minTierForZoom(13), 1)

  assert.deepEqual(
    filterVisibleArchaeologyForZoom(nonUnesco, 5.5, false).map((site) => site.tier),
    [4, 5],
  )
  assert.deepEqual(
    filterVisibleArchaeologyForZoom(nonUnesco, 6, false).map((site) => site.tier),
    [3, 4, 5],
  )
  assert.deepEqual(
    filterVisibleArchaeologyForZoom(nonUnesco, 8.9, false).map((site) => site.tier),
    [3, 4, 5],
  )
  assert.deepEqual(
    filterVisibleArchaeologyForZoom(nonUnesco, 9, false).map((site) => site.tier),
    [1, 2, 3, 4, 5],
  )
})

test('filterVisibleArchaeologyForZoom suppresses UNESCO-matched rows only when World Heritage layer is visible', () => {
  const mixed = [
    makeSite({ id: 'Q43332', name: 'Pompeii', tier: 5, unescoId: '829' }),
    makeSite({ id: 'Q39671', name: 'Stonehenge', tier: 4, unescoId: '373' }),
    makeSite({ id: 'Q200002', name: 'Cahokia Mounds', tier: 4, unescoId: null }),
    makeSite({ id: 'Q200001', name: 'Hadrianic Villa', tier: 3, unescoId: null }),
    makeSite({ id: 'Q999001', name: 'Brick Findspot', tier: 1, unescoId: null }),
  ]

  // With WH layer ON at zoom 5: only non-UNESCO tiers 4-5 remain.
  assert.deepEqual(
    filterVisibleArchaeologyForZoom(mixed, 5, true).map((site) => site.id),
    ['Q200002'],
  )

  // With WH layer ON at zoom 10: all non-UNESCO tiers remain, UNESCO rows stay hidden.
  assert.deepEqual(
    filterVisibleArchaeologyForZoom(mixed, 10, true).map((site) => site.id),
    ['Q200002', 'Q200001', 'Q999001'],
  )

  // With WH layer OFF at zoom 5: UNESCO tiers 4-5 are visible again.
  assert.deepEqual(
    filterVisibleArchaeologyForZoom(mixed, 5, false).map((site) => site.id),
    ['Q43332', 'Q39671', 'Q200002'],
  )
})

test('archaeologyInArea filters inclusively by radius and orders by tier descending then distance ascending', () => {
  const center = { lat: 51.1789, lon: -1.8262 }
  const nearLowTier = makeSite({ id: 'Q1', name: 'Nearby Findspot', lat: 51.18, lon: -1.8262, tier: 1 })
  const midTier4Far = makeSite({ id: 'Q4b', name: 'Farther Tier 4', lat: 51.35, lon: -1.8262, tier: 4 })
  const midTier4Near = makeSite({ id: 'Q4a', name: 'Closer Tier 4', lat: 51.22, lon: -1.8262, tier: 4 })
  const farTier5 = makeSite({ id: 'Q5', name: 'Major City', lat: 51.4, lon: -1.8262, tier: 5 })
  const outside = makeSite({ id: 'Qout', name: 'Too Far', lat: 53.0, lon: -1.8262, tier: 5 })
  const invalid = makeSite({ id: 'Qbad', name: 'Bad Coord', lat: Number.NaN, lon: -1.8262, tier: 5 })

  const exactEdgeRadius = distanceKm(center, { lat: farTier5.lat, lon: farTier5.lon })
  const results = archaeologyInArea(
    [nearLowTier, midTier4Far, midTier4Near, farTier5, outside, invalid],
    center,
    exactEdgeRadius,
  )

  assert.deepEqual(
    results.map((site) => site.id),
    ['Q5', 'Q4a', 'Q4b', 'Q1'],
  )
  assert.ok(results[1].distance < results[2].distance)
  assert.equal('distance' in nearLowTier, false)
})

test('formatAreaHa formats small, medium, and large areas clearly', () => {
  assert.equal(formatAreaHa(0.02), '200 m² (0.02 ha)')
  assert.equal(formatAreaHa(2.5), '2.5 ha')
  assert.equal(formatAreaHa(150), '150 ha (1.5 km²)')
})

test('loadArchaeology gracefully handles 404, non-JSON, network errors, and valid arrays', async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => new Response('Not found', { status: 404 })
    const missing404 = await loadArchaeology()
    assert.equal(missing404.missing, true)
    assert.deepEqual(missing404.sites, [])
    assert.equal(missing404.message, MISSING_ARCHAEOLOGY_MESSAGE)
    assert.match(missing404.message, /npm run ingest:archaeology/)

    globalThis.fetch = async () => new Response('<!doctype html><html></html>', { status: 200 })
    const nonJson = await loadArchaeology()
    assert.equal(nonJson.missing, true)
    assert.deepEqual(nonJson.sites, [])

    globalThis.fetch = async () => {
      throw new TypeError('Network unreachable')
    }
    const networkFail = await loadArchaeology()
    assert.equal(networkFail.missing, true)
    assert.deepEqual(networkFail.sites, [])

    globalThis.fetch = async () => new Response(JSON.stringify({ not: 'an array' }), { status: 200 })
    const badShape = await loadArchaeology()
    assert.equal(badShape.missing, true)
    assert.deepEqual(badShape.sites, [])

    const payload = [fixtures[0]]
    globalThis.fetch = async () => new Response(JSON.stringify(payload), { status: 200 })
    const ok = await loadArchaeology()
    assert.equal(ok.missing, false)
    assert.equal(ok.message, null)
    assert.equal(ok.sites.length, 1)
    assert.equal(ok.sites[0].id, 'Q43332')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('URL state and dataset rules keep archLayer default off and allow archaeology in North America while hiding parks', () => {
  const defaults = filtersFromSearch('')
  assert.equal(defaults.dataset, 'sites')
  assert.equal(defaults.archLayer, false)
  assert.equal(defaults.archMinTier, 3)
  assert.equal(defaults.archEra, 'all')
  assert.equal(archaeologyVisible(defaults), false)
  assert.equal(searchFromFilters(defaults), '')

  const archaeologyDataset = filtersFromSearch('?dataset=archaeology')
  assert.equal(archaeologyDataset.dataset, 'archaeology')
  assert.equal(archaeologyDataset.archLayer, true)
  assert.equal(archaeologyVisible(archaeologyDataset), true)
  assert.equal(searchFromFilters(archaeologyDataset), '?dataset=archaeology')
  assert.deepEqual(filtersFromSearch(searchFromFilters(archaeologyDataset)), archaeologyDataset)

  const archaeologyHidden = filtersFromSearch('?dataset=archaeology&archLayer=0')
  assert.equal(archaeologyHidden.archLayer, false)
  assert.equal(archaeologyVisible(archaeologyHidden), false)
  assert.equal(searchFromFilters(archaeologyHidden), '?dataset=archaeology&archLayer=0')

  const archaeologyByHand = filtersFromSearch('?archLayer=1')
  assert.equal(archaeologyByHand.dataset, 'sites')
  assert.equal(archaeologyByHand.archLayer, true)
  assert.equal(archaeologyVisible(archaeologyByHand), true)
  assert.equal(archaeologyVisitOwnsOverlay('archaeology', true), true)
  assert.equal(archaeologyVisitOwnsOverlay('sites', true), false)

  const tabTurnsOn = applyArchaeologyOverlayTransition({
    currentDataset: 'sites',
    nextDataset: 'archaeology',
    currentArchLayer: false,
    patchedArchLayer: true,
    ownedByVisit: false,
  })
  assert.deepEqual(tabTurnsOn, { archLayer: true, ownedByVisit: true })
  assert.deepEqual(
    applyArchaeologyOverlayTransition({
      currentDataset: 'archaeology',
      nextDataset: 'sites',
      currentArchLayer: true,
      patchedArchLayer: undefined,
      ownedByVisit: true,
    }),
    { archLayer: false, ownedByVisit: false },
  )

  const handStaysOn = applyArchaeologyOverlayTransition({
    currentDataset: 'sites',
    nextDataset: 'archaeology',
    currentArchLayer: true,
    patchedArchLayer: true,
    ownedByVisit: false,
  })
  assert.deepEqual(handStaysOn, { archLayer: true, ownedByVisit: false })
  assert.deepEqual(
    applyArchaeologyOverlayTransition({
      currentDataset: 'archaeology',
      nextDataset: 'sites',
      currentArchLayer: true,
      patchedArchLayer: undefined,
      ownedByVisit: false,
    }),
    { archLayer: true, ownedByVisit: false },
  )

  assert.deepEqual(
    applyArchaeologyOverlayTransition({
      currentDataset: 'archaeology',
      nextDataset: 'archaeology',
      currentArchLayer: true,
      patchedArchLayer: false,
      ownedByVisit: true,
    }),
    { archLayer: false, ownedByVisit: false },
  )
  assert.deepEqual(
    applyArchaeologyOverlayTransition({
      currentDataset: 'archaeology',
      nextDataset: 'parks',
      currentArchLayer: false,
      patchedArchLayer: undefined,
      ownedByVisit: false,
    }),
    { archLayer: false, ownedByVisit: false },
  )

  // North America hides parks but allows archaeology
  const naParks = filtersFromSearch('?view=north-america&dataset=parks&park=101')
  assert.equal(naParks.dataset, 'sites')
  assert.equal(naParks.park, '')
  assert.equal(parksVisible(naParks), false)
  assert.equal(activeDataset({ ...DEFAULT_FILTERS, view: 'north-america', dataset: 'parks' }), 'sites')

  const naArch = filtersFromSearch(
    '?view=north-america&dataset=archaeology&archLayer=1&arch=Q237128&archEra=prehistoric&archMinTier=1&archCountry=United+States&archQ=mesa',
  )
  assert.equal(naArch.view, 'north-america')
  assert.equal(naArch.dataset, 'archaeology')
  assert.equal(activeDataset(naArch), 'archaeology')
  assert.equal(naArch.archLayer, true)
  assert.equal(archaeologyVisible(naArch), true)
  assert.equal(naArch.arch, 'Q237128')
  assert.equal(naArch.archEra, 'prehistoric')
  assert.equal(naArch.archMinTier, 1)
  assert.equal(naArch.archCountry, 'United States')
  assert.equal(naArch.archQ, 'mesa')

  const roundTrip = filtersFromSearch(searchFromFilters(naArch))
  assert.deepEqual(roundTrip, naArch)
})
