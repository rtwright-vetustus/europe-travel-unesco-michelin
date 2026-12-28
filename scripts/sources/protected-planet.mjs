import { join } from 'node:path'
import { fileExists, readJson, sleep, writeJson } from './http.mjs'

const BASE = 'https://api.protectedplanet.net'
const WINDOW_MS = 3000
const MAX_PER_WINDOW = 25

function retryWaitMs(header) {
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000
  return 3000
}

export function createProtectedPlanetClient(token, rawDir) {
  if (!token) {
    throw new Error('Set PROTECTED_PLANET_TOKEN in .env before running npm run ingest:parks.')
  }

  let windowStart = Date.now()
  let windowCount = 0

  async function pace() {
    const now = Date.now()
    if (now - windowStart >= WINDOW_MS) {
      windowStart = now
      windowCount = 0
    }
    if (windowCount >= MAX_PER_WINDOW) {
      await sleep(WINDOW_MS - (now - windowStart) + 50)
      windowStart = Date.now()
      windowCount = 0
    }
    windowCount += 1
  }

  async function get(path, cacheName) {
    const cachePath = cacheName ? join(rawDir, cacheName) : null
    if (cachePath && (await fileExists(cachePath))) {
      return readJson(cachePath)
    }

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await pace()
      const response = await fetch(`${BASE}${path}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(120_000),
      })
      if (response.status === 401 || response.status === 403) {
        throw new Error(`Protected Planet rejected the token with HTTP ${response.status}.`)
      }
      if (response.status === 429 || response.status >= 500) {
        await sleep(retryWaitMs(response.headers.get('retry-after')))
        continue
      }
      if (!response.ok) {
        throw new Error(`Protected Planet HTTP ${response.status} for ${path}`)
      }
      const body = await response.json()
      if (cachePath) await writeJson(cachePath, body)
      return body
    }
    throw new Error(`Protected Planet request failed for ${path}`)
  }

  return { get }
}

export async function readReleaseTitle() {
  const response = await fetch('https://www.protectedplanet.net/en/monthly-release-news', {
    headers: { 'User-Agent': 'UnescoHeritageMap/1.0 (local educational map; https://whc.unesco.org/en/list)' },
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) {
    throw new Error(`Could not read the Protected Planet monthly-release index: HTTP ${response.status}`)
  }
  const html = await response.text()
  const match = html.match(/([A-Z][a-z]+ 20\d{2}) update of the WDPCA/)
  if (!match) {
    throw new Error('Could not find a WDPCA release title on the monthly-release index.')
  }
  const [month, year] = match[1].split(' ')
  return { title: match[0], month, year: Number(year) }
}
