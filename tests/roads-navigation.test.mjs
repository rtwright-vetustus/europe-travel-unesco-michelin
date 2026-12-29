import assert from 'node:assert/strict'
import test from 'node:test'
import { createRoadsHandler } from '../server/roads-handler.mjs'
import { createMemoryPrivateStore } from '../server/private-storage.mjs'
import {
  buildNavigationAsset,
  buildRoadGpx,
  mapsDirectionsUrl,
  mobileSafeVias,
} from '../scripts/roads-navigation.mjs'
import { roadDirectionsUrl } from '../src/data/roadMatch.ts'

function makeReq({ method = 'GET', url = '/', headers = {} } = {}) {
  return { method, url, headers, socket: { remoteAddress: '203.0.113.10' } }
}

function makeRes() {
  const headers = new Map()
  let body = ''
  return {
    statusCode: 200,
    setHeader(name, value) {
      headers.set(name.toLowerCase(), String(value))
    },
    getHeader(name) {
      return headers.get(name.toLowerCase())
    },
    end(chunk = '') {
      body += String(chunk)
    },
    json() {
      return JSON.parse(body || 'null')
    },
    text() {
      return body
    },
  }
}

const susten = {
  id: 'susten-pass',
  name: 'Susten Pass',
  mapped: true,
  loop: false,
  start: { name: 'Innertkirchen', lat: 46.7053798, lon: 8.2286304 },
  end: { name: 'Wassen', lat: 46.7068488, lon: 8.5995804 },
  via: [{ name: 'Susten Pass', lat: 46.7291199, lon: 8.4465197 }],
}

const sella = {
  id: 'sella-ronda',
  name: 'Sella Ronda',
  mapped: true,
  loop: true,
  start: { name: 'Canazei', lat: 46.4769971, lon: 11.769667 },
  end: { name: 'Canazei', lat: 46.4769971, lon: 11.769667 },
  via: [
    { name: 'Passo Sella', lat: 46.5080689, lon: 11.7673265 },
    { name: 'Passo Gardena', lat: 46.549819, lon: 11.8083893 },
    { name: 'Corvara', lat: 46.5495743, lon: 11.8740339 },
    { name: 'Passo Campolongo', lat: 46.5138595, lon: 11.8723674 },
    { name: 'Passo Pordoi', lat: 46.4875517, lon: 11.8121935 },
  ],
}

const snow = {
  id: 'a93-a939-snow-roads',
  name: 'A93/A939 Snow Roads',
  mapped: false,
  loop: false,
  start: { name: 'Blairgowrie', lat: 56.5927172, lon: -3.3389425 },
  end: { name: 'Grantown-on-Spey', lat: 57.3295089, lon: -3.6104018 },
  via: [
    { name: 'Glenshee', lat: 56.8128883, lon: -3.4606752 },
    { name: 'Braemar', lat: 57.0058223, lon: -3.399713 },
    { name: 'Cock Bridge', lat: 57.167402, lon: -3.229654 },
    { name: 'Lecht', lat: 57.201152, lon: -3.2538024 },
    { name: 'Tomintoul', lat: 57.2519329, lon: -3.3793236 },
  ],
}

const sustenLine = {
  type: 'LineString',
  coordinates: [[8.2286304, 46.7053798], [8.4465197, 46.7291199], [8.5995804, 46.7068488]],
}

test('Maps URLs include vias, driving mode, and stay within verified limits', () => {
  const url = mapsDirectionsUrl({ start: susten.start, via: susten.via, end: susten.end, navigate: true })
  assert.match(url, /api=1/)
  assert.match(url, /travelmode=driving/)
  assert.match(url, /waypoints=46.7291199%2C8.4465197/)
  assert.ok(url.length <= 2048)
  assert.match(roadDirectionsUrl(susten) ?? '', /waypoints=/)
  assert.match(roadDirectionsUrl(susten) ?? '', /travelmode=driving/)
})

test('Snow Roads and Sella Ronda get a mobile-safe URL as well as the fuller URL', () => {
  assert.equal(mobileSafeVias(sella.via).length, 3)
  const asset = buildNavigationAsset([sella, snow], {
    type: 'FeatureCollection',
    features: [{ properties: { id: 'sella-ronda' }, geometry: sustenLine }],
  })
  for (const road of asset.roads) {
    assert.equal(road.mobileSafe, true)
    assert.notEqual(road.mapsUrl, road.mapsUrlMobile)
    assert.equal((road.mapsUrl.match(/%7C/g) || []).length, 4)
    assert.equal((road.mapsUrlMobile.match(/%7C/g) || []).length, 2)
    assert.ok(road.mapsUrl.length <= 2048)
    assert.ok(road.mapsUrlMobile.length <= 2048)
  }
})

test('mapped roads export a GPX track and unmapped roads export a sparse route', () => {
  const track = buildRoadGpx(susten, sustenLine)
  assert.equal(track.kind, 'track')
  assert.match(track.gpx, /<trk>/)
  assert.match(track.gpx, /<trkpt lat="46.7053798" lon="8.2286304">/)
  assert.doesNotMatch(track.gpx, /<rte>/)

  const route = buildRoadGpx(snow, null)
  assert.equal(route.kind, 'route')
  assert.match(route.gpx, /<rte>/)
  assert.match(route.gpx, /<name>Glenshee<\/name>/)
  assert.doesNotMatch(route.gpx, /<trk>/)
})

test('legacy vias records keep required passes in Maps URLs and sparse GPX routes', () => {
  const legacySnow = {
    ...snow,
    via: undefined,
    vias: snow.via,
  }
  const asset = buildNavigationAsset([legacySnow], { type: 'FeatureCollection', features: [] })
  assert.match(asset.roads[0].mapsUrl, /waypoints=56.8128883%2C-3.4606752/)
  assert.equal((asset.roads[0].mapsUrl.match(/%7C/g) || []).length, 4)
  assert.match(asset.roads[0].gpx, /<name>Glenshee<\/name>/)
  assert.match(asset.roads[0].gpx, /<name>Tomintoul<\/name>/)
})

test('loop navigation uses the ingest loop points', () => {
  const asset = buildNavigationAsset([sella], {
    type: 'FeatureCollection',
    features: [{ properties: { id: 'sella-ronda' }, geometry: sustenLine }],
  })
  assert.match(asset.roads[0].mapsUrl, /origin=46.4769971%2C11.769667/)
  assert.match(asset.roads[0].mapsUrl, /destination=46.4769971%2C11.769667/)
  assert.match(asset.roads[0].gpx, /<trk>/)
})

test('private roads API serves navigation and GPX without exposing scores', async () => {
  const asset = buildNavigationAsset([susten, snow], {
    type: 'FeatureCollection',
    features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
  })
  const store = createMemoryPrivateStore({
    'roads/core.json': [susten, snow],
    'roads/lines.geojson': {
      type: 'FeatureCollection',
      features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
    },
    'roads/navigation.json': asset,
  })
  const handler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store,
    allowLocalDev: false,
  })

  const unauth = makeRes()
  await handler(makeReq({ url: '/api/roads/navigation' }), unauth)
  assert.equal(unauth.statusCode, 401)

  const navRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/navigation', headers: { authorization: 'Bearer roads-token' } }),
    navRes,
  )
  assert.equal(navRes.statusCode, 200)
  assert.equal(navRes.json().missing, false)
  assert.equal(navRes.json().roads.length, 2)
  assert.equal(navRes.json().roads[0].gpx, undefined)
  assert.equal(JSON.stringify(navRes.json()).includes('score'), false)

  const gpxRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/gpx?id=susten-pass', headers: { authorization: 'Bearer roads-token' } }),
    gpxRes,
  )
  assert.equal(gpxRes.statusCode, 200)
  assert.match(gpxRes.getHeader('content-type'), /gpx/)
  assert.match(gpxRes.text(), /<trkpt /)

  const routeRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/gpx?id=a93-a939-snow-roads', headers: { authorization: 'Bearer roads-token' } }),
    routeRes,
  )
  assert.match(routeRes.text(), /<rtept /)
  assert.doesNotMatch(routeRes.text(), /<trk>/)
})

test('navigation rebuild from legacy vias records keeps passes when navigation.json is absent', async () => {
  const store = createMemoryPrivateStore({
    'roads/core.json': [{
      ...snow,
      via: undefined,
      vias: snow.via,
    }],
    'roads/lines.geojson': { type: 'FeatureCollection', features: [] },
  })
  const handler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store,
    allowLocalDev: false,
  })

  const navRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/navigation', headers: { authorization: 'Bearer roads-token' } }),
    navRes,
  )
  assert.equal(navRes.statusCode, 200)
  assert.match(navRes.json().roads[0].mapsUrl, /waypoints=56.8128883%2C-3.4606752/)
  assert.equal(navRes.json().roads[0].gpxKind, 'route')

  const gpxRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/gpx?id=a93-a939-snow-roads', headers: { authorization: 'Bearer roads-token' } }),
    gpxRes,
  )
  assert.equal(gpxRes.statusCode, 200)
  assert.match(gpxRes.text(), /<name>Glenshee<\/name>/)
})
