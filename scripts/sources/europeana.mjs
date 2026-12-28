import { join } from 'node:path'
import { fileExists, readJson, writeJson } from './http.mjs'

function first(value) {
  if (Array.isArray(value)) return value.find((item) => typeof item === 'string' && item.trim()) || ''
  return typeof value === 'string' ? value : ''
}

function allowedRights(url) {
  const value = url.toLowerCase()
  if (!value) return false
  if (value.includes('publicdomain/mark') || value.includes('publicdomain/zero')) return true
  if (value.includes('/licenses/by-nc') || value.includes('/licenses/by-nd')) return false
  if (value.includes('/licenses/by-sa/')) return true
  if (value.includes('/licenses/by/')) return true
  return false
}

export async function loadParkImage({ park, apiKey, cacheDir, store = null, refresh = false }) {
  const storeKey = `europeana/${park.id}.json`
  const cachePath = cacheDir ? join(cacheDir, `${park.id}.json`) : ''
  if (!refresh) {
    if (store) {
      const cached = await store.getJson(storeKey)
      if (cached) return cached
    } else if (cachePath && (await fileExists(cachePath))) {
      return readJson(cachePath)
    }
  }
  if (!apiKey) {
    throw new Error('Set EUROPEANA_API_KEY on the server to enable Europeana park pictures.')
  }

  async function search(query) {
    const url = new URL('https://api.europeana.eu/record/v2/search.json')
    url.searchParams.set('wskey', apiKey)
    url.searchParams.set('query', query)
    url.searchParams.set('qf', 'TYPE:IMAGE')
    url.searchParams.set('reusability', 'open')
    url.searchParams.set('profile', 'rich')
    url.searchParams.set('rows', '12')

    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (response.status === 401 || response.status === 403) {
      throw new Error('Europeana rejected the API key.')
    }
    if (!response.ok) {
      throw new Error(`Europeana HTTP ${response.status}`)
    }
    return response.json()
  }

  const country = park.countries[0] || ''
  const queries = [
    `${park.name} ${country}`.trim(),
    `${park.nameEnglish || park.name} ${country}`.trim(),
    park.nameEnglish || park.name,
  ].filter((query, index, list) => query && list.indexOf(query) === index)

  let item = null
  for (const query of queries) {
    const body = await search(query)
    item = (body.items ?? []).find((entry) => {
      if (entry.previewNoDistribute) return false
      const rights = first(entry.rights)
      const preview = first(entry.edmPreview)
      return Boolean(preview && allowedRights(rights))
    })
    if (item) break
  }

  const result = item
    ? {
        parkId: park.id,
        image: {
          title: first(item.title) || park.name,
          previewUrl: first(item.edmPreview),
          provider: first(item.dataProvider),
          rights: first(item.rights),
          guid: item.guid,
        },
        retrievedAt: new Date().toISOString(),
        source: 'europeana',
      }
    : {
        parkId: park.id,
        image: null,
        retrievedAt: new Date().toISOString(),
        source: 'europeana',
      }
  if (store) await store.putJson(storeKey, result)
  else if (cachePath) await writeJson(cachePath, result)
  return result
}
