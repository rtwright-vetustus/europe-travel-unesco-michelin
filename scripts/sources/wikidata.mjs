import { join } from 'node:path'
import {
  WIKI_UA,
  ensureDir,
  fetchWithRetry,
  fileExists,
  readJson,
  writeJson,
} from './http.mjs'

const SPARQL = 'https://query.wikidata.org/sparql'

function parsePoint(value) {
  if (!value) return null
  const match = String(value).match(/Point\(([-\d.]+) ([-\d.]+)\)/)
  if (!match) return null
  return { lon: Number(match[1]), lat: Number(match[2]) }
}

function commonsFileFromImage(imageUrl) {
  if (!imageUrl) return null
  const decoded = decodeURIComponent(String(imageUrl))
  const parts = decoded.split('/')
  return parts[parts.length - 1] || null
}

export async function loadWikidata({ rawDir, refresh, siteIds }) {
  await ensureDir(rawDir)
  const cachePath = join(rawDir, 'sites.json')
  if (!refresh && (await fileExists(cachePath))) {
    return readJson(cachePath)
  }

  const query = `
    SELECT ?item ?whs ?image ?coord ?article WHERE {
      ?item wdt:P757 ?whs .
      FILTER(!CONTAINS(?whs, "-"))
      OPTIONAL { ?item wdt:P18 ?image }
      OPTIONAL { ?item wdt:P625 ?coord }
      OPTIONAL {
        ?article schema:about ?item ;
                 schema:isPartOf <https://en.wikipedia.org/> .
      }
    }
  `
  const response = await fetchWithRetry(SPARQL, {
    method: 'POST',
    headers: {
      Accept: 'application/sparql-results+json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': WIKI_UA,
    },
    body: new URLSearchParams({ query, format: 'json' }),
  })
  const json = await response.json()
  const wanted = new Set(siteIds)
  const byId = {}
  for (const row of json.results.bindings) {
    const rawId = String(row.whs?.value ?? '')
    if (rawId.includes('-')) continue
    const id = rawId.match(/^(\d+)/)?.[1]
    if (!id || !wanted.has(id)) continue
    const imageFile = commonsFileFromImage(row.image?.value)
    const next = {
      wikidataId: row.item?.value?.split('/').pop() ?? null,
      imageFile,
      coord: parsePoint(row.coord?.value),
      wikipediaTitle: row.article?.value
        ? decodeURIComponent(row.article.value.split('/wiki/')[1] ?? '').replace(/_/g, ' ')
        : null,
      wikipediaUrl: row.article?.value ?? null,
    }
    const current = byId[id]
    if (!current || (!current.imageFile && next.imageFile) || (!current.wikipediaTitle && next.wikipediaTitle)) {
      byId[id] = { ...current, ...next, imageFile: next.imageFile || current?.imageFile, wikipediaTitle: next.wikipediaTitle || current?.wikipediaTitle }
    }
  }

  const payload = {
    retrievedAt: new Date().toISOString(),
    license: 'CC0 1.0',
    source: SPARQL,
    byId,
  }
  await writeJson(cachePath, payload)
  return payload
}

export async function loadWikidataParts(wikidataId) {
  if (!wikidataId) return []
  const query = `
    SELECT ?item ?itemLabel ?coord WHERE {
      wd:${wikidataId} wdt:P527 ?item .
      ?item wdt:P625 ?coord .
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }
  `
  const response = await fetchWithRetry(SPARQL, {
    method: 'POST',
    headers: {
      Accept: 'application/sparql-results+json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': WIKI_UA,
    },
    body: new URLSearchParams({ query, format: 'json' }),
  })
  const json = await response.json()
  return json.results.bindings
    .map((row) => {
      const point = parsePoint(row.coord?.value)
      if (!point) return null
      return {
        name: row.itemLabel?.value ?? null,
        lat: point.lat,
        lon: point.lon,
        iso2: null,
        inRegion: true,
      }
    })
    .filter(Boolean)
}

export async function searchWikidataCoordinate(name) {
  const searchUrl = new URL('https://www.wikidata.org/w/api.php')
  searchUrl.searchParams.set('action', 'wbsearchentities')
  searchUrl.searchParams.set('search', name)
  searchUrl.searchParams.set('language', 'en')
  searchUrl.searchParams.set('format', 'json')
  searchUrl.searchParams.set('limit', '5')
  const searchResponse = await fetchWithRetry(searchUrl, {
    headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
  })
  const searchJson = await searchResponse.json()
  const first = searchJson.search?.[0]
  if (!first?.id) return null

  const entityUrl = new URL('https://www.wikidata.org/w/api.php')
  entityUrl.searchParams.set('action', 'wbgetentities')
  entityUrl.searchParams.set('ids', first.id)
  entityUrl.searchParams.set('props', 'claims|sitelinks')
  entityUrl.searchParams.set('format', 'json')
  const entityResponse = await fetchWithRetry(entityUrl, {
    headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
  })
  const entityJson = await entityResponse.json()
  const entity = entityJson.entities?.[first.id]
  const coordClaim = entity?.claims?.P625?.[0]?.mainsnak?.datavalue?.value
  if (!coordClaim) return null
  return {
    lat: coordClaim.latitude,
    lon: coordClaim.longitude,
    wikidataId: first.id,
    wikipediaTitle: entity?.sitelinks?.enwiki?.title ?? null,
  }
}
