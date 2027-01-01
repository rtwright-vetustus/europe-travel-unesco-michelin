import { useCallback, useEffect, useRef, useState } from 'react'
import {
  fetchSession,
  readOfflineActiveUser,
  registerWithInvite,
  signIn as signInRequest,
  signOut as signOutRequest,
  subscribeAuthBroadcast,
  type AuthUser,
  type SessionState,
} from './auth'
import {
  calculateOnlineRoute,
  deleteSavedRoute,
  fetchSavedRoutes,
  readCachedUserRoutes,
  saveRoute,
  type ConfirmedEntranceProvider,
  type PlannedRoute,
  type RouteMode,
  type SavedRoute,
} from './routing'
import {
  createEmptyPersonalState,
  enqueueLocalMutation,
  fetchCompanionTrips,
  hasMigratedLegacyForUser,
  markLegacyMigratedForUser,
  mergeCompanionTrips,
  mergePersonalStates,
  migrateLegacyStops,
  pushCompanionTripEdits,
  readCachedPersonalState,
  readGuestPersonalState,
  readLegacyStopsFromStorage,
  readOfflineQueue,
  resolvePersonalSyncConflict,
  syncPersonalState,
  writeCachedPersonalState,
  writeGuestPersonalState,
  type PersonalTravelState,
  type SyncConflict,
} from './trips'

export type SyncBannerState = {
  state: 'idle' | 'syncing' | 'synced' | 'offline' | 'queued' | 'conflict' | 'error'
  message: string
  pendingCount: number
}

function personalStateHasData(state: PersonalTravelState | null | undefined): boolean {
  if (!state) return false
  return Boolean(
    state.trips.length ||
      state.savedPlaces.length ||
      Object.keys(state.visitedPlaces || {}).length,
  )
}

function consumeGuestStateIntoUser(userId: string): {
  imported: boolean
  conflictLocal: PersonalTravelState | null
} {
  const guest = readGuestPersonalState()
  if (!personalStateHasData(guest)) return { imported: false, conflictLocal: null }
  const cached = readCachedPersonalState(userId)
  if (!personalStateHasData(cached)) {
    const next = mergePersonalStates(guest!, cached ?? createEmptyPersonalState())
    writeCachedPersonalState(userId, next)
    enqueueLocalMutation(userId, {
      kind: 'import-guest',
      summary: 'Imported trips saved on this device before sign-in.',
      nextState: next,
    })
    return { imported: true, conflictLocal: null }
  }
  return { imported: false, conflictLocal: mergePersonalStates(guest!, cached!) }
}

function loadInitialGuestState(): PersonalTravelState {
  const cached = readGuestPersonalState()
  const legacy = readLegacyStopsFromStorage()
  if (legacy.length > 0) {
    const migrated = migrateLegacyStops(legacy, { existingState: cached ?? undefined })
    if (migrated.importedCount > 0) {
      writeGuestPersonalState(migrated.state)
      return migrated.state
    }
  }
  return cached ?? createEmptyPersonalState()
}

export function usePersonalTravel(options: {
  onAuthChange?: (user: AuthUser | null) => void
  entranceProvider?: ConfirmedEntranceProvider
} = {}) {
  const [session, setSession] = useState<SessionState>({
    authenticated: false,
    configured: false,
    invitesConfigured: false,
    user: null,
  })
  const [sessionLoading, setSessionLoading] = useState(true)
  const [travelState, setTravelState] = useState<PersonalTravelState>(loadInitialGuestState)
  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>([])
  const [activeRoute, setActiveRoute] = useState<PlannedRoute | null>(null)
  const [routeFitKey, setRouteFitKey] = useState(0)
  const [syncConflict, setSyncConflict] = useState<SyncConflict | null>(null)
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  )
  const [syncBanner, setSyncBanner] = useState<SyncBannerState>({
    state: 'idle',
    message: '',
    pendingCount: 0,
  })

  const onAuthChangeRef = useRef(options.onAuthChange)
  useEffect(() => {
    onAuthChangeRef.current = options.onAuthChange
  }, [options.onAuthChange])
  const userIdRef = useRef<string | null>(null)
  const authEpochRef = useRef(0)
  const companionRevisionsRef = useRef(new Map<string, number>())

  const runSyncForUser = useCallback(async (userId: string) => {
    setSyncBanner((current) => ({
      ...current,
      state: 'syncing',
      message: 'Syncing trips…',
    }))

    const result = await syncPersonalState({ userId })
    if (userIdRef.current !== userId) return

    if (result.status === 'synced') {
      let nextState = result.state
      // One-time lossless migration of legacy wright.travel.stops.v1 bookmarks on first sign-in.
      if (!hasMigratedLegacyForUser(userId)) {
        const legacy = readLegacyStopsFromStorage()
        markLegacyMigratedForUser(userId)
        if (legacy.length > 0) {
          const migrated = migrateLegacyStops(legacy, { existingState: nextState })
          if (migrated.importedCount > 0) {
            nextState = migrated.state
            enqueueLocalMutation(userId, {
              kind: 'migrate-legacy-v1',
              summary: `Migrated ${migrated.importedCount} saved bookmark(s) from this device.`,
              nextState,
            })
            const pushResult = await syncPersonalState({ userId })
            if (pushResult.status === 'synced') {
              nextState = pushResult.state
            } else if (pushResult.status === 'conflict') {
              setSyncConflict(pushResult.conflict)
              setSyncBanner({
                state: 'conflict',
                message: 'Conflict detected while syncing migrated bookmarks.',
                pendingCount: pushResult.pendingCount,
              })
              setTravelState(nextState)
              return
            }
          }
        }
      }
      const companionRecords = await fetchCompanionTrips()
      if (userIdRef.current !== userId) return
      for (const record of companionRecords) {
        companionRevisionsRef.current.set(record.tripId, record.revision)
      }
      nextState = mergeCompanionTrips(nextState, companionRecords, userId)
      writeCachedPersonalState(userId, nextState)
      setTravelState(nextState)
      setSyncConflict(null)
      if (personalStateHasData(readGuestPersonalState())) {
        writeGuestPersonalState(createEmptyPersonalState())
      }
      setSyncBanner({
        state: 'synced',
        message: 'All trips synced.',
        pendingCount: 0,
      })
      const routes = await fetchSavedRoutes({ userId })
      if (userIdRef.current === userId) {
        setSavedRoutes(routes)
      }
      return
    }

    if (result.status === 'conflict') {
      setSyncConflict(result.conflict)
      setSyncBanner({
        state: 'conflict',
        message: 'Sync conflict detected — choose how to resolve.',
        pendingCount: result.pendingCount,
      })
      return
    }

    if (result.status === 'queued') {
      setTravelState(result.state)
      setSyncBanner({
        state: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'queued',
        message: result.reason,
        pendingCount: result.pendingCount,
      })
      return
    }

    setSyncBanner({
      state: 'error',
      message: result.error,
      pendingCount: readOfflineQueue(userId).length,
    })
  }, [])

  const applySessionResult = useCallback(
    (nextSession: SessionState) => {
      setSession(nextSession)
      if (nextSession.authenticated && nextSession.user) {
        const userId = nextSession.user.id
        userIdRef.current = userId
        const guestMerge = consumeGuestStateIntoUser(userId)
        if (guestMerge.conflictLocal) {
          writeCachedPersonalState(userId, guestMerge.conflictLocal)
          enqueueLocalMutation(userId, {
            kind: 'import-guest',
            summary: 'Imported guest trips from this device.',
            nextState: guestMerge.conflictLocal,
          })
        }
        const cached = readCachedPersonalState(userId)
        if (guestMerge.conflictLocal) {
          setTravelState(guestMerge.conflictLocal)
        } else if (cached) {
          setTravelState(cached)
        }
        setSavedRoutes(readCachedUserRoutes(userId))
        void runSyncForUser(userId)
      } else {
        userIdRef.current = null
      }
    },
    [runSyncForUser],
  )

  const restoreOfflineSession = useCallback(() => {
    const offlineUser = readOfflineActiveUser()
    if (!offlineUser) return
    userIdRef.current = offlineUser.id
    setSession({
      authenticated: true,
      configured: true,
      invitesConfigured: false,
      user: offlineUser,
    })
    const cached = readCachedPersonalState(offlineUser.id)
    if (cached) setTravelState(cached)
    setSavedRoutes(readCachedUserRoutes(offlineUser.id))
    const pending = readOfflineQueue(offlineUser.id).length
    setSyncBanner({
      state: 'offline',
      message: 'Offline — showing saved trips and routes cached on this device.',
      pendingCount: pending,
    })
  }, [])

  // Initial session check
  useEffect(() => {
    let active = true
    const epoch = authEpochRef.current
    fetchSession()
      .then((nextSession) => {
        if (!active || epoch !== authEpochRef.current) return
        applySessionResult(nextSession)
      })
      .catch(() => {
        if (!active || epoch !== authEpochRef.current) return
        restoreOfflineSession()
      })
      .finally(() => {
        if (active) setSessionLoading(false)
      })
    return () => {
      active = false
    }
  }, [applySessionResult, restoreOfflineSession])

  // Online/offline listeners to re-verify session and replay queued offline edits automatically on reconnect
  useEffect(() => {
    const handleOnline = () => {
      setOnline(true)
      const epoch = authEpochRef.current
      fetchSession()
        .then((nextSession) => {
          if (epoch !== authEpochRef.current) return
          applySessionResult(nextSession)
        })
        .catch(() => {
          if (epoch !== authEpochRef.current) return
          restoreOfflineSession()
        })
    }
    const handleOffline = () => {
      setOnline(false)
      const pending = userIdRef.current ? readOfflineQueue(userIdRef.current).length : 0
      setSyncBanner({
        state: 'offline',
        message: 'Offline — trip edits will queue locally until you reconnect.',
        pendingCount: pending,
      })
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [applySessionResult, restoreOfflineSession])

  const commitTravelState = useCallback(
    (updater: (current: PersonalTravelState) => PersonalTravelState, kind: string, summary: string) => {
      setTravelState((current) => {
        const next = updater(current)
        const userId = userIdRef.current
        if (userId) {
          const queue = enqueueLocalMutation(userId, { kind, summary, nextState: next })
          setSyncBanner({
            state: online ? 'syncing' : 'offline',
            message: online ? 'Syncing change…' : 'Saved locally — queued for sync.',
            pendingCount: queue.length,
          })
          if (online) {
            void (async () => {
              const pushed = await pushCompanionTripEdits({
                userId,
                state: next,
                revisions: companionRevisionsRef.current,
              })
              companionRevisionsRef.current = pushed.revisions
              if (pushed.conflictTrip) {
                setTravelState((current) => ({
                  ...current,
                  trips: current.trips.map((trip) => (trip.id === pushed.conflictTrip!.id ? pushed.conflictTrip! : trip)),
                }))
                setSyncBanner({
                  state: 'conflict',
                  message: 'This shared trip was modified on another device. The latest shared copy is now open.',
                  pendingCount: 0,
                })
              }
              await runSyncForUser(userId)
            })()
          }
        } else {
          writeGuestPersonalState(next)
        }
        return next
      })
    },
    [online, runSyncForUser],
  )

  const handleSignIn = useCallback(
    async (input: { email: string; password: string }) => {
      const user = await signInRequest(input)
      userIdRef.current = user.id
      setSession((current) => ({ ...current, authenticated: true, configured: true, user }))
      const guestMerge = consumeGuestStateIntoUser(user.id)
      if (guestMerge.conflictLocal) {
        writeCachedPersonalState(user.id, guestMerge.conflictLocal)
        enqueueLocalMutation(user.id, {
          kind: 'import-guest',
          summary: 'Imported guest trips from this device.',
          nextState: guestMerge.conflictLocal,
        })
      }
      const cached = readCachedPersonalState(user.id)
      setTravelState(guestMerge.conflictLocal ?? cached ?? createEmptyPersonalState())
      setSavedRoutes(readCachedUserRoutes(user.id))
      setActiveRoute(null)
      setSyncConflict(null)
      onAuthChangeRef.current?.(user)
      await runSyncForUser(user.id)
      return user
    },
    [runSyncForUser],
  )

  const handleRegister = useCallback(
    async (input: { email: string; password: string; displayName?: string; inviteCode: string }) => {
      const user = await registerWithInvite(input)
      userIdRef.current = user.id
      setSession((current) => ({ ...current, authenticated: true, configured: true, user }))
      const guestMerge = consumeGuestStateIntoUser(user.id)
      if (guestMerge.conflictLocal) {
        writeCachedPersonalState(user.id, guestMerge.conflictLocal)
        enqueueLocalMutation(user.id, {
          kind: 'import-guest',
          summary: 'Imported guest trips from this device.',
          nextState: guestMerge.conflictLocal,
        })
      }
      const cached = readCachedPersonalState(user.id)
      setTravelState(guestMerge.conflictLocal ?? cached ?? createEmptyPersonalState())
      setSavedRoutes([])
      setActiveRoute(null)
      setSyncConflict(null)
      onAuthChangeRef.current?.(user)
      await runSyncForUser(user.id)
      return user
    },
    [runSyncForUser],
  )

  const applySignedOutLocally = useCallback((message: string) => {
    authEpochRef.current += 1
    userIdRef.current = null
    setSession((current) => ({ ...current, authenticated: false, user: null }))
    setTravelState(loadInitialGuestState())
    setSavedRoutes([])
    setActiveRoute(null)
    setSyncConflict(null)
    setSyncBanner({
      state: 'idle',
      message,
      pendingCount: 0,
    })
    onAuthChangeRef.current?.(null)
  }, [])

  const handleSignOut = useCallback(async () => {
    const previousUserId = userIdRef.current
    userIdRef.current = null
    await signOutRequest({ userId: previousUserId })
    applySignedOutLocally('Signed out. Account cache cleared from this device.')
  }, [applySignedOutLocally])

  // Other tabs keep React state after this tab signs out unless they hear the broadcast.
  useEffect(() => {
    return subscribeAuthBroadcast((event) => {
      if (event.type !== 'sign-out') return
      applySignedOutLocally('Signed out in another tab. Account cache cleared from this device.')
    })
  }, [applySignedOutLocally])

  const handleSyncNow = useCallback(async () => {
    if (!userIdRef.current) return
    await runSyncForUser(userIdRef.current)
  }, [runSyncForUser])

  const handleResolveConflict = useCallback(
    async (choice: 'keep-local' | 'keep-server' | 'merge-both') => {
      const userId = userIdRef.current
      if (!userId || !syncConflict) return
      setSyncBanner({ state: 'syncing', message: 'Resolving conflict…', pendingCount: 1 })
      const result = await resolvePersonalSyncConflict({
        userId,
        choice,
        conflict: syncConflict,
      })
      if (result.status === 'synced') {
        setTravelState(result.state)
        setSyncConflict(null)
        setSyncBanner({ state: 'synced', message: 'Conflict resolved and synced.', pendingCount: 0 })
      } else if (result.status === 'queued') {
        setTravelState(result.state)
        setSyncBanner({
          state: 'queued',
          message: result.reason,
          pendingCount: result.pendingCount,
        })
      }
    },
    [syncConflict],
  )

  const handleImportLegacyBookmarks = useCallback(() => {
    const legacy = readLegacyStopsFromStorage()
    if (!legacy.length) return 0
    let imported = 0
    commitTravelState(
      (current) => {
        const result = migrateLegacyStops(legacy, { existingState: current })
        imported = result.importedCount
        return result.state
      },
      'import-legacy',
      'Imported device bookmarks',
    )
    return imported
  }, [commitTravelState])

  const handleCalculateRoute = useCallback(
    async (tripId: string, mode: RouteMode, name?: string) => {
      const trip = travelState.trips.find((item) => item.id === tripId)
      if (!trip) throw new Error('Select a trip first.')
      const route = await calculateOnlineRoute({
        tripId: trip.id,
        name: name || `${trip.name} (${mode})`,
        mode,
        stops: trip.stops,
        entranceProvider: options.entranceProvider,
      })
      setActiveRoute(route)
      setRouteFitKey((key) => key + 1)
      return route
    },
    [travelState.trips, options.entranceProvider],
  )

  const handleSaveRoute = useCallback(async (route: PlannedRoute) => {
    const userId = userIdRef.current
    if (!userId) {
      throw new Error('Sign in to save routes to your account.')
    }
    const nextRoutes = await saveRoute({ userId, route })
    setSavedRoutes(nextRoutes)
    return nextRoutes
  }, [])

  const handleDeleteSavedRoute = useCallback(async (routeId: string) => {
    const userId = userIdRef.current
    if (!userId) return
    const nextRoutes = await deleteSavedRoute({ userId, routeId })
    setSavedRoutes(nextRoutes)
    setActiveRoute((current) => (current?.id === routeId ? null : current))
  }, [])

  const showRouteOnMap = useCallback((route: PlannedRoute | null) => {
    setActiveRoute(route)
    if (route) {
      setRouteFitKey((key) => key + 1)
    }
  }, [])

  return {
    session,
    sessionLoading,
    online,
    travelState,
    savedRoutes,
    activeRoute,
    routeFitKey,
    syncBanner,
    syncConflict,
    commitTravelState,
    signIn: handleSignIn,
    register: handleRegister,
    signOut: handleSignOut,
    syncNow: handleSyncNow,
    resolveConflict: handleResolveConflict,
    importLegacyBookmarks: handleImportLegacyBookmarks,
    calculateRoute: handleCalculateRoute,
    saveRoute: handleSaveRoute,
    deleteSavedRoute: handleDeleteSavedRoute,
    showRouteOnMap,
  }
}
