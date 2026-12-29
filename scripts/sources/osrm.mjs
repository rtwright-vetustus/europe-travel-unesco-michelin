import { join } from 'node:path'
import { WIKI_UA, fetchWithRetry, fileExists, readJson, sleep, writeJson } from './http.mjs'

const OSRM_ROUTE_BASE = 'https://router.project-osrm.org/route/v1/driving'

function routeCacheKey(points) {
  return points.map((point) => `${Number(point.lon).toFixed(5)},${Number(point.lat).toFixed(5)}`).join(';')
}

export async function routeDriving({ points, cacheDir, refresh = false }) {
  if (!Array.isArray(points) || points.length < 2) {
    throw new Error('OSRM routing needs at least two coordinates.')
  }
  const path = cacheDir ? join(cacheDir, 'osrm-routes.json') : ''
  const cache = path && (await fileExists(path)) ? await readJson(path) : {}
  const key = routeCacheKey(points)
  if (!refresh && cache[key]) return cache[key]

  const coords = points.map((point) => `${point.lon},${point.lat}`).join(';')
  const url = new URL(`${OSRM_ROUTE_BASE}/${coords}`)
  url.searchParams.set('overview', 'full')
  url.searchParams.set('geometries', 'geojson')
  url.searchParams.set('steps', 'false')

  let response
  let lastError
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      response = await fetchWithRetry(url, { headers: { 'User-Agent': WIKI_UA } })
      break
    } catch (error) {
      lastError = error
      await sleep(1500 * (attempt + 1))
    }
  }
  if (!response) {
    throw lastError || new Error('OSRM route failed')
  }
  const body = await response.json()
  await sleep(1100)
  if (body.code !== 'Ok' || !body.routes?.[0]) {
    const miss = {
      ok: false,
      reason: body.code || 'no route',
      message: body.message || '',
    }
    cache[key] = miss
    if (path) await writeJson(path, cache)
    return miss
  }

  const route = body.routes[0]
  const result = {
    ok: true,
    distanceKm: Number(route.distance) / 1000,
    durationSec: Number(route.duration),
    geometry: route.geometry,
  }
  cache[key] = result
  if (path) await writeJson(path, cache)
  return result
}
