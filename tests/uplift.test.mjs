import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createMemoryPrivateStore } from '../server/private-storage.mjs'
import { createAuthHandler } from '../server/auth-handler.mjs'
import { createMichelinHandler } from '../server/michelin-handler.mjs'
import { computeStateConflicts, createTripsHandler, sanitizeTravelState } from '../server/trips-handler.mjs'
import { guideListings } from '../src/data/area.ts'
import { sortByDistance, siteDistanceKm } from '../src/data/distanceSort.ts'
import { componentsForView } from '../src/data/geography.ts'
import { originalComponentIndex, componentPlaceKey, siteFamilyMarked } from '../src/data/placeKeys.ts'
import {
  MISSING_LOCAL_TRIP_NOTICE,
  requestedTripIsMissing,
  restoreTravelFromLocation,
  searchFromTravelUrl,
  SIGNED_OUT_SHARE_NOTICE,
} from '../src/data/travelUrl.ts'
import { typedSearch } from '../src/data/typedSearch.ts'
import {
  addStopToTrip,
  addTripDay,
  createEmptyPersonalState,
  createTrip,
  markPlaceVisited,
  mergePersonalStates,
  moveStopToDay,
  normalizePersonalState,
  reorderStopInDay,
  savePlace,
} from '../src/data/trips.ts'
import { DEFAULT_FILTERS, sitesForView, uniqueCountries } from '../src/data/filters.ts'

function loadSites() {
  const raw = JSON.parse(readFileSync(new URL('../public/data/sites.core.json', import.meta.url), 'utf8'))
  return Array.isArray(raw) ? raw : raw.sites
}

function makeReq({ method = 'GET', url = '/', headers = {}, body } = {}) {
  return { method, url, headers, body, socket: { remoteAddress: '203.0.113.10' } }
}

function makeRes() {
  const headers = new Map()
  let payload = ''
  return {
    statusCode: 200,
    setHeader(name, value) {
      headers.set(name.toLowerCase(), String(value))
    },
    getHeader(name) {
      return headers.get(name.toLowerCase())
    },
    end(chunk = '') {
      payload += String(chunk)
    },
    json() {
      return JSON.parse(payload || 'null')
    },
  }
}

function cookiePair(setCookie) {
  return String(setCookie || '').split(';')[0]
}

test('schema v1 personal state migrates to schema v2 with one untitled day', () => {
  const migrated = normalizePersonalState({
    schemaVersion: 1,
    revision: 2,
    updatedAt: '2026-01-01T00:00:00.000Z',
    activeTripId: 'trip_1',
    trips: [
      {
        id: 'trip_1',
        name: 'Legacy',
        notes: '',
        stops: [{ id: 'stop_1', key: 'site:3', name: 'Aachen Cathedral', kind: 'UNESCO', url: '', locationPrecision: 'city-only', notes: '', revision: 1, addedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }],
        revision: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    savedPlaces: [],
    visitedPlaces: {},
  })
  assert.equal(migrated.schemaVersion, 2)
  assert.equal(migrated.trips[0].days.length, 1)
  assert.deepEqual(migrated.trips[0].days[0].stopIds, ['stop_1'])
})

test('sanitizer round-trip keeps schema v2 days', () => {
  let state = createTrip(createEmptyPersonalState(), 'Days').state
  state = addStopToTrip(state, state.trips[0].id, { key: 'site:3', name: 'Aachen Cathedral', kind: 'UNESCO' })
  const sanitized = sanitizeTravelState(state, { revision: 1 })
  assert.equal(sanitized.schemaVersion, 2)
  assert.equal(sanitized.trips[0].days.length, 1)
  assert.equal(sanitized.trips[0].days[0].stopIds.length, 1)
})

test('save and visit work from a place key', () => {
  let state = createEmptyPersonalState()
  state = savePlace(state, { key: 'site:3', name: 'Aachen Cathedral', kind: 'UNESCO' })
  state = markPlaceVisited(state, { placeKey: 'site:3', name: 'Aachen Cathedral', kind: 'UNESCO', visitedDate: '2026-12-29' })
  assert.equal(state.savedPlaces[0].key, 'site:3')
  assert.equal(state.visitedPlaces['site:3'].visitedDate, '2026-12-29')
})

test('guest-to-account merge keeps saved places from both sides', () => {
  const guest = savePlace(createEmptyPersonalState(), { key: 'site:3', name: 'Aachen Cathedral', kind: 'UNESCO' })
  const account = savePlace(createEmptyPersonalState(), { key: 'park:osm-rel-1', name: 'Park', kind: 'Park' })
  const merged = mergePersonalStates(guest, account)
  assert.equal(merged.savedPlaces.some((place) => place.key === 'site:3'), true)
  assert.equal(merged.savedPlaces.some((place) => place.key === 'park:osm-rel-1'), true)
})

test('collection ids all exist in sites.core.json', () => {
  const sites = loadSites()
  const ids = new Set(sites.map((site) => String(site.id)))
  const collections = JSON.parse(readFileSync(new URL('../public/data/collections.json', import.meta.url), 'utf8'))
  for (const collection of collections.collections) {
    for (const id of collection.siteIds) {
      assert.equal(ids.has(String(id)), true, `${collection.id} missing ${id}`)
    }
  }
})

test('distance sort uses a fixed origin', () => {
  const sites = loadSites().filter((site) => site.id === '3' || site.id === '91' || site.id === '933')
  const origin = { lat: 50.7747, lon: 6.0836 }
  const sorted = sortByDistance(sites, (site) => siteDistanceKm(site, origin))
  assert.equal(sorted[0].id, '3')
})

test('typed search returns UNESCO, park, archaeology, and country rows', () => {
  const sites = loadSites()
  const hits = typedSearch('Aachen', sites, [{ id: 'osm-rel-1', name: 'Aachen Park', nameEnglish: 'Aachen Park', countries: ['Germany'] }], [
    { id: 'Q1', name: 'Aachen thermal baths', country: 'Germany', lat: 50.77, lon: 6.08 },
  ])
  assert.equal(hits.some((hit) => hit.type === 'UNESCO site' && hit.id === '3'), true)
  assert.equal(hits.some((hit) => hit.type === 'park'), true)
  assert.equal(hits.some((hit) => hit.type === 'archaeology'), true)
})

test('URL round-trip keeps area, planner, and owner trip state', () => {
  const search = searchFromTravelUrl({
    filters: { ...DEFAULT_FILTERS, site: '3' },
    planning: true,
    area: { lat: 50.77, lon: 6.08, km: 25, name: 'Aachen' },
    tripId: 'trip_owner',
    shareToken: '',
    style: 'terrain',
  })
  const restored = restoreTravelFromLocation(search)
  assert.equal(restored.filters.site, '3')
  assert.equal(restored.planning, true)
  assert.equal(restored.area?.name, 'Aachen')
  assert.equal(restored.area?.km, 25)
  assert.equal(restored.tripId, 'trip_owner')
  assert.equal(restored.style, 'terrain')
  assert.match(search, /style=terrain/)
  assert.equal(
    restoreTravelFromLocation('?planning=1&areaLat=40.97&areaLon=-5.66&areaKm=2&style=terrain').style,
    'terrain',
  )
})

test('signed-out share stays in this browser and a missing trip id is explained', () => {
  assert.match(SIGNED_OUT_SHARE_NOTICE, /stays in this browser/)
  assert.match(SIGNED_OUT_SHARE_NOTICE, /Sign in to create a share link/)
  assert.match(MISSING_LOCAL_TRIP_NOTICE, /not in this browser/)
  assert.equal(requestedTripIsMissing('trip_local', [], false), true)
  assert.equal(requestedTripIsMissing('trip_local', [{ id: 'trip_local' }], false), false)
  assert.equal(requestedTripIsMissing('trip_local', [], true), false)
  assert.equal(requestedTripIsMissing('', [], false), false)

  const planner = readFileSync(new URL('../src/panels/TripPlanner.tsx', import.meta.url), 'utf8')
  assert.equal(planner.includes('Copy atlas link'), false)
  assert.equal(planner.includes('window.location.href'), false)
  assert.match(planner, /SIGNED_OUT_SHARE_NOTICE/)
  assert.match(planner, /MISSING_LOCAL_TRIP_NOTICE/)
  assert.match(planner, /Create share link/)
  assert.match(planner, /Revoke share link/)
})

test('typed search component ids use the unprojected index', () => {
  const sites = loadSites()
  const hits = typedSearch('Bethlehem', sites, [], [])
  const hit = hits.find((item) => item.type === 'component' && /Bethlehem/i.test(item.label))
  assert.equal(hit?.id, '1468:c1')
})

test('component key uses the unprojected index after a view-projected map tap', () => {
  const site = loadSites().find((item) => String(item.id) === '1468')
  assert.ok(site)
  const projected = componentsForView(site.components, 'europe')
  const gracehill = site.components.findIndex((component) => /Gracehill/i.test(component.name || ''))
  const bethlehem = site.components.findIndex((component) => /Bethlehem/i.test(component.name || ''))
  assert.equal(bethlehem, 1)
  assert.ok(gracehill >= 0)
  const projectedIndex = projected.findIndex(
    (component) => component.lat === site.components[gracehill].lat && component.lon === site.components[gracehill].lon,
  )
  assert.ok(projectedIndex >= 0)
  assert.notEqual(projectedIndex, gracehill)
  const original = originalComponentIndex(site.components, projected[projectedIndex])
  assert.equal(original, gracehill)
  assert.equal(componentPlaceKey(site.id, original), `site:1468:c${gracehill}`)
  assert.notEqual(componentPlaceKey(site.id, projectedIndex), componentPlaceKey(site.id, gracehill))
})

test('place action labels and list badges stay in source', () => {
  const actions = readFileSync(new URL('../src/panels/PlaceActions.tsx', import.meta.url), 'utf8')
  const list = readFileSync(new URL('../src/panels/SiteList.tsx', import.meta.url), 'utf8')
  assert.match(actions, /Save/)
  assert.match(actions, /Add to trip/)
  assert.match(actions, /Mark visited/)
  assert.match(actions, /Google Maps/)
  assert.match(actions, /Apple Maps/)
  assert.match(actions, /OpenStreetMap/)
  assert.match(actions, /place-status-saved/)
  assert.match(actions, /Saved/)
  assert.match(actions, /Visited/)
  assert.match(list, /PlaceStatusLabel/)
  const audio = readFileSync(new URL('../src/panels/PlaceAudio.tsx', import.meta.url), 'utf8')
  assert.match(audio, /speechSynthesis\.pause/)
  assert.match(audio, /speechSynthesis\.resume/)
})

test('share token is no-store, noindex, and cannot read another user parks', async () => {
  const store = createMemoryPrivateStore()
  const env = {
    PRIVATE_SESSION_SECRET: 'share-secret-123',
    INVITE_CODES: 'INV-A, INV-B',
  }
  const authHandler = createAuthHandler({ env, store })
  const tripsHandler = createTripsHandler({ env, store })

  const regA = makeRes()
  await authHandler(
    makeReq({ method: 'POST', url: '/api/auth/register', body: { email: 'alice-share@example.com', password: 'password-alice', inviteCode: 'INV-A' } }),
    regA,
  )
  const cookieA = cookiePair(regA.getHeader('set-cookie'))
  let state = createTrip(createEmptyPersonalState(), 'Share me').state
  state = addStopToTrip(state, state.trips[0].id, {
    key: 'guide:restaurant:356408',
    name: 'Bistro',
    kind: 'Restaurant',
    url: 'https://guide.michelin.com/example',
    city: 'Aachen',
  })
  const save = makeRes()
  await tripsHandler(
    makeReq({ method: 'PUT', url: '/api/trips/state', headers: { cookie: cookieA }, body: { baseRevision: 0, state } }),
    save,
  )
  assert.equal(save.statusCode, 200)

  const share = makeRes()
  await tripsHandler(
    makeReq({
      method: 'POST',
      url: '/api/trips/share',
      headers: { cookie: cookieA },
      body: { tripId: state.trips[0].id },
    }),
    share,
  )
  assert.equal(share.statusCode, 200)
  const token = share.json().token
  assert.ok(token)

  const shared = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: `/api/trips/shared?token=${token}` }), shared)
  assert.equal(shared.statusCode, 200)
  assert.equal(shared.getHeader('cache-control'), 'private, no-store, max-age=0')
  assert.equal(shared.getHeader('x-robots-tag'), 'noindex, nofollow')
  assert.equal(shared.json().trip.stops[0].name, 'Bistro')
  assert.equal('distinction' in shared.json().trip.stops[0], false)

  const guestShare = makeRes()
  await tripsHandler(makeReq({ method: 'POST', url: '/api/trips/share', body: { tripId: state.trips[0].id } }), guestShare)
  assert.equal(guestShare.statusCode, 401)
})

test('share snapshots omit notes, scores, and rankings, and revoke or trip delete makes the link unavailable', async () => {
  const store = createMemoryPrivateStore()
  const env = {
    PRIVATE_SESSION_SECRET: 'revoke-secret-123',
    INVITE_CODES: 'INV-A, INV-B',
  }
  const authHandler = createAuthHandler({ env, store })
  const tripsHandler = createTripsHandler({ env, store })

  const regA = makeRes()
  await authHandler(
    makeReq({ method: 'POST', url: '/api/auth/register', body: { email: 'alice-revoke@example.com', password: 'password-alice', inviteCode: 'INV-A' } }),
    regA,
  )
  const cookieA = cookiePair(regA.getHeader('set-cookie'))
  const userId = regA.json().user.id

  let state = createTrip(createEmptyPersonalState(), 'Revoke me', 'Private trip notes').state
  state = addStopToTrip(state, state.trips[0].id, {
    key: 'site:3',
    name: 'Aachen Cathedral',
    kind: 'UNESCO',
    url: 'https://whc.unesco.org/en/list/3',
    city: 'Aachen',
    notes: 'Private stop notes',
  })
  state.trips[0].score = 9.4
  state.trips[0].rank = 1
  state.trips[0].ranking = 'personal'
  const save = makeRes()
  await tripsHandler(
    makeReq({ method: 'PUT', url: '/api/trips/state', headers: { cookie: cookieA }, body: { baseRevision: 0, state } }),
    save,
  )
  assert.equal(save.statusCode, 200)
  const tripId = save.json().state.trips[0].id

  const share = makeRes()
  await tripsHandler(
    makeReq({
      method: 'POST',
      url: '/api/trips/share',
      headers: { cookie: cookieA },
      body: { tripId },
    }),
    share,
  )
  assert.equal(share.statusCode, 200)
  const token = share.json().token
  const storedSnapshot = await store.getJson(`shares/${token}.json`)
  assert.equal(storedSnapshot.trip.notes, '')
  assert.equal(storedSnapshot.trip.stops[0].notes, '')
  assert.equal('score' in storedSnapshot.trip, false)
  assert.equal('rank' in storedSnapshot.trip, false)
  assert.equal('ranking' in storedSnapshot.trip, false)
  assert.equal('members' in storedSnapshot.trip, false)
  const index = await store.getJson(`users/${userId}/share-index.json`)
  assert.deepEqual(index.trips[tripId], [token])

  const shared = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: `/api/trips/shared?token=${token}` }), shared)
  assert.equal(shared.statusCode, 200)
  assert.equal(shared.json().trip.notes, '')
  assert.equal(shared.json().trip.stops[0].notes, '')
  assert.equal(shared.json().trip.name, 'Revoke me')

  const status = makeRes()
  await tripsHandler(
    makeReq({ method: 'GET', url: `/api/trips/share?tripId=${encodeURIComponent(tripId)}`, headers: { cookie: cookieA } }),
    status,
  )
  assert.equal(status.statusCode, 200)
  assert.equal(status.json().shared, true)

  const guestRevoke = makeRes()
  await tripsHandler(makeReq({ method: 'POST', url: '/api/trips/share/revoke', body: { tripId } }), guestRevoke)
  assert.equal(guestRevoke.statusCode, 401)

  const revoke = makeRes()
  await tripsHandler(
    makeReq({
      method: 'POST',
      url: '/api/trips/share/revoke',
      headers: { cookie: cookieA },
      body: { tripId },
    }),
    revoke,
  )
  assert.equal(revoke.statusCode, 200)
  assert.equal(revoke.json().ok, true)

  const revoked = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: `/api/trips/shared?token=${token}` }), revoked)
  assert.equal(revoked.statusCode, 404)
  assert.equal(revoked.json().error, 'This share link is unavailable.')
  assert.equal(await store.getJson(`shares/${token}.json`), null)

  const shareAgain = makeRes()
  await tripsHandler(
    makeReq({
      method: 'POST',
      url: '/api/trips/share',
      headers: { cookie: cookieA },
      body: { tripId },
    }),
    shareAgain,
  )
  assert.equal(shareAgain.statusCode, 200)
  const secondToken = shareAgain.json().token
  const liveAgain = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: `/api/trips/shared?token=${secondToken}` }), liveAgain)
  assert.equal(liveAgain.statusCode, 200)

  const current = save.json().state
  const deleted = makeRes()
  await tripsHandler(
    makeReq({
      method: 'PUT',
      url: '/api/trips/state',
      headers: { cookie: cookieA },
      body: {
        baseRevision: current.revision,
        state: { ...current, trips: [], activeTripId: '' },
      },
    }),
    deleted,
  )
  assert.equal(deleted.statusCode, 200)
  const afterDelete = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: `/api/trips/shared?token=${secondToken}` }), afterDelete)
  assert.equal(afterDelete.statusCode, 404)
  assert.equal(afterDelete.json().error, 'This share link is unavailable.')
  assert.equal(await store.getJson(`shares/${secondToken}.json`), null)
})

test('revoke and trip delete remove unindexed share snapshots for the owner only', async () => {
  const store = createMemoryPrivateStore()
  const env = {
    PRIVATE_SESSION_SECRET: 'unindexed-secret-123',
    INVITE_CODES: 'INV-A, INV-B',
  }
  const authHandler = createAuthHandler({ env, store })
  const tripsHandler = createTripsHandler({ env, store })

  const regA = makeRes()
  await authHandler(
    makeReq({ method: 'POST', url: '/api/auth/register', body: { email: 'alice-unindexed@example.com', password: 'password-alice', inviteCode: 'INV-A' } }),
    regA,
  )
  const cookieA = cookiePair(regA.getHeader('set-cookie'))
  const userA = regA.json().user.id

  const regB = makeRes()
  await authHandler(
    makeReq({ method: 'POST', url: '/api/auth/register', body: { email: 'bob-unindexed@example.com', password: 'password-bob', inviteCode: 'INV-B' } }),
    regB,
  )
  const cookieB = cookiePair(regB.getHeader('set-cookie'))
  const userB = regB.json().user.id

  let stateA = createTrip(createEmptyPersonalState(), 'Unindexed A').state
  const saveA = makeRes()
  await tripsHandler(
    makeReq({ method: 'PUT', url: '/api/trips/state', headers: { cookie: cookieA }, body: { baseRevision: 0, state: stateA } }),
    saveA,
  )
  assert.equal(saveA.statusCode, 200)
  const tripA = saveA.json().state.trips[0]

  let stateB = createTrip(createEmptyPersonalState(), 'Unindexed B').state
  const saveB = makeRes()
  await tripsHandler(
    makeReq({ method: 'PUT', url: '/api/trips/state', headers: { cookie: cookieB }, body: { baseRevision: 0, state: stateB } }),
    saveB,
  )
  assert.equal(saveB.statusCode, 200)
  const tripB = saveB.json().state.trips[0]

  const unindexedToken = 'unindexedShareToken01'
  await store.putJson(`shares/${unindexedToken}.json`, {
    token: unindexedToken,
    ownerId: userA,
    createdAt: '2026-01-01T00:00:00.000Z',
    trip: { ...tripA, notes: 'legacy notes' },
  })
  const otherToken = 'otherOwnerShareToken1'
  await store.putJson(`shares/${otherToken}.json`, {
    token: otherToken,
    ownerId: userB,
    createdAt: '2026-01-01T00:00:00.000Z',
    trip: tripB,
  })
  const missingOwnerToken = 'missingOwnerShareTok1'
  await store.putJson(`shares/${missingOwnerToken}.json`, {
    token: missingOwnerToken,
    createdAt: '2026-01-01T00:00:00.000Z',
    trip: tripA,
  })

  const opened = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: `/api/trips/shared?token=${unindexedToken}` }), opened)
  assert.equal(opened.statusCode, 200)
  assert.equal(opened.json().trip.name, 'Unindexed A')

  const unindexedStatus = makeRes()
  await tripsHandler(
    makeReq({
      method: 'GET',
      url: `/api/trips/share?tripId=${encodeURIComponent(tripA.id)}`,
      headers: { cookie: cookieA },
    }),
    unindexedStatus,
  )
  assert.equal(unindexedStatus.statusCode, 200)
  assert.equal(unindexedStatus.json().shared, true)

  const otherOwnerStatus = makeRes()
  await tripsHandler(
    makeReq({
      method: 'GET',
      url: `/api/trips/share?tripId=${encodeURIComponent(tripA.id)}`,
      headers: { cookie: cookieB },
    }),
    otherOwnerStatus,
  )
  assert.equal(otherOwnerStatus.statusCode, 404)

  const bobOwnStatus = makeRes()
  await tripsHandler(
    makeReq({
      method: 'GET',
      url: `/api/trips/share?tripId=${encodeURIComponent(tripB.id)}`,
      headers: { cookie: cookieB },
    }),
    bobOwnStatus,
  )
  assert.equal(bobOwnStatus.statusCode, 200)
  assert.equal(bobOwnStatus.json().shared, true)

  const revoke = makeRes()
  await tripsHandler(
    makeReq({
      method: 'POST',
      url: '/api/trips/share/revoke',
      headers: { cookie: cookieA },
      body: { tripId: tripA.id },
    }),
    revoke,
  )
  assert.equal(revoke.statusCode, 200)
  assert.equal(revoke.json().ok, true)
  assert.equal('trip' in revoke.json(), false)
  assert.equal('snapshot' in revoke.json(), false)
  assert.equal(await store.getJson(`shares/${unindexedToken}.json`), null)
  assert.equal((await store.getJson(`shares/${otherToken}.json`))?.ownerId, userB)
  assert.equal((await store.getJson(`shares/${missingOwnerToken}.json`))?.trip?.id, tripA.id)

  const revoked = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: `/api/trips/shared?token=${unindexedToken}` }), revoked)
  assert.equal(revoked.statusCode, 404)
  assert.equal(revoked.json().error, 'This share link is unavailable.')

  const statusAfterRevoke = makeRes()
  await tripsHandler(
    makeReq({
      method: 'GET',
      url: `/api/trips/share?tripId=${encodeURIComponent(tripA.id)}`,
      headers: { cookie: cookieA },
    }),
    statusAfterRevoke,
  )
  assert.equal(statusAfterRevoke.statusCode, 200)
  assert.equal(statusAfterRevoke.json().shared, false)

  const bobStatusAfterAliceRevoke = makeRes()
  await tripsHandler(
    makeReq({
      method: 'GET',
      url: `/api/trips/share?tripId=${encodeURIComponent(tripB.id)}`,
      headers: { cookie: cookieB },
    }),
    bobStatusAfterAliceRevoke,
  )
  assert.equal(bobStatusAfterAliceRevoke.statusCode, 200)
  assert.equal(bobStatusAfterAliceRevoke.json().shared, true)

  const stillOwned = makeRes()
  await tripsHandler(
    makeReq({ method: 'GET', url: '/api/trips/state', headers: { cookie: cookieA } }),
    stillOwned,
  )
  assert.equal(stillOwned.json().state.trips.some((trip) => trip.id === tripA.id), true)

  const deleteToken = 'unindexedDeleteToken01'
  await store.putJson(`shares/${deleteToken}.json`, {
    token: deleteToken,
    ownerId: userA,
    createdAt: '2026-01-01T00:00:00.000Z',
    trip: tripA,
  })
  const liveDelete = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: `/api/trips/shared?token=${deleteToken}` }), liveDelete)
  assert.equal(liveDelete.statusCode, 200)

  const current = stillOwned.json().state
  const deleted = makeRes()
  await tripsHandler(
    makeReq({
      method: 'PUT',
      url: '/api/trips/state',
      headers: { cookie: cookieA },
      body: {
        baseRevision: current.revision,
        state: { ...current, trips: [], activeTripId: '' },
      },
    }),
    deleted,
  )
  assert.equal(deleted.statusCode, 200)
  assert.equal(await store.getJson(`shares/${deleteToken}.json`), null)
  assert.equal((await store.getJson(`shares/${otherToken}.json`))?.ownerId, userB)
  const afterDelete = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: `/api/trips/shared?token=${deleteToken}` }), afterDelete)
  assert.equal(afterDelete.statusCode, 404)
  assert.equal(afterDelete.json().error, 'This share link is unavailable.')
})

test('saved-place differences appear in guest-to-account conflicts', () => {
  const local = createEmptyPersonalState()
  local.savedPlaces = [{ key: 'site:3', name: 'Aachen Cathedral', kind: 'UNESCO', url: '', notes: '', savedAt: '', updatedAt: '' }]
  const server = createEmptyPersonalState()
  const conflicts = computeStateConflicts(local, server)
  assert.equal(conflicts.some((item) => item.entity === 'saved' && item.id === 'site:3'), true)
})

test('nearby Guide lookup can target a serial-site component', async () => {
  const seen = []
  const handler = createMichelinHandler({
    env: { ANAKIN_API_KEY: 'test-key' },
    store: createMemoryPrivateStore(),
    readSites: async () => [
      {
        id: '1468',
        components: [
          { lat: 51.01, lon: 14.74 },
          { lat: 40.62, lon: -75.38 },
        ],
        representative: { lat: 54.85, lon: -6.32 },
      },
    ],
    loadNearbyMichelinImpl: async (payload) => {
      seen.push(payload.componentIndex)
      return { siteId: '1468', restaurants: [], hotels: [], tourism: [], place: { city: 'Bethlehem', country: 'United States', countryCode: 'us' } }
    },
    geocodeVenueImpl: async () => null,
  })
  const res = makeRes()
  await handler(makeReq({ url: '/api/michelin/nearby?id=1468&c=1' }), res)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(seen, [1])
  assert.equal(res.getHeader('cache-control'), 'private, no-store, max-age=0')
})

test('Guide magazine articles stay off Area guide trip rows', () => {
  const listings = guideListings(
    [
      {
        siteId: '1468',
        place: { city: 'Bethlehem', country: 'United States', countryCode: 'us' },
        restaurants: [],
        hotels: [],
        tourism: [
          {
            id: 'article-1',
            name: 'Mooncakes Singapore',
            category: 'ARTICLE',
            excerpt: 'Magazine note',
            city: 'Bethlehem',
            country: 'United States',
            url: 'https://guide.michelin.com/sg/en/article/dining-in/mooncakes',
          },
        ],
        retrievedAt: '2026-12-29T00:00:00.000Z',
        source: 'michelin',
      },
    ],
    { lat: 40.62, lon: -75.38, name: 'Bethlehem', km: 25 },
  )
  assert.equal(listings.length, 0)
})

test('component save marks the parent UNESCO site family', () => {
  assert.equal(siteFamilyMarked(new Set(['site:1468:c1']), '1468'), true)
  assert.equal(siteFamilyMarked(new Set(['site:3']), '1468'), false)
})

test('typed search drops duplicate Aachen site rows and puts the current dataset first', () => {
  const sites = loadSites()
  const aachen = typedSearch('Aachen', sites, [], [])
  const cathedralRows = aachen.filter((hit) => hit.label === 'Aachen Cathedral')
  assert.equal(cathedralRows.length, 1)
  assert.equal(cathedralRows[0].type, 'UNESCO site')
  assert.equal(cathedralRows[0].id, '3')

  const garages = JSON.parse(readFileSync(new URL('../public/data/garages.core.json', import.meta.url), 'utf8'))
  const tracks = JSON.parse(readFileSync(new URL('../public/data/tracks.core.json', import.meta.url), 'utf8'))
  const silverstone = typedSearch('Silverstone', sites, [], [], garages, 12, undefined, [], 'tracks', [], tracks)
  assert.equal(silverstone[0]?.type, 'track')
  assert.equal(silverstone[0]?.id, 'silverstone')
  assert.equal(silverstone.some((hit) => hit.type === 'garage'), true)

  const parks = [{ id: 'osm-rel-1', name: 'Aachen Park', nameEnglish: 'Aachen Park', countries: ['Germany'] }]
  const parkHits = typedSearch('Aachen', sites, parks, [], [], 12, undefined, [], 'parks')
  assert.equal(parkHits[0]?.type, 'park')
})

test('search suggestions close on Enter, Escape, and an outside tap without clearing the query', () => {
  const source = readFileSync(new URL('../src/panels/SearchFilters.tsx', import.meta.url), 'utf8')
  assert.match(source, /event\.key === 'Escape'/)
  assert.match(source, /event\.preventDefault\(\)/)
  assert.match(source, /setSuggestionsOpen\(false\)/)
  assert.match(source, /pointerdown/)
  assert.match(source, /event\.key === 'Enter'/)
  assert.doesNotMatch(source, /Escape[\s\S]{0,180}q: ''/)
})

test('typed search keeps park and archaeology rows when many UNESCO names match', () => {
  const sites = loadSites()
  const hits = typedSearch(
    'a',
    sites,
    [{ id: 'osm-rel-a', name: 'Aachen Park', nameEnglish: 'Aachen Park', countries: ['Germany'] }],
    [{ id: 'Q99', name: 'Aachen baths', country: 'Germany', lat: 50.77, lon: 6.08 }],
  )
  assert.equal(hits.some((hit) => hit.type === 'UNESCO site'), true)
  assert.equal(hits.some((hit) => hit.type === 'park'), true)
  assert.equal(hits.some((hit) => hit.type === 'archaeology'), true)
})

test('area guide listings use stable Guide place keys', () => {
  const listings = guideListings(
    [
      {
        siteId: '3',
        place: { city: 'Aachen', country: 'Germany', countryCode: 'de' },
        restaurants: [
          {
            id: '356408',
            name: 'Bistro',
            distinction: 'Bib Gourmand',
            cuisine: 'Classic Cuisine',
            price: '€€',
            city: 'Aachen',
            country: 'Germany',
            url: 'https://guide.michelin.com/bistro',
            lat: null,
            lon: null,
            distanceKm: null,
          },
        ],
        hotels: [],
        retrievedAt: '2026-12-29T00:00:00.000Z',
        source: 'michelin',
      },
    ],
    { lat: 50.77, lon: 6.08, name: 'Aachen', km: 25 },
  )
  assert.equal(listings[0].key, 'guide:restaurant:356408')
})

test('companion invite lists the shared trip and editor edits reach the owner', async () => {
  const store = createMemoryPrivateStore()
  const env = {
    PRIVATE_SESSION_SECRET: 'companion-secret-123',
    INVITE_CODES: 'INV-A, INV-B',
  }
  const authHandler = createAuthHandler({ env, store })
  const tripsHandler = createTripsHandler({ env, store })

  const regA = makeRes()
  await authHandler(
    makeReq({ method: 'POST', url: '/api/auth/register', body: { email: 'owner-share@example.com', password: 'password-owner', inviteCode: 'INV-A' } }),
    regA,
  )
  const cookieA = cookiePair(regA.getHeader('set-cookie'))
  const regB = makeRes()
  await authHandler(
    makeReq({ method: 'POST', url: '/api/auth/register', body: { email: 'editor-share@example.com', password: 'password-editor', inviteCode: 'INV-B' } }),
    regB,
  )
  const cookieB = cookiePair(regB.getHeader('set-cookie'))

  let state = createTrip(createEmptyPersonalState(), 'Shared days').state
  const save = makeRes()
  await tripsHandler(
    makeReq({ method: 'PUT', url: '/api/trips/state', headers: { cookie: cookieA }, body: { baseRevision: 0, state } }),
    save,
  )
  assert.equal(save.statusCode, 200)

  const invite = makeRes()
  await tripsHandler(
    makeReq({
      method: 'POST',
      url: '/api/trips/invite',
      headers: { cookie: cookieA },
      body: { tripId: state.trips[0].id, email: 'editor-share@example.com' },
    }),
    invite,
  )
  assert.equal(invite.statusCode, 200)

  const listed = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: '/api/trips/companion', headers: { cookie: cookieB } }), listed)
  assert.equal(listed.statusCode, 200)
  assert.equal(listed.json().trips.length, 1)
  const record = listed.json().trips[0]

  const edited = { ...record.trip, name: 'Edited by companion', notes: 'Companion note' }
  const put = makeRes()
  await tripsHandler(
    makeReq({
      method: 'PUT',
      url: '/api/trips/companion',
      headers: { cookie: cookieB },
      body: { tripId: record.tripId, baseRevision: record.revision, trip: edited },
    }),
    put,
  )
  assert.equal(put.statusCode, 200)

  const ownerState = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: '/api/trips/state', headers: { cookie: cookieA } }), ownerState)
  assert.equal(ownerState.json().state.trips[0].name, 'Edited by companion')
})

test('reordering a stop inside a day keeps day order and trip order aligned', () => {
  const created = createTrip(createEmptyPersonalState('2026-01-01T00:00:00.000Z'), 'Days', '', '2026-01-01T00:00:00.000Z')
  let state = created.state
  const tripId = created.trip.id
  state = addStopToTrip(state, tripId, { key: 'site:3', name: 'Aachen Cathedral', kind: 'UNESCO' }, '2026-01-01T00:00:00.000Z')
  state = addStopToTrip(state, tripId, { key: 'site:91', name: 'Historic Centre of Rome', kind: 'UNESCO' }, '2026-01-01T00:00:00.000Z')
  state = addTripDay(state, tripId, 'Day 2', '', '2026-01-01T00:00:00.000Z')
  const secondDay = state.trips[0].days[1].id
  const romeStop = state.trips[0].stops.find((stop) => stop.key === 'site:91')
  state = moveStopToDay(state, tripId, romeStop.id, secondDay, '2026-01-01T00:00:00.000Z')
  state = addStopToTrip(state, tripId, { key: 'site:933', name: 'The Loire Valley', kind: 'UNESCO' }, '2026-01-01T00:00:00.000Z')
  const dayTwo = state.trips[0].days[1]
  assert.deepEqual(
    dayTwo.stopIds.map((id) => state.trips[0].stops.find((stop) => stop.id === id)?.key),
    ['site:91', 'site:933'],
  )
  state = reorderStopInDay(state, tripId, secondDay, 1, 0, '2026-01-01T00:00:00.000Z')
  const trip = state.trips[0]
  assert.deepEqual(
    trip.days[1].stopIds.map((id) => trip.stops.find((stop) => stop.id === id)?.key),
    ['site:933', 'site:91'],
  )
  assert.deepEqual(
    trip.stops.map((stop) => stop.key),
    ['site:3', 'site:933', 'site:91'],
  )
  const planner = readFileSync(new URL('../src/panels/TripPlanner.tsx', import.meta.url), 'utf8')
  assert.match(planner, /reorderStopInDay/)
})

test('passport lists every country that has a total', () => {
  const passport = readFileSync(new URL('../src/panels/PassportPanel.tsx', import.meta.url), 'utf8')
  assert.match(passport, /byCountry/)
  assert.doesNotMatch(passport, /slice\(0,\s*24\)/)
  const countries = uniqueCountries(sitesForView(loadSites(), 'europe'))
  assert.ok(countries.length > 24)
  assert.ok(countries.includes('Spain'))
  assert.ok(countries.includes('Malta'))
})
