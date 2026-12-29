const AREA_UNIT_TO_HA = Object.freeze({
  Q35852: 1, // hectare
  Q712226: 100, // square kilometre
  Q25343: 0.0001, // square metre
  Q81292: 0.40468564224, // acre (international)
  Q232291: 258.9988110336, // square mile (640 acres)
  Q185078: 0.01, // are
})

// Wikidata QIDs confirmed against https://www.wikidata.org/w/api.php (wbgetentities)
export const CLASS_LABELS = Object.freeze({
  // Size 5: ancient city, archaeological landscape, limes
  Q15661340: 'ancient city',
  Q146924: 'Roman limes',
  Q12433046: 'Roman military frontiers and fortifications',
  Q148837: 'polis',
  Q192601: 'oppidum',
  Q1129474: 'cultural landscape',
  Q3363945: 'archaeological park',
  Q132732244: 'archaeological complex',
  Q26958727: 'archaeological reserve',

  // Size 4: castle, hillfort, amphitheatre, sanctuary complex, acropolis, fort/fortress
  Q23413: 'castle',
  Q92062: 'motte-and-bailey castle',
  Q744099: 'hillfort',
  Q54831: 'amphitheatre',
  Q7362268: 'Roman amphitheatre',
  Q29553: 'sanctuary',
  Q1617500: 'hieron',
  Q131668: 'acropolis',
  Q88205: 'castrum',
  Q57831: 'fortress',
  Q88291: 'citadel',
  Q1785071: 'fort',
  Q57821: 'fortification',
  Q92383: 'ringfort',
  Q13218676: 'Roman aqueduct',

  // Size 3: villa, temple, theatre, forum, agora, palace, thermae, necropolis
  Q3950: 'villa',
  Q918230: 'Roman villa',
  Q44539: 'temple',
  Q267596: 'ancient Greek temple',
  Q867143: 'Roman temple',
  Q24354: 'theatre building',
  Q2860319: 'Greek theatre',
  Q19757: 'Roman theatre',
  Q1062780: 'forum',
  Q187909: 'agora',
  Q16560: 'palace',
  Q6581615: 'thermae',
  Q785952: 'bathhouse',
  Q200141: 'necropolis',
  Q163687: 'basilica',

  // Size 2: dolmen, tumulus, barrow, henge, tomb, megalith, standing stone, stone circle, cairn
  Q101659: 'dolmen',
  Q34023: 'tumulus',
  Q5737: 'burial mound',
  Q2046325: 'round barrow',
  Q1652352: 'long barrow',
  Q1035294: 'henge',
  Q381885: 'tomb',
  Q10521078: 'megalithic tomb',
  Q1426772: 'passage grave',
  Q358316: 'chamber tomb',
  Q1399576: 'cist',
  Q164240: 'megalith',
  Q193475: 'menhir',
  Q2330559: 'standing stone',
  Q1935728: 'stone circle',
  Q1236830: 'stone circle',
  Q935773: 'cromlech',
  Q7321974: 'cairn',
  Q82137: 'broch',
  Q1349587: 'earthworks',

  // Size 1: findspot, brick, sherd, coin, isolated stone, portable find
  Q1291195: 'location of discovery',
  Q130628204: 'ancient location',
  Q40089: 'brick',
  Q1463658: 'shard',
  Q41207: 'coin',
  Q220659: 'archaeological artefact',
  Q10855061: 'archaeological find',
  Q479257: 'stone tool',
  Q164099: 'hoard',
  Q653208: 'monolith',
})

export const CLASS_SIZE_PROXY = Object.freeze({
  // Size 5
  Q15661340: 5,
  Q146924: 5,
  Q12433046: 5,
  Q148837: 5,
  Q192601: 5,
  Q1129474: 5,
  Q3363945: 5,
  Q132732244: 5,
  Q26958727: 5,

  // Size 4
  Q23413: 4,
  Q92062: 4,
  Q744099: 4,
  Q54831: 4,
  Q7362268: 4,
  Q29553: 4,
  Q1617500: 4,
  Q131668: 4,
  Q88205: 4,
  Q57831: 4,
  Q88291: 4,
  Q1785071: 4,
  Q57821: 4,
  Q92383: 4,
  Q13218676: 4,

  // Size 3
  Q3950: 3,
  Q918230: 3,
  Q44539: 3,
  Q267596: 3,
  Q867143: 3,
  Q24354: 3,
  Q2860319: 3,
  Q19757: 3,
  Q1062780: 3,
  Q187909: 3,
  Q16560: 3,
  Q6581615: 3,
  Q785952: 3,
  Q200141: 3,
  Q163687: 3,

  // Size 2
  Q101659: 2,
  Q34023: 2,
  Q5737: 2,
  Q2046325: 2,
  Q1652352: 2,
  Q1035294: 2,
  Q381885: 2,
  Q10521078: 2,
  Q1426772: 2,
  Q358316: 2,
  Q1399576: 2,
  Q164240: 2,
  Q193475: 2,
  Q2330559: 2,
  Q1935728: 2,
  Q1236830: 2,
  Q935773: 2,
  Q7321974: 2,
  Q82137: 2,
  Q1349587: 2,

  // Size 1
  Q1291195: 1,
  Q130628204: 1,
  Q40089: 1,
  Q1463658: 1,
  Q41207: 1,
  Q220659: 1,
  Q10855061: 1,
  Q479257: 1,
  Q164099: 1,
  Q653208: 1,
})

// Landscape / ancient-city / limes classes that qualify for size band 5 alongside >= 100 ha
export const SIZE_5_LANDSCAPE_QIDS = new Set([
  'Q15661340', // ancient city
  'Q148837', // polis
  'Q192601', // oppidum
  'Q146924', // Roman limes
  'Q12433046', // Roman military frontiers and fortifications
  'Q1129474', // cultural landscape
  'Q3363945', // archaeological park
  'Q132732244', // archaeological complex
  'Q26958727', // archaeological reserve
])

// Post-average floor: castle, ancient city, archaeological landscape, or limes -> tier >= 4
export const TIER_4_FLOOR_QIDS = new Set([
  'Q23413', // castle
  'Q92062', // motte-and-bailey castle
  ...SIZE_5_LANDSCAPE_QIDS,
])

// Post-average cap (takes precedence over floors): findspot, brick, sherd, coin, isolated portable find -> tier = 1
export const TIER_1_CAP_QIDS = new Set([
  'Q1291195', // location of discovery / findspot
  'Q130628204', // ancient location
  'Q40089', // brick
  'Q1463658', // shard / potsherd
  'Q41207', // coin
  'Q220659', // archaeological artefact
  'Q10855061', // archaeological find
  'Q479257', // stone tool
  'Q164099', // hoard
])

// Pleiades place types that may raise the class-proxy size score by +1, capped at 5
export const PLEIADES_BOOST_TYPES = new Set([
  'settlement',
  'settlement-modern',
  'urban',
  'city',
  'polis',
  'fort',
  'fortress',
  'fort-2',
  'sanctuary',
  'villa',
  'temple',
  'theatre',
  'theater',
  'amphitheatre',
  'amphitheater',
  'citadel',
  'oppidum',
  'port',
  'bath',
  'forum',
  'agora',
  'aqueduct',
  'palace',
])

export const UNESCO_DESIGNATION_QIDS = new Set([
  'Q9259', // World Heritage Site
])

// Confirmed national / scheduled heritage designation QIDs (P1435)
export const NATIONAL_DESIGNATION_QIDS = new Set([
  'Q219538', // scheduled monument (UK)
  'Q15700818', // Grade I listed building (UK)
  'Q15700831', // Grade II* listed building (UK)
  'Q15700834', // Grade II listed building (UK)
  'Q570600', // listed building (UK)
  'Q3719', // National Register of Historic Places (US)
  'Q19558910', // National Register of Historic Places listed place (US)
  'Q20856087', // NRHP district (US)
  'Q1129142', // NRHP contributing property (US)
  'Q47162123', // NRHP building (US)
  'Q624232', // National Historic Landmark (US)
  'Q1568567', // national historic site of Canada
  'Q916475', // monument historique (France)
  'Q10387684', // classified historical monument (France)
  'Q10387575', // monument historique inscrit (France)
  'Q11691318', // Kulturdenkmal (Germany)
  'Q811165', // architectural heritage monument
  'Q26971668', // Italian national heritage
  'Q29048715', // archaeological site in Greece
  'Q23712', // bien de interés cultural (Spain)
  'Q916333', // Rijksmonument (Netherlands)
  'Q893802', // national monument of Ireland
  'Q2065736', // cultural property
])

export const LOCAL_DESIGNATION_QIDS = new Set([
  'Q18089563', // local heritage site
  'Q2650048', // municipal monument in the Netherlands
  'Q56337681', // municipal immovable monument in Poland
])

const NATIONAL_DESIGNATION_PATTERN =
  /\b(?:national|scheduled|nrhp|listed building|grade\s*ii?\*?|monument historique|kulturdenkmal|rijksmonument|bien de inter[eé]s cultural|federal|state register)(?:\b|(?=\s|$))/i

export function normalizeQid(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  const match = trimmed.match(/(?:^|\/|:)(Q\d+)$/i)
  return match ? match[1].toUpperCase() : null
}

function normalizeQidList(values) {
  if (!Array.isArray(values)) return []
  const seen = new Set()
  const out = []
  for (const item of values) {
    const qid = normalizeQid(typeof item === 'object' && item !== null ? (item.qid ?? item.id) : item)
    if (qid && !seen.has(qid)) {
      seen.add(qid)
      out.push(qid)
    }
  }
  return out
}

function formatHa(ha) {
  if (ha >= 100) return String(Math.round(ha * 10) / 10)
  if (ha >= 1) return String(Math.round(ha * 100) / 100)
  return String(Math.round(ha * 10000) / 10000)
}

function areaHaToScore(ha) {
  if (ha < 0.05) return 1
  if (ha < 1) return 2
  if (ha < 10) return 3
  if (ha < 100) return 4
  return 5
}

function positiveFinite(value) {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) && num > 0 ? num : null
}

export function convertAreaToHa(value, unitUriOrQid) {
  const amount = positiveFinite(value)
  if (amount === null) return null
  const unitQid = normalizeQid(unitUriOrQid)
  if (!unitQid || unitQid === 'Q199') return null
  const factor = AREA_UNIT_TO_HA[unitQid]
  if (!factor) return null
  return amount * factor
}

function findPleiadesBoost(pleiadesPlaceTypes) {
  if (!Array.isArray(pleiadesPlaceTypes)) return null
  for (const raw of pleiadesPlaceTypes) {
    if (typeof raw !== 'string') continue
    const normalized = raw.trim().toLowerCase()
    if (PLEIADES_BOOST_TYPES.has(normalized)) return normalized
  }
  return null
}

export function scoreSize({
  areaHa = null,
  osmAreaHa = null,
  osmType = null,
  classQids = [],
  pleiadesPlaceTypes = [],
  isSerialWhs = false,
} = {}) {
  const qids = normalizeQidList(classQids)
  const sizeReasons = []

  const capQid = qids.find((qid) => TIER_1_CAP_QIDS.has(qid)) ?? null
  const landscapeQid = qids.find((qid) => SIZE_5_LANDSCAPE_QIDS.has(qid)) ?? null

  const validAreaHa = positiveFinite(areaHa)
  const normalizedOsmType = typeof osmType === 'string' ? osmType.trim().toLowerCase() : null
  const validOsmAreaHa = normalizedOsmType === 'node' ? null : positiveFinite(osmAreaHa)

  // 1. Wikidata P2046 area in hectares
  if (validAreaHa !== null) {
    let sizeScore = areaHaToScore(validAreaHa)
    sizeReasons.push(`Wikidata area ${formatHa(validAreaHa)} ha (size ${sizeScore})`)
    if (sizeScore < 5 && (isSerialWhs || landscapeQid)) {
      sizeScore = 5
      sizeReasons.push(
        isSerialWhs
          ? 'serial World Heritage landscape raises size to 5'
          : `class ${CLASS_LABELS[landscapeQid]} (${landscapeQid}) raises size to 5`,
      )
    }
    return { sizeScore, sizeReasons }
  }

  // 2. OpenStreetMap polygon area (closed way or relation only)
  if (validOsmAreaHa !== null) {
    let sizeScore = areaHaToScore(validOsmAreaHa)
    const geomLabel = normalizedOsmType ? `OSM ${normalizedOsmType}` : 'OSM polygon'
    sizeReasons.push(`${geomLabel} area ${formatHa(validOsmAreaHa)} ha (size ${sizeScore})`)
    if (sizeScore < 5 && (isSerialWhs || landscapeQid)) {
      sizeScore = 5
      sizeReasons.push(
        isSerialWhs
          ? 'serial World Heritage landscape raises size to 5'
          : `class ${CLASS_LABELS[landscapeQid]} (${landscapeQid}) raises size to 5`,
      )
    }
    return { sizeScore, sizeReasons }
  }

  // 3. Class proxy (with optional Pleiades +1 boost, capped at 5)
  if (capQid) {
    sizeReasons.push(`class ${CLASS_LABELS[capQid]} (${capQid}) is portable find/findspot (size 1)`)
    return { sizeScore: 1, sizeReasons }
  }

  let sizeScore = null
  if (isSerialWhs) {
    sizeScore = 5
    sizeReasons.push('serial World Heritage property (size 5)')
  } else {
    let bestQid = null
    let bestScore = 0
    for (const qid of qids) {
      const score = CLASS_SIZE_PROXY[qid]
      if (score && score > bestScore) {
        bestScore = score
        bestQid = qid
      }
    }
    if (bestQid) {
      sizeScore = bestScore
      sizeReasons.push(`class proxy ${CLASS_LABELS[bestQid]} (${bestQid}) (size ${bestScore})`)
    }
  }

  if (sizeScore === null) {
    sizeScore = 1
    sizeReasons.push(
      normalizedOsmType === 'node'
        ? 'OSM node without physical area or sized class (size 1)'
        : 'no physical area or sized class (size 1)',
    )
  }

  const boostType = findPleiadesBoost(pleiadesPlaceTypes)
  if (boostType && sizeScore < 5) {
    sizeScore = Math.min(5, sizeScore + 1)
    sizeReasons.push(`Pleiades type ${boostType} (+1 boost to size ${sizeScore})`)
  }

  return { sizeScore, sizeReasons }
}

function classifyDesignations(designations, designationQids) {
  let hasUnescoQid = false
  let hasNational = false
  let hasLocal = false

  const qids = normalizeQidList(designationQids)
  for (const qid of qids) {
    if (UNESCO_DESIGNATION_QIDS.has(qid)) {
      hasUnescoQid = true
    } else if (NATIONAL_DESIGNATION_QIDS.has(qid)) {
      hasNational = true
    } else if (LOCAL_DESIGNATION_QIDS.has(qid)) {
      hasLocal = true
    } else {
      hasLocal = true
    }
  }

  if (Array.isArray(designations)) {
    for (const entry of designations) {
      if (!entry) continue
      if (typeof entry === 'string') {
        const qid = normalizeQid(entry)
        if (qid) {
          if (UNESCO_DESIGNATION_QIDS.has(qid)) hasUnescoQid = true
          else if (NATIONAL_DESIGNATION_QIDS.has(qid)) hasNational = true
          else hasLocal = true
        } else if (entry.trim()) {
          if (NATIONAL_DESIGNATION_PATTERN.test(entry)) hasNational = true
          else hasLocal = true
        }
      } else if (typeof entry === 'object') {
        const level = typeof entry.level === 'string' ? entry.level.trim().toLowerCase() : null
        const qid = normalizeQid(entry.qid ?? entry.id)
        const label = typeof (entry.label ?? entry.name) === 'string' ? (entry.label ?? entry.name).trim() : ''
        if (level === 'unesco') {
          hasUnescoQid = true
        } else if (level === 'national' || level === 'scheduled') {
          hasNational = true
        } else if (level === 'local' || level === 'municipal' || level === 'regional') {
          hasLocal = true
        } else if (qid) {
          if (UNESCO_DESIGNATION_QIDS.has(qid)) hasUnescoQid = true
          else if (NATIONAL_DESIGNATION_QIDS.has(qid)) hasNational = true
          else hasLocal = true
        } else if (label) {
          if (NATIONAL_DESIGNATION_PATTERN.test(label)) hasNational = true
          else hasLocal = true
        }
      }
    }
  }

  return { hasUnescoQid, hasNational, hasLocal }
}

export function scoreMateriality({
  isUnesco = undefined,
  sitelinks = 0,
  designations = [],
  designationQids = [],
} = {}) {
  const count = Number.isFinite(Number(sitelinks)) ? Math.max(0, Math.floor(Number(sitelinks))) : 0
  const { hasUnescoQid, hasNational, hasLocal } = classifyDesignations(designations, designationQids)
  const unesco = isUnesco === true || (isUnesco !== false && hasUnescoQid)

  if (unesco) {
    return {
      materialityScore: 5,
      materialityReasons: ['UNESCO World Heritage property or component (materiality 5)'],
    }
  }

  if (count >= 20) {
    const reasons = [`${count} Wikipedia sitelinks (>= 20, materiality 4)`]
    if (hasNational) reasons.push('national or scheduled heritage designation')
    return { materialityScore: 4, materialityReasons: reasons }
  }

  if (hasNational && count >= 8) {
    return {
      materialityScore: 4,
      materialityReasons: [`national/scheduled designation with ${count} sitelinks (>= 8, materiality 4)`],
    }
  }

  if (hasNational) {
    return {
      materialityScore: 3,
      materialityReasons: [`national or scheduled heritage designation (${count} sitelinks, materiality 3)`],
    }
  }

  if (count >= 8) {
    return {
      materialityScore: 3,
      materialityReasons: [`${count} Wikipedia sitelinks (8–19, materiality 3)`],
    }
  }

  if (count >= 3) {
    const reasons = [`${count} Wikipedia sitelinks (3–7, materiality 2)`]
    if (hasLocal) reasons.push('local heritage designation')
    return { materialityScore: 2, materialityReasons: reasons }
  }

  if (hasLocal) {
    return {
      materialityScore: 2,
      materialityReasons: [`local heritage designation (${count} sitelinks, materiality 2)`],
    }
  }

  return {
    materialityScore: 1,
    materialityReasons: [`${count} Wikipedia sitelinks (0–2) and no heritage designation (materiality 1)`],
  }
}

export function scoreArchaeologySite(input = {}) {
  const { sizeScore, sizeReasons } = scoreSize(input)
  const { materialityScore, materialityReasons } = scoreMateriality(input)

  const qids = normalizeQidList(input.classQids)
  const { hasUnescoQid } = classifyDesignations(input.designations, input.designationQids)
  const unesco = input.isUnesco === true || (input.isUnesco !== false && hasUnescoQid)

  let tier = Math.round((sizeScore + materialityScore) / 2)
  const tierReasons = [...sizeReasons, ...materialityReasons]

  const capQid = qids.find((qid) => TIER_1_CAP_QIDS.has(qid)) ?? null
  if (capQid) {
    tier = 1
    tierReasons.push(`capped at tier 1 (${CLASS_LABELS[capQid]} ${capQid})`)
  } else {
    if (unesco && tier < 4) {
      tier = 4
      tierReasons.push('floored at tier 4 (UNESCO World Heritage property or component)')
    }
    const floorQid = qids.find((qid) => TIER_4_FLOOR_QIDS.has(qid)) ?? null
    if (floorQid && tier < 4) {
      tier = 4
      tierReasons.push(`floored at tier 4 (${CLASS_LABELS[floorQid]} ${floorQid})`)
    }
  }

  tier = Math.min(5, Math.max(1, tier))

  return {
    sizeScore,
    materialityScore,
    tier,
    tierReasons,
  }
}
