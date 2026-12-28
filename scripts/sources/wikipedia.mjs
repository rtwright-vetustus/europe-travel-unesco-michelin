import { join } from 'node:path'
import {
  WIKI_UA,
  chunk,
  ensureDir,
  fetchWithRetry,
  fileExists,
  readJson,
  sleep,
  writeJson,
} from './http.mjs'

export async function loadWikipedia({ rawDir, refresh, titles }) {
  await ensureDir(rawDir)
  const cachePath = join(rawDir, 'extracts.json')
  if (!refresh && (await fileExists(cachePath))) {
    return readJson(cachePath)
  }

  const unique = [...new Set(titles.filter(Boolean))]
  const byTitle = {}
  for (const group of chunk(unique, 15)) {
    const url = new URL('https://en.wikipedia.org/w/api.php')
    url.searchParams.set('action', 'query')
    url.searchParams.set('prop', 'extracts|info')
    url.searchParams.set('exintro', '1')
    url.searchParams.set('explaintext', '1')
    url.searchParams.set('exchars', '700')
    url.searchParams.set('inprop', 'url')
    url.searchParams.set('titles', group.join('|'))
    url.searchParams.set('format', 'json')
    url.searchParams.set('redirects', '1')
    const response = await fetchWithRetry(url, {
      headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
    })
    const json = await response.json()
    const pagesByTitle = {}
    for (const page of Object.values(json.query?.pages ?? {})) {
      if (!page?.title || page.missing !== undefined) continue
      pagesByTitle[page.title] = {
        title: page.title,
        text: String(page.extract ?? '').trim(),
        pageUrl: page.fullurl || `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
      }
    }
    const aliases = new Map()
    for (const item of json.query?.normalized ?? []) aliases.set(item.from, item.to)
    for (const item of json.query?.redirects ?? []) aliases.set(item.from, item.to)
    for (const requested of group) {
      let title = requested
      const seen = new Set()
      while (aliases.has(title) && !seen.has(title)) {
        seen.add(title)
        title = aliases.get(title)
      }
      const page = pagesByTitle[title] || pagesByTitle[requested]
      if (page) {
        byTitle[requested] = page
        byTitle[page.title] = page
      }
    }
    await sleep(250)
  }

  const payload = {
    retrievedAt: new Date().toISOString(),
    license: 'CC BY-SA 4.0',
    source: 'https://en.wikipedia.org',
    byTitle,
  }
  await writeJson(cachePath, payload)
  return payload
}

export async function searchWikipediaTitle(name) {
  const url = new URL('https://en.wikipedia.org/w/api.php')
  url.searchParams.set('action', 'query')
  url.searchParams.set('list', 'search')
  url.searchParams.set('srsearch', name)
  url.searchParams.set('srlimit', '1')
  url.searchParams.set('format', 'json')
  const response = await fetchWithRetry(url, {
    headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
  })
  const json = await response.json()
  return json.query?.search?.[0]?.title ?? null
}

export async function wikipediaCoordinate(title) {
  const url = new URL('https://en.wikipedia.org/w/api.php')
  url.searchParams.set('action', 'query')
  url.searchParams.set('prop', 'coordinates')
  url.searchParams.set('titles', title)
  url.searchParams.set('format', 'json')
  const response = await fetchWithRetry(url, {
    headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
  })
  const json = await response.json()
  const page = Object.values(json.query?.pages ?? {})[0]
  const coord = page?.coordinates?.[0]
  if (!coord) return null
  return { lat: coord.lat, lon: coord.lon }
}
