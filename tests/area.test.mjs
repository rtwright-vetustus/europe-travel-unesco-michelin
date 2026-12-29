import assert from 'node:assert/strict'
import test from 'node:test'
import {
  anchorComponent,
  circle,
  countLocations,
  distance,
  guideListings,
  guideSites,
  nearestLocation,
  parksInArea,
  radii,
  sitesInArea,
  sphericalCentroid,
} from '../src/data/area.ts'
import { localListings } from '../src/data/areaGuide.ts'

const base = { lat: 0, lon: 0, name: 'Base', km: 10 }
const near = { lat: 0.01, lon: 0 }
const far = { lat: 2, lon: 0 }

test('the displayed ring matches the search distance, including at high latitudes', () => {
  for (const km of radii) {
    for (const lat of [0, 50, 74]) {
      const area = { ...base, lat, km }
      const ring = circle(area)
      assert.deepEqual(ring.at(-1), ring[0])
      for (const [lon, y] of ring) assert.ok(Math.abs(distance(area, { lon, lat: y }) - km) < 1e-6)
    }
  }
  assert.ok(Math.abs(distance(base, { lat: 1, lon: 0 }) - 111.195) < 0.001)
})

test('a site counts once by nearest component, not centroid, and source records remain intact', () => {
  const serial = { id: '1', representative: far, components: [far, { lat: 0.02, lon: 0 }, near] }
  const sites = [serial, { id: '2', representative: base, components: [far] }, { id: '3', components: [base] }]
  const result = sitesInArea(sites, base)
  assert.deepEqual(result.map((x) => x.id), ['3', '1'])
  assert.equal(result[1].representative, near)
  assert.equal(result[1].components.length, 2)
  assert.equal(serial.components.length, 3)
  assert.deepEqual(guideSites(sites, base), [])
})

test('park marker inclusion is inclusive at the edge, excluding missing and distant markers', () => {
  const area = { ...base, km: distance(base, near) }
  const parks = [near, far, null].map((representative) => ({ representative }))
  assert.deepEqual(parksInArea(parks, area).map((item) => item.representative), [near])
})

test('city suggestions are distinct from exact listings; distance is relative to this base', () => {
  const restaurant = { id: '1', name: 'Restaurant', ...near, distanceKm: 500 }
  const guide = { restaurants: [restaurant, { ...restaurant, id: '2', ...far }], hotels: [{ name: 'Hotel', city: 'City' }] }
  const results = guideListings([guide, guide], base)
  assert.equal(results.length, 2)
  assert.equal(results[0].distance, distance(base, near))
  assert.equal(results[1].distance, undefined)
})

test('local listings use node or way centre coordinates, with a strict 2 km limit', () => {
  const hotel = { type: 'way', id: 1, tags: { tourism: 'hotel', name: 'Hotel' }, center: near }
  const restaurant = { type: 'node', id: 2, tags: { amenity: 'restaurant', name: 'Dining' }, ...base }
  const rows = localListings([hotel, restaurant, { ...hotel, id: 3, center: far }, hotel], base)
  assert.deepEqual(rows.map((row) => row.kind), ['Restaurant', 'Hotel'])
})

test('nearestLocation and anchorComponent always choose a real component, never an ocean centroid', () => {
  const bethlehem = { name: 'Bethlehem', lat: 40.619, lon: -75.381 }
  const gracehill = { name: 'Gracehill', lat: 54.854, lon: -6.327 }
  const christiansfeld = { name: 'Christiansfeld', lat: 55.356, lon: 9.481 }
  const herrnhut = { name: 'Herrnhut', lat: 51.016, lon: 14.744 }
  const points = [bethlehem, gracehill, christiansfeld, herrnhut]

  const center = sphericalCentroid(points)
  assert.ok(center)
  const nearest = nearestLocation(center, points)
  assert.equal(nearest?.name, 'Gracehill')

  const anchor = anchorComponent(points)
  assert.equal(anchor, gracehill)
  assert.equal(distance(anchor, gracehill), 0)
  assert.equal(anchorComponent([]), null)
  assert.equal(nearestLocation(base, []), null)

  assert.equal(countLocations([{ components: points }, { components: [near] }]), 5)
})
