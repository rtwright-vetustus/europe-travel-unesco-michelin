import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { anchorComponent, distance } from '../src/data/area.ts'
import { classifyComponent, isInGeographicScope, siteGeographicRegions } from '../src/data/geography.ts'
import { loadCommons } from './sources/commons.mjs'
import { WHC001_SOURCE, loadDataHub } from './sources/datahub.mjs'
import { fileExists, provenance, readJson, sleep } from './sources/http.mjs'
import { EUR_NA_ISO, shouldIncludeRow } from './sources/unesco-xml.mjs'
import { loadWikidata, loadWikidataParts, searchWikidataCoordinate } from './sources/wikidata.mjs'
import { loadWikipedia, searchWikipediaTitle, wikipediaCoordinate } from './sources/wikipedia.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const refresh = process.argv.includes('--refresh')

function normalizeSiteGeometry(site) {
  const components = site.components.map((point) => classifyComponent({
    name: point.name ?? null,
    lat: point.lat,
    lon: point.lon,
    iso2: point.iso2 ? String(point.iso2).toLowerCase() : (site.isoCodes.length === 1 ? site.isoCodes[0] : null),
  }))
  const anchor = anchorComponent(components)
  const representative = anchor ? { lat: anchor.lat, lon: anchor.lon } : null
  return {
    ...site,
    components,
    geographicRegions: siteGeographicRegions(components),
    representative,
    mapped: Boolean(representative),
  }
}

function applyFallback(site, wikidata, baselineById) {
  if (site.components.length) return normalizeSiteGeometry(site)

  const wd = wikidata.byId[site.id]
  const baseline = baselineById.get(site.id)
  if (baseline?.components?.length && baseline.coordinateSource?.startsWith('wikidata')) {
    site.components = baseline.components
    site.coordinateSource = baseline.coordinateSource
  } else if (wd?.coord) {
    site.components = [{
      name: site.name,
      lat: wd.coord.lat,
      lon: wd.coord.lon,
      iso2: site.isoCodes.length === 1 ? site.isoCodes[0] : null,
    }]
    site.coordinateSource = 'wikidata'
  }

  return normalizeSiteGeometry(site)
}

async function fillNameSearch(site, wikidataId) {
  if (site.mapped) return site
  const parts = await loadWikidataParts(wikidataId)
  await sleep(300)
  if (parts.length) {
    site.components = parts
    site.coordinateSource = 'wikidata-parts'
    return normalizeSiteGeometry(site)
  }
  const found = await searchWikidataCoordinate(site.name)
  await sleep(300)
  if (found) {
    site.components = [{
      name: site.name,
      lat: found.lat,
      lon: found.lon,
      iso2: site.isoCodes.length === 1 ? site.isoCodes[0] : null,
    }]
    site.coordinateSource = 'wikidata-search'
    return normalizeSiteGeometry(site)
  }

  const title = await searchWikipediaTitle(site.name)
  await sleep(300)
  if (!title) return site
  const coord = await wikipediaCoordinate(title)
  await sleep(300)
  if (!coord) return site
  site.components = [{
    name: site.name,
    lat: coord.lat,
    lon: coord.lon,
    iso2: site.isoCodes.length === 1 ? site.isoCodes[0] : null,
  }]
  site.coordinateSource = 'wikipedia'
  return normalizeSiteGeometry(site)
}

function toFeature(site, point, kind) {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [point.lon, point.lat] },
    properties: {
      id: site.id,
      name: site.name,
      category: site.category,
      danger: site.danger ? 1 : 0,
      kind,
      region: point.region ?? 'other',
      inRegion: point.inRegion === false ? 0 : 1,
    },
  }
}

async function main() {
  const rawRoot = join(root, 'data', 'raw')
  const publicData = join(root, 'public', 'data')
  await mkdir(publicData, { recursive: true })

  console.log('Loading UNESCO Open Data Hub whc001 (CC BY-SA 4.0)...')
  const datahub = await loadDataHub({
    rawDir: join(rawRoot, 'unesco-datahub'),
    refresh,
  })

  const corePath = join(publicData, 'sites.core.json')
  const baselineCore = (await fileExists(corePath)) ? await readJson(corePath) : []
  const baselineById = new Map(baselineCore.map((site) => [site.id, site]))

  const selectedFromHub = Object.values(datahub.sitesById)
    .filter((site) => shouldIncludeRow(site))
    .sort((a, b) => Number(a.id) - Number(b.id))
  console.log(`Sites selected from whc001 (EUR-NA admin + geographic Europe/North America): ${selectedFromHub.length}`)

  const enrichmentPath = join(publicData, 'sites.enrichment.json')
  const existingEnrichment = !refresh && (await fileExists(enrichmentPath))
    ? new Map((await readJson(enrichmentPath)).map((item) => [item.id, item]))
    : new Map()

  const idsNeedingWikidata = selectedFromHub
    .filter((site) => refresh || !existingEnrichment.has(site.id) || !site.components.length)
    .map((site) => site.id)

  console.log(`Loading Wikidata for ${idsNeedingWikidata.length} sites...`)
  const wikidata = idsNeedingWikidata.length
    ? await loadWikidata({
      rawDir: join(rawRoot, 'wikidata'),
      refresh: true,
      siteIds: idsNeedingWikidata,
    })
    : { byId: {} }

  let sites = selectedFromHub.map((site) => applyFallback({ ...site }, wikidata, baselineById))
  for (let i = 0; i < sites.length; i += 1) {
    if (!sites[i].mapped) {
      console.log(`Name search for unmapped site ${sites[i].id} ${sites[i].name}`)
      const wikidataId = wikidata.byId[sites[i].id]?.wikidataId ?? existingEnrichment.get(sites[i].id)?.wikidataId
      sites[i] = await fillNameSearch(sites[i], wikidataId)
    }
  }

  const targetSites = refresh ? sites : sites.filter((site) => !existingEnrichment.has(site.id))
  const imageFiles = targetSites
    .map((site) => wikidata.byId[site.id]?.imageFile)
    .filter(Boolean)
  const commons = imageFiles.length
    ? await loadCommons({
      rawDir: join(rawRoot, 'commons'),
      refresh: true,
      files: imageFiles,
    })
    : { byFile: {}, retrievedAt: new Date().toISOString() }

  const titles = []
  for (const site of targetSites) {
    const known = wikidata.byId[site.id]?.wikipediaTitle
    if (known) {
      titles.push(known)
      continue
    }
    const searched = await searchWikipediaTitle(site.name)
    await sleep(200)
    if (searched) {
      titles.push(searched)
      wikidata.byId[site.id] = {
        ...(wikidata.byId[site.id] ?? {}),
        wikipediaTitle: searched,
      }
    }
  }
  const wikipedia = titles.length
    ? await loadWikipedia({
      rawDir: join(rawRoot, 'wikipedia'),
      refresh: true,
      titles,
    })
    : { byTitle: {}, license: 'CC BY-SA 4.0', retrievedAt: new Date().toISOString() }

  const core = sites.map((site) => ({
    id: site.id,
    name: site.name,
    states: site.states,
    isoCodes: site.isoCodes,
    regions: site.regions,
    geographicRegions: site.geographicRegions,
    category: site.category,
    criteria: site.criteria,
    danger: site.danger,
    year: site.year,
    unescoUrl: site.unescoUrl,
    shortDescription: site.shortDescription,
    components: site.components,
    representative: site.representative,
    coordinateSource: site.coordinateSource,
    mapped: site.mapped,
  }))

  const enrichment = sites.map((site) => {
    const preserved = existingEnrichment.get(site.id)
    if (preserved && !refresh) return preserved
    const wd = wikidata.byId[site.id]
    const image = wd?.imageFile ? commons.byFile[wd.imageFile] : null
    const extract = wd?.wikipediaTitle ? wikipedia.byTitle[wd.wikipediaTitle] : null
    return {
      id: site.id,
      wikidataId: wd?.wikidataId ?? null,
      image: image
        ? provenance(image, 'wikimedia-commons', image.license, commons.retrievedAt)
        : null,
      extract: extract
        ? provenance(extract, 'wikipedia', wikipedia.license, wikipedia.retrievedAt)
        : null,
    }
  })

  const representatives = {
    type: 'FeatureCollection',
    features: sites
      .filter((site) => site.representative)
      .map((site) => {
        const anchor = anchorComponent(site.components)
        return toFeature(site, anchor ?? { ...site.representative, region: 'other', inRegion: false }, 'site')
      }),
  }
  const components = {
    type: 'FeatureCollection',
    features: sites.flatMap((site) =>
      site.components.map((point) => toFeature(site, point, 'component')),
    ),
  }

  let maxDisplacementKm = 0
  let displacedOver50km = 0
  for (const site of sites) {
    if (!site.representative || !site.components.length) continue
    const minKm = Math.min(...site.components.map((point) => distance(site.representative, point)))
    if (minKm > maxDisplacementKm) maxDisplacementKm = minKm
    if (minKm > 50) displacedOver50km += 1
  }

  const europeSites = sites.filter((site) => site.geographicRegions.includes('europe'))
  const northAmericaSites = sites.filter((site) => site.geographicRegions.includes('north-america'))
  const sharedSites = sites.filter(
    (site) => site.geographicRegions.includes('europe') && site.geographicRegions.includes('north-america'),
  )
  const outsideSites = sites.filter((site) => site.geographicRegions.length === 0)
  const europeLocations = sites.reduce(
    (sum, site) => sum + site.components.filter((point) => point.region === 'europe').length,
    0,
  )
  const northAmericaLocations = sites.reduce(
    (sum, site) => sum + site.components.filter((point) => point.region === 'north-america').length,
    0,
  )
  const outsideLocations = sites.reduce(
    (sum, site) => sum + site.components.filter((point) => !isInGeographicScope(point.region)).length,
    0,
  )
  const adminEurNaSites = sites.filter(
    (site) =>
      site.regions.some((r) => r.includes('Europe and North America')) ||
      site.isoCodes.some((code) => EUR_NA_ISO.has(code)),
  )

  const report = {
    retrievedAt: new Date().toISOString(),
    source: WHC001_SOURCE,
    datahubRows: datahub.totalRows,
    eurNaAdminSites: adminEurNaSites.length,
    totalSites: sites.length,
    mappedSites: sites.filter((site) => site.mapped).length,
    unmappedIds: sites.filter((site) => !site.mapped).map((site) => site.id),
    componentPoints: components.features.length,
    europeSites: europeSites.length,
    europeLocations,
    northAmericaSites: northAmericaSites.length,
    northAmericaLocations,
    sharedEuropeNorthAmericaSites: sharedSites.length,
    sharedSiteIds: sharedSites.map((site) => site.id),
    outsideEuropeAndNorthAmericaSites: outsideSites.length,
    outsideEuropeAndNorthAmericaLocations: outsideLocations,
    displacedRepresentativesOver50km: displacedOver50km,
    maxRepresentativeDisplacementKm: Number(maxDisplacementKm.toFixed(4)),
    withImage: enrichment.filter((item) => item.image).length,
    withExtract: enrichment.filter((item) => item.extract).length,
    unitedStates: sites.filter((site) => site.isoCodes.includes('us')).length,
    canada: sites.filter((site) => site.isoCodes.includes('ca')).length,
    mexico: sites.filter((site) => site.isoCodes.includes('mx')).length,
  }

  await writeFile(join(publicData, 'sites.core.json'), JSON.stringify(core))
  await writeFile(join(publicData, 'sites.enrichment.json'), JSON.stringify(enrichment))
  await writeFile(join(publicData, 'sites.geojson'), JSON.stringify(representatives))
  await writeFile(join(publicData, 'components.geojson'), JSON.stringify(components))
  await writeFile(join(publicData, 'ingest-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
