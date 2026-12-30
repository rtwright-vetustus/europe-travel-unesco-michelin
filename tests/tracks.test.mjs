import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { tracksInArea } from '../src/data/area.ts'
import {
  activeDataset,
  DEFAULT_FILTERS,
  filtersFromSearch,
  searchFromFilters,
  tracksVisible,
} from '../src/data/filters.ts'
import { classifyCoordinate } from '../src/data/geography.ts'
import { trackPlaceKey } from '../src/data/placeKeys.ts'
import { applyTrackFilters, tracksForView } from '../src/data/trackFilters.ts'
import { mapClickPriority } from '../src/map/clickPriority.ts'
import { selectedLabelCollection } from '../src/map/overlays.ts'

const tracks = JSON.parse(await readFile(new URL('../public/data/tracks.core.json', import.meta.url), 'utf8'))
const geojson = JSON.parse(await readFile(new URL('../public/data/tracks.geojson', import.meta.url), 'utf8'))
const report = JSON.parse(await readFile(new URL('../public/data/tracks-report.json', import.meta.url), 'utf8'))
const tripsHandler = await readFile(new URL('../server/trips-handler.mjs', import.meta.url), 'utf8')

test('public tracks dataset has 58 unique circuits and the planned region counts', () => {
  assert.equal(tracks.length, 58)
  assert.equal(new Set(tracks.map((track) => track.id)).size, 58)
  assert.equal(tracks.filter((track) => track.region === 'europe').length, 27)
  assert.equal(tracks.filter((track) => track.region === 'north-america').length, 14)
  assert.equal(tracks.filter((track) => track.region === 'asia-middle-east').length, 6)
  assert.equal(tracks.filter((track) => track.region === 'oceania').length, 9)
  assert.equal(tracks.filter((track) => track.region === 'africa').length, 2)
  assert.equal(report.trackCount, 58)
  assert.equal(geojson.features.length, tracks.filter((track) => track.mapped).length)
  assert.equal(tracks.some((track) => /porsche trails/i.test(track.note)), false)
})

test('mapped tracks have finite coordinates and Europe / North America agree with classifyCoordinate', () => {
  for (const track of tracks) {
    if (!track.mapped) {
      assert.equal(track.lat, null)
      assert.equal(track.lon, null)
      continue
    }
    assert.equal(Number.isFinite(track.lat), true)
    assert.equal(Number.isFinite(track.lon), true)
    const classified = classifyCoordinate({ lat: track.lat, lon: track.lon })
    if (track.region === 'europe' || track.region === 'north-america') {
      assert.equal(classified, track.region, `${track.id} classified as ${classified}`)
    } else {
      assert.equal(classified, 'other', `${track.id} classified as ${classified}`)
    }
  }

  const byId = Object.fromEntries(tracks.map((track) => [track.id, track]))
  assert.equal(classifyCoordinate(byId.silverstone), 'europe')
  assert.equal(classifyCoordinate(byId['mondello-park']), 'europe')
  assert.equal(classifyCoordinate(byId['laguna-seca']), 'north-america')
  assert.equal(classifyCoordinate(byId.suzuka), 'other')
  assert.equal(classifyCoordinate(byId['yas-marina']), 'other')
  assert.equal(classifyCoordinate(byId['dubai-autodrome']), 'other')
  assert.equal(classifyCoordinate(byId['phillip-island']), 'other')
  assert.equal(classifyCoordinate(byId.kyalami), 'other')
})

test('view filters show 27 / 14 / 58 circuits and keep Tracks available in North America', () => {
  assert.equal(tracksForView(tracks, 'europe').length, 27)
  assert.equal(tracksForView(tracks, 'north-america').length, 14)
  assert.equal(tracksForView(tracks, 'all').length, 58)

  const naTracks = filtersFromSearch('?view=north-america&dataset=tracks&track=laguna-seca')
  assert.equal(naTracks.dataset, 'tracks')
  assert.equal(naTracks.track, 'laguna-seca')
  assert.equal(activeDataset(naTracks), 'tracks')
  assert.equal(naTracks.trackLayer, true)
  assert.equal(tracksVisible(naTracks), true)

  const defaults = filtersFromSearch('')
  assert.equal(defaults.dataset, 'sites')
  assert.equal(defaults.trackLayer, false)
  assert.equal(tracksVisible(defaults), false)
  assert.equal(searchFromFilters(defaults), '')

  const filtered = applyTrackFilters(tracks, { ...DEFAULT_FILTERS, trackQ: 'suzuka' }, 'all')
  assert.deepEqual(filtered.map((track) => track.id), ['suzuka'])
})

test('URL state round-trips track filters and nearby search uses mapped points', () => {
  const parsed = filtersFromSearch(
    '?dataset=tracks&track=silverstone&trackQ=silver&trackCountry=United%20Kingdom&trackRegion=europe&trackLayer=1',
  )
  assert.equal(parsed.dataset, 'tracks')
  assert.equal(parsed.track, 'silverstone')
  assert.equal(parsed.trackQ, 'silver')
  assert.equal(parsed.trackCountry, 'United Kingdom')
  assert.equal(parsed.trackRegion, 'europe')
  assert.deepEqual(filtersFromSearch(searchFromFilters(parsed)), parsed)

  const silverstone = tracks.find((track) => track.id === 'silverstone')
  const nearby = tracksInArea(tracks, { lat: silverstone.lat, lon: silverstone.lon, km: 25, name: 'Silverstone' })
  assert.equal(nearby.some((track) => track.id === 'silverstone'), true)
  assert.equal(nearby.every((track) => track.mapped), true)
})

test('track trip keys and server kinds stay Track, and tracks win map clicks in the tracks dataset', () => {
  assert.equal(trackPlaceKey('silverstone'), 'track:silverstone')
  assert.match(tripsHandler, /VALID_KINDS = new Set\(\[[^\]]*'Track'/)
  assert.deepEqual(mapClickPriority('tracks'), ['tracks', 'sites', 'archaeology', 'parks', 'roads', 'gravel', 'garages'])
})

test('selected circuit labels appear on the destination label layer', () => {
  const silverstone = tracks.find((track) => track.id === 'silverstone')
  const labels = selectedLabelCollection([], '', null, [], '', [], '', [], '', [], '', [], '', tracks, 'silverstone')
  assert.equal(labels.features.length, 1)
  assert.equal(labels.features[0].properties.label, 'Silverstone')
  assert.equal(labels.features[0].properties.kind, 'track')
  assert.deepEqual(labels.features[0].geometry.coordinates, [silverstone.lon, silverstone.lat])
  assert.equal(selectedLabelCollection([], '', null, [], '', [], '', [], '', [], '', [], '', tracks, '').features.length, 0)
})

test('a country suggestion in the tracks dataset sets the track country filter', async () => {
  const { countrySuggestionPatch } = await import('../src/data/filters.ts')
  assert.deepEqual(countrySuggestionPatch('tracks', 'Italy'), { trackCountry: 'Italy', trackQ: '' })
})
