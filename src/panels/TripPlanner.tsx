import { useEffect, useMemo, useState } from 'react'
import { Icon } from '../Icon'
import type { SessionState } from '../data/auth'
import type { ArchaeologySite } from '../data/archaeologyTypes'
import type { Garage } from '../data/garageTypes'
import { garagePlaceKey } from '../data/placeKeys'
import type { Park } from '../data/loadParks'
import {
  buildExternalRouteLinks,
  buildExternalStopLinks,
  CityConfirmationRequiredError,
  computeStraightLineSummary,
  fetchRoutingAvailability,
  findUnconfirmedStops,
  formatRouteDistance,
  formatRouteDuration,
  isRouteStale,
  ROUTING_UNAVAILABLE_MESSAGE,
  visitorRouteErrorMessage,
  lookupConfirmedEntrance,
  resolveStopRoutingPoint,
  type ConfirmedEntranceProvider,
  type PlannedRoute,
  type RouteMode,
  type SavedRoute,
} from '../data/routing'
import {
  addStopToTrip,
  addTripDay,
  confirmCityOnlyStop,
  createTrip,
  deleteTrip,
  markPlaceVisited,
  moveStopToDay,
  readLegacyStopsFromStorage,
  removeSavedPlace,
  removeStopFromTrip,
  renameTrip,
  reorderStopInDay,
  selectActiveTrip,
  unmarkPlaceVisited,
  type PersonalTravelState,
  type SyncConflict,
  type TripStop,
} from '../data/trips'
import type { Site } from '../data/types'
import {
  MISSING_LOCAL_TRIP_NOTICE,
  requestedTripIsMissing,
  SIGNED_OUT_SHARE_NOTICE,
} from '../data/travelUrl'
import type { SyncBannerState } from '../data/usePersonalTravel'
import { DaySuggestions } from './DaySuggestions'
import { PassportPanel } from './PassportPanel'
import { TripRecap } from './TripRecap'
import './personal.css'

type Props = {
  session: SessionState
  sessionLoading?: boolean
  requestedTripId?: string
  online: boolean
  travelState: PersonalTravelState
  savedRoutes: SavedRoute[]
  activeRoute: PlannedRoute | null
  syncBanner: SyncBannerState
  syncConflict: SyncConflict | null
  sites: Site[]
  passportSites?: Site[]
  parks: Park[]
  archaeology?: ArchaeologySite[]
  garages?: Garage[]
  selectedSite: Site | null
  selectedPark: Park | null
  entranceProvider?: ConfirmedEntranceProvider
  onCommit: (
    updater: (current: PersonalTravelState) => PersonalTravelState,
    kind: string,
    summary: string,
  ) => void
  onSyncNow: () => Promise<void>
  onResolveConflict: (choice: 'keep-local' | 'keep-server' | 'merge-both') => Promise<void>
  onImportLegacy: () => number
  onCalculateRoute: (tripId: string, mode: RouteMode, name?: string) => Promise<PlannedRoute>
  onSaveRoute: (route: PlannedRoute) => Promise<SavedRoute[]>
  onDeleteSavedRoute: (routeId: string) => Promise<void>
  onShowRouteOnMap: (route: PlannedRoute | null) => void
  onOpenAccount: () => void
  onClose: () => void
  onSelectSite: (id: string) => void
}

function normalizeSearch(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10)
}

export function TripPlanner({
  session,
  sessionLoading = false,
  requestedTripId = '',
  online,
  travelState,
  savedRoutes,
  activeRoute,
  syncBanner,
  syncConflict,
  sites,
  passportSites,
  parks,
  archaeology = [],
  garages = [],
  selectedSite,
  selectedPark,
  entranceProvider = null,
  onCommit,
  onSyncNow,
  onResolveConflict,
  onImportLegacy,
  onCalculateRoute,
  onSaveRoute,
  onDeleteSavedRoute,
  onShowRouteOnMap,
  onOpenAccount,
  onClose,
  onSelectSite,
}: Props) {
  const [subtab, setSubtab] = useState<'trips' | 'saved' | 'visited' | 'passport'>('trips')
  const [shareNote, setShareNote] = useState('')
  const [shareActive, setShareActive] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteNote, setInviteNote] = useState('')
  const [creatingTrip, setCreatingTrip] = useState(false)
  const [newTripName, setNewTripName] = useState('')
  const [newTripNotes, setNewTripNotes] = useState('')
  const [renamingTrip, setRenamingTrip] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [placeQuery, setPlaceQuery] = useState('')
  const [routeMode, setRouteMode] = useState<RouteMode>('walking')
  const [routingBusy, setRoutingBusy] = useState(false)
  const [routeError, setRouteError] = useState('')
  const [routeMessage, setRouteMessage] = useState('')
  const [routingAvailable, setRoutingAvailable] = useState<boolean | null>(null)
  const [cityConfirmId, setCityConfirmId] = useState<string | null>(null)
  const [confirmLat, setConfirmLat] = useState('')
  const [confirmLon, setConfirmLon] = useState('')
  const [importStatus, setImportStatus] = useState('')

  const missingRequestedTrip = requestedTripIsMissing(
    requestedTripId,
    travelState.trips,
    sessionLoading,
  )

  const activeTrip =
    travelState.trips.find((trip) => trip.id === travelState.activeTripId) ??
    travelState.trips[0] ??
    null

  const legacyStops = readLegacyStopsFromStorage()
  const unimportedLegacyCount = useMemo(() => {
    if (!legacyStops.length) return 0
    const knownKeys = new Set([
      ...travelState.savedPlaces.map((p) => p.key),
      ...travelState.trips.flatMap((t) => t.stops.map((s) => s.key)),
    ])
    return legacyStops.filter((stop) => !knownKeys.has(stop.key)).length
  }, [legacyStops, travelState.savedPlaces, travelState.trips])

  const straightLine = useMemo(
    () => (activeTrip ? computeStraightLineSummary(activeTrip.stops, entranceProvider) : null),
    [activeTrip, entranceProvider],
  )

  const unconfirmedStops = useMemo(
    () => (activeTrip ? findUnconfirmedStops(activeTrip.stops, entranceProvider) : []),
    [activeTrip, entranceProvider],
  )

  const tripRoutes = useMemo(
    () => (activeTrip ? savedRoutes.filter((route) => route.tripId === activeTrip.id) : []),
    [activeTrip, savedRoutes],
  )

  const displayedRoute = useMemo(() => {
    if (activeRoute && activeTrip && activeRoute.tripId === activeTrip.id) return activeRoute
    return tripRoutes[0] ?? null
  }, [activeRoute, activeTrip, tripRoutes])

  const displayedRouteStaleness = useMemo(() => {
    if (!displayedRoute || !activeTrip) return { stale: false }
    return isRouteStale(displayedRoute, activeTrip.stops, {
      expectedMode: routeMode,
      entranceProvider,
    })
  }, [displayedRoute, activeTrip, routeMode, entranceProvider])

  const externalRouteUrls = useMemo(
    () => (activeTrip ? buildExternalRouteLinks(activeTrip.stops, routeMode, entranceProvider) : null),
    [activeTrip, routeMode, entranceProvider],
  )

  const quickSearchMatches = useMemo(() => {
    const q = normalizeSearch(placeQuery.trim())
    if (q.length < 2) return []
    const siteHits = sites
      .filter((site) => site.representative && normalizeSearch(`${site.name} ${site.states.join(' ')}`).includes(q))
      .slice(0, 6)
      .map((site) => ({
        key: `site:${site.id}`,
        name: site.name,
        kind: 'UNESCO' as const,
        point: site.representative!,
        url: site.unescoUrl,
        subtitle: site.states.join(', '),
        locationPrecision: 'confirmed' as const,
      }))
    const parkHits = parks
      .filter((park) => park.representative && normalizeSearch(`${park.nameEnglish || park.name} ${park.countries.join(' ')}`).includes(q))
      .slice(0, 4)
      .map((park) => ({
        key: `park:${park.id}`,
        name: park.nameEnglish || park.name,
        kind: 'Park' as const,
        point: park.representative!,
        url: park.protectedPlanetUrl,
        subtitle: park.countries.join(', '),
        locationPrecision: 'confirmed' as const,
      }))
    const archaeologyHits = archaeology
      .filter((site) => normalizeSearch(`${site.name} ${site.country}`).includes(q))
      .slice(0, 4)
      .map((site) => ({
        key: `arch:${site.id}`,
        name: site.name,
        kind: 'Archaeology' as const,
        point: { lat: site.lat, lon: site.lon },
        url: site.wikipediaUrl || `https://www.wikidata.org/wiki/${site.id}`,
        subtitle: site.country,
        locationPrecision: 'confirmed' as const,
      }))
    const garageHits = garages
      .filter((garage) => normalizeSearch(`${garage.name} ${garage.city} ${garage.country}`).includes(q))
      .slice(0, 4)
      .map((garage) => ({
        key: garagePlaceKey(garage.id),
        name: garage.name,
        kind: 'Garage' as const,
        point: garage.mapped && garage.lat != null && garage.lon != null
          ? { lat: garage.lat, lon: garage.lon }
          : undefined,
        url: garage.website || '',
        subtitle: `${garage.city}, ${garage.country}`,
        city: garage.city,
        locationPrecision: garage.mapped ? garage.coordinatePrecision : 'city-only',
      }))
    return [...siteHits, ...parkHits, ...archaeologyHits, ...garageHits]
  }, [placeQuery, sites, parks, archaeology, garages])

  useEffect(() => {
    let cancelled = false
    void fetchRoutingAvailability().then((available) => {
      if (!cancelled) setRoutingAvailable(available)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const activeTripId = activeTrip?.id ?? ''

  useEffect(() => {
    const controller = new AbortController()
    if (!session.authenticated || !activeTripId) {
      queueMicrotask(() => {
        if (!controller.signal.aborted) setShareActive(false)
      })
      return () => controller.abort()
    }
    void fetch(`/api/trips/share?tripId=${encodeURIComponent(activeTripId)}`, {
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(body.error || 'Could not check the share link.')
        setShareActive(Boolean(body.shared))
      })
      .catch((error: Error) => {
        if (error.name === 'AbortError') return
        setShareActive(false)
      })
    return () => controller.abort()
  }, [session.authenticated, activeTripId])

  const visitedList = useMemo(
    () =>
      Object.values(travelState.visitedPlaces).sort((a, b) =>
        (b.visitedDate || b.updatedAt).localeCompare(a.visitedDate || a.updatedAt),
      ),
    [travelState.visitedPlaces],
  )

  function handleCreateTrip() {
    const trimmed = newTripName.trim()
    if (!trimmed) return
    onCommit(
      (current) => createTrip(current, trimmed, newTripNotes).state,
      'create-trip',
      `Created trip "${trimmed}"`,
    )
    setNewTripName('')
    setNewTripNotes('')
    setCreatingTrip(false)
  }

  function handleRenameTrip() {
    if (!activeTrip || !renameValue.trim()) return
    onCommit(
      (current) => renameTrip(current, activeTrip.id, renameValue),
      'rename-trip',
      `Renamed trip to "${renameValue.trim()}"`,
    )
    setRenamingTrip(false)
  }

  function handleDeleteTrip() {
    if (!activeTrip) return
    if (activeRoute?.tripId === activeTrip.id) onShowRouteOnMap(null)
    onCommit(
      (current) => deleteTrip(current, activeTrip.id),
      'delete-trip',
      `Deleted trip "${activeTrip.name}"`,
    )
  }

  async function handleRunRoute() {
    if (!activeTrip) return
    setRouteError('')
    setRouteMessage('')
    if (routingAvailable !== true) {
      setRouteError(ROUTING_UNAVAILABLE_MESSAGE)
      return
    }
    if (!session.authenticated) {
      setRouteError('Sign in to calculate and save online routes.')
      return
    }
    if (!online) {
      setRouteError('New route calculation requires an internet connection. Saved routes remain available offline.')
      return
    }
    setRoutingBusy(true)
    try {
      const route = await onCalculateRoute(activeTrip.id, routeMode)
      setRouteMessage(
        `Calculated ${route.mode} route (${formatRouteDistance(route.totalRoutedDistanceKm)}, ${formatRouteDuration(route.totalRoutedDurationMin)}).`,
      )
    } catch (err) {
      if (err instanceof CityConfirmationRequiredError) {
        setRouteError(
          `Confirm city-only stops before routing: ${err.unconfirmedStops.map((s) => s.name).join(', ')}.`,
        )
      } else {
        setRouteError(
          visitorRouteErrorMessage(err instanceof Error ? err.message : 'Route calculation failed.'),
        )
      }
    } finally {
      setRoutingBusy(false)
    }
  }

  async function handleSaveCurrentRoute(route: PlannedRoute) {
    setRouteError('')
    setRouteMessage('')
    try {
      await onSaveRoute(route)
      setRouteMessage('Route saved to your account with attribution.')
    } catch (err) {
      setRouteError(err instanceof Error ? err.message : 'Could not save route.')
    }
  }

  function openCityConfirm(stop: TripStop) {
    setCityConfirmId(stop.id)
    setConfirmLat(stop.confirmedPoint ? String(stop.confirmedPoint.lat) : stop.point ? String(stop.point.lat) : '')
    setConfirmLon(stop.confirmedPoint ? String(stop.confirmedPoint.lon) : stop.point ? String(stop.point.lon) : '')
  }

  function submitCityConfirm(stop: TripStop) {
    if (!activeTrip) return
    const lat = Number(confirmLat)
    const lon = Number(confirmLon)
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      setRouteError('Enter valid latitude (-90..90) and longitude (-180..180) coordinates to confirm this city stop.')
      return
    }
    setRouteError('')
    onCommit(
      (current) => confirmCityOnlyStop(current, activeTrip.id, stop.id, { lat, lon }),
      'confirm-city-stop',
      `Confirmed location for "${stop.name}"`,
    )
    setCityConfirmId(null)
  }

  return (
    <div className="trip-panel">
      <div className="planner-head">
        <Icon name="route" />
        <strong>My trips</strong>
        <button type="button" onClick={onOpenAccount}>
          <Icon name="user" size={16} />
          {session.authenticated ? session.user?.displayName : 'Sign in'}
        </button>
        <button type="button" aria-label="Close my trips" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>

      <div className="planner-body">
        <div className="sync-bar" role="status" aria-live="polite">
          <span>
            {session.authenticated
              ? syncBanner.message || (online ? 'Synced to your account' : 'Offline — edits queued')
              : 'Local device mode — sign in to sync between PC and phone.'}
            {syncBanner.pendingCount > 0 && ` · ${syncBanner.pendingCount} queued`}
          </span>
          {session.authenticated ? (
            <button type="button" onClick={() => void onSyncNow()}>
              <Icon name="sync" size={14} /> Sync
            </button>
          ) : (
            <button type="button" onClick={onOpenAccount}>
              Sign in
            </button>
          )}
        </div>

        {syncConflict && (
          <div className="conflict-card" role="alert">
            <h3>Sync conflict detected</h3>
            <p className="meta">
              Your trips were changed on another device (server revision {syncConflict.serverRevision}). No changes have been overwritten. Choose how to continue:
            </p>
            {syncConflict.conflicts.length > 0 && (
              <ul>
                {syncConflict.conflicts.slice(0, 5).map((item) => (
                  <li key={`${item.entity}:${item.id}`}>{item.summary}</li>
                ))}
              </ul>
            )}
            <div className="conflict-actions">
              <button type="button" className="primary" onClick={() => void onResolveConflict('merge-both')}>
                Merge both
              </button>
              <button type="button" onClick={() => void onResolveConflict('keep-local')}>
                Keep my edits
              </button>
              <button type="button" onClick={() => void onResolveConflict('keep-server')}>
                Keep server
              </button>
            </div>
          </div>
        )}

        {unimportedLegacyCount > 0 && (
          <div className="personal-alert info">
            Found {unimportedLegacyCount} saved bookmark{unimportedLegacyCount === 1 ? '' : 's'} from Area guide on this device.{' '}
            <button
              type="button"
              onClick={() => {
                const count = onImportLegacy()
                setImportStatus(count > 0 ? `Imported ${count} bookmark(s) losslessly.` : 'All bookmarks are already imported.')
              }}
            >
              Import into trips
            </button>
            {importStatus && <div className="meta">{importStatus}</div>}
          </div>
        )}

        <div className="trip-subtabs" role="group" aria-label="Personal planner section">
          <button type="button" aria-pressed={subtab === 'trips'} onClick={() => setSubtab('trips')}>
            Trips ({travelState.trips.length})
          </button>
          <button type="button" aria-pressed={subtab === 'saved'} onClick={() => setSubtab('saved')}>
            Saved ({travelState.savedPlaces.length})
          </button>
          <button type="button" aria-pressed={subtab === 'visited'} onClick={() => setSubtab('visited')}>
            Visited ({visitedList.length})
          </button>
          <button type="button" aria-pressed={subtab === 'passport'} onClick={() => setSubtab('passport')}>
            Passport
          </button>
        </div>

        {subtab === 'trips' && (
          <>
            {missingRequestedTrip ? (
              <p className="empty" role="status">
                {MISSING_LOCAL_TRIP_NOTICE}
              </p>
            ) : null}
            <div className="trip-selector-row">
              <select
                aria-label="Active trip"
                value={activeTrip?.id ?? ''}
                onChange={(event) => {
                  const nextId = event.target.value
                  setShareNote('')
                  onCommit((current) => selectActiveTrip(current, nextId), 'select-trip', 'Switched active trip')
                }}
              >
                {travelState.trips.length === 0 ? (
                  <option value="">No trips yet</option>
                ) : (
                  travelState.trips.map((trip) => (
                    <option key={trip.id} value={trip.id}>
                      {trip.name} ({trip.stops.length} stops)
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                aria-label="Create new trip"
                onClick={() => setCreatingTrip((open) => !open)}
              >
                <Icon name="plus" size={16} /> New
              </button>
            </div>

            {creatingTrip && (
              <div className="trip-form">
                <input
                  type="text"
                  aria-label="Trip name"
                  placeholder="Trip name (e.g. Autumn in Loire Valley)"
                  value={newTripName}
                  onChange={(event) => setNewTripName(event.target.value)}
                />
                <input
                  type="text"
                  aria-label="Trip notes"
                  placeholder="Optional notes"
                  value={newTripNotes}
                  onChange={(event) => setNewTripNotes(event.target.value)}
                />
                <div className="trip-form-actions">
                  <button type="button" className="primary" onClick={handleCreateTrip}>
                    Create trip
                  </button>
                  <button type="button" onClick={() => setCreatingTrip(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {activeTrip && (
              <div className="account-actions">
                {renamingTrip ? (
                  <div className="trip-form" style={{ width: '100%' }}>
                    <input
                      type="text"
                      aria-label="Rename trip"
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                    />
                    <div className="trip-form-actions">
                      <button type="button" className="primary" onClick={handleRenameTrip}>
                        Save name
                      </button>
                      <button type="button" onClick={() => setRenamingTrip(false)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setRenameValue(activeTrip.name)
                        setRenamingTrip(true)
                      }}
                    >
                      Rename trip
                    </button>
                    <button type="button" className="danger-btn" onClick={handleDeleteTrip}>
                      <Icon name="trash" size={15} /> Delete trip
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Quick-add selected place or search */}
            <div className="trip-form">
              <strong>Add stops to {activeTrip ? activeTrip.name : 'a new trip'}</strong>
              {selectedSite?.representative && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    const siteKey = `site:${selectedSite.id}`
                    const entrance = lookupConfirmedEntrance(siteKey, entranceProvider) ?? undefined
                    onCommit(
                      (current) =>
                        addStopToTrip(current, activeTrip?.id ?? '', {
                          key: siteKey,
                          name: selectedSite.name,
                          kind: 'UNESCO',
                          point: selectedSite.representative!,
                          confirmedEntrance: entrance,
                          url: selectedSite.unescoUrl,
                          locationPrecision: 'confirmed',
                        }),
                      'add-stop',
                      `Added ${selectedSite.name}`,
                    )
                  }}
                >
                  <Icon name="plus" size={16} /> Add selected: {selectedSite.name}
                </button>
              )}
              {selectedPark?.representative && (
                <button
                  type="button"
                  className="primary"
                  onClick={() =>
                    onCommit(
                      (current) =>
                        addStopToTrip(current, activeTrip?.id ?? '', {
                          key: `park:${selectedPark.id}`,
                          name: selectedPark.nameEnglish || selectedPark.name,
                          kind: 'Park',
                          point: selectedPark.representative!,
                          url: selectedPark.protectedPlanetUrl,
                          locationPrecision: 'confirmed',
                        }),
                      'add-stop',
                      `Added ${selectedPark.nameEnglish || selectedPark.name}`,
                    )
                  }
                >
                  <Icon name="plus" size={16} /> Add selected: {selectedPark.nameEnglish || selectedPark.name}
                </button>
              )}
              <label className="search" style={{ marginTop: 0 }}>
                <Icon name="search" size={17} />
                <input
                  type="search"
                  aria-label="Search UNESCO sites, parks, archaeological sites, or garages to add"
                  placeholder="Search UNESCO site, park, archaeological site, or garage to add…"
                  value={placeQuery}
                  onChange={(event) => setPlaceQuery(event.target.value)}
                />
              </label>
              {quickSearchMatches.length > 0 && (
                <div className="quick-add-results">
                  {quickSearchMatches.map((item) => (
                    <button
                      type="button"
                      key={item.key}
                      className="quick-add-row"
                      onClick={() => {
                        const entrance = lookupConfirmedEntrance(item.key, entranceProvider) ?? undefined
                        onCommit(
                          (current) =>
                            addStopToTrip(current, activeTrip?.id ?? '', {
                              key: item.key,
                              name: item.name,
                              kind: item.kind,
                              point: item.point,
                              confirmedEntrance: entrance,
                              url: item.url,
                              city: 'city' in item ? item.city : undefined,
                              locationPrecision: item.locationPrecision,
                            }),
                          'add-stop',
                          `Added ${item.name}`,
                        )
                        setPlaceQuery('')
                      }}
                    >
                      <span>
                        {item.name}
                        <small>{item.kind} · {item.subtitle}</small>
                      </span>
                      <Icon name="plus" size={16} />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Ordered stops */}
            {activeTrip && activeTrip.stops.length > 0 ? (
              <>
                <h3>Ordered stops ({activeTrip.stops.length})</h3>
                <button
                  type="button"
                  onClick={() =>
                    onCommit(
                      (current) => addTripDay(current, activeTrip.id, `Day ${(activeTrip.days?.length ?? 1) + 1}`),
                      'add-day',
                      'Added a trip day',
                    )
                  }
                >
                  Add day
                </button>
                {(activeTrip.days?.length ? activeTrip.days : [{ id: 'day', title: '', date: '', stopIds: activeTrip.stops.map((stop) => stop.id) }]).map((day, dayIndex) => (
                  <section key={day.id} className="trip-day">
                    <h4>{day.title || `Day ${dayIndex + 1}`}{day.date ? ` · ${day.date}` : ''}</h4>
                    {computeStraightLineSummary(
                      day.stopIds
                        .map((id) => activeTrip.stops.find((stop) => stop.id === id))
                        .filter((stop): stop is TripStop => Boolean(stop)),
                      entranceProvider,
                    ) && day.stopIds.length >= 2 ? (
                      <p className="meta">
                        Straight-line estimate for this day:{' '}
                        {formatRouteDistance(
                          computeStraightLineSummary(
                            day.stopIds
                              .map((id) => activeTrip.stops.find((stop) => stop.id === id))
                              .filter((stop): stop is TripStop => Boolean(stop)),
                            entranceProvider,
                          )!.totalStraightLineKm,
                        )}
                      </p>
                    ) : null}
                {day.stopIds.map((stopId, index) => {
                  const stop = activeTrip.stops.find((item) => item.id === stopId)
                  if (!stop) return null
                  const resolved = resolveStopRoutingPoint(stop, entranceProvider)
                  const visited = travelState.visitedPlaces[stop.key]
                  const links = buildExternalStopLinks(stop, entranceProvider)
                  const isSite = stop.key.startsWith('site:')

                  return (
                    <div className="trip-stop-card" key={stop.id}>
                      <div className="trip-stop-top">
                        <span className="trip-stop-badge">{index + 1}</span>
                        <div className="trip-stop-info">
                          {isSite ? (
                            <button
                              type="button"
                              style={{ justifyContent: 'start', textAlign: 'left', paddingBlock: 4 }}
                              onClick={() => onSelectSite(stop.key.slice('site:'.length).split(':')[0])}
                            >
                              <strong>{stop.name}</strong>
                            </button>
                          ) : (
                            <strong>{stop.name}</strong>
                          )}
                          <small>
                            {stop.kind}
                            {stop.city ? ` · ${stop.city}` : ''}
                          </small>
                          <span
                            className={`precision-pill ${
                              resolved.source === 'verified-entrance'
                                ? 'entrance'
                                : resolved.needsConfirmation
                                  ? 'city-only'
                                  : 'confirmed'
                            }`}
                          >
                            {resolved.source === 'verified-entrance'
                              ? `Verified entrance${resolved.entranceLabel ? ` (${resolved.entranceLabel})` : ''}`
                              : resolved.source === 'confirmed-location'
                                ? 'Confirmed location'
                                : resolved.source === 'confirmed-city-centre'
                                  ? 'City centre (confirmed by you)'
                                  : 'City-only suggestion — confirm before routing'}
                          </span>
                        </div>
                        <div className="trip-stop-controls">
                          <button
                            type="button"
                            disabled={index === 0}
                            aria-label={`Move ${stop.name} up`}
                            onClick={() =>
                              onCommit(
                                (current) => reorderStopInDay(current, activeTrip.id, day.id, index, index - 1),
                                'reorder-stop',
                                `Moved ${stop.name} up`,
                              )
                            }
                          >
                            <Icon name="up" size={16} />
                          </button>
                          <button
                            type="button"
                            disabled={index === day.stopIds.length - 1}
                            aria-label={`Move ${stop.name} down`}
                            onClick={() =>
                              onCommit(
                                (current) => reorderStopInDay(current, activeTrip.id, day.id, index, index + 1),
                                'reorder-stop',
                                `Moved ${stop.name} down`,
                              )
                            }
                          >
                            <Icon name="down" size={16} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${stop.name} from trip`}
                            onClick={() =>
                              onCommit(
                                (current) => removeStopFromTrip(current, activeTrip.id, stop.id),
                                'remove-stop',
                                `Removed ${stop.name}`,
                              )
                            }
                          >
                            <Icon name="trash" size={16} />
                          </button>
                        </div>
                      </div>

                      {resolved.needsConfirmation && (
                        <div className="city-confirm-box">
                          <span>
                            This stop only has a city name ({stop.city || 'unconfirmed'}). Confirm an exact point before including it in a route.
                          </span>
                          {cityConfirmId === stop.id ? (
                            <>
                              <div className="city-confirm-grid">
                                <input
                                  type="number"
                                  step="any"
                                  aria-label="Confirmed latitude"
                                  placeholder="Latitude (e.g. 48.8566)"
                                  value={confirmLat}
                                  onChange={(event) => setConfirmLat(event.target.value)}
                                />
                                <input
                                  type="number"
                                  step="any"
                                  aria-label="Confirmed longitude"
                                  placeholder="Longitude (e.g. 2.3522)"
                                  value={confirmLon}
                                  onChange={(event) => setConfirmLon(event.target.value)}
                                />
                              </div>
                              <div className="trip-form-actions">
                                <button type="button" className="primary" onClick={() => submitCityConfirm(stop)}>
                                  Confirm coordinates
                                </button>
                                <button type="button" onClick={() => setCityConfirmId(null)}>
                                  Cancel
                                </button>
                              </div>
                            </>
                          ) : (
                            <button type="button" onClick={() => openCityConfirm(stop)}>
                              Confirm city coordinates
                            </button>
                          )}
                        </div>
                      )}

                      <div className="stop-visit-row">
                        <label className="visit-check">
                          <input
                            type="checkbox"
                            checked={Boolean(visited)}
                            onChange={(event) => {
                              if (event.target.checked) {
                                onCommit(
                                  (current) =>
                                    markPlaceVisited(current, {
                                      placeKey: stop.key,
                                      name: stop.name,
                                      kind: stop.kind,
                                      visitedDate: todayIsoDate(),
                                    }),
                                  'mark-visited',
                                  `Marked ${stop.name} visited`,
                                )
                              } else {
                                onCommit(
                                  (current) => unmarkPlaceVisited(current, stop.key),
                                  'unmark-visited',
                                  `Cleared visited mark for ${stop.name}`,
                                )
                              }
                            }}
                          />
                          Visited
                        </label>
                        {visited && (
                          <div className="stop-visit-editor">
                            <input
                              type="date"
                              aria-label={`Visited date for ${stop.name}`}
                              value={visited.visitedDate}
                              onChange={(event) =>
                                onCommit(
                                  (current) =>
                                    markPlaceVisited(current, {
                                      placeKey: stop.key,
                                      name: stop.name,
                                      kind: stop.kind,
                                      visitedDate: event.target.value,
                                      notes: visited.notes,
                                    }),
                                  'update-visited-date',
                                  `Updated visit date for ${stop.name}`,
                                )
                              }
                            />
                            <input
                              type="text"
                              aria-label={`Visit note for ${stop.name}`}
                              placeholder="Visit note…"
                              value={visited.notes}
                              onChange={(event) =>
                                onCommit(
                                  (current) =>
                                    markPlaceVisited(current, {
                                      placeKey: stop.key,
                                      name: stop.name,
                                      kind: stop.kind,
                                      visitedDate: visited.visitedDate,
                                      notes: event.target.value,
                                    }),
                                  'update-visited-note',
                                  `Updated visit note for ${stop.name}`,
                                )
                              }
                            />
                          </div>
                        )}
                      </div>

                      <div className="external-links">
                        <a href={links.googleMaps} target="_blank" rel="noreferrer">
                          Google Maps <Icon name="external" size={12} />
                        </a>
                        <a href={links.appleMaps} target="_blank" rel="noreferrer">
                          Apple Maps <Icon name="external" size={12} />
                        </a>
                        <a href={links.openStreetMap} target="_blank" rel="noreferrer">
                          OpenStreetMap <Icon name="external" size={12} />
                        </a>
                      </div>
                      {activeTrip.days && activeTrip.days.length > 1 ? (
                        <label className="meta">
                          Move to day
                          <select
                            value={day.id}
                            onChange={(event) =>
                              onCommit(
                                (current) => moveStopToDay(current, activeTrip.id, stop.id, event.target.value),
                                'move-stop-day',
                                `Moved ${stop.name} to another day`,
                              )
                            }
                          >
                            {activeTrip.days.map((item, itemIndex) => (
                              <option key={item.id} value={item.id}>
                                {item.title || `Day ${itemIndex + 1}`}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                    </div>
                  )
                })}
                  </section>
                ))}

                {/* Online routing & straight-line separation */}
                {activeTrip.stops.length >= 2 && (
                  <div className="route-card">
                    <h3>Walking &amp; driving itinerary</h3>
                    <div className="route-mode-switch" role="group" aria-label="Travel mode">
                      <button
                        type="button"
                        aria-pressed={routeMode === 'walking'}
                        onClick={() => setRouteMode('walking')}
                      >
                        <Icon name="walk" size={17} /> Walking
                      </button>
                      <button
                        type="button"
                        aria-pressed={routeMode === 'driving'}
                        onClick={() => setRouteMode('driving')}
                      >
                        <Icon name="car" size={17} /> Driving
                      </button>
                    </div>

                    {straightLine && (
                      <div className="metric-box straight">
                        <small>Straight-line estimate (not routed travel)</small>
                        <strong>
                          {formatRouteDistance(straightLine.totalStraightLineKm)} across {straightLine.legs.length}{' '}
                          {straightLine.legs.length === 1 ? 'leg' : 'legs'}
                        </strong>
                      </div>
                    )}

                    {unconfirmedStops.length > 0 && (
                      <div className="personal-alert warning" role="status">
                        Confirm {unconfirmedStops.length} city-only stop
                        {unconfirmedStops.length === 1 ? '' : 's'} above before calculating an online route:{' '}
                        {unconfirmedStops.map((s) => s.name).join(', ')}.
                      </div>
                    )}

                    {routingAvailable === false && (
                      <div className="personal-alert warning" role="status">
                        {ROUTING_UNAVAILABLE_MESSAGE}
                      </div>
                    )}

                    <button
                      type="button"
                      className="primary"
                      disabled={
                        routingBusy ||
                        unconfirmedStops.length > 0 ||
                        !online ||
                        routingAvailable !== true
                      }
                      onClick={handleRunRoute}
                    >
                      <Icon name="route" size={17} />
                      {routingBusy
                        ? 'Calculating route…'
                        : routingAvailable === false
                          ? 'Walking and driving routes unavailable'
                          : routingAvailable !== true
                            ? 'Checking route availability…'
                            : `Calculate ${routeMode} route (online)`}
                    </button>

                    {routeError && (
                      <div className="personal-alert error" role="alert">
                        {routeError}
                      </div>
                    )}
                    {routeMessage && (
                      <div className="personal-alert info" role="status">
                        {routeMessage}
                      </div>
                    )}

                    {displayedRoute && (
                      <>
                        {displayedRouteStaleness.stale && (
                          <div className="personal-alert warning" role="alert">
                            <strong>Stale route:</strong> {displayedRouteStaleness.reason}{' '}
                            Recalculate online to update legs and geometry.
                          </div>
                        )}

                        <div className="metrics-compare">
                          <div className="metric-box">
                            <small>Routed ({displayedRoute.mode})</small>
                            <strong>
                              {formatRouteDistance(displayedRoute.totalRoutedDistanceKm)} ·{' '}
                              {formatRouteDuration(displayedRoute.totalRoutedDurationMin)}
                            </strong>
                          </div>
                          <div className="metric-box straight">
                            <small>Straight-line</small>
                            <strong>{formatRouteDistance(displayedRoute.totalStraightLineDistanceKm)}</strong>
                          </div>
                        </div>

                        <div className="account-actions">
                          <button
                            type="button"
                            onClick={() =>
                              onShowRouteOnMap(activeRoute?.id === displayedRoute.id ? null : displayedRoute)
                            }
                          >
                            {activeRoute?.id === displayedRoute.id ? 'Hide route on map' : 'Show route on map'}
                          </button>
                          {session.authenticated && displayedRoute.attribution.savePermitted && (
                            <button
                              type="button"
                              onClick={() => void handleSaveCurrentRoute(displayedRoute)}
                            >
                              <Icon name="save" size={15} /> Save route
                            </button>
                          )}
                        </div>

                        <ul className="route-legs-list">
                          {displayedRoute.legs.map((leg, i) => (
                            <li className="route-leg-item" key={`${leg.fromStopKey}-${leg.toStopKey}-${i}`}>
                              <strong>
                                Leg {i + 1}: {leg.fromName} → {leg.toName}
                              </strong>
                              <span className="meta">
                                Routed: <b>{formatRouteDistance(leg.routedDistanceKm)}</b> (
                                {formatRouteDuration(leg.routedDurationMin)}) · Straight-line:{' '}
                                {formatRouteDistance(leg.straightLineDistanceKm)}
                              </span>
                              {(leg.fromSource === 'verified-entrance' || leg.toSource === 'verified-entrance') && (
                                <span className="meta">Uses verified entrance coordinates.</span>
                              )}
                              {leg.steps.length > 0 && (
                                <details>
                                  <summary style={{ justifyContent: 'start', minHeight: 44, fontSize: 13 }}>
                                    Turn-by-turn instructions ({leg.steps.length})
                                  </summary>
                                  <ol className="route-steps">
                                    {leg.steps.map((step, stepIndex) => (
                                      <li key={stepIndex}>
                                        {step.instruction} ({formatRouteDistance(step.distanceM / 1000)})
                                      </li>
                                    ))}
                                  </ol>
                                </details>
                              )}
                            </li>
                          ))}
                        </ul>

                        <div className="route-attribution">
                          {displayedRoute.attribution.text} ·{' '}
                          <a href={displayedRoute.attribution.licenseUrl} target="_blank" rel="noreferrer">
                            {displayedRoute.attribution.license}
                          </a>
                        </div>
                      </>
                    )}

                    {externalRouteUrls && (
                      <div className="external-links">
                        <span className="meta">Open route externally:</span>
                        <a href={externalRouteUrls.googleMaps} target="_blank" rel="noreferrer">
                          Google Maps <Icon name="external" size={12} />
                        </a>
                        <a href={externalRouteUrls.appleMaps} target="_blank" rel="noreferrer">
                          Apple Maps <Icon name="external" size={12} />
                        </a>
                        <a href={externalRouteUrls.openStreetMap} target="_blank" rel="noreferrer">
                          OpenStreetMap <Icon name="external" size={12} />
                        </a>
                      </div>
                    )}

                    {tripRoutes.length > 0 && (
                      <div>
                        <h4>Saved routes ({tripRoutes.length})</h4>
                        {tripRoutes.map((route) => {
                          const staleCheck = isRouteStale(route, activeTrip.stops, { entranceProvider })
                          return (
                            <div className="stop-row" key={route.id}>
                              <div className="stop-copy">
                                <strong>
                                  {route.name} {staleCheck.stale ? '· Stale' : ''}
                                </strong>
                                <small>
                                  {route.mode} · {formatRouteDistance(route.totalRoutedDistanceKm)} ·{' '}
                                  {formatRouteDuration(route.totalRoutedDurationMin)}
                                </small>
                              </div>
                              <button
                                type="button"
                                aria-label={`Show ${route.name} on map`}
                                onClick={() => onShowRouteOnMap(route)}
                              >
                                <Icon name="route" size={16} />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete ${route.name}`}
                                onClick={() => void onDeleteSavedRoute(route.id)}
                              >
                                <Icon name="trash" size={16} />
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : missingRequestedTrip ? null : (
              <p className="meta">
                Create a trip or search above to add UNESCO sites and national parks to your itinerary.
              </p>
            )}
            {activeTrip ? (
              <>
                <TripRecap trip={activeTrip} sites={sites} travelState={travelState} />
                <DaySuggestions
                  trip={activeTrip}
                  sites={sites}
                  onAdd={(site) =>
                    onCommit(
                      (current) =>
                        addStopToTrip(current, activeTrip.id, {
                          key: `site:${site.id}`,
                          name: site.name,
                          kind: 'UNESCO',
                          url: site.unescoUrl,
                          city: site.states[0],
                          point: site.representative ?? undefined,
                          locationPrecision: site.representative ? 'confirmed' : 'city-only',
                        }),
                      'add-stop',
                      `Added ${site.name} to the active trip`,
                    )
                  }
                />
                <section>
                  <h3>Share this trip</h3>
                  {session.authenticated ? (
                    <div className="share-actions">
                      <button
                        type="button"
                        onClick={() => {
                          void fetch('/api/trips/share', {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ tripId: activeTrip.id }),
                          })
                            .then(async (response) => {
                              const body = await response.json().catch(() => ({}))
                              if (!response.ok) throw new Error(body.error || 'Could not create a share link.')
                              const url = `${window.location.origin}${body.url}`
                              try {
                                await navigator.clipboard.writeText(url)
                                setShareNote(`Share link copied: ${url}`)
                              } catch {
                                setShareNote(`Share link: ${url}`)
                              }
                              setShareActive(true)
                            })
                            .catch((error: Error) => setShareNote(error.message))
                        }}
                      >
                        Create share link
                      </button>
                      <button
                        type="button"
                        className="danger-btn"
                        disabled={!shareActive}
                        onClick={() => {
                          if (!window.confirm('Revoke this share link? Anyone with the link will no longer see the trip.')) {
                            return
                          }
                          void fetch('/api/trips/share/revoke', {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ tripId: activeTrip.id }),
                          })
                            .then(async (response) => {
                              const body = await response.json().catch(() => ({}))
                              if (!response.ok) throw new Error(body.error || 'Could not revoke the share link.')
                              setShareActive(false)
                              setShareNote('Share link revoked. The link is now unavailable.')
                            })
                            .catch((error: Error) => setShareNote(error.message))
                        }}
                      >
                        Revoke share link
                      </button>
                    </div>
                  ) : (
                    <>
                      <p className="meta">{SIGNED_OUT_SHARE_NOTICE}</p>
                      <button type="button" onClick={onOpenAccount}>
                        Sign in to share
                      </button>
                    </>
                  )}
                  {shareNote ? <p className="meta" role="status">{shareNote}</p> : null}
                </section>
                {session.authenticated ? (
                  <section>
                    <h3>Invite a companion</h3>
                    <label className="field">
                      <span>Companion email</span>
                      <input
                        type="email"
                        value={inviteEmail}
                        onChange={(event) => setInviteEmail(event.target.value)}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        void fetch('/api/trips/invite', {
                          method: 'POST',
                          credentials: 'same-origin',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ tripId: activeTrip.id, email: inviteEmail }),
                        })
                          .then(async (response) => {
                            const body = await response.json().catch(() => ({}))
                            if (!response.ok) throw new Error(body.error || 'Could not invite that companion.')
                            if (body.state) {
                              onCommit(() => body.state, 'invite-companion', `Invited ${inviteEmail}`)
                            }
                            setInviteNote('Companion invited. They can edit this trip after they sign in.')
                          })
                          .catch((error: Error) => setInviteNote(error.message))
                      }}
                    >
                      Invite companion
                    </button>
                    {inviteNote ? <p className="meta" role="status">{inviteNote}</p> : null}
                    {activeTrip.members?.length ? (
                      <ul className="place-list">
                        {activeTrip.members.map((member) => (
                          <li key={member.userId}>
                            {member.email || member.role} · {member.role}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </section>
                ) : null}
              </>
            ) : null}
          </>
        )}

        {subtab === 'saved' && (
          <>
            <h3>Saved places</h3>
            {travelState.savedPlaces.length === 0 ? (
              <p className="meta">No saved places yet. Stops you add to trips appear here automatically.</p>
            ) : (
              travelState.savedPlaces.map((place) => (
                <div className="stop-row" key={place.key}>
                  <div className="stop-copy">
                    <strong>{place.name}</strong>
                    <small>
                      {place.kind}
                      {place.city ? ` · ${place.city}` : ''}
                      {place.locationPrecision === 'city-only' ? ' · City suggestion' : ''}
                    </small>
                  </div>
                  {activeTrip && (
                    <button
                      type="button"
                      aria-label={`Add ${place.name} to ${activeTrip.name}`}
                      title={`Add to ${activeTrip.name}`}
                      onClick={() =>
                        onCommit(
                          (current) =>
                            addStopToTrip(current, activeTrip.id, {
                              key: place.key,
                              name: place.name,
                              kind: place.kind,
                              url: place.url,
                              city: place.city,
                              point: place.point,
                              locationPrecision: place.locationPrecision,
                            }),
                          'add-saved-to-trip',
                          `Added ${place.name} to ${activeTrip.name}`,
                        )
                      }
                    >
                      <Icon name="plus" size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove ${place.name} from saved places`}
                    onClick={() =>
                      onCommit(
                        (current) => removeSavedPlace(current, place.key),
                        'remove-saved-place',
                        `Removed ${place.name} from saved places`,
                      )
                    }
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              ))
            )}
          </>
        )}

        {subtab === 'passport' && <PassportPanel sites={passportSites ?? sites} travelState={travelState} />}

        {subtab === 'visited' && (
          <>
            <h3>Visited places log</h3>
            {visitedList.length === 0 ? (
              <p className="meta">Mark stops as visited inside any trip to track dates and travel notes.</p>
            ) : (
              visitedList.map((entry) => (
                <div className="stop-row" key={entry.placeKey}>
                  <div className="stop-copy">
                    <strong>{entry.name}</strong>
                    <small>
                      {entry.kind}
                      {entry.visitedDate ? ` · Visited ${entry.visitedDate}` : ''}
                    </small>
                    {entry.notes && <p className="meta">{entry.notes}</p>}
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove visited entry for ${entry.name}`}
                    onClick={() =>
                      onCommit(
                        (current) => unmarkPlaceVisited(current, entry.placeKey),
                        'unmark-visited',
                        `Removed visited log for ${entry.name}`,
                      )
                    }
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              ))
            )}
          </>
        )}
      </div>
    </div>
  )
}
