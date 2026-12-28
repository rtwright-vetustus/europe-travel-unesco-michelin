import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadParkImage } from '../scripts/sources/europeana.mjs'
import { loadParkTrails } from '../scripts/sources/osm-trails.mjs'
import { fileExists, readJson } from '../scripts/sources/http.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function send(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

async function readParks() {
  const path = join(root, 'public', 'data', 'parks.core.json')
  if (!(await fileExists(path))) return []
  return JSON.parse(await readFile(path, 'utf8'))
}

async function readParkGeometry(parkId) {
  const polygonPath = join(root, 'public', 'data', 'parks.geojson')
  if (await fileExists(polygonPath)) {
    const polygons = await readJson(polygonPath)
    const hit = polygons.features?.find((feature) => String(feature.properties?.id) === parkId)
    if (hit?.geometry) return hit.geometry
  }
  const outlinePath = join(root, 'data', 'raw', 'osm', 'outlines.geojson')
  if (await fileExists(outlinePath)) {
    const outlines = await readJson(outlinePath)
    const hit = outlines.features?.find((feature) => String(feature.properties?.id) === parkId)
    if (hit?.geometry) return hit.geometry
  }
  return null
}

export function parksApiPlugin({ europeanaKey }) {
  async function handle(req, res, next) {
    const url = new URL(req.url || '', 'http://127.0.0.1')
    if (!url.pathname.startsWith('/api/parks/')) {
      next()
      return
    }
    if (req.method !== 'GET') {
      send(res, 405, { error: 'Use GET.' })
      return
    }

    try {
      if (url.pathname === '/api/parks/osm-outlines') {
        const path = join(root, 'data', 'raw', 'osm', 'outlines.geojson')
        if (!(await fileExists(path))) {
          send(res, 200, { type: 'FeatureCollection', features: [] })
          return
        }
        send(res, 200, await readJson(path))
        return
      }

      const parkId = url.searchParams.get('id') || ''
      if (!parkId) {
        send(res, 400, { error: 'Pass a park id.' })
        return
      }
      const parks = await readParks()
      const park = parks.find((item) => item.id === parkId)
      if (!park) {
        send(res, 404, { error: 'Unknown park id.' })
        return
      }

      if (url.pathname === '/api/parks/europeana') {
        const result = await loadParkImage({
          park,
          apiKey: europeanaKey,
          cacheDir: join(root, 'data', 'raw', 'europeana'),
          refresh: url.searchParams.get('refresh') === '1',
        })
        send(res, 200, result)
        return
      }

      if (url.pathname === '/api/parks/trails') {
        const trails = await loadParkTrails({
          park,
          geometry: await readParkGeometry(parkId),
          cacheDir: join(root, 'data', 'raw', 'osm', 'trails'),
          refresh: url.searchParams.get('refresh') === '1',
        })
        send(res, 200, trails)
        return
      }

      send(res, 404, { error: 'Unknown parks route.' })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Park lookup failed.'
      const missingKey = /EUROPEANA_API_KEY|API key/i.test(message)
      send(res, missingKey ? 503 : 502, { error: message })
    }
  }

  return {
    name: 'parks-api',
    configureServer(server) {
      server.middlewares.use(handle)
    },
    configurePreviewServer(server) {
      server.middlewares.use(handle)
    },
  }
}
