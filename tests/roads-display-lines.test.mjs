import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { displayLineCollection } from '../scripts/roads-display-lines.mjs'
import { createMemoryPrivateStore } from '../server/private-storage.mjs'
import { createRoadsHandler } from '../server/roads-handler.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const RESPONSE_LIMIT = 3_500_000

async function get(store, url) {
  const handler = createRoadsHandler({ env: {}, store, verifySession: async () => ({ ok: true }) })
  let body = ''
  const res = { statusCode: 200, setHeader() {}, end(chunk = '') { body += chunk } }
  await handler({ url, method: 'GET', headers: {} }, res)
  assert.equal(res.statusCode, 200)
  return body
}

function collection(coordinates) {
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: { id: 'test-road' }, geometry: { type: 'LineString', coordinates } }],
  }
}

test('small road line collections are served unchanged', () => {
  const lines = collection([[8, 46], [8.1, 46.1], [8.2, 46], [8.3, 46.1]])
  assert.equal(displayLineCollection(lines), lines)
})

test('large road line collections shrink for display and keep full detail for GPX', async () => {
  const coordinates = Array.from({ length: 150_000 }, (_, i) => [
    Number((8 + i * 0.00001).toFixed(6)),
    Number((46 + Math.sin(i / 500) * 0.01).toFixed(6)),
  ])
  const lines = collection(coordinates)
  const end = coordinates.at(-1)
  const store = createMemoryPrivateStore({
    'roads/core.json': [{
      id: 'test-road', name: 'Test road', rank: 1, country: 'Switzerland', mapped: true,
      start: { name: 'A', lat: coordinates[0][1], lon: coordinates[0][0] },
      end: { name: 'B', lat: end[1], lon: end[0] },
      via: [],
    }],
    'roads/lines.geojson': lines,
  })

  const body = await get(store, '/api/roads/dataset')
  assert.ok(Buffer.byteLength(body) < RESPONSE_LIMIT)
  const shown = JSON.parse(body).lines.features[0]
  assert.equal(shown.properties.id, 'test-road')
  assert.ok(shown.geometry.coordinates.length < coordinates.length)
  assert.deepEqual(shown.geometry.coordinates[0], coordinates[0])

  assert.equal((await store.getJson('roads/lines.geojson')).features[0].geometry.coordinates.length, coordinates.length)
  const gpx = await get(store, '/api/roads/gpx?id=test-road')
  assert.equal(gpx.match(/<trkpt /g).length, coordinates.length)
})

test('the local private roads dataset fits in one API response', async (t) => {
  const dir = join(root, 'data', 'private', 'roads')
  if (!existsSync(join(dir, 'core.json'))) {
    t.skip('Private roads ingest output is not present.')
    return
  }
  const entries = {}
  for (const file of ['core.json', 'lines.geojson', 'points.geojson', 'report.json', 'notes.json']) {
    if (existsSync(join(dir, file))) entries[`roads/${file}`] = JSON.parse(readFileSync(join(dir, file), 'utf8'))
  }
  const body = await get(createMemoryPrivateStore(entries), '/api/roads/dataset')
  assert.ok(Buffer.byteLength(body) < RESPONSE_LIMIT, `response is ${Buffer.byteLength(body)} bytes`)
  assert.equal(JSON.parse(body).lines.features.length, entries['roads/lines.geojson'].features.length)
})
