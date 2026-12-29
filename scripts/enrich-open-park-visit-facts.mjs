/**
 * Adds OSM visit facts (opening_hours, fee, website) onto the public park list.
 * Geometry is left unchanged. Protected Planet records stay private.
 */

import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WIKI_UA, sleep, writeJson } from './sources/http.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const OVERPASS_ENDPOINTS = [
  ...(process.env.OVERPASS_URL ? [process.env.OVERPASS_URL] : []),
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]

async function queryOverpass(query) {
  let lastErr
  for (const endpoint of OVERPASS_ENDPOINTS) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'User-Agent': WIKI_UA,
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: AbortSignal.timeout(70_000),
        })
        if (res.status === 429 || res.status === 504) {
          await sleep(8_000 * (attempt + 1))
          continue
        }
        if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`)
        return res.json()
      } catch (err) {
        lastErr = err
      }
    }
  }
  throw lastErr ?? new Error('Overpass request exhausted retries')
}

async function main() {
  const coreOut = join(root, 'public', 'data', 'open-national-parks.json')
  const meta = JSON.parse(await readFile(coreOut, 'utf8'))
  const parks = Array.isArray(meta.parks) ? meta.parks : []
  const ids = parks
    .map((park) => String(park.osmId || '').replace(/^relation\//, ''))
    .filter((id) => /^\d+$/.test(id))
  const tagsById = new Map()
  for (let i = 0; i < ids.length; i += 40) {
    const batch = ids.slice(i, i + 40)
    const query = `[out:json][timeout:60]; relation(id:${batch.join(',')}); out tags;`
    const body = await queryOverpass(query)
    for (const el of body.elements ?? []) {
      tagsById.set(String(el.id), el.tags || {})
    }
    await sleep(1500)
  }
  let hours = 0
  let fees = 0
  let websites = 0
  meta.parks = parks.map((park) => {
    const relId = String(park.osmId || '').replace(/^relation\//, '')
    const tags = tagsById.get(relId) || {}
    const openingHours = tags.opening_hours || park.openingHours || null
    const fee = tags.fee || park.fee || null
    const website = tags.website || tags['contact:website'] || park.website || null
    if (openingHours) hours += 1
    if (fee) fees += 1
    if (website) websites += 1
    return {
      ...park,
      wikidataId: park.wikidataId || tags.wikidata || null,
      openingHours,
      fee,
      website,
    }
  })
  await writeJson(coreOut, meta)
  console.log(`Updated visit facts on ${meta.parks.length} parks: hours ${hours}, fee ${fees}, website ${websites}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
