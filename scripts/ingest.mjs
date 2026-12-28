import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadCommons } from './sources/commons.mjs'
import { loadDataHub } from './sources/datahub.mjs'
import { provenance, sleep } from './sources/http.mjs'
import { loadUnescoXml } from './sources/unesco-xml.mjs'
import { loadWikidata, loadWikidataParts, searchWikidataCoordinate } from './sources/wikidata.mjs'
import { loadWikipedia, searchWikipediaTitle, wikipediaCoordinate } from './sources/wikipedia.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const refresh = process.argv.includes('--refresh')

function centroid(points) {
  if (!points.length) return null
  const sum = points.reduce(
    (acc, point) => ({ lat: acc.lat + point.lat, lon: acc.lon + point.lon }),
    { lat: 0, lon: 0 },
  )
  return { lat: sum.lat / points.length, lon: sum.lon / points.length }
}

function applyFallback(site, datahub, wikidata) {
  if (site.components.length) return site

  const hub = datahub.byId[site.id]
  if (hub?.components?.length) {
    site.components = hub.components
    site.coordinateSource = 'unesco-datahub'
  } else if (wikidata.byId[site.id]?.coord) {
    const coord = wikidata.byId[site.id].coord
    site.components = [{
      name: site.name,
      lat: coord.lat,
      lon: coord.lon,
      iso2: site.isoCodes[0] ?? null,
      inRegion: true,
    }]
    site.coordinateSource = 'wikidata'
  }

  const inRegion = site.components.filter((point) => point.inRegion)
  site.representative = centroid(inRegion.length ? inRegion : site.components)
  site.mapped = Boolean(site.representative)
  return site
}

async function fillNameSearch(site, wikidataId) {
  if (site.mapped) return site
  const parts = await loadWikidataParts(wikidataId)
  await sleep(300)
  if (parts.length) {
    site.components = parts
    site.representative = centroid(parts)
    site.coordinateSource = 'wikidata-parts'
    site.mapped = true
    return site
  }
  const found = await searchWikidataCoordinate(site.name)
  await sleep(300)
  if (found) {
    site.components = [{
      name: site.name,
      lat: found.lat,
      lon: found.lon,
      iso2: site.isoCodes[0] ?? null,
      inRegion: true,
    }]
    site.representative = { lat: found.lat, lon: found.lon }
    site.coordinateSource = 'wikidata-search'
    site.mapped = true
    return site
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
    iso2: site.isoCodes[0] ?? null,
    inRegion: true,
  }]
  site.representative = { lat: coord.lat, lon: coord.lon }
  site.coordinateSource = 'wikipedia'
  site.mapped = true
  return site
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
      inRegion: point.inRegion === false ? 0 : 1,
    },
  }
}

async function main() {
  const rawRoot = join(root, 'data', 'raw')
  const publicData = join(root, 'public', 'data')
  await mkdir(publicData, { recursive: true })

  console.log('Loading UNESCO XML...')
  const xml = await loadUnescoXml({
    rawDir: join(rawRoot, 'unesco-xml'),
    refresh,
  })
  console.log(`EUR-NA sites from XML: ${xml.sites.length}`)

  console.log('Loading UNESCO DataHub...')
  const datahub = await loadDataHub({
    rawDir: join(rawRoot, 'unesco-datahub'),
    refresh,
  })

  console.log('Loading Wikidata...')
  const wikidata = await loadWikidata({
    rawDir: join(rawRoot, 'wikidata'),
    refresh,
    siteIds: xml.sites.map((site) => site.id),
  })

  let sites = xml.sites.map((site) => applyFallback({ ...site }, datahub, wikidata))
  for (const site of sites.filter((item) => !item.mapped)) {
    console.log(`Name search for unmapped site ${site.id} ${site.name}`)
    await fillNameSearch(site, wikidata.byId[site.id]?.wikidataId)
  }

  const imageFiles = sites
    .map((site) => wikidata.byId[site.id]?.imageFile)
    .filter(Boolean)
  console.log(`Loading Commons metadata for ${imageFiles.length} files...`)
  const commons = await loadCommons({
    rawDir: join(rawRoot, 'commons'),
    refresh,
    files: imageFiles,
  })

  const titles = []
  for (const site of sites) {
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
  console.log(`Loading Wikipedia extracts for ${titles.length} titles...`)
  const wikipedia = await loadWikipedia({
    rawDir: join(rawRoot, 'wikipedia'),
    refresh,
    titles,
  })

  const core = sites.map((site) => ({
    id: site.id,
    name: site.name,
    states: site.states,
    isoCodes: site.isoCodes,
    regions: site.regions,
    category: site.category,
    criteria: site.criteria,
    danger: site.danger,
    year: site.year,
    unescoUrl: site.unescoUrl,
    unescoImageUrl: site.unescoImageUrl,
    shortDescription: site.shortDescription,
    components: site.components,
    representative: site.representative,
    coordinateSource: site.coordinateSource,
    mapped: site.mapped,
  }))

  const enrichment = sites.map((site) => {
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
      .map((site) => toFeature(site, { ...site.representative, inRegion: true }, 'site')),
  }
  const components = {
    type: 'FeatureCollection',
    features: sites.flatMap((site) =>
      site.components.map((point) => toFeature(site, point, 'component')),
    ),
  }

  const report = {
    retrievedAt: new Date().toISOString(),
    xmlRows: xml.totalRows,
    eurNaSites: sites.length,
    mappedSites: sites.filter((site) => site.mapped).length,
    unmappedIds: sites.filter((site) => !site.mapped).map((site) => site.id),
    componentPoints: components.features.length,
    withImage: enrichment.filter((item) => item.image).length,
    withExtract: enrichment.filter((item) => item.extract).length,
    unitedStates: sites.filter((site) => site.isoCodes.includes('us')).length,
    canada: sites.filter((site) => site.isoCodes.includes('ca')).length,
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
