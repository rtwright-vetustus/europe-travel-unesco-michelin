#!/usr/bin/env node
/**
 * Builds a rights-cleared regional offline pack & Protomaps v4 PMTiles extract manifest
 * OUTSIDE `public/` and `dist/` (default output: `data/packs/`, gitignored) for hosting
 * on a CDN or Vercel Blob and wiring via `VITE_OFFLINE_PACKS_URL`.
 *
 * Usage:
 *   node scripts/build-region-pack.mjs \
 *     --name "Paris & Versailles" \
 *     --lat 48.8566 --lon 2.3522 --km 50 \
 *     --out data/packs \
 *     [--pmtiles-source https://build.protomaps.com/YYYYMMDD.pmtiles] \
 *     [--public-base-url https://cdn.example.com/packs] \
 *     [--maxzoom 14]
 */

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { areaToBounds, computeRegionalDataVersion, makeRegionPackId, sliceClearedRegionalData } from '../src/offline/regionPacks.ts'
import { buildRequiredAttributions } from '../src/offline/rightsFilter.ts'

const execFileAsync = promisify(execFile)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const next = argv[i + 1]
    if (!next || next.startsWith('--')) {
      args[key] = true
    } else {
      args[key] = next
      i += 1
    }
  }
  return args
}

function assertOutsidePublicOrDist(outDir) {
  const resolvedOut = resolve(outDir)
  const publicDir = resolve(repoRoot, 'public')
  const distDir = resolve(repoRoot, 'dist')
  const normalizedOut = resolvedOut.replaceAll('\\', '/')
  const normalizedPublic = publicDir.replaceAll('\\', '/')
  const normalizedDist = distDir.replaceAll('\\', '/')
  if (
    normalizedOut === normalizedPublic ||
    normalizedOut.startsWith(`${normalizedPublic}/`) ||
    normalizedOut === normalizedDist ||
    normalizedOut.startsWith(`${normalizedDist}/`)
  ) {
    throw new Error(
      `Refusing to write regional offline packs into "${resolvedOut}". Large .pmtiles packs must stay outside public/ and dist/ (use data/packs or an external CDN/Blob bucket).`,
    )
  }
}

async function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

export async function buildRegionalPackFiles(options) {
  const name = String(options.name || '').trim()
  const lat = Number(options.lat)
  const lon = Number(options.lon)
  const km = Number(options.km || 50)
  const maxZoom = Number(options.maxZoom || 14)
  const outDir = resolve(options.outDir || join(repoRoot, 'data', 'packs'))
  const publicBaseUrl = String(options.publicBaseUrl || '').replace(/\/+$/, '')

  if (!name) throw new Error('Missing required --name "<Region Name>" argument.')
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new Error('Invalid --lat value.')
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) throw new Error('Invalid --lon value.')
  if (!Number.isFinite(km) || km <= 0 || km > 500) throw new Error('Invalid --km value (1..500).')

  assertOutsidePublicOrDist(outDir)
  await mkdir(outDir, { recursive: true })

  const dataDir = join(repoRoot, 'public', 'data')
  const [sitesCore, sitesEnrichment, boundariesDoc, localFeaturesDoc, openParksDoc, openParksGeo] =
    await Promise.all([
      readJsonSafe(join(dataDir, 'sites.core.json'), []),
      readJsonSafe(join(dataDir, 'sites.enrichment.json'), []),
      readJsonSafe(join(dataDir, 'heritage-boundaries.json'), { records: [] }),
      readJsonSafe(join(dataDir, 'local-features.json'), { features: [] }),
      readJsonSafe(join(dataDir, 'open-national-parks.json'), { parks: [] }),
      readJsonSafe(join(dataDir, 'open-national-parks.geojson'), {
        type: 'FeatureCollection',
        features: [],
      }),
    ])

  const extraById = new Map(sitesEnrichment.map((item) => [item.id, item]))
  const sites = sitesCore.map((site) => {
    const more = extraById.get(site.id)
    return {
      ...site,
      image: more?.image ?? null,
      extract: more?.extract ?? null,
      wikidataId: more?.wikidataId ?? null,
    }
  })

  const area = { name, lat, lon, km }
  const id = makeRegionPackId(area)
  const bounds = areaToBounds(area)
  const sliced = sliceClearedRegionalData(area, {
    sites,
    boundaries: boundariesDoc.records || [],
    localFeatures: localFeaturesDoc.features || [],
    parks: openParksDoc.parks || [],
    parkPolygons: openParksGeo,
  })

  const dataVersion = computeRegionalDataVersion(sliced)
  const attributions = buildRequiredAttributions({
    sites: sliced.sites,
    hasPmtilesArchive: Boolean(options.pmtilesSource),
    hasOpenParks: sliced.parks.length > 0,
    hasBoundariesOrFeatures: sliced.boundaries.length > 0 || sliced.localFeatures.length > 0,
  })

  const pmtilesFile = join(outDir, `${id}.pmtiles`)
  let pmtilesSizeBytes = 0
  let pmtilesHash = dataVersion
  const bboxArg = bounds.join(',')
  const extractCommand = `pmtiles extract ${options.pmtilesSource || '<PROTOMAPS_V4_PLANET_URL>'} ${pmtilesFile} --bbox=${bboxArg} --maxzoom=${maxZoom}`

  if (options.pmtilesSource) {
    await execFileAsync('pmtiles', [
      'extract',
      String(options.pmtilesSource),
      pmtilesFile,
      `--bbox=${bboxArg}`,
      `--maxzoom=${maxZoom}`,
    ])
    const info = await stat(pmtilesFile)
    pmtilesSizeBytes = info.size
    const buf = await readFile(pmtilesFile)
    pmtilesHash = `sha256-${createHash('sha256').update(buf).digest('hex').slice(0, 16)}`
  }

  const nowIso = new Date().toISOString()
  const packManifestPath = join(outDir, `${id}.pack.json`)
  const packDocument = {
    schemaVersion: 1,
    protomapsSchemaVersion: '4',
    id,
    name,
    area,
    bounds,
    maxZoom,
    dataVersion,
    archiveHash: pmtilesHash,
    archiveSizeBytes: pmtilesSizeBytes,
    generatedAt: nowIso,
    counts: {
      sites: sliced.sites.length,
      boundaries: sliced.boundaries.length,
      localFeatures: sliced.localFeatures.length,
      parks: sliced.parks.length,
      wikimediaImages: attributions.wikimediaImages.length,
    },
    attributions,
    data: {
      sites: sliced.sites,
      boundaries: sliced.boundaries,
      localFeatures: sliced.localFeatures,
      parks: sliced.parks,
      parkPolygons: sliced.parkPolygons,
      regionPolygon: sliced.regionPolygon,
    },
  }
  await writeFile(packManifestPath, `${JSON.stringify(packDocument, null, 2)}\n`, 'utf8')

  const catalogPath = join(outDir, 'catalog.json')
  const existingCatalog = await readJsonSafe(catalogPath, {
    schemaVersion: 1,
    generatedAt: nowIso,
    packs: [],
  })
  const pmtilesUrl = publicBaseUrl ? `${publicBaseUrl}/${id}.pmtiles` : `./${id}.pmtiles`
  const catalogEntry = {
    id,
    name,
    version: dataVersion,
    hash: pmtilesHash,
    bounds,
    maxZoom,
    sizeBytes: pmtilesSizeBytes,
    pmtilesUrl,
    protomapsSchemaVersion: '4',
    license: 'ODbL 1.0 Produced Work / CC BY-SA 4.0',
    updatedAt: nowIso,
  }
  const nextPacks = [
    ...(Array.isArray(existingCatalog.packs)
      ? existingCatalog.packs.filter((p) => p.id !== id)
      : []),
    catalogEntry,
  ]
  const nextCatalog = {
    schemaVersion: 1,
    generatedAt: nowIso,
    packs: nextPacks,
  }
  await writeFile(catalogPath, `${JSON.stringify(nextCatalog, null, 2)}\n`, 'utf8')

  return {
    id,
    packManifestPath,
    catalogPath,
    pmtilesFile: options.pmtilesSource ? pmtilesFile : null,
    extractCommand,
    counts: packDocument.counts,
  }
}

const isDirectCli =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectCli) {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log(
      'Usage: node scripts/build-region-pack.mjs --name "Paris" --lat 48.8566 --lon 2.3522 --km 50 [--out data/packs] [--pmtiles-source <url>] [--public-base-url <url>] [--maxzoom 14]',
    )
    process.exit(0)
  }
  buildRegionalPackFiles({
    name: args.name,
    lat: args.lat,
    lon: args.lon,
    km: args.km,
    maxZoom: args.maxzoom,
    outDir: args.out,
    pmtilesSource: args['pmtiles-source'],
    publicBaseUrl: args['public-base-url'],
  })
    .then((result) => {
      console.log(`Built regional pack "${result.id}"`)
      console.log(`  Manifest: ${result.packManifestPath}`)
      console.log(`  Catalog:  ${result.catalogPath}`)
      console.log(
        `  Cleared coverage: ${result.counts.sites} sites, ${result.counts.boundaries} boundaries, ${result.counts.localFeatures} local features, ${result.counts.parks} open OSM parks`,
      )
      if (!result.pmtilesFile) {
        console.log('  To extract matching Protomaps v4 vector tiles, run:')
        console.log(`    ${result.extractCommand}`)
      }
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err))
      process.exit(1)
    })
}
