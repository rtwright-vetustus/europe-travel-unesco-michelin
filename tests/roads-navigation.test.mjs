import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createRoadsHandler } from '../server/roads-handler.mjs'
import { createMemoryPrivateStore } from '../server/private-storage.mjs'
import {
  buildNavigationAsset,
  buildRoadGpx,
  mapsDirectionsUrl,
  mobileSafeVias,
} from '../scripts/roads-navigation.mjs'
import { roadDirectionsUrl, roadTripHref, roadTripMapsUrl } from '../src/data/roadMatch.ts'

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

test('roads API serves navigation and GPX without sign-in and without exposing scores', async () => {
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
  assert.equal(unauth.statusCode, 200)
  assert.equal(unauth.json().missing, false)
  assert.equal(unauth.json().roads.length, 2)
  assert.equal(JSON.stringify(unauth.json()).includes('score'), false)
  assert.match(unauth.json().roads[0].mapsUrl, /google.com\/maps\/dir/)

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
  await handler(makeReq({ url: '/api/roads/gpx?id=susten-pass' }), gpxRes)
  assert.equal(gpxRes.statusCode, 200)
  assert.match(gpxRes.getHeader('content-type'), /gpx/)
  assert.match(gpxRes.text(), /<trkpt /)

  const routeRes = makeRes()
  await handler(makeReq({ url: '/api/roads/gpx?id=a93-a939-snow-roads' }), routeRes)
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

test('stored navigation.json that omitted vias is rebuilt from core', async () => {
  const stale = {
    retrievedAt: '2026-01-01T00:00:00.000Z',
    roadCount: 1,
    mapsCount: 1,
    trackCount: 0,
    routeCount: 1,
    mobileLimitedCount: 0,
    roads: [{
      id: 'a93-a939-snow-roads',
      name: 'A93/A939 Snow Roads',
      mapped: false,
      loop: false,
      mapsUrl: 'https://www.google.com/maps/dir/?api=1&origin=56.5927172%2C-3.3389425&destination=57.3295089%2C-3.6104018&travelmode=driving&dir_action=navigate',
      mapsUrlMobile: 'https://www.google.com/maps/dir/?api=1&origin=56.5927172%2C-3.3389425&destination=57.3295089%2C-3.6104018&travelmode=driving&dir_action=navigate',
      mobileSafe: false,
      gpxKind: 'route',
      gpx: '<?xml version="1.0"?><gpx><rte><name>A93/A939 Snow Roads</name></rte></gpx>',
    }],
  }
  const store = createMemoryPrivateStore({
    'roads/core.json': [{
      ...snow,
      via: undefined,
      vias: snow.via,
    }],
    'roads/lines.geojson': { type: 'FeatureCollection', features: [] },
    'roads/navigation.json': stale,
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
  assert.equal((navRes.json().roads[0].mapsUrl.match(/%7C/g) || []).length, 4)

  const gpxRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/gpx?id=a93-a939-snow-roads', headers: { authorization: 'Bearer roads-token' } }),
    gpxRes,
  )
  assert.equal(gpxRes.statusCode, 200)
  assert.match(gpxRes.text(), /<name>Glenshee<\/name>/)
  assert.match(gpxRes.text(), /lat="56.8128883"/)
})

test('road detail reports a navigation load failure instead of a missing GPX file', async () => {
  const detail = await readFile(new URL('../src/panels/RoadDetail.tsx', import.meta.url), 'utf8')
  assert.match(detail, /Could not load navigation for this road/)
  assert.match(detail, /navigationFailed/)
  assert.match(detail, /\/api\/roads\/gpx\?id=/)
  assert.doesNotMatch(detail, /createObjectURL/)
})

test('planner trip Maps URL uses the mobile-safe link on a mobile viewport', () => {
  const snowNav = {
    mapsUrl: roadDirectionsUrl(snow),
    mapsUrlMobile: roadDirectionsUrl(snow, { mobile: true }),
  }
  const desktop = roadTripMapsUrl(snow, { mobile: false, navigation: snowNav })
  const mobile = roadTripMapsUrl(snow, { mobile: true, navigation: snowNav })
  assert.equal((desktop?.match(/%7C/g) || []).length, 4)
  assert.equal((mobile?.match(/%7C/g) || []).length, 2)
  assert.notEqual(desktop, mobile)
  const sellaMobile = roadTripMapsUrl(sella, { mobile: true })
  assert.equal((sellaMobile?.match(/%7C/g) || []).length, 2)
})

test('stored mapsUrlMobile that omitted vias is rebuilt even when mapsUrl still has them', async () => {
  const fresh = buildNavigationAsset([snow], { type: 'FeatureCollection', features: [] })
  const stale = {
    ...fresh,
    roads: [{
      ...fresh.roads[0],
      mapsUrlMobile: 'https://www.google.com/maps/dir/?api=1&origin=56.5927172%2C-3.3389425&destination=57.3295089%2C-3.6104018&travelmode=driving&dir_action=navigate',
    }],
  }
  const store = createMemoryPrivateStore({
    'roads/core.json': [snow],
    'roads/lines.geojson': { type: 'FeatureCollection', features: [] },
    'roads/navigation.json': stale,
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
  assert.equal((navRes.json().roads[0].mapsUrl.match(/%7C/g) || []).length, 4)
  assert.equal((navRes.json().roads[0].mapsUrlMobile.match(/%7C/g) || []).length, 2)
})

test('stored navigation is rebuilt when a core road or GPX is missing, or GPX only has a coordinate substring', async () => {
  const snowAsset = buildNavigationAsset([snow], { type: 'FeatureCollection', features: [] })
  const missingRoadStore = createMemoryPrivateStore({
    'roads/core.json': [snow, susten],
    'roads/lines.geojson': { type: 'FeatureCollection', features: [] },
    'roads/navigation.json': snowAsset,
  })
  const missingRoadHandler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: missingRoadStore,
    allowLocalDev: false,
  })
  const missingRoadNav = makeRes()
  await missingRoadHandler(
    makeReq({ url: '/api/roads/navigation', headers: { authorization: 'Bearer roads-token' } }),
    missingRoadNav,
  )
  assert.equal(missingRoadNav.json().roads.length, 2)
  const missingRoadGpx = makeRes()
  await missingRoadHandler(
    makeReq({ url: '/api/roads/gpx?id=susten-pass', headers: { authorization: 'Bearer roads-token' } }),
    missingRoadGpx,
  )
  assert.equal(missingRoadGpx.statusCode, 200)

  const missingGpx = {
    ...snowAsset,
    roads: [{ ...snowAsset.roads[0], gpx: null, gpxKind: null }],
  }
  const missingGpxHandler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [snow],
      'roads/lines.geojson': { type: 'FeatureCollection', features: [] },
      'roads/navigation.json': missingGpx,
    }),
    allowLocalDev: false,
  })
  const missingGpxRes = makeRes()
  await missingGpxHandler(
    makeReq({ url: '/api/roads/gpx?id=a93-a939-snow-roads', headers: { authorization: 'Bearer roads-token' } }),
    missingGpxRes,
  )
  assert.equal(missingGpxRes.statusCode, 200)
  assert.match(missingGpxRes.text(), /lat="56.8128883"/)

  const substringSnow = {
    ...snow,
    via: [{ name: 'Decoy', lat: 57.1, lon: -3.2 }],
  }
  const substringAsset = buildNavigationAsset([substringSnow], { type: 'FeatureCollection', features: [] })
  const substringStale = {
    ...substringAsset,
    roads: [{
      ...substringAsset.roads[0],
      gpx: '<?xml version="1.0"?><gpx><rte><rtept lat="157.1" lon="-3.25"><name>Decoy</name></rtept></rte></gpx>',
    }],
  }
  const substringHandler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [substringSnow],
      'roads/lines.geojson': { type: 'FeatureCollection', features: [] },
      'roads/navigation.json': substringStale,
    }),
    allowLocalDev: false,
  })
  const substringGpx = makeRes()
  await substringHandler(
    makeReq({ url: '/api/roads/gpx?id=a93-a939-snow-roads', headers: { authorization: 'Bearer roads-token' } }),
    substringGpx,
  )
  assert.equal(substringGpx.statusCode, 200)
  assert.match(substringGpx.text(), /lat="57.1"/)
  assert.doesNotMatch(substringGpx.text(), /lat="157.1"/)
})

test('saved trip Maps link uses the current mobile-safe URL when the road is not nearby', () => {
  const saved = {
    key: 'road:sella-ronda',
    kind: 'Road',
    url: roadDirectionsUrl(sella),
  }
  const href = roadTripHref(saved, {
    roads: [sella],
    navigation: [{
      id: 'sella-ronda',
      mapsUrl: roadDirectionsUrl(sella),
      mapsUrlMobile: roadDirectionsUrl(sella, { mobile: true }),
    }],
    mobile: true,
  })
  assert.equal((saved.url.match(/%7C/g) || []).length, 4)
  assert.equal((href.match(/%7C/g) || []).length, 2)
  assert.notEqual(href, saved.url)
})

test('failed GPX download stays in the app and shows an error', async () => {
  const detail = await readFile(new URL('../src/panels/RoadDetail.tsx', import.meta.url), 'utf8')
  assert.match(detail, /credentials: 'same-origin'/)
  assert.match(detail, /Could not download the GPX file/)
  assert.match(detail, /downloadError/)
  assert.match(detail, /href=\{gpxHref\}/)
  assert.match(detail, /redirect: 'manual'/)
  assert.match(detail, /response\.redirected/)
  assert.match(detail, /gpxDownloadFailed/)
  assert.doesNotMatch(detail, /preventDefault/)
  assert.doesNotMatch(detail, /iframe/)
  assert.doesNotMatch(detail, /createObjectURL/)
})

test('stored mapsUrlMobile with more vias than the mobile limit is rebuilt', async () => {
  const fresh = buildNavigationAsset([snow], { type: 'FeatureCollection', features: [] })
  const stale = {
    ...fresh,
    roads: [{
      ...fresh.roads[0],
      mapsUrlMobile: fresh.roads[0].mapsUrl,
      mobileSafe: true,
    }],
  }
  const handler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [snow],
      'roads/lines.geojson': { type: 'FeatureCollection', features: [] },
      'roads/navigation.json': stale,
    }),
    allowLocalDev: false,
  })
  const navRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/navigation', headers: { authorization: 'Bearer roads-token' } }),
    navRes,
  )
  assert.equal(navRes.statusCode, 200)
  assert.equal((navRes.json().roads[0].mapsUrlMobile.match(/%7C/g) || []).length, 2)
})

test('unmapped GPX matches a via only on one point, and mapped GPX must match the road line', async () => {
  const splitSnow = {
    ...snow,
    via: [{ name: 'Decoy', lat: 57.1, lon: -3.2 }],
  }
  const splitAsset = buildNavigationAsset([splitSnow], { type: 'FeatureCollection', features: [] })
  const splitStale = {
    ...splitAsset,
    roads: [{
      ...splitAsset.roads[0],
      gpx: '<?xml version="1.0"?><gpx><rte><rtept lat="57.1" lon="-9.9"></rtept><rtept lat="10.0" lon="-3.2"></rtept></rte></gpx>',
    }],
  }
  const splitHandler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [splitSnow],
      'roads/lines.geojson': { type: 'FeatureCollection', features: [] },
      'roads/navigation.json': splitStale,
    }),
    allowLocalDev: false,
  })
  const splitGpx = makeRes()
  await splitHandler(
    makeReq({ url: '/api/roads/gpx?id=a93-a939-snow-roads', headers: { authorization: 'Bearer roads-token' } }),
    splitGpx,
  )
  assert.equal(splitGpx.statusCode, 200)
  assert.match(splitGpx.text(), /lat="57.1" lon="-3.2"/)
  assert.doesNotMatch(splitGpx.text(), /lon="-9.9"/)

  const sustenAsset = buildNavigationAsset([susten], {
    type: 'FeatureCollection',
    features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
  })
  const mappedStale = {
    ...sustenAsset,
    roads: [{
      ...sustenAsset.roads[0],
      gpx: '<?xml version="1.0"?><gpx><trk><trkseg><trkpt lat="1" lon="1"></trkpt></trkseg></trk></gpx>',
    }],
  }
  const mappedHandler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [susten],
      'roads/lines.geojson': {
        type: 'FeatureCollection',
        features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
      },
      'roads/navigation.json': mappedStale,
    }),
    allowLocalDev: false,
  })
  const mappedGpx = makeRes()
  await mappedHandler(
    makeReq({ url: '/api/roads/gpx?id=susten-pass', headers: { authorization: 'Bearer roads-token' } }),
    mappedGpx,
  )
  assert.equal(mappedGpx.statusCode, 200)
  assert.match(mappedGpx.text(), /<trkpt lat="46.7053798" lon="8.2286304">/)
  assert.doesNotMatch(mappedGpx.text(), /lat="1" lon="1"/)
})

test('unmapped GPX is rebuilt when start or end is missing', async () => {
  const fresh = buildNavigationAsset([snow], { type: 'FeatureCollection', features: [] })
  const withoutStart = {
    ...fresh,
    roads: [{
      ...fresh.roads[0],
      gpx: fresh.roads[0].gpx.replace(/<rtept lat="56.5927172" lon="-3.3389425">[\s\S]*?<\/rtept>\n?/, ''),
    }],
  }
  const startHandler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [snow],
      'roads/lines.geojson': { type: 'FeatureCollection', features: [] },
      'roads/navigation.json': withoutStart,
    }),
    allowLocalDev: false,
  })
  const startGpx = makeRes()
  await startHandler(
    makeReq({ url: '/api/roads/gpx?id=a93-a939-snow-roads', headers: { authorization: 'Bearer roads-token' } }),
    startGpx,
  )
  assert.equal(startGpx.statusCode, 200)
  assert.match(startGpx.text(), /lat="56.5927172" lon="-3.3389425"/)

  const withoutEnd = {
    ...fresh,
    roads: [{
      ...fresh.roads[0],
      gpx: fresh.roads[0].gpx.replace(/<rtept lat="57.3295089" lon="-3.6104018">[\s\S]*?<\/rtept>\n?/, ''),
    }],
  }
  const endHandler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [snow],
      'roads/lines.geojson': { type: 'FeatureCollection', features: [] },
      'roads/navigation.json': withoutEnd,
    }),
    allowLocalDev: false,
  })
  const endGpx = makeRes()
  await endHandler(
    makeReq({ url: '/api/roads/gpx?id=a93-a939-snow-roads', headers: { authorization: 'Bearer roads-token' } }),
    endGpx,
  )
  assert.equal(endGpx.statusCode, 200)
  assert.match(endGpx.text(), /lat="57.3295089" lon="-3.6104018"/)
})

test('desktop mapsUrl with extra vias that are not on the core road is rebuilt', async () => {
  const fresh = buildNavigationAsset([susten], {
    type: 'FeatureCollection',
    features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
  })
  const extraUrl = new URL(fresh.roads[0].mapsUrl)
  extraUrl.searchParams.set('waypoints', '46.7291199,8.4465197|1,1')
  const stale = {
    ...fresh,
    roads: [{
      ...fresh.roads[0],
      mapsUrl: extraUrl.toString(),
    }],
  }
  const handler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [susten],
      'roads/lines.geojson': {
        type: 'FeatureCollection',
        features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
      },
      'roads/navigation.json': stale,
    }),
    allowLocalDev: false,
  })
  const navRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/navigation', headers: { authorization: 'Bearer roads-token' } }),
    navRes,
  )
  assert.equal(navRes.statusCode, 200)
  assert.match(navRes.json().roads[0].mapsUrl, /waypoints=46.7291199%2C8.4465197/)
  assert.doesNotMatch(navRes.json().roads[0].mapsUrl, /1%2C1/)
})

test('GPX click errors redirect back to the road page', async () => {
  const store = createMemoryPrivateStore({
    'roads/core.json': [susten, { id: 'no-points', name: 'No points', mapped: false, loop: false }],
    'roads/lines.geojson': {
      type: 'FeatureCollection',
      features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
    },
  })
  const handler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store,
    allowLocalDev: false,
  })

  const unauth = makeRes()
  await handler(makeReq({ url: '/api/roads/gpx?id=susten-pass' }), unauth)
  assert.equal(unauth.statusCode, 200)
  assert.match(unauth.getHeader('content-type'), /gpx/)
  assert.match(unauth.text(), /<trkpt /)

  const missing = makeRes()
  await handler(
    makeReq({ url: '/api/roads/gpx?id=no-points', headers: { authorization: 'Bearer roads-token' } }),
    missing,
  )
  assert.equal(missing.statusCode, 302)
  assert.equal(missing.getHeader('location'), '/?dataset=roads&road=no-points&gpxError=1')

  const failing = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: {
      driver: 'memory',
      async getJson() {
        throw new Error('storage down')
      },
    },
    allowLocalDev: false,
  })
  const broken = makeRes()
  await failing(
    makeReq({ url: '/api/roads/gpx?id=susten-pass', headers: { authorization: 'Bearer roads-token' } }),
    broken,
  )
  assert.equal(broken.statusCode, 302)
  assert.equal(broken.getHeader('location'), '/?dataset=roads&road=susten-pass&gpxError=1')

  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  assert.match(app, /gpxError/)
  assert.match(app, /gpxDownloadFailed/)
  assert.match(app, /Could not download the GPX file/)
})

test('corrupt navigation.json does not fail the roads dataset when core files are intact', async () => {
  const inner = createMemoryPrivateStore({
    'roads/core.json': [susten, snow],
    'roads/lines.geojson': {
      type: 'FeatureCollection',
      features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
    },
  })
  const store = {
    driver: 'memory',
    async getJson(key) {
      if (key === 'roads/navigation.json') throw new SyntaxError('Unexpected token in JSON')
      return inner.getJson(key)
    },
  }
  const handler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store,
    allowLocalDev: false,
  })

  const datasetRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/dataset', headers: { authorization: 'Bearer roads-token' } }),
    datasetRes,
  )
  assert.equal(datasetRes.statusCode, 200)
  assert.equal(datasetRes.json().missing, false)
  assert.equal(datasetRes.json().roads.length, 2)
  assert.equal(datasetRes.json().roads[0].id, 'susten-pass')

  const navRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/navigation', headers: { authorization: 'Bearer roads-token' } }),
    navRes,
  )
  assert.equal(navRes.statusCode, 200)
  assert.equal(navRes.json().missing, false)
  assert.match(navRes.json().roads[0].mapsUrl, /origin=46.7053798%2C8.2286304/)

  const gpxRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/gpx?id=susten-pass', headers: { authorization: 'Bearer roads-token' } }),
    gpxRes,
  )
  assert.equal(gpxRes.statusCode, 200)
  assert.match(gpxRes.text(), /<trkpt lat="46.7053798" lon="8.2286304">/)
})

test('a missing GPX or persistent 502 still lands on the road page with the GPX error flag', async () => {
  const missingGpx = makeRes()
  const handler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [susten],
      'roads/lines.geojson': {
        type: 'FeatureCollection',
        features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
      },
    }),
    allowLocalDev: false,
  })
  await handler(makeReq({ url: '/api/roads/gpx?id=missing-road' }), missingGpx)
  assert.equal(missingGpx.statusCode, 302)
  assert.equal(missingGpx.getHeader('location'), '/?dataset=roads&road=missing-road&gpxError=1')

  const publicGpx = makeRes()
  await handler(makeReq({ url: '/api/roads/gpx?id=susten-pass' }), publicGpx)
  assert.equal(publicGpx.statusCode, 200)
  assert.match(publicGpx.text(), /<trkpt /)

  const datasetPublic = makeRes()
  await handler(makeReq({ url: '/api/roads/dataset' }), datasetPublic)
  assert.equal(datasetPublic.statusCode, 200)
  assert.equal(datasetPublic.json().roads[0].score, null)

  const failing = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: {
      driver: 'memory',
      async getJson() {
        throw new Error('storage down')
      },
    },
    allowLocalDev: false,
  })
  const brokenGpx = makeRes()
  await failing(
    makeReq({ url: '/api/roads/gpx?id=susten-pass', headers: { authorization: 'Bearer roads-token' } }),
    brokenGpx,
  )
  assert.equal(brokenGpx.statusCode, 302)
  assert.equal(brokenGpx.getHeader('location'), '/?dataset=roads&road=susten-pass&gpxError=1')

  const recovered = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [susten],
      'roads/lines.geojson': {
        type: 'FeatureCollection',
        features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
      },
    }),
    allowLocalDev: false,
  })
  const datasetAfter502 = makeRes()
  await recovered(
    makeReq({ url: '/api/roads/dataset', headers: { authorization: 'Bearer roads-token' } }),
    datasetAfter502,
  )
  assert.equal(datasetAfter502.statusCode, 200)
  assert.equal(datasetAfter502.json().roads[0].id, 'susten-pass')

  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const detail = await readFile(new URL('../src/panels/RoadDetail.tsx', import.meta.url), 'utf8')
  assert.match(app, /gpxError/)
  assert.match(app, /Could not download the GPX file/)
  assert.match(detail, /gpxDownloadFailed \? 'Could not download the GPX file.'/)
})

test('stored Maps URLs rebuild when origin or destination does not match core start and end', async () => {
  const fresh = buildNavigationAsset([susten], {
    type: 'FeatureCollection',
    features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
  })
  const wrongEnds = new URL(fresh.roads[0].mapsUrl)
  wrongEnds.searchParams.set('origin', '1,1')
  wrongEnds.searchParams.set('destination', '2,2')
  const stale = {
    ...fresh,
    roads: [{
      ...fresh.roads[0],
      mapsUrl: wrongEnds.toString(),
      mapsUrlMobile: wrongEnds.toString(),
    }],
  }
  const handler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [susten],
      'roads/lines.geojson': {
        type: 'FeatureCollection',
        features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
      },
      'roads/navigation.json': stale,
    }),
    allowLocalDev: false,
  })
  const navRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/navigation', headers: { authorization: 'Bearer roads-token' } }),
    navRes,
  )
  assert.equal(navRes.statusCode, 200)
  assert.match(navRes.json().roads[0].mapsUrl, /origin=46.7053798%2C8.2286304/)
  assert.match(navRes.json().roads[0].mapsUrl, /destination=46.7068488%2C8.5995804/)
  assert.doesNotMatch(navRes.json().roads[0].mapsUrl, /origin=1%2C1/)
  assert.doesNotMatch(navRes.json().roads[0].mapsUrl, /destination=2%2C2/)

  const noVia = {
    ...susten,
    via: [],
  }
  const noViaFresh = buildNavigationAsset([noVia], {
    type: 'FeatureCollection',
    features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
  })
  const noViaWrong = new URL(noViaFresh.roads[0].mapsUrl)
  noViaWrong.searchParams.set('origin', '1,1')
  noViaWrong.searchParams.set('destination', '2,2')
  const noViaHandler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [noVia],
      'roads/lines.geojson': {
        type: 'FeatureCollection',
        features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
      },
      'roads/navigation.json': {
        ...noViaFresh,
        roads: [{
          ...noViaFresh.roads[0],
          mapsUrl: noViaWrong.toString(),
          mapsUrlMobile: noViaWrong.toString(),
        }],
      },
    }),
    allowLocalDev: false,
  })
  const noViaNav = makeRes()
  await noViaHandler(
    makeReq({ url: '/api/roads/navigation', headers: { authorization: 'Bearer roads-token' } }),
    noViaNav,
  )
  assert.equal(noViaNav.statusCode, 200)
  assert.match(noViaNav.json().roads[0].mapsUrl, /origin=46.7053798%2C8.2286304/)
  assert.doesNotMatch(noViaNav.json().roads[0].mapsUrl, /origin=1%2C1/)
})

test('stored mapsUrlMobile with extra vias is rebuilt even when the waypoint count stays at most 3', async () => {
  const fresh = buildNavigationAsset([susten], {
    type: 'FeatureCollection',
    features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
  })
  const extraMobile = new URL(fresh.roads[0].mapsUrlMobile)
  extraMobile.searchParams.set('waypoints', '46.7291199,8.4465197|1,1')
  const stale = {
    ...fresh,
    roads: [{
      ...fresh.roads[0],
      mapsUrlMobile: extraMobile.toString(),
    }],
  }
  const handler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [susten],
      'roads/lines.geojson': {
        type: 'FeatureCollection',
        features: [{ properties: { id: 'susten-pass' }, geometry: sustenLine }],
      },
      'roads/navigation.json': stale,
    }),
    allowLocalDev: false,
  })
  const navRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/navigation', headers: { authorization: 'Bearer roads-token' } }),
    navRes,
  )
  assert.equal(navRes.statusCode, 200)
  assert.match(navRes.json().roads[0].mapsUrlMobile, /waypoints=46.7291199%2C8.4465197/)
  assert.doesNotMatch(navRes.json().roads[0].mapsUrlMobile, /1%2C1/)
  assert.equal((navRes.json().roads[0].mapsUrlMobile.match(/%7C/g) || []).length, 0)
})

test('unmapped stored GPX with extra route points is rebuilt', async () => {
  const fresh = buildNavigationAsset([snow], { type: 'FeatureCollection', features: [] })
  const extraGpx = fresh.roads[0].gpx.replace(
    '</rte>',
    '    <rtept lat="1" lon="1"></rtept>\n  </rte>',
  )
  const handler = createRoadsHandler({
    env: { PRIVATE_API_TOKEN: 'roads-token' },
    store: createMemoryPrivateStore({
      'roads/core.json': [snow],
      'roads/lines.geojson': { type: 'FeatureCollection', features: [] },
      'roads/navigation.json': {
        ...fresh,
        roads: [{ ...fresh.roads[0], gpx: extraGpx }],
      },
    }),
    allowLocalDev: false,
  })
  const gpxRes = makeRes()
  await handler(
    makeReq({ url: '/api/roads/gpx?id=a93-a939-snow-roads', headers: { authorization: 'Bearer roads-token' } }),
    gpxRes,
  )
  assert.equal(gpxRes.statusCode, 200)
  assert.match(gpxRes.text(), /lat="56.8128883" lon="-3.4606752"/)
  assert.doesNotMatch(gpxRes.text(), /lat="1" lon="1"/)
})
