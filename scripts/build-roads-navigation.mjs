import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createPrivateStoreFromEnv } from '../server/private-storage.mjs'
import { buildNavigationAsset } from './roads-navigation.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

async function readFirstJson(store, keys) {
  for (const key of keys) {
    const value = await store.getJson(key)
    if (value != null) return value
  }
  return null
}

export async function writeRoadsNavigation(store) {
  const [roads, lines] = await Promise.all([
    readFirstJson(store, ['roads/core.json', 'roads.core.json']),
    readFirstJson(store, ['roads/lines.geojson', 'roads.geojson']),
  ])
  if (!Array.isArray(roads)) {
    throw new Error('Private road records are missing. Run npm run ingest:roads first.')
  }
  const asset = buildNavigationAsset(roads, lines || { type: 'FeatureCollection', features: [] })
  await store.putJson('roads/navigation.json', asset)
  return asset
}

async function main() {
  const store = createPrivateStoreFromEnv(process.env, { rootDir: root })
  const asset = await writeRoadsNavigation(store)
  console.log(`Saved private roads navigation to ${store.driver} store (excluded from public/).`)
  console.log(JSON.stringify({
    roadCount: asset.roadCount,
    mapsCount: asset.mapsCount,
    trackCount: asset.trackCount,
    routeCount: asset.routeCount,
    mobileLimitedCount: asset.mobileLimitedCount,
  }))
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : ''
if (entry === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
