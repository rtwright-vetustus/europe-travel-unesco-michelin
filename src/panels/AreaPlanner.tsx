import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../Icon'
import {
  countLocations,
  formatKm,
  guideListings,
  guideSites,
  mapLink,
  radii,
  splitListingsByPrecision,
  type Area,
  type Listing,
  type Stop,
} from '../data/area'
import { ARCHAEOLOGY_ERA_LABELS, type ArchaeologySite } from '../data/archaeologyTypes'
import type { Garage } from '../data/garageTypes'
import { garagePlaceKey } from '../data/placeKeys'
import { areaCatalogue, findLocal, findLocalFeatures, liveGuides } from '../data/areaGuide'
import type { NearbyMichelin } from '../data/loadMichelin'
import {
  getPreferredRoutingPoint,
  localFeaturesNearPoint,
  type LocalFeature,
} from '../data/localFeatures'
import type { Site } from '../data/types'
import type { Park } from '../data/loadParks'
import { roadTripHref, roadTripMapsUrl } from '../data/roadMatch'
import type { GravelRoute } from '../data/gravelTypes'
import type { Road, RoadNavigation } from '../data/roadTypes'
import type { Track } from '../data/trackTypes'
import {
  addStopToTrip,
  removeStopFromTrip,
  reorderTripStop,
  type PersonalTravelState,
} from '../data/trips'
import type { PublicRegionPack } from '../offline/packStore'
import {
  formatBytes,
  makeRegionPackId,
  ONLINE_ONLY_NOTICES,
  type DownloadProgress,
  type PackSizeEstimate,
} from '../offline/regionPacks'
import './area.css'
import './offline.css'

type Props = {
  active: boolean
  area: Area | null
  sites: Site[]
  matches: (Site & { distance: number })[]
  parks: (Park & { distance: number })[]
  archaeology: (ArchaeologySite & { distance: number })[]
  garages: (Garage & { distance: number })[]
  roads: (Road & { distance: number })[]
  gravel: (GravelRoute & { distance: number })[]
  tracks?: (Track & { distance: number })[]
  tripRoads?: readonly Road[]
  navigation?: readonly RoadNavigation[]
  mobile?: boolean
  localFeatures?: readonly LocalFeature[]
  parkStatus: string
  siteStatus: string
  archaeologyStatus: string
  garageStatus: string
  roadStatus: string
  gravelStatus: string
  trackStatus?: string
  online?: boolean
  accessKey?: string | number
  offlinePacks?: readonly PublicRegionPack[]
  offlineEstimate?: PackSizeEstimate | null
  offlineDownloadingName?: string | null
  offlineProgress?: DownloadProgress | null
  offlineError?: string
  onDownloadArea?: (area: Area) => Promise<unknown>
  onCancelOfflineDownload?: () => void
  onOpenOfflinePacks?: () => void
  onArea: (area: Area | null) => void
  onPick: () => void
  onClose: () => void
  onSite: (id: string) => void
  onPark: (id: string) => void
  onArchaeology: (id: string) => void
  onGarage: (id: string) => void
  onRoad: (id: string) => void
  onGravel: (id: string) => void
  onTrack?: (id: string) => void
  travelState: PersonalTravelState
  onCommit: (
    updater: (current: PersonalTravelState) => PersonalTravelState,
    kind: string,
    summary: string,
  ) => void
  onGuidePins?: (pins: { id: string; name: string; lat: number; lon: number }[]) => void
}

const EMPTY_GUIDE_LISTINGS: Listing[] = []

const presets = [
  { name: 'Paris', id: '600' },
  { name: 'Rome', id: '91' },
  { name: 'Ávila', id: '348' },
]

function activeTripStops(state: PersonalTravelState): Stop[] {
  const trip = state.trips.find((item) => item.id === state.activeTripId) ?? state.trips[0]
  return (trip?.stops ?? []).map((stop) => ({
    key: stop.key,
    name: stop.name,
    kind: stop.kind === 'Custom' ? 'UNESCO' : stop.kind,
    url: stop.url,
    city: stop.city,
    point: stop.point,
  }))
}

function normal(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function ChooseArea({ sites, onArea, onPick, siteStatus, active: visible }: Props) {
  const [search, setSearch] = useState('')
  const [location, setLocation] = useState('')
  const request = useRef(0)
  useEffect(() => () => { request.current++ }, [visible])
  const query = normal(search.trim())
  const suggestions = query
    ? sites.filter((site) => site.components.length && normal([site.name, ...site.states].join(' ')).includes(query))
      .slice(0, 12).map((site) => ({ site, name: site.name }))
    : presets.flatMap(({ name, id }) => {
      const site = sites.find((item) => item.id === id)
      return site?.components.length ? [{ site, name }] : []
    })

  function locate() {
    if (!navigator.geolocation) return setLocation('Location unavailable. Pick a point on the map instead.')
    const ticket = ++request.current
    setLocation('Finding your location…')
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (ticket === request.current) onArea({ name: 'Near me', lat: coords.latitude, lon: coords.longitude, km: 10 })
    }, () => {
      if (ticket === request.current) setLocation('Location unavailable. Pick a point on the map instead.')
    }, { timeout: 10000, maximumAge: 60000 })
  }

  return <div className="planner-body">
    <h2>Where are you headed?</h2>
    <p className="meta">Choose a base to find UNESCO sites, archaeological sites, parks, driving roads, garages, gravel routes, race circuits, restaurants, accommodations, and tourism nearby.</p>
    <div className="base-actions">
      <button className="primary" onClick={() => { setLocation(''); onPick() }}><Icon name="pin" size={17} />Pick on map</button>
      <button onClick={locate} disabled={location === 'Finding your location…'}><Icon name="target" size={17} />Near me</button>
    </div>
    {location && <p role="status" className="meta">{location}</p>}
    <label className="search">
      <Icon name="search" />
      <input type="search" value={search} aria-label="Find a UNESCO site or country" placeholder="UNESCO site or country"
        onChange={(event) => setSearch(event.target.value)} />
    </label>
    <h3>{query ? 'Matching sites' : 'Day trip ideas'}</h3>
    {siteStatus && <p role="status">{siteStatus}</p>}
    {!siteStatus && !suggestions.length && <p className="meta">No matching sites. Try a different name or pick on the map.</p>}
    {suggestions.map(({ site, name }) => {
      const options = query ? site.components : site.components.slice(0, 1)
      return options.map((point, i) => (
        <button className="base-row" key={`${site.id}:${i}`} onClick={() => onArea({ name, lat: point.lat, lon: point.lon, km: 50 })}>
          {site.image && <img loading="lazy" width="76" height="58" src={site.image.value.thumbUrl} alt=""
            onError={(event) => { event.currentTarget.hidden = true }} />}
          <span>{name}
            <small>{options.length > 1
              ? point.name || `${point.iso2?.toUpperCase() ?? ''} · ${point.lat.toFixed(3)}, ${point.lon.toFixed(3)}`
              : site.states.join(', ')}</small>
          </span>
          <Icon name="next" size={16} />
        </button>
      ))
    })}
  </div>
}

type Trip = {
  stops: Stop[]
  change: (stops: Stop[]) => void
}

function Save({ stop, trip }: { stop: Stop; trip: Trip }) {
  const saved = trip.stops.some((item) => item.key === stop.key)
  return <button className="save-stop" aria-pressed={saved} aria-label={`${saved ? 'Remove' : 'Add'} ${stop.name}`}
    title={saved ? 'Remove from trip' : 'Add to trip'}
    onClick={() => trip.change(saved ? trip.stops.filter((item) => item.key !== stop.key) : [...trip.stops, stop])}>
    <Icon name={saved ? 'check' : 'save'} />
  </button>
}

function TripList({
  trip,
  roads = [],
  navigation = [],
  mobile = false,
}: {
  trip: Trip
  roads?: readonly Road[]
  navigation?: readonly RoadNavigation[]
  mobile?: boolean
}) {
  const [copy, setCopy] = useState('')
  const hrefFor = (stop: Stop) => {
    if (stop.kind !== 'Road') return tripMapHref(stop)
    return roadTripHref(stop, { roads, navigation, mobile }) || tripMapHref(stop)
  }
  const text = trip.stops.map((stop, i) => `${i + 1}. ${stop.name}${stop.city ? `, ${stop.city}` : ''}\n${hrefFor(stop)}`).join('\n\n')
  async function copyPlan() {
    try {
      await navigator.clipboard.writeText(text)
      setCopy('Copied')
    } catch {
      setCopy('manual')
    }
  }
  return <div className="planner-body">
    <h2>My trip</h2>
    <p className="meta">{trip.stops.length ? 'These stops are on your active trip. Open My trips to group them by day.' : 'Save a place or add it to a trip to build this list.'}</p>
    {trip.stops.map((stop, index) => (
      <div className="stop-row" key={stop.key}>
        <div className="stop-copy">
          <small>{index + 1} · {stop.kind}{stop.city && ` · ${stop.city}`}</small>
          <strong>{stop.name}</strong>
          <a href={hrefFor(stop)} target="_blank" rel="noreferrer">Open in Maps</a>
        </div>
        {index > 0 && <button aria-label={`Move ${stop.name} up`} onClick={() => {
          const next = [...trip.stops]
          next.splice(index - 1, 0, ...next.splice(index, 1))
          trip.change(next)
        }}><Icon name="up" /></button>}
        <Save stop={stop} trip={trip} />
      </div>
    ))}
    {!!text && <button className="primary copy-trip" onClick={copyPlan}>{copy === 'Copied' ? 'Copied' : 'Copy trip with map links'}</button>}
    {copy === 'manual' && <textarea readOnly aria-label="Copy trip manually" value={text} onFocus={(event) => event.currentTarget.select()} />}
  </div>
}

const sections = [
  ['UNESCO', 'heritage'],
  ['Archaeology', 'archaeology'],
  ['Parks', 'park'],
  ['Roads', 'road'],
  ['Garages', 'car'],
  ['Gravel', 'route'],
  ['Tracks', 'track'],
  ['Access', 'pin'],
  ['Restaurants', 'food'],
  ['Accommodations', 'bed'],
  ['Tourism', 'tourism'],
] as const


function roadTripPoint(road: Road) {
  const candidates = [road.representative, road.start, road.end, ...(road.via ?? []), ...(road.routePoints ?? [])]
  return candidates.find((point) => point && Number.isFinite(point.lat) && Number.isFinite(point.lon)) ?? undefined
}

function roadTripStop(
  road: Road,
  {
    mobile = false,
    navigation = [],
  }: {
    mobile?: boolean
    navigation?: readonly RoadNavigation[]
  } = {},
): Stop {
  const point = roadTripPoint(road)
  const served = navigation.find((item) => item.id === road.id) ?? null
  return {
    key: `road:${road.id}`,
    name: road.name,
    kind: 'Road',
    url: roadTripMapsUrl(road, { mobile, navigation: served }) || '',
    ...(point && Number.isFinite(point.lat) && Number.isFinite(point.lon)
      ? { point: { lat: point.lat as number, lon: point.lon as number } }
      : {}),
  }
}

function tripMapHref(stop: Stop): string {
  return mapLink(stop)
}

function localFeatureCategoryLabel(kind: LocalFeature['kind']): string {
  if (kind === 'entrance') return 'Confirmed entrance'
  if (kind === 'accessible-path') return 'Step-free path'
  if (kind === 'parking') return 'Parking'
  if (kind === 'viewpoint') return 'Viewpoint'
  return 'Historic landmark'
}

function Overview({
  active,
  area,
  sites,
  matches,
  parks,
  archaeology,
  garages,
  roads,
  gravel,
  tracks = [],
  navigation = [],
  mobile = false,
  localFeatures = [],
  parkStatus,
  siteStatus,
  archaeologyStatus,
  garageStatus,
  roadStatus,
  gravelStatus,
  trackStatus = '',
  online = true,
  accessKey,
  offlinePacks = [],
  offlineEstimate = null,
  offlineDownloadingName = null,
  offlineProgress = null,
  offlineError = '',
  onDownloadArea,
  onCancelOfflineDownload,
  onOpenOfflinePacks,
  onArea,
  onSite,
  onPark,
  onArchaeology,
  onGarage,
  onRoad,
  onGravel,
  onTrack,
  onGuidePins,
  trip,
}: Props & { area: Area; trip: Trip }) {

  const [tab, setTab] = useState<string>('UNESCO')
  const [result, setResult] = useState<{ area: Area; listings: Listing[]; error: string; catalogue?: NearbyMichelin | null } | null>(null)
  const guide = result?.area === area ? result.listings : EMPTY_GUIDE_LISTINGS
  const catalogue = result?.area === area ? result.catalogue ?? null : null
  const status = !online
    ? ONLINE_ONLY_NOTICES.privateMichelin
    : result?.area === area
      ? result.error
      : 'Checking local Guide listings…'
  const [local, setLocal] = useState<Listing[] | null>(null)
  const [localStatus, setLocalStatus] = useState('')
  const [liveAccess, setLiveAccess] = useState<LocalFeature[] | null>(null)
  const [accessStatus, setAccessStatus] = useState('')
  const request = useRef<AbortController | null>(null)
  const accessRequest = useRef<AbortController | null>(null)
  const currentPackId = makeRegionPackId(area)
  const existingPack = offlinePacks.find((pack) => pack.id === currentPackId) ?? null
  const isDownloadingThis = Boolean(offlineProgress && offlineDownloadingName === area.name)

  useEffect(() => {
    if (!active || !online) return
    const controller = new AbortController()
    const ids = guideSites(sites, area).map((s) => s.id)
    areaCatalogue(area, controller.signal).then(async (stored) => {
      const guides = stored ? [stored] : await liveGuides(ids, controller.signal)
      if (controller.signal.aborted) return
      setResult({ area, listings: guideListings(guides, area), error: '', catalogue: stored })
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ area, listings: [], error: 'The local MICHELIN Guide could not be loaded.' })
    })
    return () => controller.abort()
  }, [active, area, sites, online, accessKey])

  useEffect(() => {
    const pins = guide
      .filter((item) => item.point)
      .map((item) => ({ id: item.key, name: item.name, lat: item.point!.lat, lon: item.point!.lon }))
    onGuidePins?.(online ? pins : [])
    return () => onGuidePins?.([])
  }, [guide, online, onGuidePins])

  useEffect(() => () => {
    request.current?.abort()
    accessRequest.current?.abort()
  }, [])

  async function searchLocal() {
    const controller = new AbortController()
    request.current = controller
    setLocalStatus('Searching…')
    try {
      setLocal(await findLocal(area, controller.signal))
      setLocalStatus('')
    } catch {
      if (!controller.signal.aborted) setLocalStatus('OpenStreetMap is unavailable. Try again later.')
    }
  }

  async function searchLocalAccess() {
    const controller = new AbortController()
    accessRequest.current = controller
    setAccessStatus('Searching local entrances, parking and paths…')
    try {
      setLiveAccess(await findLocalFeatures(area, controller.signal))
      setAccessStatus('')
    } catch {
      if (!controller.signal.aborted) setAccessStatus('OpenStreetMap is unavailable. Try again later.')
    }
  }

  const nearbyAccess = useMemo(() => {
    const preloaded = localFeaturesNearPoint(area, localFeatures, Math.min(area.km, 5))
    const combined = new Map<string, LocalFeature>()
    for (const item of preloaded) combined.set(item.id, item)
    if (liveAccess) {
      for (const item of localFeaturesNearPoint(area, liveAccess, 2)) {
        if (!combined.has(item.id)) combined.set(item.id, item)
      }
    }
    return [...combined.values()].sort(
      (a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity),
    )
  }, [area, localFeatures, liveAccess])

  const dining = tab === 'Restaurants'
  const staying = tab === 'Accommodations'
  const touring = tab === 'Tourism'
  const kind = dining ? 'Restaurant' : staying ? 'Hotel' : 'Tourism'
  const splitGuide = splitListingsByPrecision(guide.filter((item) => item.kind === kind))
  const nearbyOsm = local?.filter((item) => item.kind === kind).slice(0, 12) ?? []
  const confirmedVenues = splitListingsByPrecision([...nearbyOsm, ...splitGuide.confirmed]).confirmed
  const cityOnlySuggestions = splitGuide.cityOnly
  const guideTotal = (dining ? catalogue?.totals?.restaurants : catalogue?.totals?.hotels) ?? cityOnlySuggestions.length
  const counts = [
    siteStatus ? '—' : matches.length,
    archaeologyStatus ? '—' : archaeology.length,
    parkStatus ? '—' : parks.length,
    roadStatus ? '—' : roads.length,
    garageStatus ? '—' : garages.length,
    gravelStatus ? '—' : gravel.length,
    trackStatus ? '—' : tracks.length,
    nearbyAccess.length || (liveAccess ? 0 : '—'),
    ...['Restaurant', 'Hotel', 'Tourism'].map((type) => {
      const listed = type === 'Restaurant' ? catalogue?.totals?.restaurants : type === 'Hotel' ? catalogue?.totals?.hotels : undefined
      const total = (listed ?? guide.filter((item) => item.kind === type).length) + Math.min(12, local?.filter((item) => item.kind === type).length ?? 0)
      return total || ((status || !local) && !catalogue ? '—' : 0)
    }),
  ]
  function listing(item: Listing) {
    const isConfirmed = item.coordinatePrecision === 'confirmed' || Boolean(item.point)
    const duplicates = guide.filter((other) => other.name === item.name).length > 1
    const label = duplicates
      ? `${item.name} · ${(item.townKm != null && item.city ? [item.city] : [item.detail, item.guideId]).filter(Boolean).join(' · ')}`
      : item.name
    const badge = item.distinction
      ? item.distinction.toLowerCase().includes('bib')
        ? 'Bib Gourmand'
        : item.distinction.toLowerCase().includes('star')
          ? 'Star'
          : item.distinction.toLowerCase().includes('key')
            ? 'Key'
            : item.distinction.toLowerCase().includes('select')
              ? 'Selected'
              : item.distinction
      : ''
    return <div key={item.key} className="stop-row">
      <div className="stop-copy">
        {item.url ? <a href={item.url} target="_blank" rel="noreferrer">{label}</a> : <strong>{label}</strong>}
        <small>
          {badge ? <span className="guide-badge">{badge}</span> : null}
          {badge ? ' · ' : ''}
          {isConfirmed ? 'Confirmed location' : 'City-level suggestion'}
          {item.city ? ` · ${item.city}` : ''}
          {isConfirmed && item.distance != null ? ` · ${formatKm(item.distance)}` : ''}
          {item.townKm != null ? ` · about ${Math.max(1, Math.round(item.townKm))} km` : ''}
          {item.detail ? ` · ${item.detail}` : ''}
        </small>
        {isConfirmed && item.point && <a className="map-link" href={mapLink(item)} target="_blank" rel="noreferrer">Open in Maps</a>}
      </div>
      <Save stop={item} trip={trip} />
    </div>
  }

  const localSearch = <>
    <button
      className="local-search"
      disabled={!online || localStatus === 'Searching…'}
      onClick={searchLocal}
    >
      <Icon name="search" size={17} />
      {online ? 'Find food and hotels within 2 km' : 'Live food & hotel search (online only)'}
    </button>
    <p className="meta" role="status">
      {!online
        ? ONLINE_ONLY_NOTICES.liveListings
        : localStatus || 'Sends the centre point to OpenStreetMap for local restaurants and hotels.'}
    </p>
  </>

  return <div className="planner-body">
    <div className="area-title">
      <h2 tabIndex={-1}>{area.name}
        {area.name === 'Map point' && <small>{area.lat.toFixed(4)}°, {area.lon.toFixed(4)}°</small>}
      </h2>
      <button onClick={() => onArea(null)}>Change</button>
    </div>
    <div className="radii" role="group" aria-label="Search radius">
      {radii.map((km) => <button key={km} aria-pressed={area.km === km} aria-label={`${km} km radius`}
        onClick={() => onArea({ ...area, km })}>{km}</button>)}
      <span>km</span>
    </div>
    {onDownloadArea && (
      <div className="offline-download-box" aria-label="Offline region download">
        <div className="offline-download-head">
          <strong>
            {existingPack ? 'Saved for offline use' : 'Download this area'}
          </strong>
          <span>
            {existingPack
              ? formatBytes(existingPack.storedBytes)
              : offlineEstimate
                ? `~${formatBytes(offlineEstimate.totalBytes)}`
                : `${area.km} km`}
          </span>
        </div>
        {offlineEstimate && (
          <div className="offline-download-meta">
            {offlineEstimate.counts.sites} UNESCO {offlineEstimate.counts.sites === 1 ? 'site' : 'sites'} (
            {offlineEstimate.counts.locations} locations) · {offlineEstimate.counts.boundaries}{' '}
            {offlineEstimate.counts.boundaries === 1 ? 'boundary' : 'boundaries'} ·{' '}
            {offlineEstimate.counts.entrances} {offlineEstimate.counts.entrances === 1 ? 'entrance' : 'entrances'} ·{' '}
            {offlineEstimate.counts.parks} open {offlineEstimate.counts.parks === 1 ? 'park' : 'parks'}
            {offlineEstimate.archiveMode === 'protomaps-pmtiles'
              ? ' · includes Protomaps v4 vector basemap'
              : ' · rights-cleared regional data pack'}
          </div>
        )}
        {isDownloadingThis && offlineProgress ? (
          <div className="offline-progress-wrap" role="status" aria-live="polite">
            <div
              className="offline-progress-bar"
              role="progressbar"
              aria-label={`Downloading ${area.name}`}
              aria-valuenow={offlineProgress.percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="offline-progress-fill"
                style={{ width: `${offlineProgress.percent}%` }}
              />
            </div>
            <div className="offline-progress-row">
              <span>{offlineProgress.message}</span>
              {onCancelOfflineDownload && (
                <button type="button" onClick={onCancelOfflineDownload}>
                  Cancel
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="offline-download-actions">
            <button
              type="button"
              className="primary"
              disabled={Boolean(offlineDownloadingName)}
              onClick={() => void onDownloadArea(area)}
            >
              <Icon name={existingPack ? 'sync' : 'download'} size={16} />
              {existingPack ? 'Update offline area' : 'Download this area'}
            </button>
            {onOpenOfflinePacks && (
              <button type="button" onClick={onOpenOfflinePacks}>
                Offline packs ({offlinePacks.length})
              </button>
            )}
          </div>
        )}
        {offlineError && (
          <div className="personal-alert error" role="alert" style={{ marginTop: 0 }}>
            {offlineError}
          </div>
        )}
      </div>
    )}
    <div className="categories" role="group" aria-label="Area overview">
      {sections.map(([label, icon], i) => <button key={label} aria-pressed={tab === label} onClick={() => setTab(label)}>
        <span><Icon name={icon} size={17} />{counts[i]}</span>{label}
      </button>)}
    </div>
    {tab === 'UNESCO' && <>
      <h3>World Heritage sites</h3>
      <p className="meta" role="status">{siteStatus || (matches.length
        ? `${matches.length} ${matches.length === 1 ? 'site' : 'sites'} (${countLocations(matches)} ${countLocations(matches) === 1 ? 'location' : 'locations'}) within ${area.km} km. Straight-line distances to the nearest listed location.`
        : 'No UNESCO locations in this area. Try a larger radius or a different base.')}</p>
      {!guide.length && !local && !status && localSearch}
      {local && <p className="meta" role="status">{local.length ? 'Local results are in Restaurants and Accommodations.' : 'No places returned within 2 km.'}</p>}
      {matches.map((site) => {
        const routingTarget = getPreferredRoutingPoint(site, localFeatures)
        return (
          <div key={site.id} className="stop-row">
            <button className="stop-copy" onClick={() => onSite(site.id)}>
              {site.image && <img loading="lazy" src={site.image.value.thumbUrl} width="72" height="68" alt=""
                onError={(event) => { event.currentTarget.hidden = true }} />}
              <span>{site.name}
                <small>{formatKm(site.distance)} · {site.category}{site.danger && ' · In danger'}
                  {site.components.length > 1 && ` · ${site.components.length} locations`}
                  {routingTarget.precision === 'verified-entrance' && ' · Confirmed entrance available'}</small>
              </span>
            </button>
            <Save trip={trip} stop={{
              key: `site:${site.id}`,
              name: site.name,
              kind: 'UNESCO',
              point: routingTarget.point ?? site.representative!,
              url: site.unescoUrl,
            }} />
          </div>
        )
      })}
    </>}
    {tab === 'Access' && <>
      <h3>Entrances, paths &amp; local features</h3>
      <p className="meta">
        Confirmed OpenStreetMap coordinates for visitor entrances, step-free paths, parking, viewpoints, and nearby landmarks.
      </p>
      <button
        className="local-search"
        disabled={!online || accessStatus.startsWith('Searching')}
        onClick={searchLocalAccess}
      >
        <Icon name="search" size={17} />
        {online
          ? 'Find entrances, parking & paths within 2 km'
          : 'Live 2 km entrance search (online only)'}
      </button>
      {!online ? (
        <p className="meta" role="status">
          Showing preloaded &amp; downloaded entrances offline. {ONLINE_ONLY_NOTICES.liveListings}
        </p>
      ) : accessStatus ? (
        <p className="meta" role="status">{accessStatus}</p>
      ) : null}
      {nearbyAccess.length ? (
        nearbyAccess.slice(0, 24).map((feature) => (
          <div key={feature.id} className="stop-row">
            <div className="stop-copy">
              <strong>
                {feature.name}
                {feature.isPrimaryEntrance ? ' (Primary)' : ''}
              </strong>
              <small>
                {[
                  localFeatureCategoryLabel(feature.kind),
                  feature.distanceKm != null ? formatKm(feature.distanceKm) : '',
                  feature.wheelchair === 'yes' ? 'Step-free' : '',
                  feature.fee === 'yes' ? 'Paid' : feature.fee === 'no' ? 'Free' : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
              <a
                className="map-link"
                href={mapLink({
                  key: feature.id,
                  name: feature.name,
                  kind: 'UNESCO',
                  point: feature.point,
                  url: feature.osmUrl ?? 'https://www.openstreetmap.org',
                })}
                target="_blank"
                rel="noreferrer"
              >
                Open in Maps
              </a>
            </div>
          </div>
        ))
      ) : (
        <p className="meta">
          No preloaded local features within {Math.min(area.km, 5)} km. Use the button above to search OpenStreetMap within 2 km.
        </p>
      )}
      <p className="meta">
        Local features © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> (ODbL 1.0).
      </p>
    </>}
    {tab === 'Archaeology' && <>
      <h3>Archaeological sites</h3>
      <p className="meta" role="status">{archaeologyStatus || (archaeology.length
        ? `${archaeology.length} archaeological ${archaeology.length === 1 ? 'site' : 'sites'} within ${area.km} km, ordered by tier then straight-line distance.`
        : 'No archaeological sites within this radius. Try a larger radius or a different base.')}</p>
      {archaeology.slice(0, 80).map((site) => {
        const erasLabel = site.eras.length
          ? site.eras.map((era) => ARCHAEOLOGY_ERA_LABELS[era] ?? era).join(' · ')
          : ARCHAEOLOGY_ERA_LABELS.other
        const url = site.wikipediaUrl || `https://www.wikidata.org/wiki/${encodeURIComponent(site.id)}`
        return <div className="stop-row" key={site.id}>
          <button className="stop-copy" onClick={() => onArchaeology(site.id)}>
            <span className={`arch-tier-badge arch-tier-${site.tier}`}>Tier {site.tier}</span>
            <span>{site.name}
              <small>{formatKm(site.distance)} · {site.country} · {erasLabel}</small>
            </span>
          </button>
          <Save trip={trip} stop={{ key: `arch:${site.id}`, name: site.name, kind: 'Archaeology', point: { lat: site.lat, lon: site.lon }, url }} />
        </div>
      })}
      {archaeology.length > 80 && (
        <p className="meta">Showing the top 80 of {archaeology.length.toLocaleString()} archaeological sites in this radius.</p>
      )}
    </>}
    {tab === 'Parks' && <>
      <h3>National parks</h3>
      <p className="meta">{parkStatus || (parks.length ? 'Straight-line distances to European park markers, not entrances or boundaries.' : 'No park markers within this radius. Coverage is limited to Europe.')}</p>
      {parks.map((park) => {
        const name = park.nameEnglish || park.name
        return <div className="stop-row" key={park.id}>
          <button className="stop-copy" onClick={() => onPark(park.id)}>
            <span>{name}<small>{formatKm(park.distance)} · {park.countries.join(', ')}</small></span>
          </button>
          <Save trip={trip} stop={{ key: `park:${park.id}`, name, kind: 'Park', point: park.representative!, url: park.protectedPlanetUrl }} />
        </div>
      })}
    </>}
    {tab === 'Garages' && <>
      <h3>Garages</h3>
      <p className="meta" role="status">{garageStatus || (garages.length
        ? `${garages.length} ${garages.length === 1 ? 'garage' : 'garages'} within ${area.km} km, ordered by straight-line distance.`
        : 'No mapped garages within this radius. Try a larger radius or a different base.')}</p>
      {garages.map((garage) => (
        <div className="stop-row" key={garage.id}>
          <button className="stop-copy" onClick={() => onGarage(garage.id)}>
            <span>{garage.name}
              <small>{formatKm(garage.distance)} · {garage.city}, {garage.country} · {garage.kind === 'official' ? 'Official' : 'Independent'}</small>
            </span>
          </button>
          <Save
            trip={trip}
            stop={{
              key: garagePlaceKey(garage.id),
              name: garage.name,
              kind: 'Garage',
              url: garage.website || '',
              city: garage.city,
              point: garage.lat != null && garage.lon != null ? { lat: garage.lat, lon: garage.lon } : undefined,
              locationPrecision: garage.coordinatePrecision,
            }}
          />
        </div>
      ))}
    </>}
    {tab === 'Roads' && <>
      <h3>Driving roads</h3>
      <p className="meta" role="status">{roadStatus || (roads.length
        ? `${roads.length} driving ${roads.length === 1 ? 'road' : 'roads'} within ${area.km} km. Distances are to the nearest start, end, via, or sampled route point.`
        : 'No mapped driving roads within this radius. Coverage is limited to Europe. Unmapped roads stay out of this list.')}</p>
      {roads.map((road) => {
        const stop = roadTripStop(road, { mobile, navigation })
        return <div className="stop-row" key={road.id}>
          <button className="stop-copy" onClick={() => onRoad(road.id)}>
            <span>{road.name}<small>{formatKm(road.distance)} · {road.country}{road.region && ` · ${road.region}`}{road.score != null && ` · Opinion score ${road.score}`}</small></span>
          </button>
          <Save trip={trip} stop={stop} />
        </div>
      })}
    </>}
    {tab === 'Gravel' && <>
      <h3>Gravel routes</h3>
      <p className="meta" role="status">{gravelStatus || (gravel.length
        ? `${gravel.length} gravel ${gravel.length === 1 ? 'route' : 'routes'} within ${area.km} km. Distances are to the nearest start, finish, or marker. Not for navigation.`
        : 'No mapped gravel routes within this radius. Coverage is limited to Europe. Unmapped routes stay out of this list.')}</p>
      {gravel.map((route) => {
        return <div className="stop-row" key={route.id}>
          <button className="stop-copy" onClick={() => onGravel(route.id)}>
            <span>{route.name}<small>{formatKm(route.distance)} · {route.country}{route.region ? ` · ${route.region}` : ''}{route.score != null ? ` · Opinion score ${route.score}` : ''}</small></span>
          </button>
        </div>
      })}
    </>}
    {tab === 'Tracks' && <>
      <h3>Race circuits</h3>
      <p className="meta" role="status">{trackStatus || (tracks.length
        ? `${tracks.length} ${tracks.length === 1 ? 'circuit' : 'circuits'} within ${area.km} km. Straight-line distances to mapped circuit points.`
        : 'No mapped circuits within this radius. Try a larger radius or a different base.')}</p>
      {tracks.map((track) => (
        <div className="stop-row" key={track.id}>
          <button className="stop-copy" onClick={() => onTrack?.(track.id)}>
            <span>{track.name}<small>{formatKm(track.distance)} · {track.country}</small></span>
          </button>
          <Save trip={trip} stop={{
            key: `track:${track.id}`,
            name: track.name,
            kind: 'Track',
            url: track.officialUrl,
            ...(track.lat != null && track.lon != null ? { point: { lat: track.lat, lon: track.lon } } : {}),
          }} />
        </div>
      ))}
    </>}
    {(dining || staying) && <>
      <h3>
        Confirmed {dining ? 'restaurants' : 'accommodations'} near your base
      </h3>
      <p className="meta">
        <span className="precision-badge is-confirmed">Confirmed coordinates</span>{' '}
        Places with verified coordinates within range.
      </p>
      {confirmedVenues.length ? (
        confirmedVenues.map(listing)
      ) : local ? (
        <p className="meta">No confirmed {dining ? 'restaurants' : 'accommodations'} returned within 2 km.</p>
      ) : null}
      {!local && localSearch}
      <h3>City-level suggestions (confirmation required)</h3>
      <p className="meta" role="status">
        <span className="precision-badge is-city-only">City-only</span>{' '}
        {status || (catalogue
          ? cityOnlySuggestions.length
            ? `${guideTotal > cityOnlySuggestions.length ? `Top ${cityOnlySuggestions.length} of ${guideTotal.toLocaleString()} ` : ''}MICHELIN Guide listings within ${catalogue.radiusKm ?? area.km} km, ranked by distinction. Distances are to the town centre. Confirm the address before routing.`
            : `No MICHELIN Guide listings within ${catalogue.radiusKm ?? area.km} km. Try a larger radius.`
          : cityOnlySuggestions.length
          ? 'MICHELIN Guide city suggestions without exact venue coordinates. Confirm the address before routing.'
          : 'No city-only MICHELIN Guide suggestions here. Open a site to check its Guide coverage.')}
      </p>
      {cityOnlySuggestions.map(listing)}
      <p className="meta">MICHELIN Guide via Anakin.{catalogue ? <> Town locations from <a href="https://www.geonames.org" target="_blank" rel="noreferrer">GeoNames</a>.</> : null} © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>.</p>
    </>}
    {touring && <>
      <h3>MICHELIN Guide tourism</h3>
      <p className="meta" role="status">
        {status || (cityOnlySuggestions.length
          ? catalogue ? 'Towns in this area with the most MICHELIN Guide restaurants.' : 'Travel guides and destination notes for cities in this area.'
          : catalogue ? 'No MICHELIN Guide towns in this area. Try a larger radius.' : 'No MICHELIN Guide tourism notes here yet. Open a site to load its city coverage.')}
      </p>
      {cityOnlySuggestions.map(listing)}
      <p className="meta">MICHELIN Guide via Anakin. Open a name to read the official page.</p>
    </>}
  </div>
}

export function AreaPlanner(props: Props) {
  const stops = activeTripStops(props.travelState)
  const [saved, setSaved] = useState(false)
  const trip = {
    stops,
    change(next: Stop[]) {
      const currentKeys = stops.map((stop) => stop.key)
      const nextKeys = next.map((stop) => stop.key)
      const added = next.find((stop) => !currentKeys.includes(stop.key))
      const removed = stops.find((stop) => !nextKeys.includes(stop.key))
      props.onCommit(
        (current) => {
          if (added) {
            return addStopToTrip(current, current.activeTripId, {
              key: added.key,
              name: added.name,
              kind: added.kind,
              url: added.url,
              city: added.city,
              point: added.point,
              locationPrecision: added.locationPrecision ?? (added.point ? 'confirmed' : 'city-only'),
            })
          }
          const active = current.trips.find((item) => item.id === current.activeTripId) ?? current.trips[0]
          if (!active) return current
          if (removed) {
            const stop = active.stops.find((item) => item.key === removed.key)
            if (stop) return removeStopFromTrip(current, active.id, stop.id)
          }
          const fromIndex = currentKeys.findIndex((key, index) => key !== nextKeys[index])
          if (fromIndex >= 0) {
            const movedKey = nextKeys[fromIndex]
            const toIndex = currentKeys.indexOf(movedKey)
            if (toIndex >= 0) {
              return reorderTripStop(current, active.id, toIndex, fromIndex)
            }
          }
          return current
        },
        added ? 'add-stop' : removed ? 'remove-stop' : 'reorder-stop',
        added
          ? `Added ${added.name} to the active trip`
          : removed
            ? `Removed ${removed.name} from the active trip`
            : 'Reordered trip stops',
      )
    },
  }
  return <>
    <div className="planner-head">
      <Icon name="area" /><strong>Area guide</strong>
      <button aria-pressed={saved} onClick={() => setSaved(!saved)}>
        <Icon name={saved ? 'back' : 'save'} size={16} />{saved ? 'Back' : `My trip (${stops.length})`}
      </button>
      <button aria-label="Close area guide" onClick={props.onClose}><Icon name="close" /></button>
    </div>
    {saved && <TripList key={stops.map((s) => s.key).join('|')} trip={trip} roads={props.tripRoads ?? props.roads} navigation={props.navigation} mobile={props.mobile} />}
    <div hidden={saved}>
      {props.area
        ? <Overview {...props} area={props.area} key={`${props.area.lat},${props.area.lon}`} trip={trip} />
        : <ChooseArea {...props} key={String(props.active && !saved)} />}
    </div>
  </>
}
