import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { distance } from '../src/data/area.ts'
import {
  DEFAULT_FILTERS,
  applyFilters,
  sitesForView,
  summarizeSites,
  uniqueCountries,
  viewBounds,
} from '../src/data/filters.ts'
import {
  GEOGRAPHIC_EXCEPTIONS,
  classifyComponent,
  classifyCoordinate,
  componentRegion,
  siteGeographicRegions,
} from '../src/data/geography.ts'
import { isPermittedCommonsLicense } from '../scripts/sources/commons.mjs'
import { dataHubRecordToSite } from '../scripts/sources/datahub.mjs'
import { parseUnescoXml } from '../scripts/sources/unesco-xml.mjs'

const core = JSON.parse(readFileSync(new URL('../public/data/sites.core.json', import.meta.url), 'utf8'))
const report = JSON.parse(readFileSync(new URL('../public/data/ingest-report.json', import.meta.url), 'utf8'))

test('classifyCoordinate distinguishes Europe, North America (incl. Mexico, Central America, Caribbean), and documented exceptions', () => {
  // Geographic Europe (incl. documented island & transcontinental boundaries)
  assert.equal(classifyCoordinate({ lat: 48.8049, lon: 2.1204 }), 'europe') // Versailles
  assert.equal(classifyCoordinate({ lat: 64.2558, lon: -21.1298 }), 'europe') // Iceland (island exception)
  assert.equal(classifyCoordinate({ lat: 38.655, lon: -27.221 }), 'europe') // Azores (island exception)
  assert.equal(classifyCoordinate({ lat: 41.0086, lon: 28.9802 }), 'europe') // Historic Areas of Istanbul (East Thrace)
  assert.equal(classifyCoordinate({ lat: 41.6781, lon: 26.5594 }), 'europe') // Edirne Selimiye Mosque (East Thrace)
  assert.equal(classifyCoordinate({ lat: 65.07, lon: 60.15 }), 'europe') // Virgin Komi Forests (western Ural slope)
  assert.equal(classifyCoordinate({ lat: 42.06, lon: 48.28 }), 'europe') // Derbent (north of Greater Caucasus)
  assert.equal(classifyCoordinate({ lat: 36.44, lon: 28.23 }), 'europe') // Rhodes (Greek Aegean)

  // Geographic North America (Canada, US, Greenland, Bermuda, Mexico, Central America, Caribbean)
  assert.equal(classifyCoordinate({ lat: 40.6192, lon: -75.3808 }), 'north-america') // Bethlehem, Pennsylvania
  assert.equal(classifyCoordinate({ lat: 69.13, lon: -49.5 }), 'north-america') // Ilulissat Icefjord, Greenland
  assert.equal(classifyCoordinate({ lat: 32.38, lon: -64.68 }), 'north-america') // St George, Bermuda
  assert.equal(classifyCoordinate({ lat: 19.43, lon: -99.13 }), 'north-america') // Mexico City
  assert.equal(classifyCoordinate({ lat: 18.86, lon: -112.15 }), 'north-america') // Revillagigedo, Mexico
  assert.equal(classifyCoordinate({ lat: 17.22, lon: -89.62 }), 'north-america') // Tikal, Guatemala
  assert.equal(classifyCoordinate({ lat: 7.74, lon: -77.55 }), 'north-america') // Darien, Panama
  assert.equal(classifyCoordinate({ lat: 5.53, lon: -87.07 }), 'north-america') // Cocos Island, Costa Rica
  assert.equal(classifyCoordinate({ lat: 23.14, lon: -82.35 }), 'north-america') // Old Havana, Cuba
  assert.equal(classifyCoordinate({ lat: 18.47, lon: -66.12 }), 'north-america') // San Juan, Puerto Rico
  assert.equal(classifyCoordinate({ lat: 14.77, lon: -61.14 }), 'north-america') // Mount Pelee, Martinique
  assert.equal(classifyCoordinate({ lat: 12.1, lon: -68.9 }), 'north-america') // Willemstad, Curacao

  // Documented outside-Europe/North-America exceptions (retained in All sites)
  assert.equal(classifyCoordinate({ lat: 28.27, lon: -16.64 }), 'other') // Teide, Canary Islands
  assert.equal(classifyCoordinate({ lat: 32.77, lon: -17.0 }), 'other') // Laurisilva of Madeira
  assert.equal(classifyCoordinate({ lat: 34.77, lon: 32.41 }), 'other') // Paphos, Cyprus
  assert.equal(classifyCoordinate({ lat: 31.32, lon: 35.35 }), 'other') // Masada, Israel
  assert.equal(classifyCoordinate({ lat: 39.96, lon: 26.24 }), 'other') // Troy, Anatolia
  assert.equal(classifyCoordinate({ lat: 41.84, lon: 44.72 }), 'other') // Mtskheta, Georgia
  assert.equal(classifyCoordinate({ lat: 53.17, lon: 107.66 }), 'other') // Lake Baikal, Asian Russia
  assert.equal(classifyCoordinate({ lat: 71.19, lon: -179.72 }), 'other') // Wrangel Island (Russia across 180 deg)
  assert.equal(classifyCoordinate({ lat: 19.4, lon: -155.4 }), 'other') // Hawaii Volcanoes (Oceania)
  assert.equal(classifyCoordinate({ lat: 25.35, lon: -170.15 }), 'other') // Papahanaumokuakea (Oceania)
  assert.equal(classifyCoordinate({ lat: -21.1, lon: 55.48 }), 'other') // Reunion Island
  assert.equal(classifyCoordinate({ lat: -49.38, lon: 69.35 }), 'other') // French Austral Lands
  assert.equal(classifyCoordinate({ lat: -24.37, lon: -128.33 }), 'other') // Henderson Island

  // Neighboring South America and North Africa stay outside
  assert.equal(classifyCoordinate({ lat: 7.8, lon: -77.15 }), 'other') // Los Katios, Colombia
  assert.equal(classifyCoordinate({ lat: 11.43, lon: -69.62 }), 'other') // Coro, Venezuela
  assert.equal(classifyCoordinate({ lat: 36.95, lon: 11.09 }), 'other') // Kerkuane, Tunisia
  assert.equal(classifyCoordinate({ lat: 35.57, lon: -5.37 }), 'other') // Tetouan, Morocco

  assert.ok(GEOGRAPHIC_EXCEPTIONS.length >= 12)
})

test('transcontinental Moravian Church Settlements appears in Europe and North America and counts once overall', () => {
  const europe = applyFilters(core, { ...DEFAULT_FILTERS, view: 'europe' })
  const northAmerica = applyFilters(core, { ...DEFAULT_FILTERS, view: 'north-america' })
  const all = applyFilters(core, { ...DEFAULT_FILTERS, view: 'all' })

  const inEurope = europe.filter((site) => site.id === '1468')
  const inNorthAmerica = northAmerica.filter((site) => site.id === '1468')
  const inAll = all.filter((site) => site.id === '1468')

  assert.equal(inEurope.length, 1)
  assert.equal(inNorthAmerica.length, 1)
  assert.equal(inAll.length, 1)

  assert.equal(inEurope[0].components.length, 3)
  assert.deepEqual([...inEurope[0].states].sort(), [
    'Denmark',
    'Germany',
    'United Kingdom of Great Britain and Northern Ireland',
  ])
  assert.equal(componentRegion(inEurope[0].representative), 'europe')

  assert.equal(inNorthAmerica[0].components.length, 1)
  assert.deepEqual(inNorthAmerica[0].states, ['United States of America'])
  assert.equal(componentRegion(inNorthAmerica[0].representative), 'north-america')

  assert.equal(inAll[0].components.length, 4)
  assert.equal(inAll[0].states.length, 4)
})

test('overseas properties are retained in All sites and excluded from Europe and North America views', () => {
  const europeIds = new Set(sitesForView(core, 'europe').map((site) => site.id))
  const northAmericaIds = new Set(sitesForView(core, 'north-america').map((site) => site.id))
  const allIds = new Set(sitesForView(core, 'all').map((site) => site.id))

  for (const overseasId of ['1603', '1115', '1317', '1529', '1707', '487', '740', '409', '1326', '1023', '380', '934', '79', '1040']) {
    assert.ok(allIds.has(overseasId), `Expected overseas/outside site ${overseasId} in All sites`)
    assert.ok(!europeIds.has(overseasId), `Expected site ${overseasId} outside Europe view`)
    assert.ok(!northAmericaIds.has(overseasId), `Expected site ${overseasId} outside North America view`)
  }

  // Overseas territories geographically inside North America appear in North America
  for (const naTerritoryId of ['1149', '1536', '1557', '983', '266', '1657', '819']) {
    assert.ok(northAmericaIds.has(naTerritoryId), `Expected North American territory ${naTerritoryId} in North America view`)
    assert.ok(!europeIds.has(naTerritoryId), `Expected North American territory ${naTerritoryId} outside Europe view`)
  }

  // Mexico, Central America, and Caribbean appear in North America
  for (const addedNaId of ['412', '483', '64', '204', '159', '820', '1376']) {
    assert.ok(northAmericaIds.has(addedNaId), `Expected Mexico/CA/Caribbean site ${addedNaId} in North America view`)
  }
})

test('overview pins are always anchored to a real component with zero ocean-centroid displacement', () => {
  for (const view of ['europe', 'north-america', 'all']) {
    const projected = applyFilters(core, { ...DEFAULT_FILTERS, view })
    for (const site of projected) {
      assert.ok(site.representative, `Site ${site.id} should have a representative pin in view ${view}`)
      const nearestKm = Math.min(...site.components.map((point) => distance(site.representative, point)))
      assert.equal(nearestKm, 0, `Site ${site.id} (${site.name}) in view ${view} was displaced by ${nearestKm} km`)
    }
  }
})

test('unified collection totals match across regions and distinguish site totals from location totals', () => {
  const europe = summarizeSites(applyFilters(core, { ...DEFAULT_FILTERS, view: 'europe' }))
  const northAmerica = summarizeSites(applyFilters(core, { ...DEFAULT_FILTERS, view: 'north-america' }))
  const all = summarizeSites(applyFilters(core, { ...DEFAULT_FILTERS, view: 'all' }))

  for (const summary of [europe, northAmerica, all]) {
    assert.equal(summary.cultural + summary.natural + summary.mixed, summary.sites)
    assert.ok(summary.locations > summary.sites)
    assert.equal(summary.unmapped, 0)
  }

  const shared = core.filter(
    (site) => siteGeographicRegions(site.components).length === 2,
  ).length
  const outsideSites = core.filter(
    (site) => siteGeographicRegions(site.components).length === 0,
  ).length
  const outsideLocations = core.reduce(
    (total, site) => total + site.components.filter((point) => componentRegion(point) === 'other').length,
    0,
  )

  assert.equal(shared, 1)
  assert.equal(europe.sites + northAmerica.sites - shared + outsideSites, all.sites)
  assert.equal(europe.locations + northAmerica.locations + outsideLocations, all.locations)

  // Country filter scoping prevents cross-continent state leakage (e.g. no US/Japan in Europe)
  const europeCountries = uniqueCountries(sitesForView(core, 'europe'))
  assert.ok(!europeCountries.includes('United States of America'))
  assert.ok(!europeCountries.includes('Japan'))
  assert.ok(!europeCountries.includes('Argentina'))

  const northAmericaCountries = uniqueCountries(sitesForView(core, 'north-america'))
  assert.ok(northAmericaCountries.includes('Mexico'))
  assert.ok(northAmericaCountries.includes('Cuba'))
  assert.ok(!northAmericaCountries.includes('Germany'))

  // North America view bounds cover Mexico, Central America, Caribbean, and Greenland
  const naBounds = viewBounds('north-america')
  assert.ok(naBounds && naBounds[0][1] <= 8 && naBounds[1][0] >= -45)
})

test('UNESCO whc001 ingestion and XML parser preserve CC BY-SA 4.0 hygiene and strip unescoImageUrl', () => {
  assert.equal(report.source.license, 'CC BY-SA 4.0')
  assert.equal(report.source.url, 'https://data.unesco.org/explore/dataset/whc001/')
  assert.equal(report.displacedRepresentativesOver50km, 0)
  assert.equal(report.maxRepresentativeDisplacementKm, 0)
  assert.equal(core.length, 663)
  assert.ok(core.every((site) => !('unescoImageUrl' in site)))

  const hubSite = dataHubRecordToSite({
    id_no: '1468',
    name_en: 'Moravian Church Settlements',
    states_names: ['Denmark', 'Germany', 'United Kingdom of Great Britain and Northern Ireland', 'United States of America'],
    iso_codes: ['DK', 'DE', 'GB', 'US'],
    region: 'Europe and North America',
    category: 'Cultural',
    criteria_txt: '(iii)(iv)',
    danger: 'false',
    date_inscribed: '2015',
    main_image_url: 'https://whc.unesco.org/document/185435',
    components_list: JSON.stringify([
      { name: 'Christiansfeld', ref: '1468bis-001', latitude: 55.3556, longitude: 9.4814 },
      { name: 'Bethlehem', ref: '1468bis-003', latitude: 40.6192, longitude: -75.3808 },
    ]),
  })
  assert.ok(!('unescoImageUrl' in hubSite))
  assert.deepEqual(hubSite.geographicRegions, ['europe', 'north-america'])
  assert.equal(
    Math.min(...hubSite.components.map((point) => distance(hubSite.representative, point))),
    0,
  )

  const parsedXml = parseUnescoXml(`
    <query>
      <row>
        <id_number>483</id_number>
        <site>Pre-Hispanic City of Chichen-Itza</site>
        <states>Mexico</states>
        <iso_code>mx</iso_code>
        <regions>Latin America and the Caribbean</regions>
        <category>Cultural</category>
        <date_inscribed>1988</date_inscribed>
        <image_url>https://whc.unesco.org/uploads/sites/site_483.jpg</image_url>
        <geolocations>
          <poi><latitude>20.683</latitude><longitude>-88.568</longitude><iso2>mx</iso2></poi>
        </geolocations>
      </row>
      <row>
        <id_number>99999</id_number>
        <site>Example South America Site</site>
        <states>Peru</states>
        <iso_code>pe</iso_code>
        <regions>Latin America and the Caribbean</regions>
        <category>Cultural</category>
        <geolocations>
          <poi><latitude>-13.163</latitude><longitude>-72.545</longitude><iso2>pe</iso2></poi>
        </geolocations>
      </row>
    </query>
  `)
  assert.deepEqual(parsedXml.sites.map((site) => site.id), ['483'])
  assert.deepEqual(parsedXml.sites[0].geographicRegions, ['north-america'])
  assert.ok(!('unescoImageUrl' in parsedXml.sites[0]))

  // Commons licence guard allows open licences and blocks restricted ones
  assert.equal(isPermittedCommonsLicense('CC BY-SA 4.0'), true)
  assert.equal(isPermittedCommonsLicense('Public domain'), true)
  assert.equal(isPermittedCommonsLicense('CC0'), true)
  assert.equal(isPermittedCommonsLicense('CC BY-NC-SA 4.0'), false)
  assert.equal(isPermittedCommonsLicense('CC BY-ND 3.0'), false)
  assert.equal(isPermittedCommonsLicense('All rights reserved'), false)
  assert.equal(isPermittedCommonsLicense(''), false)

  // classifyComponent sets region and inRegion consistently
  const classified = classifyComponent({ name: 'Teide', lat: 28.27, lon: -16.64, iso2: 'es' })
  assert.equal(classified.region, 'other')
  assert.equal(classified.inRegion, false)
})
