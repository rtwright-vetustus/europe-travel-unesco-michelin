import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CLASS_SIZE_PROXY,
  PLEIADES_BOOST_TYPES,
  TIER_1_CAP_QIDS,
  TIER_4_FLOOR_QIDS,
  convertAreaToHa,
  normalizeQid,
  scoreArchaeologySite,
  scoreMateriality,
  scoreSize,
} from '../scripts/sources/tier.mjs'

test('convertAreaToHa converts hectares, km², m², acres, and square miles accurately', () => {
  assert.equal(convertAreaToHa(98.05, 'Q35852'), 98.05)
  assert.equal(convertAreaToHa('+98.05', 'http://www.wikidata.org/entity/Q35852'), 98.05)
  assert.equal(convertAreaToHa(212, 'http://www.wikidata.org/entity/Q712226'), 21200)
  assert.equal(convertAreaToHa(5000, 'wd:Q25343'), 0.5)
  assert.ok(Math.abs(convertAreaToHa(1, 'Q81292') - 0.40468564224) < 1e-10)
  assert.ok(Math.abs(convertAreaToHa(1, 'Q232291') - 258.9988110336) < 1e-8)
})

test('convertAreaToHa ignores unitless P2046 values, missing units, unrecognized units, and non-positive values', () => {
  assert.equal(convertAreaToHa(98.05, 'Q199'), null)
  assert.equal(convertAreaToHa(98.05, 'http://www.wikidata.org/entity/Q199'), null)
  assert.equal(convertAreaToHa(98.05, '1'), null)
  assert.equal(convertAreaToHa(98.05, ''), null)
  assert.equal(convertAreaToHa(98.05, null), null)
  assert.equal(convertAreaToHa(98.05, undefined), null)
  assert.equal(convertAreaToHa(98.05, 'Q999999999'), null)
  assert.equal(convertAreaToHa(0, 'Q35852'), null)
  assert.equal(convertAreaToHa(-10, 'Q35852'), null)
  assert.equal(convertAreaToHa(Number.NaN, 'Q35852'), null)
  assert.equal(convertAreaToHa(null, 'Q35852'), null)
})

test('normalizeQid extracts QIDs from full Wikidata URIs, prefixed forms, and bare QIDs', () => {
  assert.equal(normalizeQid('http://www.wikidata.org/entity/Q15661340'), 'Q15661340')
  assert.equal(normalizeQid('https://www.wikidata.org/entity/q23413'), 'Q23413')
  assert.equal(normalizeQid('wd:Q101659'), 'Q101659')
  assert.equal(normalizeQid('Q40089'), 'Q40089')
  assert.equal(normalizeQid('ancient city'), null)
  assert.equal(normalizeQid(''), null)
  assert.equal(normalizeQid(null), null)
})

test('confirmed QID tables match Wikidata QIDs (not English labels)', () => {
  assert.equal(CLASS_SIZE_PROXY.Q15661340, 5) // ancient city
  assert.equal(CLASS_SIZE_PROXY.Q146924, 5) // Roman limes
  assert.equal(CLASS_SIZE_PROXY.Q148837, 5) // polis
  assert.equal(CLASS_SIZE_PROXY.Q192601, 5) // oppidum
  assert.equal(CLASS_SIZE_PROXY.Q23413, 4) // castle
  assert.equal(CLASS_SIZE_PROXY.Q744099, 4) // hillfort
  assert.equal(CLASS_SIZE_PROXY.Q54831, 4) // amphitheatre
  assert.equal(CLASS_SIZE_PROXY.Q7362268, 4) // Roman amphitheatre
  assert.equal(CLASS_SIZE_PROXY.Q131668, 4) // acropolis
  assert.equal(CLASS_SIZE_PROXY.Q88205, 4) // castrum
  assert.equal(CLASS_SIZE_PROXY.Q918230, 3) // Roman villa
  assert.equal(CLASS_SIZE_PROXY.Q267596, 3) // ancient Greek temple
  assert.equal(CLASS_SIZE_PROXY.Q19757, 3) // Roman theatre
  assert.equal(CLASS_SIZE_PROXY.Q1062780, 3) // forum
  assert.equal(CLASS_SIZE_PROXY.Q6581615, 3) // thermae
  assert.equal(CLASS_SIZE_PROXY.Q101659, 2) // dolmen
  assert.equal(CLASS_SIZE_PROXY.Q34023, 2) // tumulus
  assert.equal(CLASS_SIZE_PROXY.Q1035294, 2) // henge
  assert.equal(CLASS_SIZE_PROXY.Q1935728, 2) // stone circle
  assert.equal(CLASS_SIZE_PROXY.Q40089, 1) // brick
  assert.equal(CLASS_SIZE_PROXY.Q1463658, 1) // shard
  assert.equal(CLASS_SIZE_PROXY.Q41207, 1) // coin
  assert.equal(CLASS_SIZE_PROXY.Q1291195, 1) // location of discovery / findspot

  assert.ok(TIER_4_FLOOR_QIDS.has('Q23413'))
  assert.ok(TIER_4_FLOOR_QIDS.has('Q15661340'))
  assert.ok(TIER_4_FLOOR_QIDS.has('Q146924'))
  assert.ok(TIER_1_CAP_QIDS.has('Q40089'))
  assert.ok(TIER_1_CAP_QIDS.has('Q1463658'))
  assert.ok(TIER_1_CAP_QIDS.has('Q41207'))
  assert.ok(TIER_1_CAP_QIDS.has('Q1291195'))
  assert.ok(PLEIADES_BOOST_TYPES.has('settlement'))
  assert.ok(PLEIADES_BOOST_TYPES.has('fortress'))
})

test('scoreSize hectare bands and signal precedence', () => {
  assert.equal(scoreSize({ areaHa: 0.01 }).sizeScore, 1)
  assert.equal(scoreSize({ areaHa: 0.049 }).sizeScore, 1)
  assert.equal(scoreSize({ areaHa: 0.05 }).sizeScore, 2)
  assert.equal(scoreSize({ areaHa: 0.99 }).sizeScore, 2)
  assert.equal(scoreSize({ areaHa: 1 }).sizeScore, 3)
  assert.equal(scoreSize({ areaHa: 9.99 }).sizeScore, 3)
  assert.equal(scoreSize({ areaHa: 10 }).sizeScore, 4)
  assert.equal(scoreSize({ areaHa: 99.99 }).sizeScore, 4)
  assert.equal(scoreSize({ areaHa: 100 }).sizeScore, 5)

  // Wikidata area takes precedence over OSM area and class proxy
  assert.equal(
    scoreSize({ areaHa: 2, osmAreaHa: 50, osmType: 'way', classQids: ['Q23413'] }).sizeScore,
    3,
  )

  // OSM polygon area takes precedence over class proxy, but OSM node ignores area
  assert.equal(
    scoreSize({ osmAreaHa: 15, osmType: 'way', classQids: ['Q101659'] }).sizeScore,
    4,
  )
  assert.equal(
    scoreSize({ osmAreaHa: 15, osmType: 'node', classQids: ['Q101659'] }).sizeScore,
    2,
  )
  assert.equal(scoreSize({ osmType: 'node', classQids: ['Q839954'] }).sizeScore, 1)

  // Serial WHS / landscape / ancient city / limes raises size to 5
  assert.equal(scoreSize({ isSerialWhs: true }).sizeScore, 5)
  assert.equal(scoreSize({ areaHa: 40, isSerialWhs: true }).sizeScore, 5)
  assert.equal(scoreSize({ classQids: ['Q146924'] }).sizeScore, 5)
})

test('scoreSize applies Pleiades +1 boost to class proxy only, capped at 5', () => {
  const boosted = scoreSize({ classQids: ['Q101659'], pleiadesPlaceTypes: ['settlement'] })
  assert.equal(boosted.sizeScore, 3)
  assert.ok(boosted.sizeReasons.some((r) => r.includes('Pleiades')))

  const capped = scoreSize({ classQids: ['Q15661340'], pleiadesPlaceTypes: ['city'] })
  assert.equal(capped.sizeScore, 5)

  // Physical area is not boosted by Pleiades class proxy
  const physical = scoreSize({ areaHa: 0.5, classQids: ['Q101659'], pleiadesPlaceTypes: ['settlement'] })
  assert.equal(physical.sizeScore, 2)

  // Portable find / brick is not boosted by Pleiades
  const brick = scoreSize({ classQids: ['Q40089'], pleiadesPlaceTypes: ['settlement'] })
  assert.equal(brick.sizeScore, 1)
})

test('scoreSize never invents large size from fame/sitelinks', () => {
  const result = scoreArchaeologySite({
    classQids: ['Q839954'],
    sitelinks: 120,
    isUnesco: false,
  })
  assert.equal(result.sizeScore, 1)
  assert.equal(result.materialityScore, 4)
  assert.equal(result.tier, 3)
})

test('scoreMateriality covers all 1..5 bands and designation rules', () => {
  assert.equal(scoreMateriality({ isUnesco: true, sitelinks: 0 }).materialityScore, 5)
  assert.equal(scoreMateriality({ designationQids: ['Q9259'], sitelinks: 2 }).materialityScore, 5)
  assert.equal(scoreMateriality({ sitelinks: 20 }).materialityScore, 4)
  assert.equal(scoreMateriality({ sitelinks: 8, designationQids: ['Q219538'] }).materialityScore, 4)
  assert.equal(scoreMateriality({ sitelinks: 7, designationQids: ['Q219538'] }).materialityScore, 3)
  assert.equal(scoreMateriality({ sitelinks: 1, designationQids: ['Q19558910'] }).materialityScore, 3)
  assert.equal(scoreMateriality({ sitelinks: 8 }).materialityScore, 3)
  assert.equal(scoreMateriality({ sitelinks: 19 }).materialityScore, 3)
  assert.equal(scoreMateriality({ sitelinks: 3 }).materialityScore, 2)
  assert.equal(scoreMateriality({ sitelinks: 7 }).materialityScore, 2)
  assert.equal(scoreMateriality({ sitelinks: 0, designationQids: ['Q18089563'] }).materialityScore, 2)
  assert.equal(scoreMateriality({ sitelinks: 1, designations: ['municipal plaque'] }).materialityScore, 2)
  assert.equal(scoreMateriality({ sitelinks: 0 }).materialityScore, 1)
  assert.equal(scoreMateriality({ sitelinks: 2 }).materialityScore, 1)
})

test('worked example: portable find / brick -> size 1, materiality 1, tier 1 (and cap beats floors)', () => {
  const brick = scoreArchaeologySite({
    classQids: ['Q40089'],
    sitelinks: 0,
  })
  assert.equal(brick.sizeScore, 1)
  assert.equal(brick.materialityScore, 1)
  assert.equal(brick.tier, 1)

  const sherd = scoreArchaeologySite({
    classQids: ['Q1463658'],
    sitelinks: 1,
  })
  assert.equal(sherd.sizeScore, 1)
  assert.equal(sherd.materialityScore, 1)
  assert.equal(sherd.tier, 1)

  // Cap takes precedence even if UNESCO or high sitelinks are set
  const famousBrick = scoreArchaeologySite({
    classQids: ['Q40089'],
    sitelinks: 50,
    isUnesco: true,
  })
  assert.equal(famousBrick.tier, 1)
  assert.ok(famousBrick.tierReasons.some((r) => r.includes('capped at tier 1')))
})

test('worked examples: Zennor Quoit Q189652 and Chûn Quoit Q1091060 -> size 2, materiality 2, tier 2', () => {
  const zennor = scoreArchaeologySite({
    classQids: ['Q101659', 'Q839954'],
    sitelinks: 3,
  })
  assert.equal(zennor.sizeScore, 2)
  assert.equal(zennor.materialityScore, 2)
  assert.equal(zennor.tier, 2)

  const chun = scoreArchaeologySite({
    classQids: ['Q101659', 'Q839954'],
    sitelinks: 6,
  })
  assert.equal(chun.sizeScore, 2)
  assert.equal(chun.materialityScore, 2)
  assert.equal(chun.tier, 2)
})

test('worked example: Stonehenge Q39671 -> materiality 5, tier 4 or 5, >= 2 tiers above Zennor & Chûn Quoit', () => {
  const zennor = scoreArchaeologySite({ classQids: ['Q101659', 'Q839954'], sitelinks: 3 })
  const chun = scoreArchaeologySite({ classQids: ['Q101659', 'Q839954'], sitelinks: 6 })

  const stonehengeOsm085 = scoreArchaeologySite({
    osmAreaHa: 0.85,
    osmType: 'way',
    classQids: ['Q935773', 'Q839954', 'Q1035294'],
    isUnesco: true,
    sitelinks: 137,
    designationQids: ['Q219538', 'Q9259'],
  })
  const stonehengeOsm1 = scoreArchaeologySite({
    osmAreaHa: 1.0,
    osmType: 'way',
    classQids: ['Q1035294', 'Q839954'],
    isUnesco: true,
    sitelinks: 137,
  })
  const stonehengeHengeOnly = scoreArchaeologySite({
    classQids: ['Q1035294', 'Q839954'],
    isUnesco: true,
    sitelinks: 137,
  })

  for (const variant of [stonehengeOsm085, stonehengeOsm1, stonehengeHengeOnly]) {
    assert.equal(variant.materialityScore, 5)
    assert.ok(variant.tier === 4 || variant.tier === 5, `expected tier 4 or 5, got ${variant.tier}`)
    assert.ok(variant.tier - zennor.tier >= 2)
    assert.ok(variant.tier - chun.tier >= 2)
  }
})

test('worked example: Pompeii Q43332 (98.05 ha + ancient city, UNESCO component) -> size 5, materiality 5, tier 5', () => {
  const areaHa = convertAreaToHa('+98.05', 'http://www.wikidata.org/entity/Q35852')
  const pompeii = scoreArchaeologySite({
    areaHa,
    classQids: ['Q839954', 'Q15661340'],
    isUnesco: true,
    sitelinks: 122,
  })
  assert.equal(pompeii.sizeScore, 5)
  assert.equal(pompeii.materialityScore, 5)
  assert.equal(pompeii.tier, 5)
  assert.ok(pompeii.tierReasons.some((r) => r.includes('98.05 ha')))
  assert.ok(pompeii.tierReasons.some((r) => r.includes('Q15661340')))
})

test('worked example: Mesa Verde Q237128 (UNESCO id 27, sitelinks 61) -> tier 5', () => {
  const areaHa = convertAreaToHa('+212', 'http://www.wikidata.org/entity/Q712226')
  const mesaVerde = scoreArchaeologySite({
    areaHa,
    classQids: ['Q839954'],
    isUnesco: true,
    sitelinks: 61,
    designationQids: ['Q19558910', 'Q9259'],
  })
  assert.equal(mesaVerde.sizeScore, 5)
  assert.equal(mesaVerde.materialityScore, 5)
  assert.equal(mesaVerde.tier, 5)
})

test('worked example: US NRHP roadside marker (small/unknown size, NRHP, sitelinks 1) is NOT tier 4', () => {
  const marker = scoreArchaeologySite({
    classQids: ['Q839954'],
    designationQids: ['Q19558910'],
    sitelinks: 1,
  })
  assert.equal(marker.sizeScore, 1)
  assert.equal(marker.materialityScore, 3)
  assert.equal(marker.tier, 2)
  assert.ok(marker.tier < 4)

  const ukBarrowScheduled = scoreArchaeologySite({
    classQids: ['Q34023'], // tumulus (Q17641069)
    designationQids: ['Q219538'], // scheduled monument
    sitelinks: 0,
  })
  assert.equal(ukBarrowScheduled.sizeScore, 2)
  assert.equal(ukBarrowScheduled.materialityScore, 3)
  assert.equal(ukBarrowScheduled.tier, 3)
  assert.ok(ukBarrowScheduled.tier < 4)

  // String-form NRHP / Scheduled monument / Grade II* designations behave identically
  const markerByLabel = scoreArchaeologySite({
    classQids: ['http://www.wikidata.org/entity/Q839954'],
    designations: ['NRHP'],
    sitelinks: 1,
  })
  assert.equal(markerByLabel.materialityScore, 3)
  assert.equal(markerByLabel.tier, 2)
  assert.equal(scoreMateriality({ designations: ['Grade II*'], sitelinks: 1 }).materialityScore, 3)
})

test('post-average floors raise UNESCO sites and castles/ancient cities/limes to at least tier 4', () => {
  const smallUnesco = scoreArchaeologySite({
    classQids: ['Q839954'],
    isUnesco: true,
    sitelinks: 5,
  })
  assert.equal(smallUnesco.sizeScore, 1)
  assert.equal(smallUnesco.materialityScore, 5)
  assert.equal(smallUnesco.tier, 4)

  const obscureCastle = scoreArchaeologySite({
    classQids: ['Q23413'],
    sitelinks: 1,
  })
  assert.equal(obscureCastle.sizeScore, 4)
  assert.equal(obscureCastle.materialityScore, 1)
  assert.equal(obscureCastle.tier, 4)

  const obscureLimes = scoreArchaeologySite({
    classQids: ['Q146924'],
    sitelinks: 0,
  })
  assert.equal(obscureLimes.sizeScore, 5)
  assert.equal(obscureLimes.materialityScore, 1)
  assert.equal(obscureLimes.tier, 4)
})
