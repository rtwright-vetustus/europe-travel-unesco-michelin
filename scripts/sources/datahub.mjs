import { join } from 'node:path'
import { ensureDir, fetchWithRetry, fileExists, readJson, writeJson } from './http.mjs'

const BASE =
  'https://data.unesco.org/api/explore/v2.1/catalog/datasets/whc001/records'

function parseComponents(record) {
  const raw = record.components_list
  if (!raw) return []
  const list = typeof raw === 'string' ? JSON.parse(raw) : raw
  if (!Array.isArray(list)) return []
  return list
    .map((item) => {
      const lat = Number(item.latitude)
      const lon = Number(item.longitude)
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
      return {
        name: item.name ? String(item.name).trim() : null,
        lat,
        lon,
        iso2: null,
        inRegion: true,
      }
    })
    .filter(Boolean)
}

export async function loadDataHub({ rawDir, refresh }) {
  await ensureDir(rawDir)
  const cachePath = join(rawDir, 'records.json')
  if (!refresh && (await fileExists(cachePath))) {
    return readJson(cachePath)
  }

  const records = []
  let offset = 0
  let total = Infinity
  while (offset < total) {
    const url = `${BASE}?limit=100&offset=${offset}`
    const response = await fetchWithRetry(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'UnescoHeritageMap/1.0' },
    })
    const page = await response.json()
    total = page.total_count
    records.push(...page.results)
    offset += 100
  }

  const byId = {}
  for (const record of records) {
    byId[String(record.id_no)] = {
      components: parseComponents(record),
      coordinates: record.coordinates ?? null,
    }
  }

  const payload = {
    retrievedAt: new Date().toISOString(),
    license: 'CC BY-SA 4.0',
    source: 'https://data.unesco.org/explore/dataset/whc001/',
    byId,
  }
  await writeJson(cachePath, payload)
  return payload
}
