import { mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { dirname } from 'node:path'

export const WIKI_UA =
  'UnescoHeritageMap/1.0 (local educational map; https://whc.unesco.org/en/list)'

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function ensureDir(path) {
  await mkdir(path, { recursive: true })
}

export async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

export async function writeJson(path, value) {
  await ensureDir(dirname(path))
  await writeFile(path, JSON.stringify(value, null, 2), 'utf8')
}

export async function fileExists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

export async function fetchWithRetry(url, options = {}, retries = 4, { retry403 = false } = {}) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, options)
      if (response.status === 429 || response.status === 629 || (retry403 && response.status === 403) || response.status >= 500) {
        const retryAfterHeader = response.headers.get('retry-after')
        const retryAfter = retryAfterHeader == null || retryAfterHeader === '' ? Number.NaN : Number(retryAfterHeader)
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2000 * (attempt + 1)
        await sleep(waitMs)
        lastError = new Error(`HTTP ${response.status} for ${url}`)
        continue
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${url}`)
      }
      return response
    } catch (error) {
      lastError = error
      await sleep(800 * (attempt + 1))
    }
  }
  throw lastError
}

export async function mapPool(items, concurrency, worker) {
  const results = new Array(items.length)
  let next = 0
  async function run() {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await worker(items[index], index)
    }
  }
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, () => run())
  await Promise.all(runners)
  return results
}

export function chunk(items, size) {
  const groups = []
  for (let i = 0; i < items.length; i += size) {
    groups.push(items.slice(i, i + size))
  }
  return groups
}

export function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
}

export function stripHtml(value) {
  return decodeEntities(String(value ?? '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

export function provenance(value, source, license, retrievedAt) {
  return { value, source, retrievedAt, license }
}
