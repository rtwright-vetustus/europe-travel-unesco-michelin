import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadNearbyMichelin } from '../scripts/sources/michelin.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function send(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

async function readSites() {
  const path = join(root, 'public', 'data', 'sites.core.json')
  return JSON.parse(await readFile(path, 'utf8'))
}

export function michelinApiPlugin(apiKey) {
  async function handle(req, res, next) {
    const url = new URL(req.url || '', 'http://127.0.0.1')
    const cached = url.pathname === '/api/michelin/cached'
    if (!cached && url.pathname !== '/api/michelin/nearby') {
      next()
      return
    }
    if (req.method !== 'GET') {
      send(res, 405, { error: 'Use GET.' })
      return
    }

    const cacheDir = join(root, 'data', 'raw', 'michelin')
    if (cached) {
      // Never fan out paid Guide lookups while moving the map or changing radius.
      const ids = [...new Set((url.searchParams.get('ids') || '').split(','))]
      if (ids.length > 40 || ids.some((id) => !/^\d+$/.test(id))) {
        send(res, 400, { error: 'Pass up to 40 numeric site IDs.' })
        return
      }
      try {
        const guides = await Promise.all(ids.map(async (id) => {
          try {
            return JSON.parse(await readFile(join(cacheDir, `${id}.json`), 'utf8'))
          } catch (error) {
            if (error.code === 'ENOENT') return null
            throw error
          }
        }))
        send(res, 200, guides.filter(Boolean))
      } catch {
        send(res, 500, { error: 'Could not read the local Guide listings.' })
      }
      return
    }

    const siteId = url.searchParams.get('id') || ''
    if (!siteId) {
      send(res, 400, { error: 'Pass a site id.' })
      return
    }

    try {
      const sites = await readSites()
      const site = sites.find((item) => item.id === siteId)
      if (!site) {
        send(res, 404, { error: 'Unknown site id.' })
        return
      }
      const nearby = await loadNearbyMichelin({
        site,
        apiKey,
        cacheDir,
        refresh: url.searchParams.get('refresh') === '1',
      })
      send(res, 200, nearby)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Michelin lookup failed.'
      const missingKey = /ANAKIN_API_KEY|API key/i.test(message)
      send(res, missingKey ? 503 : 502, { error: message })
    }
  }

  return {
    name: 'michelin-api',
    configureServer(server) {
      server.middlewares.use(handle)
    },
    configurePreviewServer(server) {
      server.middlewares.use(handle)
    },
  }
}
