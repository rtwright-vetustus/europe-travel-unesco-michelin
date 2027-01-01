import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createVercelAuthEndpoint } from '../api/auth/[route].mjs'
import { createVercelRoutesEndpoint } from '../api/routes/[route].mjs'
import { createVercelTripsEndpoint } from '../api/trips/[route].mjs'
import { createAuthHandler, hashPassword, verifyPassword } from '../server/auth-handler.mjs'
import { findExposedViteSecrets } from '../server/boundary.mjs'
import { createMemoryPrivateStore } from '../server/private-storage.mjs'
import { createRoutingHandler, decodePolyline6, ORS_DIRECTIONS_BASE, ROUTING_UNAVAILABLE_MESSAGE } from '../server/routing-handler.mjs'
import { createTripsHandler } from '../server/trips-handler.mjs'
import {
  ACTIVE_USER_STORAGE_KEY,
  clearUserLocalData,
  ensureIsolatedUserStorage,
  registerUserSignOutCleanup,
  signIn,
  signOut,
  userStorageKey,
} from '../src/data/auth.ts'
import { getPreferredRoutingPoint } from '../src/data/localFeatures.ts'
import {
  buildExternalRouteLinks,
  buildExternalStopLinks,
  calculateOnlineRoute,
  CityConfirmationRequiredError,
  computeRouteBounds,
  computeStraightLineSummary,
  createLocalFeaturesEntranceProvider,
  fetchRoutingAvailability,
  findUnconfirmedStops,
  isRouteStale,
  resolveStopRoutingPoint,
  routeToGeoJSON,
  saveRoute,
  visitorRouteErrorMessage,
  writeCachedUserRoutes,
} from '../src/data/routing.ts'
import {
  addStopToTrip,
  confirmCityOnlyStop,
  createEmptyPersonalState,
  createTrip,
  enqueueLocalMutation,
  exportUserTravelBundle,
  LEGACY_STOPS_KEY,
  markPlaceVisited,
  mergePersonalStates,
  migrateLegacyStops,
  readCachedPersonalState,
  readOfflineQueue,
  reorderTripStop,
  resolvePersonalSyncConflict,
  syncPersonalState,
  USER_TRIPS_NAMESPACE,
  writeCachedPersonalState,
  writeSyncMeta,
} from '../src/data/trips.ts'

function makeReq({ method = 'GET', url = '/', headers = {}, body, query } = {}) {
  return {
    method,
    url,
    headers,
    body,
    query,
    socket: { remoteAddress: '203.0.113.10' },
  }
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
    text() {
      return payload
    },
  }
}

function extractCookiePair(setCookieHeader) {
  return String(setCookieHeader || '').split(';')[0]
}

function createMemoryBrowserStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    get length() {
      return map.size
    },
    key(index) {
      return [...map.keys()][index] ?? null
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    },
    keys() {
      return [...map.keys()]
    },
  }
}

function createHandlerFetch({ authHandler, tripsHandler, routingHandler }, cookieJar = { cookie: '' }) {
  return async function mockFetch(url, init = {}) {
    const reqHeaders = { ...(init.headers || {}) }
    if (cookieJar.cookie) {
      reqHeaders.cookie = cookieJar.cookie
    }
    const req = makeReq({
      method: init.method || 'GET',
      url: String(url),
      headers: reqHeaders,
      body: init.body,
    })
    const res = makeRes()
    const path = String(url)
    if (path.startsWith('/api/auth/')) {
      await authHandler(req, res)
    } else if (path.startsWith('/api/trips/')) {
      await tripsHandler(req, res)
    } else if (path.startsWith('/api/routes/')) {
      await routingHandler(req, res)
    } else {
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'Not found' }))
    }
    const setCookie = res.getHeader('set-cookie')
    if (setCookie) {
      const pair = extractCookiePair(setCookie)
      cookieJar.cookie = pair.endsWith('=') ? '' : pair
    }
    return new Response(res.text(), {
      status: res.statusCode,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}

test('invite-based registration, scrypt password verification, sign-in, session check, sign-out, and fail-closed production guards', async () => {
  // Password hashing uses scrypt with random salt and constant-time check.
  const hashed = await hashPassword('CorrectHorseBattery99!')
  assert.notEqual(hashed.hash, 'CorrectHorseBattery99!')
  assert.equal(await verifyPassword('CorrectHorseBattery99!', { passwordHash: hashed.hash, passwordSalt: hashed.salt, passwordParams: hashed.params }), true)
  assert.equal(await verifyPassword('WrongPassword123', { passwordHash: hashed.hash, passwordSalt: hashed.salt, passwordParams: hashed.params }), false)

  // Fail closed when PRIVATE_SESSION_SECRET or INVITE_CODES are unconfigured.
  const store = createMemoryPrivateStore()
  const unconfiguredAuth = createAuthHandler({ env: { VERCEL: '1' }, store })
  const regUnconf = makeRes()
  await unconfiguredAuth(
    makeReq({ method: 'POST', url: '/api/auth/register', body: { email: 'a@example.com', password: 'password123', inviteCode: 'ABC' } }),
    regUnconf,
  )
  assert.equal(regUnconf.statusCode, 503)

  const noInvitesAuth = createAuthHandler({ env: { PRIVATE_SESSION_SECRET: 'super-secret-key' }, store })
  const regNoInvite = makeRes()
  await noInvitesAuth(
    makeReq({ method: 'POST', url: '/api/auth/register', body: { email: 'a@example.com', password: 'password123', inviteCode: 'ABC' } }),
    regNoInvite,
  )
  assert.equal(regNoInvite.statusCode, 503)
  assert.equal(regNoInvite.json().code, 'INVITE_UNCONFIGURED')

  // Configured invite auth lifecycle.
  const env = {
    PRIVATE_SESSION_SECRET: 'session-signing-secret-xyz',
    INVITE_CODES: 'WRIGHT-2026, FAMILY-PASS',
  }
  const auth = createAuthHandler({ env, store })

  // Invalid invite rejected with 403.
  const badInviteRes = makeRes()
  await auth(
    makeReq({ method: 'POST', url: '/api/auth/register', body: { email: 'richard@example.com', password: 'password123', inviteCode: 'GUESS-000' } }),
    badInviteRes,
  )
  assert.equal(badInviteRes.statusCode, 403)
  assert.equal(badInviteRes.json().code, 'INVALID_INVITE')

  // Valid invite succeeds and sets HttpOnly wtg_session cookie.
  const regRes = makeRes()
  await auth(
    makeReq({
      method: 'POST',
      url: '/api/auth/register',
      body: { email: 'Richard@Example.com', displayName: 'Richard', password: 'password123', inviteCode: 'WRIGHT-2026' },
    }),
    regRes,
  )
  assert.equal(regRes.statusCode, 201)
  assert.equal(regRes.json().authenticated, true)
  assert.equal(regRes.json().user.email, 'richard@example.com')
  assert.equal(regRes.json().user.passwordHash, undefined)
  const setCookie = regRes.getHeader('set-cookie')
  assert.ok(setCookie.includes('wtg_session='))
  assert.ok(setCookie.includes('HttpOnly'))
  assert.ok(setCookie.includes('SameSite=Lax'))
  assert.equal(regRes.getHeader('cache-control'), 'private, no-store, max-age=0')
  assert.equal(regRes.getHeader('x-robots-tag'), 'noindex, nofollow')

  // Duplicate email rejected with 409.
  const dupRes = makeRes()
  await auth(
    makeReq({
      method: 'POST',
      url: '/api/auth/register',
      body: { email: 'richard@example.com', password: 'password123', inviteCode: 'FAMILY-PASS' },
    }),
    dupRes,
  )
  assert.equal(dupRes.statusCode, 409)

  // Session check recognizes signed cookie.
  const sessionRes = makeRes()
  await auth(
    makeReq({ method: 'GET', url: '/api/auth/session', headers: { cookie: extractCookiePair(setCookie) } }),
    sessionRes,
  )
  assert.equal(sessionRes.statusCode, 200)
  assert.equal(sessionRes.json().authenticated, true)
  assert.equal(sessionRes.json().user.id, regRes.json().user.id)

  // Wrong password fails with 401; correct password succeeds.
  const badLogin = makeRes()
  await auth(
    makeReq({ method: 'POST', url: '/api/auth/login', body: { email: 'richard@example.com', password: 'wrongpassword' } }),
    badLogin,
  )
  assert.equal(badLogin.statusCode, 401)

  const goodLogin = makeRes()
  await auth(
    makeReq({ method: 'POST', url: '/api/auth/login', body: { email: 'richard@example.com', password: 'password123' } }),
    goodLogin,
  )
  assert.equal(goodLogin.statusCode, 200)
  assert.equal(goodLogin.json().authenticated, true)

  // Logout clears cookie.
  const logoutRes = makeRes()
  await auth(makeReq({ method: 'POST', url: '/api/auth/logout' }), logoutRes)
  assert.equal(logoutRes.statusCode, 200)
  assert.ok(logoutRes.getHeader('set-cookie').includes('Max-Age=0'))

  // VITE_ exposure guard catches ORS_API_KEY and INVITE_CODES too.
  assert.deepEqual(
    findExposedViteSecrets({ VITE_ORS_API_KEY: 'x', VITE_INVITE_CODES: 'y', VITE_PUBLIC_FLAG: 'ok' }).sort(),
    ['VITE_INVITE_CODES', 'VITE_ORS_API_KEY'],
  )
})

test('anonymous requests return 401 and two accounts are strictly isolated across /api/trips/* and /api/routes/*', async () => {
  const store = createMemoryPrivateStore()
  const env = {
    PRIVATE_SESSION_SECRET: 'isolation-secret-123',
    INVITE_CODES: 'INV-A, INV-B',
  }
  const authHandler = createAuthHandler({ env, store })
  const tripsHandler = createTripsHandler({ env, store })
  const routingHandler = createRoutingHandler({ env, store })

  // Anonymous access rejected with 401 on trips & routes (handlers and Vercel wrappers).
  const anonTrips = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: '/api/trips/state' }), anonTrips)
  assert.equal(anonTrips.statusCode, 401)
  assert.equal(anonTrips.getHeader('cache-control'), 'private, no-store, max-age=0')

  const anonRoutes = makeRes()
  await routingHandler(makeReq({ method: 'GET', url: '/api/routes/saved' }), anonRoutes)
  assert.equal(anonRoutes.statusCode, 401)

  const anonCalc = makeRes()
  await routingHandler(makeReq({ method: 'POST', url: '/api/routes/calculate', body: { mode: 'walking', stops: [] } }), anonCalc)
  assert.equal(anonCalc.statusCode, 401)

  const vercelTrips = createVercelTripsEndpoint({ env, store })
  const vercelTripsRes = makeRes()
  await vercelTrips(makeReq({ method: 'GET', url: '/state', query: { route: 'state' } }), vercelTripsRes)
  assert.equal(vercelTripsRes.statusCode, 401)

  const vercelRoutes = createVercelRoutesEndpoint({ env, store })
  const vercelRoutesRes = makeRes()
  await vercelRoutes(makeReq({ method: 'GET', url: '/saved', query: { route: 'saved' } }), vercelRoutesRes)
  assert.equal(vercelRoutesRes.statusCode, 401)

  const vercelAuth = createVercelAuthEndpoint({ env, store })
  const vercelAuthRes = makeRes()
  await vercelAuth(makeReq({ method: 'GET', url: '/session', query: { route: 'session' } }), vercelAuthRes)
  assert.equal(vercelAuthRes.statusCode, 200)
  assert.equal(vercelAuthRes.json().authenticated, false)

  // Register User A and User B.
  const regA = makeRes()
  await authHandler(
    makeReq({ method: 'POST', url: '/api/auth/register', body: { email: 'alice@example.com', password: 'password-alice', inviteCode: 'INV-A' } }),
    regA,
  )
  const userA = regA.json().user
  const cookieA = extractCookiePair(regA.getHeader('set-cookie'))

  const regB = makeRes()
  await authHandler(
    makeReq({ method: 'POST', url: '/api/auth/register', body: { email: 'bob@example.com', password: 'password-bob', inviteCode: 'INV-B' } }),
    regB,
  )
  const userB = regB.json().user
  assert.notEqual(userA.id, userB.id)
  const cookieB = extractCookiePair(regB.getHeader('set-cookie'))

  // User A saves a trip and a route.
  const stateA = createTrip(createEmptyPersonalState(), 'Alice Rome Trip').state
  const saveTripA = makeRes()
  await tripsHandler(
    makeReq({ method: 'PUT', url: '/api/trips/state', headers: { cookie: cookieA }, body: { baseRevision: 0, state: stateA } }),
    saveTripA,
  )
  assert.equal(saveTripA.statusCode, 200)

  const routeA = {
    id: 'route_alice_1',
    tripId: stateA.trips[0].id,
    name: 'Alice Walk',
    mode: 'walking',
    stopFingerprint: 'fp_alice',
    stops: [
      { key: 'site:91', name: 'Rome', lat: 41.89, lon: 12.49, source: 'confirmed-location' },
      { key: 'site:286', name: 'Vatican', lat: 41.902, lon: 12.453, source: 'confirmed-location' },
    ],
    geometry: { type: 'LineString', coordinates: [[12.49, 41.89], [12.453, 41.902]] },
    legs: [],
    totalRoutedDistanceKm: 3.8,
    totalRoutedDurationMin: 48,
    totalStraightLineDistanceKm: 3.3,
    attribution: {
      provider: 'openrouteservice',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      text: '© openrouteservice.org by HeiGIT | Map data © OpenStreetMap contributors',
      osmUrl: 'https://www.openstreetmap.org/copyright',
      savePermitted: true,
    },
    calculatedAt: '2026-12-28T18:00:00.000Z',
  }
  const saveRouteA = makeRes()
  await routingHandler(
    makeReq({ method: 'POST', url: '/api/routes/saved', headers: { cookie: cookieA }, body: { route: routeA } }),
    saveRouteA,
  )
  assert.equal(saveRouteA.statusCode, 201)

  // Verify storage keys are strictly namespaced under users/<userId>/.
  assert.ok(store.keys().includes(`users/${userA.id}/trips.json`))
  assert.ok(store.keys().includes(`users/${userA.id}/routes.json`))

  // User B sees zero trips and zero saved routes.
  const readTripB = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: '/api/trips/state', headers: { cookie: cookieB } }), readTripB)
  assert.equal(readTripB.statusCode, 200)
  assert.equal(readTripB.json().state.trips.length, 0)

  const readRoutesB = makeRes()
  await routingHandler(makeReq({ method: 'GET', url: '/api/routes/saved', headers: { cookie: cookieB } }), readRoutesB)
  assert.equal(readRoutesB.statusCode, 200)
  assert.equal(readRoutesB.json().routes.length, 0)

  // Explicit cross-user access attempts by User B targeting User A return 403.
  const crossTripGet = makeRes()
  await tripsHandler(
    makeReq({ method: 'GET', url: `/api/trips/state?userId=${userA.id}`, headers: { cookie: cookieB } }),
    crossTripGet,
  )
  assert.equal(crossTripGet.statusCode, 403)

  const crossTripPut = makeRes()
  await tripsHandler(
    makeReq({
      method: 'PUT',
      url: '/api/trips/state',
      headers: { cookie: cookieB },
      body: { userId: userA.id, baseRevision: 1, state: createEmptyPersonalState() },
    }),
    crossTripPut,
  )
  assert.equal(crossTripPut.statusCode, 403)

  const crossRouteDel = makeRes()
  await routingHandler(
    makeReq({ method: 'DELETE', url: `/api/routes/saved?id=route_alice_1&userId=${userA.id}`, headers: { cookie: cookieB } }),
    crossRouteDel,
  )
  assert.equal(crossRouteDel.statusCode, 403)

  // User A's trip and route remain untouched.
  const verifyA = makeRes()
  await tripsHandler(makeReq({ method: 'GET', url: '/api/trips/state', headers: { cookie: cookieA } }), verifyA)
  assert.equal(verifyA.json().state.trips[0].name, 'Alice Rome Trip')
})

test('lossless migration of wright.travel.stops.v1 preserves order, precision, and bookmarks idempotently', () => {
  const legacyBookmarks = [
    {
      key: 'site:83',
      name: 'Palace and Park of Versailles',
      kind: 'UNESCO',
      url: 'https://whc.unesco.org/en/list/83',
      point: { lat: 48.8049, lon: 2.1204 },
    },
    {
      key: 'Restaurant:https://guide.michelin.com/en/ile-de-france/versailles/restaurant/gordon',
      name: 'Gordon Ramsay au Trianon',
      kind: 'Restaurant',
      city: 'Versailles',
      url: 'https://guide.michelin.com/en/ile-de-france/versailles/restaurant/gordon',
    },
    {
      key: 'park:101',
      name: 'Vanoise National Park',
      kind: 'Park',
      url: 'https://www.protectedplanet.net/101',
      point: { lat: 45.35, lon: 6.82 },
    },
  ]

  const storage = createMemoryBrowserStorage({
    [LEGACY_STOPS_KEY]: JSON.stringify(legacyBookmarks),
  })

  const first = migrateLegacyStops(storage.getItem(LEGACY_STOPS_KEY), {
    nowIso: '2026-12-28T18:00:00.000Z',
  })
  assert.equal(first.importedCount, 3)
  assert.equal(first.state.trips.length, 1)
  assert.equal(first.state.savedPlaces.length, 3)
  assert.deepEqual(
    first.state.trips[0].stops.map((s) => s.key),
    legacyBookmarks.map((s) => s.key),
  )
  assert.equal(first.state.trips[0].stops[0].locationPrecision, 'confirmed')
  assert.deepEqual(first.state.trips[0].stops[0].point, { lat: 48.8049, lon: 2.1204 })
  assert.equal(first.state.trips[0].stops[1].locationPrecision, 'city-only')
  assert.equal(first.state.trips[0].stops[1].city, 'Versailles')
  assert.equal(first.state.trips[0].stops[1].cityOnlyConfirmed, false)

  // Re-running migration on the same state is idempotent (0 duplicates).
  const second = migrateLegacyStops(legacyBookmarks, { existingState: first.state })
  assert.equal(second.importedCount, 0)
  assert.equal(second.state.trips[0].stops.length, 3)
  assert.equal(second.state.savedPlaces.length, 3)
})

test('offline edit queue replays on reconnect and surfaces explicit merge conflicts without silent overwrites', async () => {
  const store = createMemoryPrivateStore()
  const env = { PRIVATE_SESSION_SECRET: 'sync-secret-456', INVITE_CODES: 'SYNC-PASS' }
  const authHandler = createAuthHandler({ env, store })
  const tripsHandler = createTripsHandler({ env, store })
  const routingHandler = createRoutingHandler({ env, store })

  // Register user and simulate two devices (PC and phone) with separate browser storages.
  const pcJar = { cookie: '' }
  const pcFetch = createHandlerFetch({ authHandler, tripsHandler, routingHandler }, pcJar)
  const regResp = await pcFetch('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email: 'traveller@example.com', password: 'password123', inviteCode: 'SYNC-PASS' }),
  })
  const { user } = await regResp.json()
  const phoneJar = { cookie: pcJar.cookie }
  const phoneFetch = createHandlerFetch({ authHandler, tripsHandler, routingHandler }, phoneJar)

  const pcStorage = createMemoryBrowserStorage()
  const phoneStorage = createMemoryBrowserStorage()

  // Step 1: PC creates a trip while offline -> queued locally.
  let pcState = createTrip(createEmptyPersonalState('2026-12-28T10:00:00.000Z'), 'Loire Castles').state
  const tripId = pcState.trips[0].id
  pcState = addStopToTrip(pcState, tripId, {
    key: 'site:933',
    name: 'The Loire Valley',
    kind: 'UNESCO',
    point: { lat: 47.39, lon: 0.68 },
  }, '2026-12-28T10:01:00.000Z')
  enqueueLocalMutation(user.id, { kind: 'create-trip', summary: 'Created Loire Castles', nextState: pcState }, pcStorage)
  assert.equal(readOfflineQueue(user.id, pcStorage).length, 1)

  const offlineAttempt = await syncPersonalState({
    userId: user.id,
    fetchImpl: pcFetch,
    storage: pcStorage,
    isOnline: false,
  })
  assert.equal(offlineAttempt.status, 'queued')
  assert.equal(offlineAttempt.pendingCount, 1)

  // Step 2: PC reconnects -> queue replays and syncs to revision 1.
  const pcSynced = await syncPersonalState({
    userId: user.id,
    fetchImpl: pcFetch,
    storage: pcStorage,
    isOnline: true,
  })
  assert.equal(pcSynced.status, 'synced')
  assert.equal(pcSynced.state.revision, 1)
  assert.equal(readOfflineQueue(user.id, pcStorage).length, 0)

  // Step 3: Phone pulls revision 1.
  const phoneInitial = await syncPersonalState({
    userId: user.id,
    fetchImpl: phoneFetch,
    storage: phoneStorage,
    isOnline: true,
  })
  assert.equal(phoneInitial.status, 'synced')
  assert.equal(phoneInitial.state.revision, 1)

  // Step 4: Both PC and phone edit concurrently off revision 1.
  // PC adds stop B & marks Versailles visited, then syncs to revision 2.
  let pcEdit = addStopToTrip(pcSynced.state, tripId, {
    key: 'site:83',
    name: 'Versailles',
    kind: 'UNESCO',
    point: { lat: 48.8049, lon: 2.1204 },
  }, '2026-12-28T11:00:00.000Z')
  pcEdit = markPlaceVisited(pcEdit, {
    placeKey: 'site:83',
    name: 'Versailles',
    kind: 'UNESCO',
    visitedDate: '2026-07-04',
    notes: 'Arrived early',
  }, '2026-12-28T11:01:00.000Z')
  enqueueLocalMutation(user.id, { kind: 'add-stop', summary: 'Added Versailles', nextState: pcEdit }, pcStorage)
  const pcRev2 = await syncPersonalState({ userId: user.id, fetchImpl: pcFetch, storage: pcStorage, isOnline: true })
  assert.equal(pcRev2.status, 'synced')
  assert.equal(pcRev2.state.revision, 2)

  // Phone (still based on revision 1) adds Chartres offline, then reconnects -> MUST hit 409 conflict!
  let phoneEdit = addStopToTrip(phoneInitial.state, tripId, {
    key: 'site:81',
    name: 'Chartres Cathedral',
    kind: 'UNESCO',
    point: { lat: 48.4478, lon: 1.4878 },
  }, '2026-12-28T11:05:00.000Z')
  phoneEdit = markPlaceVisited(phoneEdit, {
    placeKey: 'site:81',
    name: 'Chartres Cathedral',
    kind: 'UNESCO',
    visitedDate: '2026-07-05',
    notes: 'Stained glass tour',
  }, '2026-12-28T11:06:00.000Z')
  enqueueLocalMutation(user.id, { kind: 'add-stop', summary: 'Added Chartres', nextState: phoneEdit }, phoneStorage)

  const conflictResult = await syncPersonalState({
    userId: user.id,
    fetchImpl: phoneFetch,
    storage: phoneStorage,
    isOnline: true,
  })
  assert.equal(conflictResult.status, 'conflict')
  assert.equal(conflictResult.conflict.serverRevision, 2)
  assert.ok(conflictResult.conflict.conflicts.length >= 1)

  // Resolve with merge-both: keeps Loire, Chartres, AND Versailles plus both visited dates!
  const mergedResult = await resolvePersonalSyncConflict({
    userId: user.id,
    choice: 'merge-both',
    conflict: conflictResult.conflict,
    fetchImpl: phoneFetch,
    storage: phoneStorage,
  })
  assert.equal(mergedResult.status, 'synced')
  assert.equal(mergedResult.state.revision, 3)
  const mergedKeys = mergedResult.state.trips[0].stops.map((s) => s.key)
  assert.ok(mergedKeys.includes('site:933'))
  assert.ok(mergedKeys.includes('site:83'))
  assert.ok(mergedKeys.includes('site:81'))
  assert.equal(mergedResult.state.visitedPlaces['site:83']?.visitedDate, '2026-07-04')
  assert.equal(mergedResult.state.visitedPlaces['site:81']?.visitedDate, '2026-07-05')

  // Direct mergePersonalStates test for combining distinct visited notes.
  const combined = mergePersonalStates(
    markPlaceVisited(createEmptyPersonalState(), { placeKey: 'site:600', name: 'Paris', kind: 'UNESCO', visitedDate: '2026-06-01', notes: 'PC note' }),
    markPlaceVisited(createEmptyPersonalState(), { placeKey: 'site:600', name: 'Paris', kind: 'UNESCO', visitedDate: '2026-06-01', notes: 'Phone note' }),
  )
  assert.ok(combined.visitedPlaces['site:600'].notes.includes('PC note'))
  assert.ok(combined.visitedPlaces['site:600'].notes.includes('Phone note'))
})

test('local browser cache is isolated by user ID, purged on sign-out, invokes Stage 3B cleanup hooks, and exports user bundle', async () => {
  const storage = createMemoryBrowserStorage()
  const cleanedUsers = []
  const unregister = registerUserSignOutCleanup((userId) => {
    cleanedUsers.push(userId)
  })

  try {
    // Populate User A cache (trips, queue, routes, meta)
    await ensureIsolatedUserStorage('u_alice01', storage)
    const stateA = createTrip(createEmptyPersonalState(), 'Alice Trip').state
    writeCachedPersonalState('u_alice01', stateA, storage)
    writeSyncMeta('u_alice01', { lastSyncedRevision: 2, lastSyncedAt: '2026-12-28T12:00:00.000Z' }, storage)
    enqueueLocalMutation('u_alice01', { kind: 'edit', summary: 'Offline edit', nextState: stateA }, storage)
    writeCachedUserRoutes('u_alice01', [{ id: 'r1', name: 'Saved walk' }], storage)

    // Stage 3B offline export bundle reads strictly User A's data.
    const bundleA = exportUserTravelBundle('u_alice01', storage)
    assert.equal(bundleA.userId, 'u_alice01')
    assert.equal(bundleA.state.trips[0].name, 'Alice Trip')
    assert.equal(bundleA.savedRoutes.length, 1)

    // Sign out User A -> removes every wright.travel.user.u_alice01.* key and fires cleanup hook.
    const removed = await signOut({
      userId: 'u_alice01',
      storage,
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    })
    assert.ok(removed.includes(userStorageKey('u_alice01', USER_TRIPS_NAMESPACE)))
    assert.equal(readCachedPersonalState('u_alice01', storage), null)
    assert.equal(readOfflineQueue('u_alice01', storage).length, 0)
    assert.equal(storage.getItem(ACTIVE_USER_STORAGE_KEY), null)
    assert.deepEqual(cleanedUsers, ['u_alice01'])

    // Even if User A did not sign out explicitly, signing in as User B purges User A's cached data first.
    await ensureIsolatedUserStorage('u_alice01', storage)
    writeCachedPersonalState('u_alice01', stateA, storage)
    await signIn(
      { email: 'bob@example.com', password: 'password-bob' },
      {
        storage,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ user: { id: 'u_bob0002', email: 'bob@example.com', displayName: 'Bob', createdAt: '2026-12-28T00:00:00Z' } }),
            { status: 200 },
          ),
      },
    )
    assert.equal(readCachedPersonalState('u_alice01', storage), null)
    assert.equal(storage.getItem(ACTIVE_USER_STORAGE_KEY), 'u_bob0002')
    assert.equal(cleanedUsers.at(-1), 'u_alice01')

    // Explicit clearUserLocalData cleans User B too.
    await clearUserLocalData('u_bob0002', storage)
    assert.equal(storage.getItem(ACTIVE_USER_STORAGE_KEY), null)
  } finally {
    unregister()
  }
})

test('online routing prefers verified entrances, requires city-only confirmation, separates straight-line vs routed metrics, enforces attribution, and flags stale routes', async () => {
  const store = createMemoryPrivateStore()
  const env = {
    PRIVATE_SESSION_SECRET: 'route-secret-789',
    INVITE_CODES: 'ROUTE-PASS',
    ORS_API_KEY: 'ors-super-secret-token-42',
  }
  const authHandler = createAuthHandler({ env, store })
  const tripsHandler = createTripsHandler({ env, store })

  // Mock upstream OpenRouteService GeoJSON directions response.
  const orsRequests = []
  const mockUpstreamFetch = async (url, init) => {
    orsRequests.push({ url, headers: init.headers, body: JSON.parse(init.body) })
    const coords = JSON.parse(init.body).coordinates
    return new Response(
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: [coords[0], [(coords[0][0] + coords[1][0]) / 2, (coords[0][1] + coords[1][1]) / 2], coords[1]],
            },
            properties: {
              segments: [
                {
                  distance: 2450,
                  duration: 1860,
                  steps: [
                    { instruction: 'Head west along Avenue de Paris', distance: 1200, duration: 900, name: 'Avenue de Paris' },
                    { instruction: 'Arrive at Cour d’Honneur entrance', distance: 1250, duration: 960, name: 'Place d’Armes' },
                  ],
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const routingHandler = createRoutingHandler({ env, store, fetchImpl: mockUpstreamFetch })
  const jar = { cookie: '' }
  const appFetch = createHandlerFetch({ authHandler, tripsHandler, routingHandler }, jar)

  const regResp = await appFetch('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email: 'planner@example.com', password: 'password123', inviteCode: 'ROUTE-PASS' }),
  })
  const { user } = await regResp.json()

  // Build trip with:
  // 1) Versailles (confirmed location + Stage 2 verified entrance override!)
  // 2) City-only MICHELIN restaurant suggestion (unconfirmed!)
  let state = createTrip(createEmptyPersonalState(), 'Versailles Day Trip').state
  const tripId = state.trips[0].id
  state = addStopToTrip(state, tripId, {
    key: 'site:83',
    name: 'Palace and Park of Versailles',
    kind: 'UNESCO',
    point: { lat: 48.8049, lon: 2.1204 },
    url: 'https://whc.unesco.org/en/list/83',
  })
  state = addStopToTrip(state, tripId, {
    key: 'Restaurant:trianon',
    name: 'Trianon Restaurant',
    kind: 'Restaurant',
    city: 'Versailles',
    locationPrecision: 'city-only',
    url: 'https://guide.michelin.com',
  })

  // Optional Stage 2 confirmed-entrance provider overrides representative point.
  const entranceProvider = {
    getEntrance(key) {
      if (key === 'site:83') {
        return { lat: 48.8044, lon: 2.1219, label: 'Cour d’Honneur Gate', source: 'osm-entrance', verified: true }
      }
      return null
    },
  }

  const resolvedVersailles = resolveStopRoutingPoint(state.trips[0].stops[0], entranceProvider)
  assert.equal(resolvedVersailles.source, 'verified-entrance')
  assert.deepEqual(resolvedVersailles.point, { lat: 48.8044, lon: 2.1219 })
  assert.equal(findUnconfirmedStops(state.trips[0].stops, entranceProvider).length, 1)

  // Client refuses to route while city-only stop is unconfirmed.
  await assert.rejects(
    () =>
      calculateOnlineRoute({
        tripId,
        mode: 'walking',
        stops: state.trips[0].stops,
        entranceProvider,
        fetchImpl: appFetch,
      }),
    CityConfirmationRequiredError,
  )

  // Server ALSO enforces city-only confirmation if called directly.
  const serverRejectRes = makeRes()
  await routingHandler(
    makeReq({
      method: 'POST',
      url: '/api/routes/calculate',
      headers: { cookie: jar.cookie },
      body: { mode: 'walking', stops: state.trips[0].stops },
    }),
    serverRejectRes,
  )
  assert.equal(serverRejectRes.statusCode, 400)
  assert.equal(serverRejectRes.json().code, 'CITY_CONFIRMATION_REQUIRED')

  // User explicitly confirms coordinates for the city-only stop.
  const cityStopId = state.trips[0].stops[1].id
  state = confirmCityOnlyStop(state, tripId, cityStopId, { lat: 48.8145, lon: 2.1142 })
  assert.equal(findUnconfirmedStops(state.trips[0].stops, entranceProvider).length, 0)

  // Straight-line summary computed cleanly and separately from routed metrics.
  const straight = computeStraightLineSummary(state.trips[0].stops, entranceProvider)
  assert.equal(straight.legs.length, 1)
  assert.ok(straight.totalStraightLineKm > 1 && straight.totalStraightLineKm < 2)

  // Calculate online walking route via OpenRouteService.
  const route = await calculateOnlineRoute({
    tripId,
    name: 'Versailles Walk',
    mode: 'walking',
    stops: state.trips[0].stops,
    entranceProvider,
    fetchImpl: appFetch,
  })

  // Confirm ORS received verified entrance coordinates (2.1219, 48.8044), not generic centroid (2.1204, 48.8049)!
  assert.equal(orsRequests.length, 1)
  assert.equal(orsRequests[0].url, `${ORS_DIRECTIONS_BASE}/foot-walking/geojson`)
  assert.equal(orsRequests[0].headers.Authorization, 'ors-super-secret-token-42')
  assert.deepEqual(orsRequests[0].body.coordinates[0], [2.1219, 48.8044])

  // Confirm routed metrics are strictly distinct from straight-line metrics.
  assert.equal(route.totalRoutedDistanceKm, 2.45)
  assert.equal(route.totalRoutedDurationMin, 31)
  assert.ok(route.totalStraightLineDistanceKm < route.totalRoutedDistanceKm)
  assert.equal(route.legs[0].fromSource, 'verified-entrance')
  assert.equal(route.legs[0].toSource, 'confirmed-city-centre')
  assert.equal(route.legs[0].steps.length, 2)

  // Confirm CC BY 4.0 attribution and savePermitted metadata.
  assert.equal(route.attribution.provider, 'openrouteservice')
  assert.equal(route.attribution.license, 'CC BY 4.0')
  assert.equal(route.attribution.savePermitted, true)
  assert.ok(route.attribution.text.includes('openrouteservice.org'))
  assert.ok(route.attribution.text.includes('OpenStreetMap'))

  // Save permitted route to server & local cache.
  const storage = createMemoryBrowserStorage()
  const savedRoutes = await saveRoute({ userId: user.id, route, fetchImpl: appFetch, storage })
  assert.equal(savedRoutes.length, 1)

  // Server rejects saving a route whose attribution does not permit saving.
  const unpermittedRes = makeRes()
  await routingHandler(
    makeReq({
      method: 'POST',
      url: '/api/routes/saved',
      headers: { cookie: jar.cookie },
      body: { route: { ...route, attribution: { ...route.attribution, savePermitted: false } } },
    }),
    unpermittedRes,
  )
  assert.equal(unpermittedRes.statusCode, 400)
  assert.equal(unpermittedRes.json().code, 'ROUTE_SAVE_NOT_PERMITTED')

  // Fresh route is NOT stale; changing mode, reordering stops, or adding a stop flags it as STALE!
  assert.equal(isRouteStale(route, state.trips[0].stops, { expectedMode: 'walking', entranceProvider }).stale, false)
  assert.equal(isRouteStale(route, state.trips[0].stops, { expectedMode: 'driving', entranceProvider }).stale, true)

  const reordered = reorderTripStop(state, tripId, 0, 1)
  const staleAfterReorder = isRouteStale(route, reordered.trips[0].stops, { entranceProvider })
  assert.equal(staleAfterReorder.stale, true)
  assert.match(staleAfterReorder.reason, /order/i)

  const addedStop = addStopToTrip(state, tripId, {
    key: 'site:600',
    name: 'Paris, Banks of the Seine',
    kind: 'UNESCO',
    point: { lat: 48.8566, lon: 2.3522 },
  })
  assert.equal(isRouteStale(route, addedStop.trips[0].stops, { entranceProvider }).stale, true)

  // GeoJSON overlay & external map links (Google, Apple, OpenStreetMap).
  const geojson = routeToGeoJSON(route, { stale: true })
  assert.equal(geojson.features.length, 3) // 1 LineString + 2 numbered stop points
  assert.equal(geojson.features[0].properties.stale, 1)
  const bounds = computeRouteBounds(route)
  assert.ok(bounds && bounds[0][0] <= bounds[1][0] && bounds[0][1] <= bounds[1][1])

  const stopLinks = buildExternalStopLinks(state.trips[0].stops[0], entranceProvider)
  assert.ok(decodeURIComponent(stopLinks.googleMaps).includes('48.8044,2.1219'))
  assert.ok(stopLinks.appleMaps.includes('ll=48.8044,2.1219'))
  assert.ok(stopLinks.openStreetMap.includes('mlat=48.8044&mlon=2.1219'))

  const routeLinks = buildExternalRouteLinks(state.trips[0].stops, 'driving', entranceProvider)
  assert.ok(routeLinks?.googleMaps.includes('travelmode=driving'))
  assert.ok(routeLinks?.appleMaps.includes('dirflg=d'))
  assert.ok(routeLinks?.openStreetMap.includes('fossgis_osrm_car'))

  // Secret redaction when ORS fails.
  const failingRouter = createRoutingHandler({
    env,
    store,
    fetchImpl: async () => {
      throw new Error(`Upstream rejected key ${env.ORS_API_KEY}`)
    },
  })
  const errRes = makeRes()
  await failingRouter(
    makeReq({
      method: 'POST',
      url: '/api/routes/calculate',
      headers: { cookie: jar.cookie },
      body: { mode: 'walking', stops: state.trips[0].stops },
    }),
    errRes,
  )
  assert.equal(errRes.statusCode, 502)
  assert.ok(!errRes.text().includes(env.ORS_API_KEY))
  assert.ok(errRes.text().includes('[REDACTED]'))
})

test('optional self-hosted Valhalla provider decodes polyline6 geometry and includes ODbL attribution', async () => {
  const store = createMemoryPrivateStore()
  const env = {
    PRIVATE_SESSION_SECRET: 'valhalla-secret-111',
    INVITE_CODES: 'VAL-PASS',
    VALHALLA_URL: 'https://valhalla.internal.example',
  }
  const authHandler = createAuthHandler({ env, store })
  const regRes = makeRes()
  await authHandler(
    makeReq({ method: 'POST', url: '/api/auth/register', body: { email: 'val@example.com', password: 'password123', inviteCode: 'VAL-PASS' } }),
    regRes,
  )
  const cookie = extractCookiePair(regRes.getHeader('set-cookie'))

  // Encode two coordinates in polyline6: (0, 0) -> (0.01, 0.01) => delta +10000 => zigzag 20000
  const decoded = decodePolyline6('??')
  assert.deepEqual(decoded, [[0, 0]])

  const routingHandler = createRoutingHandler({
    env,
    store,
    fetchImpl: async (url) => {
      assert.equal(url, 'https://valhalla.internal.example/route')
      return new Response(
        JSON.stringify({
          trip: {
            legs: [
              {
                shape: '??_ibE_ibE',
                summary: { length: 12.4, time: 960 },
                maneuvers: [
                  { instruction: 'Drive north on D10', length: 12.4, time: 960, street_names: ['D10'] },
                ],
              },
            ],
          },
        }),
        { status: 200 },
      )
    },
  })

  const res = makeRes()
  await routingHandler(
    makeReq({
      method: 'POST',
      url: '/api/routes/calculate',
      headers: { cookie },
      body: {
        mode: 'driving',
        stops: [
          { key: 'site:1', name: 'Stop A', point: { lat: 48.8, lon: 2.1 } },
          { key: 'site:2', name: 'Stop B', point: { lat: 48.9, lon: 2.2 } },
        ],
      },
    }),
    res,
  )
  assert.equal(res.statusCode, 200)
  const { route } = res.json()
  assert.equal(route.attribution.provider, 'valhalla')
  assert.equal(route.attribution.license, 'ODbL 1.0')
  assert.equal(route.attribution.savePermitted, true)
  assert.equal(route.geometry.type, 'LineString')
  assert.equal(route.geometry.coordinates.length, 2)
  assert.equal(route.totalRoutedDistanceKm, 12.4)
  assert.equal(route.totalRoutedDurationMin, 16)
})

test('Stage 2 verified entrances from local-features.json wire directly into Stage 3A routing via getPreferredRoutingPoint', async () => {
  const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..')
  const sites = JSON.parse(await readFile(join(rootDir, 'public/data/sites.core.json'), 'utf8'))
  const localDataset = JSON.parse(await readFile(join(rootDir, 'public/data/local-features.json'), 'utf8'))
  const features = localDataset.features

  const provider = createLocalFeaturesEntranceProvider(features, sites)
  const versailles = sites.find((s) => s.id === '83')
  const rome = sites.find((s) => s.id === '91')
  const prague = sites.find((s) => s.id === '616')
  assert.ok(versailles && rome && prague)

  // Verify provider matches Stage 2's getPreferredRoutingPoint for Versailles, Rome, and Prague.
  for (const site of [versailles, rome, prague]) {
    const preferred = getPreferredRoutingPoint(site, features)
    assert.equal(preferred.precision, 'verified-entrance')
    assert.ok(preferred.point)
    const stop = {
      id: `stop_${site.id}`,
      key: `site:${site.id}`,
      name: site.name,
      kind: 'UNESCO',
      url: site.unescoUrl,
      point: site.representative,
      locationPrecision: 'confirmed',
      notes: '',
      revision: 1,
      addedAt: '2026-12-28T18:00:00.000Z',
      updatedAt: '2026-12-28T18:00:00.000Z',
    }
    const resolved = resolveStopRoutingPoint(stop, provider)
    assert.equal(resolved.source, 'verified-entrance')
    assert.deepEqual(resolved.point, preferred.point)
    assert.equal(resolved.entranceLabel, preferred.label)
  }

  // City-only MICHELIN suggestion stays unconfirmed even when local features are loaded.
  const cityOnlyStop = {
    id: 'stop_city',
    key: 'Restaurant:paris-bistro',
    name: 'Paris Bistro',
    kind: 'Restaurant',
    url: 'https://guide.michelin.com',
    city: 'Paris',
    locationPrecision: 'city-only',
    cityOnlyConfirmed: false,
    notes: '',
    revision: 1,
    addedAt: '2026-12-28T18:00:00.000Z',
    updatedAt: '2026-12-28T18:00:00.000Z',
  }
  assert.equal(resolveStopRoutingPoint(cityOnlyStop, provider).needsConfirmation, true)

  // End-to-end online route between Versailles and Rome uses real Stage 2 verified entrance coordinates.
  const store = createMemoryPrivateStore()
  const env = {
    PRIVATE_SESSION_SECRET: 'stage2-stage3-bridge-secret',
    INVITE_CODES: 'BRIDGE-2026',
    ORS_API_KEY: 'ors-bridge-key',
  }
  const authHandler = createAuthHandler({ env, store })
  const tripsHandler = createTripsHandler({ env, store })
  const sentCoords = []
  const routingHandler = createRoutingHandler({
    env,
    store,
    fetchImpl: async (url, init) => {
      assert.equal(url, `${ORS_DIRECTIONS_BASE}/driving-car/geojson`)
      const parsed = JSON.parse(init.body)
      sentCoords.push(parsed.coordinates)
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'LineString', coordinates: parsed.coordinates },
              properties: {
                segments: [{ distance: 1420000, duration: 50400, steps: [{ instruction: 'Drive southeast', distance: 1420000, duration: 50400 }] }],
              },
            },
          ],
        }),
        { status: 200 },
      )
    },
  })

  const jar = { cookie: '' }
  const appFetch = createHandlerFetch({ authHandler, tripsHandler, routingHandler }, jar)
  await appFetch('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email: 'bridge@example.com', password: 'password123', inviteCode: 'BRIDGE-2026' }),
  })

  let state = createTrip(createEmptyPersonalState(), 'Europe Grand Tour').state
  const tripId = state.trips[0].id
  state = addStopToTrip(state, tripId, {
    key: `site:${versailles.id}`,
    name: versailles.name,
    kind: 'UNESCO',
    point: versailles.representative,
    url: versailles.unescoUrl,
  })
  state = addStopToTrip(state, tripId, {
    key: `site:${rome.id}`,
    name: rome.name,
    kind: 'UNESCO',
    point: rome.representative,
    url: rome.unescoUrl,
  })

  const route = await calculateOnlineRoute({
    tripId,
    mode: 'driving',
    stops: state.trips[0].stops,
    entranceProvider: provider,
    fetchImpl: appFetch,
  })
  const expectedStart = getPreferredRoutingPoint(versailles, features).point
  const expectedEnd = getPreferredRoutingPoint(rome, features).point
  assert.deepEqual(sentCoords[0], [
    [expectedStart.lon, expectedStart.lat],
    [expectedEnd.lon, expectedEnd.lat],
  ])
  assert.equal(route.legs[0].fromSource, 'verified-entrance')
  assert.equal(route.legs[0].toSource, 'verified-entrance')
})

test('unconfigured routing stays private, reports availability without a key, and returns a visitor sentence', async () => {
  const store = createMemoryPrivateStore()
  const env = {
    PRIVATE_SESSION_SECRET: 'unconfigured-route-secret',
    INVITE_CODES: 'ROUTE-OFF',
  }
  const authHandler = createAuthHandler({ env, store })
  const routingHandler = createRoutingHandler({ env, store })
  const vercelRoutes = createVercelRoutesEndpoint({ env, store })

  const statusRes = makeRes()
  await routingHandler(makeReq({ method: 'GET', url: '/api/routes/status' }), statusRes)
  assert.equal(statusRes.statusCode, 200)
  assert.equal(statusRes.json().available, false)
  assert.equal(JSON.stringify(statusRes.json()).includes('ORS_API_KEY'), false)
  assert.equal(JSON.stringify(statusRes.json()).includes('VALHALLA_URL'), false)

  const vercelStatus = makeRes()
  await vercelRoutes(makeReq({ method: 'GET', url: '/status', query: { route: 'status' } }), vercelStatus)
  assert.equal(vercelStatus.statusCode, 200)
  assert.equal(vercelStatus.json().available, false)

  const available = await fetchRoutingAvailability({
    fetchImpl: async (url) => {
      const res = makeRes()
      await routingHandler(makeReq({ method: 'GET', url: String(url) }), res)
      return new Response(res.text(), { status: res.statusCode, headers: { 'Content-Type': 'application/json' } })
    },
  })
  assert.equal(available, false)

  const mapped = visitorRouteErrorMessage(
    'Online routing is not configured. Set ORS_API_KEY (OpenRouteService, CC BY 4.0) or VALHALLA_URL on the server.',
    { status: 503, code: 'ROUTING_UNCONFIGURED' },
  )
  assert.equal(mapped, ROUTING_UNAVAILABLE_MESSAGE)
  assert.equal(mapped.includes('ORS_API_KEY'), false)
  assert.equal(mapped.includes('VALHALLA_URL'), false)

  const regRes = makeRes()
  await authHandler(
    makeReq({
      method: 'POST',
      url: '/api/auth/register',
      body: { email: 'offline-route@example.com', password: 'password123', inviteCode: 'ROUTE-OFF' },
    }),
    regRes,
  )
  const cookie = extractCookiePair(regRes.getHeader('set-cookie'))
  const calcRes = makeRes()
  await routingHandler(
    makeReq({
      method: 'POST',
      url: '/api/routes/calculate',
      headers: { cookie },
      body: {
        mode: 'walking',
        stops: [
          { key: 'site:131', name: 'City of Valletta', point: { lat: 35.90056, lon: 14.51444 } },
          { key: 'site:130', name: 'Ħal Saflieni Hypogeum', point: { lat: 35.86959, lon: 14.5068833733 } },
        ],
      },
    }),
    calcRes,
  )
  assert.equal(calcRes.statusCode, 503)
  assert.equal(calcRes.json().code, 'ROUTING_UNCONFIGURED')
  assert.equal(calcRes.json().error, ROUTING_UNAVAILABLE_MESSAGE)
  assert.equal(calcRes.text().includes('ORS_API_KEY'), false)
  assert.equal(calcRes.text().includes('VALHALLA_URL'), false)
})

test('configured routing status is public and does not reveal the key', async () => {
  const store = createMemoryPrivateStore()
  const env = {
    PRIVATE_SESSION_SECRET: 'configured-route-secret',
    ORS_API_KEY: 'ors-status-secret-key',
  }
  const routingHandler = createRoutingHandler({ env, store })
  const statusRes = makeRes()
  await routingHandler(makeReq({ method: 'GET', url: '/api/routes/status' }), statusRes)
  assert.equal(statusRes.statusCode, 200)
  assert.equal(statusRes.json().available, true)
  assert.equal(statusRes.text().includes(env.ORS_API_KEY), false)
})
