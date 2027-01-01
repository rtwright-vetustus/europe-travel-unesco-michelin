import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './Icon'
import { archaeologyInArea, garagesInArea, gravelInArea, parksInArea, roadsInArea, sitesInArea, tracksInArea, type Area, type Point } from './data/area'
import { loadCollections, resolveCollectionSites, type HeritageCollection } from './data/collections'
import {
  archaeologyDistanceKm,
  distanceMap,
  garageDistanceKm,
  parkDistanceKm,
  siteDistanceKm,
  trackDistanceKm,
  sortByDistance,
  sortByName,
  type ListSort,
} from './data/distanceSort'
import { typedSearch, type SearchHit } from './data/typedSearch'
import { restoreTravelFromLocation, searchFromTravelUrl } from './data/travelUrl'
import {
  countHiddenLowerTierSites,
  filterArchaeologySites,
  isArchaeologyInView,
  uniqueArchaeologyCountries,
} from './data/archaeologyFilters'
import {
  DEFAULT_ARCHAEOLOGY_MIN_TIER,
  type ArchaeologySite,
} from './data/archaeologyTypes'
import {
  createBoundaryProvider,
  loadVerifiedBoundaries,
  type VerifiedBoundaryRecord,
} from './data/boundaries'
import { loadArchaeology } from './data/loadArchaeology'
import { applyGarageFilters, isGarageInView, uniqueGarageCountries } from './data/garageFilters'
import type { Garage } from './data/garageTypes'
import { loadGarages } from './data/loadGarages'
import { AreaPlanner } from './panels/AreaPlanner'
import { ArchaeologyDetail } from './panels/ArchaeologyDetail'
import { ArchaeologyList } from './panels/ArchaeologyList'
import { GarageDetail } from './panels/GarageDetail'
import { GarageList } from './panels/GarageList'
import {
  activeDataset,
  countrySuggestionPatch,
  applyArchaeologyOverlayTransition,
  applyFilters,
  applyParkFilters,
  archaeologyVisible,
  archaeologyVisitOwnsOverlay,
  garagesVisible,
  parksVisible,
  gravelVisible,
  roadsVisible,
  sitesForView,
  sitesVisible,
  tracksVisible,
  summarizeSites,
  uniqueCountries,
  uniqueParkCountries,
  yearBounds,
} from './data/filters'
import { loadGravel, gravelUnavailableMessage } from './data/loadGravel'
import {
  applyGravelFilters,
  sortGravelByRank,
  uniqueGravelBands,
  uniqueGravelCountries,
} from './data/gravelFilters'
import { EMPTY_GRAVEL_COLLECTION, type GravelFeatureCollection, type GravelRoute } from './data/gravelTypes'
import { loadRoads, roadsUnavailableMessage } from './data/loadRoads'
import { loadTracks } from './data/loadTracks'
import {
  applyTrackFilters,
  tracksForView,
  uniqueTrackCountries,
  uniqueTrackRegions,
} from './data/trackFilters'
import type { Track } from './data/trackTypes'
import {
  applyRoadFilters,
  uniqueRoadCountries,
  uniqueRoadEvidence,
  uniqueRoadRegions,
} from './data/roadFilters'
import {
  matchUniqueRoadName,
  ROAD_METHOD_WEIGHTS,
  ROAD_SEASON_KEY,
  ROAD_SEASON_MONTHS,
  sortRoadsByRank,
} from './data/roadMatch'
import { EMPTY_ROAD_COLLECTION, type Road, type RoadFeatureCollection, type RoadNavigation, type RoadsNotes } from './data/roadTypes'
import { citationFromReport, loadParkTrails, loadParks, type FeatureCollection, type Park, type ParksReport } from './data/loadParks'
import { loadSites } from './data/loadSites'
import { loadLocalFeatures, type LocalFeature } from './data/localFeatures'
import { createLocalFeaturesEntranceProvider, isRouteStale } from './data/routing'
import type { Filters, Site } from './data/types'
import { originalComponentIndex, savedKeySet, siteFamilyMarked, visitedKeySet } from './data/placeKeys'
import { selectActiveTrip } from './data/trips'
import { usePersonalTravel } from './data/usePersonalTravel'
import { garageListIsFiltered } from './map/framing'
import { HeritageMap } from './map/HeritageMap'
import { MapStyleControls } from './map/MapStyleControls'
import { type BaseStyleId } from './map/styles'
import { detect3DCapability, resolveEffective3DState } from './map/terrain3d'
import { AccountPanel } from './panels/AccountPanel'
import { CollectionsBar } from './panels/CollectionsBar'
import { ProgrammesPanel } from './panels/ProgrammesPanel'
import { SharedTripPanel } from './panels/SharedTripPanel'
import { Insights } from './panels/Insights'
import { OfflinePacksPanel } from './panels/OfflinePacksPanel'
import { ParkDetail } from './panels/ParkDetail'
import { ParkList } from './panels/ParkList'
import { GravelDetail } from './panels/GravelDetail'
import { GravelList } from './panels/GravelList'
import { RoadDetail } from './panels/RoadDetail'
import { RoadList } from './panels/RoadList'
import { TrackDetail } from './panels/TrackDetail'
import { TrackList } from './panels/TrackList'
import { SearchFilters } from './panels/SearchFilters'
import { SiteDetail } from './panels/SiteDetail'
import { SiteList } from './panels/SiteList'
import { TripPlanner } from './panels/TripPlanner'
import {
  buildOfflineProtomapsStyle,
  type OfflineStyleBuildResult,
} from './offline/protomapsStyle'
import { hydrateOfflineBoot, selectPackForLocation } from './offline/regionPacks'
import { useOfflineRegions } from './offline/useOfflineRegions'

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }
const smallScreen = window.matchMedia('(max-width: 820px), (max-width: 960px) and (max-height: 560px)')
const views = [
  ['europe', 'Europe'],
  ['north-america', 'North America'],
  ['all', 'All sites'],
] as const

function filterParkCollection(collection: FeatureCollection, ids: Set<string>): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: collection.features.filter((feature) => ids.has(String(feature.properties?.id ?? ''))),
  }
}

function filterRoadCollection(collection: RoadFeatureCollection, ids: Set<string>): RoadFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: collection.features.filter((feature) =>
      ids.has(String(feature.properties?.id ?? feature.properties?.roadId ?? '')),
    ),
  }
}

function filterGravelCollection(collection: GravelFeatureCollection, ids: Set<string>): GravelFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: collection.features.filter((feature) => ids.has(String(feature.properties?.id ?? ''))),
  }
}

export default function App() {
  const [sites, setSites] = useState<Site[]>([])
  const [parks, setParks] = useState<Park[]>([])
  const [parkPolygons, setParkPolygons] = useState<FeatureCollection>(EMPTY)
  const [parkPoints, setParkPoints] = useState<FeatureCollection>(EMPTY)
  const [parkOutlines, setParkOutlines] = useState<FeatureCollection>(EMPTY)
  const [parkTrails, setParkTrails] = useState<FeatureCollection>(EMPTY)
  const [parksReport, setParksReport] = useState<ParksReport | null>(null)
  const [parksMissing, setParksMissing] = useState(false)
  const [parksRestricted, setParksRestricted] = useState(false)
  const [parksSourceMode, setParksSourceMode] = useState<'protected-planet' | 'osm-open' | 'none'>('none')
  const [boundaryRecords, setBoundaryRecords] = useState<VerifiedBoundaryRecord[]>([])
  const [localFeatures, setLocalFeatures] = useState<LocalFeature[]>([])
  const [showLocalFeatures, setShowLocalFeatures] = useState(true)
  const [terrain3d, setTerrain3d] = useState(false)
  const [buildings3d, setBuildings3d] = useState(false)
  const [runtime3DFallback, setRuntime3DFallback] = useState<string | null>(null)
  const [capability3D, setCapability3D] = useState(() => detect3DCapability())
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!query) return
    const sync = () => setCapability3D(detect3DCapability())
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])
  const effective3D = useMemo(
    () =>
      resolveEffective3DState(
        { terrain: terrain3d, buildings: buildings3d },
        capability3D,
        Boolean(runtime3DFallback),
      ),
    [terrain3d, buildings3d, capability3D, runtime3DFallback],
  )
  const [archaeology, setArchaeology] = useState<ArchaeologySite[]>([])
  const [archaeologyMissing, setArchaeologyMissing] = useState(false)
  const [archaeologyMessage, setArchaeologyMessage] = useState<string | null>(null)
  const [archaeologyLoading, setArchaeologyLoading] = useState(true)
  const [garages, setGarages] = useState<Garage[]>([])
  const [garagesMissing, setGaragesMissing] = useState(false)
  const [garagesMessage, setGaragesMessage] = useState<string | null>(null)
  const [garagesLoading, setGaragesLoading] = useState(true)
  const [roads, setRoads] = useState<Road[]>([])
  const [roadLines, setRoadLines] = useState<RoadFeatureCollection>(EMPTY_ROAD_COLLECTION)
  const [roadPoints, setRoadPoints] = useState<RoadFeatureCollection>(EMPTY_ROAD_COLLECTION)
  const [roadsNotes, setRoadsNotes] = useState<RoadsNotes | null>(null)
  const [roadNavigation, setRoadNavigation] = useState<RoadNavigation[]>([])
  const [roadNavigationFailed, setRoadNavigationFailed] = useState(false)
  const [roadsMissing, setRoadsMissing] = useState(false)
  const [roadsRestricted, setRoadsRestricted] = useState(false)
  const [roadsLoading, setRoadsLoading] = useState(true)
  const [gravel, setGravel] = useState<GravelRoute[]>([])
  const [gravelLines, setGravelLines] = useState<GravelFeatureCollection>(EMPTY_GRAVEL_COLLECTION)
  const [gravelPoints, setGravelPoints] = useState<GravelFeatureCollection>(EMPTY_GRAVEL_COLLECTION)
  const [gravelMissing, setGravelMissing] = useState(false)
  const [gravelRestricted, setGravelRestricted] = useState(false)
  const [gravelLoading, setGravelLoading] = useState(true)
  const [tracks, setTracks] = useState<Track[]>([])
  const [tracksMissing, setTracksMissing] = useState(false)
  const [tracksMessage, setTracksMessage] = useState<string | null>(null)
  const [tracksLoading, setTracksLoading] = useState(true)
  const [error, setError] = useState('')
  const [parkError, setParkError] = useState('')
  const [roadError, setRoadError] = useState('')
  const [gravelError, setGravelError] = useState('')
  const [loading, setLoading] = useState(true)
  const [parksLoading, setParksLoading] = useState(true)
  const [trailsStatus, setTrailsStatus] = useState('')
  const [trailsParkId, setTrailsParkId] = useState('')
  const initialTravel = useMemo(() => restoreTravelFromLocation(window.location.search), [])
  const openedTripFromUrl = useRef(false)
  const [filters, setFilters] = useState<Filters>(() => initialTravel.filters)
  const archLayerOwnedByVisit = useRef(
    archaeologyVisitOwnsOverlay(initialTravel.filters.dataset, initialTravel.filters.archLayer),
  )
  const [baseStyle, setBaseStyle] = useState<BaseStyleId>(initialTravel.style)
  const [gpxDownloadFailed, setGpxDownloadFailed] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('gpxError') === '1' && Boolean(params.get('road'))
  })
  const [regionFitKey, setRegionFitKey] = useState(0)
  const [planning, setPlanning] = useState(initialTravel.planning || Boolean(initialTravel.area))
  const [tripsOpen, setTripsOpen] = useState(Boolean(initialTravel.tripId) || Boolean(initialTravel.shareToken))
  const [shareToken, setShareToken] = useState(initialTravel.shareToken)
  const [collections, setCollections] = useState<HeritageCollection[]>([])
  const [collectionId, setCollectionId] = useState('')
  const [userLocation, setUserLocation] = useState<Point | null>(null)
  const [locationNote, setLocationNote] = useState('')
  const [listSort, setListSort] = useState<ListSort>('default')
  const [offlineOpen, setOfflineOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [privateRefreshKey, setPrivateRefreshKey] = useState(0)
  const [picking, setPicking] = useState(false)
  const [area, setArea] = useState<Area | null>(initialTravel.area)
  const launch = useRef<HTMLButtonElement>(null)
  const mapWrapRef = useRef<HTMLDivElement>(null)
  const [mapExpanded, setMapExpanded] = useState(false)
  const previousDataset = useRef(filters.dataset)
  const [mobile, setMobile] = useState(smallScreen.matches)
  const credits = useRef<HTMLDialogElement>(null)
  const index = useRef<HTMLElement>(null)
  const detail = useRef<HTMLElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const listButton = useRef<HTMLButtonElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)
  const [selectedComponentOriginalIndex, setSelectedComponentOriginalIndex] = useState<number | null>(null)
  const [mapBounds, setMapBounds] = useState<{ west: number; south: number; east: number; north: number } | null>(null)
  const [guidePins, setGuidePins] = useState<{ id: string; name: string; lat: number; lon: number }[]>([])
  const [listHeight, setListHeight] = useState<'peek' | 'half' | 'full'>('half')
  const [sheet, setSheet] = useState<'map' | 'list' | 'detail'>(() => {
    if (filters.site || filters.park || filters.arch || filters.road || filters.garage || filters.gravel || filters.track) return 'detail'
    return smallScreen.matches && !filters.insights ? 'map' : 'list'
  })

  useEffect(() => {
    const resize = () => setMobile(smallScreen.matches)
    smallScreen.addEventListener('change', resize)
    return () => smallScreen.removeEventListener('change', resize)
  }, [])

  useEffect(() => {
    loadSites()
      .then(setSites)
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false))
  }, [])

  const verifiedEntranceProvider = useMemo(
    () => createLocalFeaturesEntranceProvider(localFeatures, sites),
    [localFeatures, sites],
  )

  const personal = usePersonalTravel({
    entranceProvider: verifiedEntranceProvider,
    onAuthChange: () => {
      setParksLoading(true)
      setParkError('')
      setRoadsLoading(true)
      setRoadError('')
      setGravelLoading(true)
      setGravelError('')
      setPrivateRefreshKey((key) => key + 1)
    },
  })

  const regionalDatasets = useMemo(
    () => ({
      sites,
      boundaries: boundaryRecords,
      localFeatures,
      parks,
      parkPolygons,
    }),
    [sites, boundaryRecords, localFeatures, parks, parkPolygons],
  )

  const offline = useOfflineRegions({
    online: personal.online,
    userId: personal.session.authenticated ? (personal.session.user?.id ?? null) : null,
    travelState: personal.travelState,
    savedRoutes: personal.savedRoutes,
    datasets: regionalDatasets,
  })

  // Cold-start offline hydration: if network loaders fail while offline, hydrate from downloaded region packs
  useEffect(() => {
    if (personal.online || offline.packs.length === 0) return
    if (sites.length > 0 && boundaryRecords.length > 0 && localFeatures.length > 0) return
    let active = true
    hydrateOfflineBoot({
      online: false,
      storage: offline.storage,
      activeArea: area,
      userId: personal.session.authenticated ? (personal.session.user?.id ?? null) : null,
      baseStyle,
    })
      .then((hydrated) => {
        if (!active) return
        if (sites.length === 0 && hydrated.sites.length > 0) {
          setSites(hydrated.sites)
          setError('')
          setLoading(false)
        }
        if (boundaryRecords.length === 0 && hydrated.boundaries.length > 0) {
          setBoundaryRecords(hydrated.boundaries)
        }
        if (localFeatures.length === 0 && hydrated.localFeatures.length > 0) {
          setLocalFeatures(hydrated.localFeatures)
        }
        if (parks.length === 0 && hydrated.parks.length > 0) {
          setParks(hydrated.parks)
          setParkPolygons(hydrated.parkPolygons)
          setParksMissing(false)
          setParksRestricted(false)
          setParksSourceMode('osm-open')
          setParkError('')
          setParksLoading(false)
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [
    personal.online,
    offline.packs.length,
    offline.storage,
    sites.length,
    boundaryRecords.length,
    localFeatures.length,
    parks.length,
    area,
    personal.session.authenticated,
    personal.session.user?.id,
    baseStyle,
  ])

  const activeOfflinePack = useMemo(
    () => selectPackForLocation(offline.packs, area),
    [offline.packs, area],
  )

  const offlineStyleResult = useMemo<OfflineStyleBuildResult | null>(() => {
    if (personal.online) return null
    const hasArchive =
      activeOfflinePack?.archiveMode === 'protomaps-pmtiles' &&
      activeOfflinePack.archiveBytes > 0
    return buildOfflineProtomapsStyle({
      styleId: baseStyle,
      pmtilesUrl:
        hasArchive && activeOfflinePack
          ? `pmtiles://local-pack/${activeOfflinePack.id}`
          : null,
      regionPolygon: activeOfflinePack?.data.regionPolygon ?? null,
    })
  }, [personal.online, activeOfflinePack, baseStyle])

  const { estimateArea } = offline
  const areaOfflineEstimate = useMemo(
    () => (area ? estimateArea(area) : null),
    [area, estimateArea],
  )

  useEffect(() => {
    const controller = new AbortController()
    loadParks(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setParks(data.parks)
        setParkPolygons(data.polygons)
        setParkPoints(data.points)
        setParkOutlines(data.outlines)
        setParksReport(data.report)
        setParksMissing(data.missing)
        setParksRestricted(Boolean(data.restricted))
        setParksSourceMode(data.source ?? 'none')
      })
      .catch((err: Error) => {
        if (controller.signal.aborted || err.name === 'AbortError') return
        setParkError(err.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setParksLoading(false)
      })
    return () => controller.abort()
  }, [privateRefreshKey])

  useEffect(() => {
    const controller = new AbortController()
    loadVerifiedBoundaries(controller.signal)
      .then((dataset) => setBoundaryRecords(dataset.records))
      .catch(() => {})
    loadLocalFeatures(controller.signal)
      .then((dataset) => setLocalFeatures(dataset.features))
      .catch(() => {})
    loadArchaeology(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setArchaeology(data.sites)
        setArchaeologyMissing(data.missing)
        setArchaeologyMessage(data.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setArchaeologyLoading(false)
      })
    loadGarages(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setGarages(data.garages)
        setGaragesMissing(data.missing)
        setGaragesMessage(data.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setGaragesLoading(false)
      })
    loadTracks(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setTracks(data.tracks)
        setTracksMissing(data.missing)
        setTracksMessage(data.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setTracksLoading(false)
      })
    loadCollections(controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setCollections(items)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    loadRoads(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setRoads(data.roads)
        setRoadLines(data.lines)
        setRoadPoints(data.points)
        setRoadsNotes(data.notes)
        setRoadNavigation(data.navigation)
        setRoadNavigationFailed(Boolean(data.navigationFailed))
        setRoadsMissing(data.missing)
        setRoadsRestricted(Boolean(data.restricted))
        setRoadError('')
      })
      .catch((err: Error) => {
        if (controller.signal.aborted || err.name === 'AbortError') return
        setRoads([])
        setRoadLines(EMPTY_ROAD_COLLECTION)
        setRoadPoints(EMPTY_ROAD_COLLECTION)
        setRoadsNotes(null)
        setRoadNavigation([])
        setRoadNavigationFailed(false)
        setRoadsMissing(true)
        setRoadError(err.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setRoadsLoading(false)
      })
    loadGravel(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setGravel(data.routes)
        setGravelLines(data.lines)
        setGravelPoints(data.points)
        setGravelMissing(data.missing)
        setGravelRestricted(Boolean(data.restricted))
        setGravelError('')
      })
      .catch((err: Error) => {
        if (controller.signal.aborted || err.name === 'AbortError') return
        setGravel([])
        setGravelLines(EMPTY_GRAVEL_COLLECTION)
        setGravelPoints(EMPTY_GRAVEL_COLLECTION)
        setGravelMissing(true)
        setGravelError(err.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setGravelLoading(false)
      })
    return () => controller.abort()
  }, [privateRefreshKey])

  useEffect(() => {
    const next = `${window.location.pathname}${searchFromTravelUrl({
      filters,
      planning,
      area,
      tripId: tripsOpen ? personal.travelState.activeTripId : '',
      shareToken,
      style: baseStyle,
    })}`
    window.history.replaceState(null, '', next)
  }, [filters, planning, area, tripsOpen, personal.travelState.activeTripId, shareToken, baseStyle])

  useEffect(() => {
    const onPop = () => {
      const restored = restoreTravelFromLocation(window.location.search)
      setPlanning(restored.planning || Boolean(restored.area))
      setPicking(false)
      setArea(restored.area)
      setTripsOpen(Boolean(restored.tripId))
      setShareToken(restored.shareToken)
      setFilters(restored.filters)
      archLayerOwnedByVisit.current = archaeologyVisitOwnsOverlay(
        restored.filters.dataset,
        restored.filters.archLayer,
      )
      setBaseStyle(restored.style)
      setSheet(
        restored.filters.site || restored.filters.park || restored.filters.arch || restored.filters.road || restored.filters.garage || restored.filters.gravel || restored.filters.track
          ? 'detail'
          : restored.filters.insights || !smallScreen.matches
            ? 'list'
            : 'map',
      )
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    if (openedTripFromUrl.current) return
    if (!initialTravel.tripId) {
      openedTripFromUrl.current = true
      return
    }
    if (!personal.travelState.trips.some((trip) => trip.id === initialTravel.tripId)) return
    openedTripFromUrl.current = true
    if (personal.travelState.activeTripId === initialTravel.tripId) return
    personal.commitTravelState(
      (current) => selectActiveTrip(current, initialTravel.tripId),
      'select-trip',
      'Opened trip from the address',
    )
  }, [initialTravel.tripId, personal])

  useEffect(() => {
    if (!filters.park) {
      return
    }
    const controller = new AbortController()
    loadParkTrails(filters.park, controller.signal)
      .then((collection) => {
        if (controller.signal.aborted) return
        setParkTrails(collection)
        setTrailsParkId(filters.park)
        setTrailsStatus(
          collection.features.length
            ? collection.clipped
              ? 'OpenStreetMap trails inside this park are shown.'
              : 'OpenStreetMap trails near this park are shown.'
            : 'No OpenStreetMap trails were returned for this park.',
        )
      })
      .catch((err: Error) => {
        if (controller.signal.aborted || err.name === 'AbortError') return
        setParkTrails(EMPTY)
        setTrailsParkId(filters.park)
        setTrailsStatus('Trails are unavailable.')
      })
    return () => controller.abort()
  }, [filters.park, privateRefreshKey])

  const regionSites = useMemo(() => sitesForView(sites, filters.view), [sites, filters.view])
  const matches = useMemo(() => area ? sitesInArea(sites, area) : [], [sites, area])
  const nearbyParks = useMemo(() => area ? parksInArea(parks, area) : [], [parks, area])
  const nearbyArchaeology = useMemo(() => area ? archaeologyInArea(archaeology, area) : [], [archaeology, area])
  const nearbyGarages = useMemo(() => area ? garagesInArea(garages, area) : [], [garages, area])
  const nearbyRoads = useMemo(() => area ? roadsInArea(roads, area) : [], [roads, area])
  const nearbyGravel = useMemo(() => area ? gravelInArea(gravel, area, gravelLines) : [], [gravel, gravelLines, area])
  const nearbyTracks = useMemo(() => area ? tracksInArea(tracks, area) : [], [tracks, area])
  const activeCollection = collections.find((item) => item.id === collectionId) ?? null
  const visible = useMemo(() => {
    const base = area ? matches : applyFilters(sites, filters)
    const scoped = activeCollection ? resolveCollectionSites(activeCollection, sites) : base
    if (listSort === 'name') return sortByName(scoped, (site) => site.name)
    if (listSort === 'distance' && userLocation) {
      return sortByDistance(scoped, (site) => siteDistanceKm(site, userLocation))
    }
    return scoped
  }, [area, matches, sites, filters, activeCollection, listSort, userLocation])
  const summary = useMemo(() => summarizeSites(visible), [visible])
  const visibleParks = useMemo(() => {
    const base = applyParkFilters(parks, filters)
    if (listSort === 'name') return sortByName(base, (park) => park.nameEnglish || park.name)
    if (listSort === 'distance' && userLocation) {
      return sortByDistance(base, (park) => parkDistanceKm(park, userLocation))
    }
    return base
  }, [parks, filters, listSort, userLocation])
  const dataset = activeDataset(filters)
  const archFilterState = useMemo(() => ({
    query: filters.archQ,
    country: filters.archCountry,
    era: filters.archEra,
    minTier: filters.archMinTier,
  }), [filters.archQ, filters.archCountry, filters.archEra, filters.archMinTier])
  const regionArchaeology = useMemo(
    () => archaeology.filter((site) => isArchaeologyInView(site, filters.view)),
    [archaeology, filters.view],
  )
  const visibleArchaeology = useMemo(() => {
    const base = filterArchaeologySites(archaeology, archFilterState, filters.view)
    if (listSort === 'name') return sortByName(base, (site) => site.name)
    if (listSort === 'distance' && userLocation) {
      return sortByDistance(base, (site) => archaeologyDistanceKm(site, userLocation))
    }
    return base
  }, [archaeology, archFilterState, filters.view, listSort, userLocation])
  const hiddenLowerTierCount = useMemo(
    () => countHiddenLowerTierSites(archaeology, archFilterState, filters.view),
    [archaeology, archFilterState, filters.view],
  )
  const regionTracks = useMemo(() => tracksForView(tracks, filters.view), [tracks, filters.view])
  const regionGarages = useMemo(
    () => garages.filter((garage) => isGarageInView(garage, filters.view)),
    [garages, filters.view],
  )
  const visibleGarages = useMemo(() => {
    const base = applyGarageFilters(garages, filters, filters.view)
    if (listSort === 'name') return sortByName(base, (garage) => garage.name)
    if (listSort === 'distance' && userLocation) {
      return sortByDistance(base, (garage) => garageDistanceKm(garage, userLocation))
    }
    return base
  }, [garages, filters, listSort, userLocation])
  const searchQuery = dataset === 'parks'
    ? filters.parkQ
    : dataset === 'archaeology'
      ? filters.archQ
      : dataset === 'roads'
        ? filters.roadQ
        : dataset === 'garages'
          ? filters.garageQ
          : dataset === 'gravel'
            ? filters.gravelQ
            : dataset === 'tracks'
              ? filters.trackQ
              : filters.q
  const countries = useMemo(() => uniqueCountries(regionSites), [regionSites])
  const parkCountries = useMemo(() => uniqueParkCountries(parks), [parks])
  const archaeologyCountries = useMemo(() => uniqueArchaeologyCountries(regionArchaeology), [regionArchaeology])
  const garageCountries = useMemo(() => uniqueGarageCountries(regionGarages), [regionGarages])
  const roadCountries = useMemo(() => uniqueRoadCountries(roads), [roads])
  const gravelCountries = useMemo(() => uniqueGravelCountries(gravel), [gravel])
  const trackCountries = useMemo(() => uniqueTrackCountries(regionTracks), [regionTracks])
  const suggestionCountries = dataset === 'parks'
    ? parkCountries
    : dataset === 'archaeology'
      ? archaeologyCountries
      : dataset === 'roads'
        ? roadCountries
        : dataset === 'garages'
          ? garageCountries
          : dataset === 'gravel'
            ? gravelCountries
            : dataset === 'tracks'
              ? trackCountries
              : countries
  const searchSuggestions = useMemo(
    () => typedSearch(searchQuery, sites, parks, regionArchaeology, regionGarages, 12, suggestionCountries, roads, dataset,
      gravelMissing || filters.view === 'north-america' ? [] : gravel, regionTracks),
    [searchQuery, sites, parks, regionArchaeology, regionGarages, suggestionCountries, roads, dataset, gravel, gravelMissing, filters.view, regionTracks],
  )
  const siteDistances = useMemo(
    () => (userLocation ? distanceMap(visible, (site) => site.id, (site) => siteDistanceKm(site, userLocation)) : undefined),
    [userLocation, visible],
  )
  const parkDistances = useMemo(
    () =>
      userLocation
        ? distanceMap(visibleParks, (park) => park.id, (park) => parkDistanceKm(park, userLocation))
        : undefined,
    [userLocation, visibleParks],
  )
  const archaeologyDistances = useMemo(
    () =>
      userLocation
        ? distanceMap(
            visibleArchaeology,
            (site) => site.id,
            (site) => archaeologyDistanceKm(site, userLocation),
          )
        : undefined,
    [userLocation, visibleArchaeology],
  )
  const selectedArchaeology = archaeology.find((site) => site.id === filters.arch) ?? null
  const selectedGarage = garages.find((garage) => garage.id === filters.garage) ?? null
  const garageDistances = useMemo(
    () =>
      userLocation
        ? distanceMap(visibleGarages, (garage) => garage.id, (garage) => garageDistanceKm(garage, userLocation))
        : undefined,
    [userLocation, visibleGarages],
  )
  const mapGarages = useMemo(() => {
    const base = area ? nearbyGarages : dataset === 'garages' ? visibleGarages : regionGarages
    if (selectedGarage && !base.some((item) => item.id === selectedGarage.id)) {
      return [...base, selectedGarage]
    }
    return base
  }, [area, nearbyGarages, dataset, visibleGarages, regionGarages, selectedGarage])
  const visibleRoads = useMemo(() => sortRoadsByRank(applyRoadFilters(roads, filters)), [roads, filters])
  const selectedRoad = roads.find((road) => road.id === filters.road) ?? null
  const visibleGravel = useMemo(() => sortGravelByRank(applyGravelFilters(gravel, filters)), [gravel, filters])
  const selectedGravel = gravel.find((route) => route.id === filters.gravel) ?? null
  const visibleTracks = useMemo(() => {
    const base = applyTrackFilters(tracks, filters, filters.view)
    if (listSort === 'name') return sortByName(base, (track) => track.name)
    if (listSort === 'distance' && userLocation) {
      return sortByDistance(base, (track) => trackDistanceKm(track, userLocation))
    }
    return base
  }, [tracks, filters, listSort, userLocation])
  const selectedTrack = tracks.find((track) => track.id === filters.track) ?? null
  const trackDistances = useMemo(
    () =>
      userLocation
        ? distanceMap(visibleTracks, (track) => track.id, (track) => trackDistanceKm(track, userLocation))
        : undefined,
    [userLocation, visibleTracks],
  )
  const mapTracks = useMemo(() => {
    const base = area ? nearbyTracks : dataset === 'tracks' ? visibleTracks : regionTracks
    if (selectedTrack && !base.some((item) => item.id === selectedTrack.id)) {
      return [...base, selectedTrack]
    }
    return base
  }, [area, nearbyTracks, dataset, visibleTracks, regionTracks, selectedTrack])
  const mapArchaeology = useMemo(() => {
    const base = area
      ? nearbyArchaeology
      : dataset === 'archaeology'
        ? filterArchaeologySites(
            archaeology,
            {
              ...archFilterState,
              // Let map zoom rules reveal tiers 1-2 at zoom >= 9 unless the user explicitly narrowed above default tier 3
              minTier: archFilterState.minTier > DEFAULT_ARCHAEOLOGY_MIN_TIER ? archFilterState.minTier : 1,
            },
            filters.view,
          )
        : regionArchaeology
    if (selectedArchaeology && !base.some((item) => item.id === selectedArchaeology.id)) {
      return [...base, selectedArchaeology]
    }
    return base
  }, [area, nearbyArchaeology, dataset, archaeology, archFilterState, filters.view, regionArchaeology, selectedArchaeology])
  const mapParks = area ? nearbyParks : dataset === 'parks' ? visibleParks : parks
  const mapParkIds = useMemo(() => new Set(mapParks.map((park) => park.id)), [mapParks])
  const visibleParkPolygons = useMemo(() => filterParkCollection(parkPolygons, mapParkIds), [parkPolygons, mapParkIds])
  const visibleParkPoints = useMemo(() => filterParkCollection(parkPoints, mapParkIds), [parkPoints, mapParkIds])
  const visibleParkOutlines = useMemo(() => filterParkCollection(parkOutlines, mapParkIds), [parkOutlines, mapParkIds])
  const selected = sites.find((site) => site.id === filters.site) ?? null
  const selectedInView = visible.find((site) => site.id === filters.site) ?? null
  const selectedComponentPoint =
    selected && selectedComponentOriginalIndex != null
      ? selected.components[selectedComponentOriginalIndex] ?? null
      : null
  const selectedProjectedComponentIndex =
    selectedInView && selectedComponentPoint
      ? selectedInView.components.findIndex(
          (component) =>
            component.lat === selectedComponentPoint.lat && component.lon === selectedComponentPoint.lon,
        )
      : -1
  const fitSites = useMemo(() => {
    if (!selected || selectedInView) return visible
    return [...visible, selected]
  }, [visible, selected, selectedInView])
  const selectedPark = parks.find((park) => park.id === filters.park) ?? null
  const trailsReady = Boolean(filters.park) && trailsParkId === filters.park
  const visibleTrails = trailsReady ? parkTrails : EMPTY
  const visibleTrailsStatus = trailsReady ? trailsStatus : ''
  const roadRegions = useMemo(() => uniqueRoadRegions(roads), [roads])
  const roadEvidenceOptions = useMemo(() => uniqueRoadEvidence(roads), [roads])
  const gravelBands = useMemo(() => uniqueGravelBands(gravel), [gravel])
  const trackRegions = useMemo(() => uniqueTrackRegions(regionTracks), [regionTracks])
  const years = useMemo(() => (regionSites.length ? yearBounds(regionSites) : { min: 1978, max: 2026 }), [regionSites])
  const showParkLayers = parksVisible(filters)
  const showSiteLayers = sitesVisible(filters)
  const showArchaeologyLayers = archaeologyVisible(filters)
  const showRoadLayers = roadsVisible(filters)
  const showGarageLayers = garagesVisible(filters)
  const showGravelLayers = gravelVisible(filters)
  const showTrackLayers = tracksVisible(filters)
  const mapRoads = useMemo(() => {
    const base = area ? nearbyRoads : dataset === 'roads' ? visibleRoads : roads
    if (selectedRoad && !base.some((item) => item.id === selectedRoad.id)) {
      return [...base, selectedRoad]
    }
    return base
  }, [area, nearbyRoads, dataset, visibleRoads, roads, selectedRoad])
  const mapRoadIds = useMemo(() => new Set(mapRoads.map((road) => road.id)), [mapRoads])
  const visibleRoadLines = useMemo(() => filterRoadCollection(roadLines, mapRoadIds), [roadLines, mapRoadIds])
  const visibleRoadPoints = useMemo(() => filterRoadCollection(roadPoints, mapRoadIds), [roadPoints, mapRoadIds])
  const mapGravel = useMemo(() => {
    const base = area ? nearbyGravel : dataset === 'gravel' ? visibleGravel : gravel
    if (selectedGravel && !base.some((item) => item.id === selectedGravel.id)) {
      return [...base, selectedGravel]
    }
    return base
  }, [area, nearbyGravel, dataset, visibleGravel, gravel, selectedGravel])
  const mapGravelIds = useMemo(() => new Set(mapGravel.map((route) => route.id)), [mapGravel])
  const visibleGravelLines = useMemo(() => filterGravelCollection(gravelLines, mapGravelIds), [gravelLines, mapGravelIds])
  const visibleGravelPoints = useMemo(() => filterGravelCollection(gravelPoints, mapGravelIds), [gravelPoints, mapGravelIds])

  function update(patch: Partial<Filters>) {
    if (patch.q !== undefined || patch.parkQ !== undefined || patch.archQ !== undefined || patch.garageQ !== undefined || patch.roadQ !== undefined || patch.gravelQ !== undefined || patch.trackQ !== undefined) {
      setCollectionId('')
    }
    const overlay = applyArchaeologyOverlayTransition({
      currentDataset: filters.dataset,
      nextDataset: patch.dataset ?? filters.dataset,
      currentArchLayer: filters.archLayer,
      patchedArchLayer: patch.archLayer,
      ownedByVisit: archLayerOwnedByVisit.current,
    })
    archLayerOwnedByVisit.current = overlay.ownedByVisit
    setFilters((current) => ({ ...current, ...patch, archLayer: overlay.archLayer }))
  }

  function selectSite(id: string) {
    returnTo.current = document.activeElement as HTMLElement
    setSelectedComponentOriginalIndex(null)
    update({ site: id, park: '', arch: '', road: '', garage: '', gravel: '', track: '', dataset: 'sites' })
    setSheet('detail')
  }

  function pickSuggestion(hit: SearchHit) {
    if (hit.type === 'UNESCO site') {
      selectSite(hit.id)
      return
    }
    if (hit.type === 'component') {
      const [siteId, component] = hit.id.split(':c')
      selectSite(siteId)
      const index = Number(component)
      setSelectedComponentOriginalIndex(Number.isFinite(index) ? index : null)
      return
    }
    if (hit.type === 'park') {
      selectPark(hit.id)
      return
    }
    if (hit.type === 'archaeology') {
      selectArchaeology(hit.id)
      return
    }
    if (hit.type === 'garage') {
      selectGarage(hit.id)
      return
    }
    if (hit.type === 'road') {
      selectRoad(hit.id)
      return
    }
    if (hit.type === 'Gravel') {
      selectGravel(hit.id)
      return
    }
    if (hit.type === 'track') {
      selectTrack(hit.id)
      return
    }
    if (hit.type === 'country') {
      update(countrySuggestionPatch(dataset, hit.id))
    }
  }

  function requestNearMe() {
    if (!navigator.geolocation) {
      setLocationNote('Location is unavailable on this device. Search by name still works.')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setUserLocation({ lat: position.coords.latitude, lon: position.coords.longitude })
        setListSort('distance')
        setLocationNote('')
      },
      () => {
        setLocationNote('Location was denied. Search by name still works.')
      },
    )
  }

  function selectPark(id: string) {
    returnTo.current = document.activeElement as HTMLElement
    update({ park: id, site: '', arch: '', road: '', garage: '', gravel: '', track: '', dataset: 'parks' })
    setSheet('detail')
  }

  function selectArchaeology(id: string) {
    returnTo.current = document.activeElement as HTMLElement
    update({ arch: id, site: '', park: '', road: '', garage: '', gravel: '', track: '', dataset: 'archaeology', archLayer: true })
    setSheet('detail')
  }

  function selectRoad(id: string) {
    returnTo.current = document.activeElement as HTMLElement
    setGpxDownloadFailed(false)
    update({ road: id, site: '', park: '', arch: '', garage: '', gravel: '', track: '', dataset: 'roads', roadLayer: true })
    setSheet('detail')
  }

  function selectGarage(id: string) {
    returnTo.current = document.activeElement as HTMLElement
    update({ garage: id, site: '', park: '', arch: '', road: '', gravel: '', track: '', dataset: 'garages', garageLayer: true })
    setSheet('detail')
  }

  function selectGravel(id: string) {
    returnTo.current = document.activeElement as HTMLElement
    const view = filters.view === 'north-america' ? 'europe' : filters.view
    update({ view, gravel: id, site: '', park: '', arch: '', road: '', garage: '', track: '', dataset: 'gravel', gravelLayer: true })
    if (view !== filters.view) setRegionFitKey((current) => current + 1)
    setSheet('detail')
  }

  function selectTrack(id: string) {
    returnTo.current = document.activeElement as HTMLElement
    update({ track: id, site: '', park: '', arch: '', road: '', garage: '', gravel: '', dataset: 'tracks', trackLayer: true })
    setSheet('detail')
  }

  function changeView(view: Filters['view']) {
    setArea(null)
    setPlanning(false)
    setPicking(false)
    if (sheet === 'detail') setSheet(mobile ? 'map' : 'list')
    setRegionFitKey((current) => current + 1)
    const nextCountries = uniqueCountries(sitesForView(sites, view))
    const country = filters.country && nextCountries.includes(filters.country) ? filters.country : ''
    const nextArchCountries = uniqueArchaeologyCountries(
      archaeology.filter((site) => isArchaeologyInView(site, view)),
    )
    const archCountry = filters.archCountry && nextArchCountries.includes(filters.archCountry)
      ? filters.archCountry
      : ''
    const trackCountry = filters.trackCountry && uniqueTrackCountries(tracksForView(tracks, view)).includes(filters.trackCountry)
      ? filters.trackCountry
      : ''
    const nextGarageCountries = uniqueGarageCountries(
      garages.filter((garage) => isGarageInView(garage, view)),
    )
    const garageCountry = filters.garageCountry && nextGarageCountries.includes(filters.garageCountry)
      ? filters.garageCountry
      : ''
    if (view === 'north-america' && (filters.dataset === 'parks' || filters.dataset === 'roads' || filters.dataset === 'gravel')) {
      update({ view, country, archCountry, garageCountry, trackCountry, site: '', park: '', arch: '', road: '', garage: '', gravel: '', track: '', dataset: 'sites', roadLayer: false, gravelLayer: false })
      return
    }
    update({ view, country, archCountry, garageCountry, trackCountry, site: '', park: '', arch: '', road: '', garage: '', gravel: '', track: '' })
  }

  const legendSites = useMemo(() => {
    if (selected) return selectedInView ? [selectedInView] : [selected]
    if (!mapBounds) return visible
    return visible.filter((site) => {
      const points = site.components.length
        ? site.components
        : site.representative
          ? [site.representative]
          : []
      return points.some(
        (point) =>
          point.lon >= mapBounds.west &&
          point.lon <= mapBounds.east &&
          point.lat >= mapBounds.south &&
          point.lat <= mapBounds.north,
      )
    })
  }, [selected, selectedInView, mapBounds, visible])
  const legendSummary = useMemo(() => summarizeSites(legendSites), [legendSites])
  const { unmapped, locations: locationTotal } = summary
  const savedVisible = legendSites.some((site) => siteFamilyMarked(savedKeySet(personal.travelState), site.id))
  const visitedVisible = legendSites.some((site) => siteFamilyMarked(visitedKeySet(personal.travelState), site.id))
  const citation = citationFromReport(parksReport)
  const verifiedBoundaryProvider = useMemo(
    () => createBoundaryProvider(boundaryRecords),
    [boundaryRecords],
  )
  const parkGeometrySource = selectedPark
    ? selectedPark.osmId || selectedPark.id.startsWith('osm-')
      ? 'OpenStreetMap (public ODbL 1.0)'
      : selectedPark.boundaryAvailable
        ? 'Protected Planet'
        : parkOutlines.features.some((feature) => String(feature.properties?.id) === selectedPark.id)
          ? 'OpenStreetMap'
          : selectedPark.geometrySource
    : ''

  const isSites = dataset === 'sites'
  const isParks = dataset === 'parks'
  const isArch = dataset === 'archaeology'
  const isRoads = dataset === 'roads'
  const isGarages = dataset === 'garages'
  const isGravel = dataset === 'gravel'
  const isTracks = dataset === 'tracks'
  const showDetail = sheet === 'detail'
  const showList = !picking && !showDetail && (!mobile || sheet === 'list')
  const showInsights = isSites && filters.insights && showList && !planning && !tripsOpen && !offlineOpen
  const activeRouteStale = useMemo(() => {
    if (!personal.activeRoute) return false
    const trip = personal.travelState.trips.find((item) => item.id === personal.activeRoute?.tripId)
    if (!trip) return true
    return isRouteStale(personal.activeRoute, trip.stops, {
      entranceProvider: verifiedEntranceProvider,
    }).stale
  }, [personal.activeRoute, personal.travelState.trips, verifiedEntranceProvider])
  const busy = isSites ? loading : isParks ? parksLoading : isRoads ? roadsLoading : isGarages ? garagesLoading : isGravel ? gravelLoading : isTracks ? tracksLoading : archaeologyLoading
  const parkUnavailableMessage = parksRestricted
    ? 'National park records are unavailable.'
    : 'Park records are missing from private storage. Run npm run ingest:parks, then reload.'
  const roadUnavailableMessage = roadsUnavailableMessage({ missing: roadsMissing, restricted: roadsRestricted })
  const gravelUnavailable = gravelUnavailableMessage({ missing: gravelMissing, restricted: gravelRestricted })
  const failure = isSites
    ? error
    : isParks
      ? parkError || (parksMissing ? parkUnavailableMessage : '')
      : isRoads
        ? roadError
        : isGravel
          ? gravelError
          : ''
  const total = isSites
    ? summary.sites
    : isParks
      ? visibleParks.length
      : isRoads
        ? visibleRoads.length
        : isGarages
          ? visibleGarages.length
          : isGravel
            ? visibleGravel.length
            : isTracks
              ? visibleTracks.length
              : visibleArchaeology.length
  const resultCount = `${total.toLocaleString()} ${isParks ? 'park' : isRoads ? 'road' : isGarages ? 'garage' : isGravel ? 'route' : isTracks ? 'circuit' : 'site'}${total === 1 ? '' : 's'}`
  const locationCount = `${locationTotal.toLocaleString()} ${locationTotal === 1 ? 'location' : 'locations'}`
  const filtered = isSites
    ? Boolean(filters.q || filters.country || filters.category || filters.danger || filters.yearFrom || filters.yearTo)
    : isParks
      ? Boolean(filters.parkQ || filters.parkCountry)
      : isRoads
        ? Boolean(
            filters.roadQ ||
            filters.roadCountry ||
            filters.roadRegion ||
            filters.roadSeason !== 'all' ||
            filters.roadEvidence,
          )
        : isTracks
          ? Boolean(filters.trackQ || filters.trackCountry || filters.trackRegion)
        : isGarages
          ? Boolean(filters.garageQ || filters.garageCountry || filters.garageKind !== 'all')
        : isGravel
          ? Boolean(filters.gravelQ || filters.gravelCountry || filters.gravelBand)
          : Boolean(
            filters.archQ ||
            filters.archCountry ||
            filters.archEra !== 'all' ||
            filters.archMinTier !== DEFAULT_ARCHAEOLOGY_MIN_TIER,
          )

  useEffect(() => {
    if (showDetail) {
      detail.current?.scrollTo(0, 0)
      detail.current?.querySelector('button')?.focus({ preventScroll: true })
    }
  }, [showDetail, filters.site, filters.park, filters.arch, filters.road, filters.garage, filters.gravel, filters.track, busy])

  function openList() {
    setPicking(false)
    setSheet('list')
    requestAnimationFrame(() => index.current?.focus({ preventScroll: true }))
  }

  function hideList() {
    setSheet('map')
    requestAnimationFrame(() => listButton.current?.focus())
  }

  function closeDetail() {
    const fromList = returnTo.current && index.current?.contains(returnTo.current)
    setGpxDownloadFailed(false)
    update({ site: '', park: '', arch: '', road: '', garage: '', gravel: '', track: '' })
    setSheet(mobile && !fromList && !planning ? 'map' : 'list')
    requestAnimationFrame(() => {
      if (fromList) returnTo.current?.focus()
      else if (planning) index.current?.focus()
      else if (mobile) listButton.current?.focus()
      else index.current?.focus()
    })
  }

  function chooseArea(next: Area | null) {
    setArea(next)
    setPicking(false)
    setSheet('list')
    index.current?.scrollTo(0, 0)
    requestAnimationFrame(() => index.current?.querySelector<HTMLElement>('.area-title h2, .base-actions button')?.focus({ preventScroll: true }))
  }

  function startPlanner() {
    previousDataset.current = filters.dataset
    setTripsOpen(false)
    setOfflineOpen(false)
    const point =
      selected?.components.length === 1
        ? selected.components[0]
        : selectedPark?.representative
          ? selectedPark.representative
          : selectedArchaeology
            ? { lat: selectedArchaeology.lat, lon: selectedArchaeology.lon }
            : selectedRoad
              ? [selectedRoad.representative, selectedRoad.start, selectedRoad.end, ...(selectedRoad.via ?? []), ...(selectedRoad.routePoints ?? [])]
                  .find((point) => point && Number.isFinite(point.lat) && Number.isFinite(point.lon)) ?? null
              : selectedGarage?.mapped && selectedGarage.lat != null && selectedGarage.lon != null
                  ? { lat: selectedGarage.lat, lon: selectedGarage.lon }
                  : selectedGravel?.representative
                  ? selectedGravel.representative
                  : selectedGravel?.start
                    ? selectedGravel.start
                    : selectedTrack?.mapped && selectedTrack.lat != null && selectedTrack.lon != null
                  ? { lat: selectedTrack.lat, lon: selectedTrack.lon }
                  : null

    if (point && Number.isFinite(point.lat) && Number.isFinite(point.lon)) {
      setArea({
        lat: point.lat as number,
        lon: point.lon as number,
        km: 50,
        name:
          selected?.name ||
          selectedPark?.nameEnglish ||
          selectedPark?.name ||
          selectedArchaeology?.name ||
          selectedRoad?.name ||
          selectedGarage?.name ||
          selectedGravel?.name ||
          selectedTrack?.name ||
          'Map point',
      })
    }
    setPlanning(true)
    update({ site: '', park: '', arch: '', road: '', garage: '', gravel: '', track: '' })
    openList()
    index.current?.scrollTo(0, 0)
  }

  function closePlanner() {
    setPlanning(false)
    setPicking(false)
    setArea(null)
    update({ site: '', park: '', arch: '', road: '', garage: '', gravel: '', track: '', dataset: previousDataset.current })
    setSheet(mobile ? 'map' : 'list')
    setRegionFitKey((key) => key + 1)
    requestAnimationFrame(() => launch.current?.focus())
  }

  const notice = failure ? (
    <div className="notice failure" role="alert">
      <Icon name="warning" />
      <div>{failure}<button type="button" onClick={() => window.location.reload()}>Reload</button></div>
    </div>
  ) : busy ? (
    <p className="notice" role="status">
      {isSites ? 'Loading sites…' : isParks ? 'Loading parks…' : isRoads ? 'Loading roads…' : isGarages ? 'Loading garages…' : isGravel ? 'Loading gravel routes…' : isTracks ? 'Loading circuits…' : 'Loading archaeological sites…'}
    </p>
  ) : null

  return (
    <div className={`app ${mapExpanded ? 'map-expanded' : ''}`}>
      <a className="skip-link" href="#site-list" onClick={(event) => { event.preventDefault(); openList() }}>Skip to list</a>
      <a className="skip-link" href="#map">Skip to map</a>
      <header className="masthead">
        <div className="brand">
          <img src="/atlas.svg" width="42" height="42" alt="" />
          <h1>Wright Travel Guide</h1>
        </div>
        <div className="regions" role="group" aria-label="Map view">
          {views.map(([id, label]) => (
            <button key={id} aria-pressed={filters.view === id} onClick={() => changeView(id)}>{label}</button>
          ))}
        </div>
        <div className="actions">
          <button
            className={`offline-btn ${!personal.online ? 'is-offline' : ''}`}
            aria-pressed={offlineOpen}
            aria-label={
              offlineOpen
                ? 'Close offline regions'
                : !personal.online
                  ? 'Offline mode — open offline regions'
                  : 'Open offline regions'
            }
            onClick={() => {
              const next = !offlineOpen
              setOfflineOpen(next)
              if (next) {
                setTripsOpen(false)
                setPlanning(false)
                setPicking(false)
                openList()
              }
            }}
          >
            <Icon name={personal.online ? 'download' : 'offline'} size={18} />
            <span>{personal.online ? 'Offline' : 'Offline mode'}</span>
            {offline.packs.length > 0 && (
              <span className="offline-badge">{offline.packs.length}</span>
            )}
          </button>
          <button
            className="personal-btn"
            aria-pressed={tripsOpen}
            aria-label={tripsOpen ? 'Close my trips' : 'Open my trips'}
            onClick={() => {
              const next = !tripsOpen
              setTripsOpen(next)
              if (next) {
                setOfflineOpen(false)
                setPlanning(false)
                setPicking(false)
                openList()
              } else if (filters.site || filters.park || filters.arch || filters.road || filters.garage || filters.gravel) {
                setSheet('detail')
              }
            }}
          >
            <Icon name="route" size={18} />
            <span>My trips</span>
          </button>
          <button
            className={`personal-btn ${personal.session.authenticated ? 'signed-in' : ''}`}
            aria-label={personal.session.authenticated ? 'Personal account' : 'Sign in'}
            onClick={() => setAccountOpen(true)}
          >
            <Icon name="user" size={18} />
            <span>{personal.session.authenticated ? personal.session.user?.displayName : 'Sign in'}</span>
          </button>
          {isSites && !planning && !tripsOpen && !offlineOpen && (
            <button className="insight-toggle" aria-pressed={showInsights}
              aria-label={showInsights ? 'Hide insights' : 'Show insights'}
              onClick={() => {
                update({ insights: !showInsights })
                openList()
                index.current?.scrollTo(0, 0)
                results.current?.scrollTo(0, 0)
              }}>
              <Icon name="insights" size={18} />
              <span>{showInsights ? 'Hide insights' : 'Show insights'}</span>
            </button>
          )}
          <button aria-label="About and sources" title="About and sources" onClick={() => credits.current?.showModal()}>
            <Icon name="info" size={22} />
          </button>
        </div>
      </header>

      <main className={`workspace ${showList || showDetail ? 'with-panel' : ''} ${planning ? 'planning' : ''} ${picking ? 'picking' : ''} ${mobile && showList ? `sheet-${listHeight}` : ''}`}
        onKeyDown={(event) => { if (picking && event.key === 'Escape') openList() }}>
        <aside id="site-list" aria-label={offlineOpen ? 'Offline regions' : tripsOpen ? 'My trips' : planning ? 'Area guide' : 'Explore places'} ref={index} tabIndex={-1}
          className={planning || tripsOpen || offlineOpen ? 'panel planner' : 'panel'} hidden={!showList}>
          {offlineOpen ? (
            <OfflinePacksPanel
              online={personal.online}
              session={personal.session}
              pwa={offline.pwa}
              packs={offline.packs}
              userSnapshots={offline.userSnapshots}
              catalog={offline.catalog}
              quota={offline.quota}
              totalStoredBytes={offline.totalStoredBytes}
              downloadingAreaName={offline.downloadingAreaName}
              progress={offline.progress}
              error={offline.error}
              statusMessage={offline.statusMessage}
              updates={offline.updates}
              onDownloadArea={offline.startDownload}
              onCancelDownload={offline.cancelDownload}
              onRemovePack={offline.removePack}
              onCheckUpdates={offline.checkUpdates}
              onFocusPack={(pack) => {
                setArea(pack.area)
                setOfflineOpen(false)
                setPlanning(true)
                if (mobile) setSheet('map')
              }}
              onOpenAreaPicker={() => {
                setOfflineOpen(false)
                startPlanner()
              }}
              onPromptInstall={offline.promptInstall}
              onApplySwUpdate={offline.applySwUpdate}
              onClose={() => setOfflineOpen(false)}
            />
          ) : shareToken ? (
            <SharedTripPanel token={shareToken} onClose={() => { setShareToken(''); setTripsOpen(false) }} />
          ) : tripsOpen ? (
            <TripPlanner
              session={personal.session}
              sessionLoading={personal.sessionLoading}
              requestedTripId={initialTravel.tripId}
              online={personal.online}
              travelState={personal.travelState}
              savedRoutes={personal.savedRoutes}
              activeRoute={personal.activeRoute}
              syncBanner={personal.syncBanner}
              syncConflict={personal.syncConflict}
              sites={sites}
              passportSites={regionSites}
              parks={parks}
              archaeology={archaeology}
              garages={garages}
              selectedSite={selected}
              selectedPark={selectedPark}
              entranceProvider={verifiedEntranceProvider}
              onCommit={personal.commitTravelState}
              onSyncNow={personal.syncNow}
              onResolveConflict={personal.resolveConflict}
              onImportLegacy={personal.importLegacyBookmarks}
              onCalculateRoute={personal.calculateRoute}
              onSaveRoute={personal.saveRoute}
              onDeleteSavedRoute={personal.deleteSavedRoute}
              onShowRouteOnMap={personal.showRouteOnMap}
              onOpenAccount={() => setAccountOpen(true)}
              onClose={() => {
                setTripsOpen(false)
                if (filters.site || filters.park || filters.arch || filters.road || filters.garage || filters.gravel || filters.track) setSheet('detail')
              }}
              onSelectSite={selectSite}
            />
          ) : planning ? <AreaPlanner active={showList} area={area} sites={sites} matches={matches} parks={nearbyParks}
            archaeology={nearbyArchaeology}
            garages={nearbyGarages}
            roads={nearbyRoads}
            tracks={nearbyTracks}
            tripRoads={roads}
            navigation={roadNavigation}
            mobile={mobile}
            localFeatures={localFeatures}
            siteStatus={loading ? 'Loading sites…' : error}
            parkStatus={parksLoading ? 'Loading parks…' : parkError || (parksMissing ? 'European park records are unavailable.' : '')}
            archaeologyStatus={archaeologyLoading ? 'Loading archaeological sites…' : archaeologyMissing ? (archaeologyMessage || 'Archaeological site records are unavailable.') : ''}
            garageStatus={garagesLoading ? 'Loading garages…' : garagesMissing ? (garagesMessage || 'Garage records are unavailable.') : ''}
            roadStatus={roadsLoading ? 'Loading roads…' : roadError || (roadsMissing ? roadUnavailableMessage : '')}
            gravel={nearbyGravel}
            gravelStatus={gravelLoading ? 'Loading gravel routes…' : gravelError || (gravelMissing ? gravelUnavailable : '')}
            trackStatus={tracksLoading ? 'Loading circuits…' : tracksMissing ? (tracksMessage || 'Circuit records are unavailable.') : ''}
            online={personal.online}
            offlinePacks={offline.packs}
            offlineEstimate={areaOfflineEstimate}
            offlineDownloadingName={offline.downloadingAreaName}
            offlineProgress={offline.progress}
            offlineError={offline.error}
            onDownloadArea={offline.startDownload}
            onCancelOfflineDownload={offline.cancelDownload}
            onOpenOfflinePacks={() => {
              setPlanning(false)
              setOfflineOpen(true)
            }}
            onArea={chooseArea} onPick={() => {
              setPicking(true)
              requestAnimationFrame(() => document.querySelector<HTMLElement>('.maplibregl-canvas')?.focus())
            }}
            onClose={closePlanner} onSite={selectSite} onPark={selectPark} onArchaeology={selectArchaeology} onGarage={selectGarage} onRoad={selectRoad} onGravel={selectGravel} onTrack={selectTrack}
            travelState={personal.travelState} onCommit={personal.commitTravelState}
            onGuidePins={personal.online ? setGuidePins : undefined} /> : <>
          <div className="dataset-switch" role="group" aria-label="Dataset">
            <button
              aria-pressed={isSites}
              aria-label="World Heritage sites"
              onClick={() => update({
                dataset: 'sites',
                park: '',
                arch: '',
                road: '',
                garage: '',
                gravel: '',
                track: '',
                ...(filters.dataset === 'roads' ? { roadLayer: false } : {}),
                ...(filters.dataset === 'garages' ? { garageLayer: false } : {}),
                ...(filters.dataset === 'gravel' ? { gravelLayer: false } : {}),
                ...(filters.dataset === 'tracks' ? { trackLayer: false } : {}),
              })}
            >
              <Icon name="heritage" />
              <span className="dataset-label-full">World Heritage sites</span>
              <span className="dataset-label-short">Heritage</span>
            </button>
            {filters.view !== 'north-america' && (
              <button
                aria-pressed={isParks}
                aria-label="National parks"
                onClick={() => update({
                  dataset: 'parks',
                  site: '',
                  arch: '',
                  road: '',
                  garage: '',
                  gravel: '',
                  track: '',
                  ...(filters.dataset === 'roads' ? { roadLayer: false } : {}),
                  ...(filters.dataset === 'garages' ? { garageLayer: false } : {}),
                  ...(filters.dataset === 'gravel' ? { gravelLayer: false } : {}),
                  ...(filters.dataset === 'tracks' ? { trackLayer: false } : {}),
                })}
              >
                <Icon name="park" />
                <span className="dataset-label-full">National parks</span>
                <span className="dataset-label-short">Parks</span>
              </button>
            )}
            <button
              aria-pressed={isArch}
              aria-label="Archaeological sites"
              onClick={() => update({
                dataset: 'archaeology',
                site: '',
                park: '',
                road: '',
                garage: '',
                gravel: '',
                track: '',
                archLayer: true,
                ...(filters.dataset === 'roads' ? { roadLayer: false } : {}),
                ...(filters.dataset === 'garages' ? { garageLayer: false } : {}),
                ...(filters.dataset === 'gravel' ? { gravelLayer: false } : {}),
                ...(filters.dataset === 'tracks' ? { trackLayer: false } : {}),
              })}
            >
              <Icon name="archaeology" />
              <span className="dataset-label-full">Archaeological sites</span>
              <span className="dataset-label-short">Archaeology</span>
            </button>
            {filters.view !== 'north-america' && (
              <button
                aria-pressed={isRoads}
                aria-label="Driving roads"
                onClick={() => update({
                  dataset: 'roads',
                  site: '',
                  park: '',
                  arch: '',
                  gravel: '',
                  garage: '',
                  track: '', ...(filters.dataset === 'tracks' ? { trackLayer: false } : {}),
                  roadLayer: true,
                  ...(filters.dataset === 'gravel' ? { gravelLayer: false } : {}),
                  ...(filters.dataset === 'garages' ? { garageLayer: false } : {}),
                })}
              >
                <Icon name="road" />
                <span className="dataset-label-full">Driving roads</span>
                <span className="dataset-label-short">Roads</span>
              </button>
            )}
            <button
              aria-pressed={isGarages}
              aria-label="Garages"
              onClick={() => update({
                dataset: 'garages',
                site: '',
                park: '',
                arch: '',
                road: '',
                track: '', ...(filters.dataset === 'tracks' ? { trackLayer: false } : {}),
                gravel: '',
                garageLayer: true,
                ...(filters.dataset === 'roads' ? { roadLayer: false } : {}),
                ...(filters.dataset === 'gravel' ? { gravelLayer: false } : {}),
              })}
            >
              <Icon name="car" />
              <span className="dataset-label-full">Garages</span>
              <span className="dataset-label-short">Garages</span>
            </button>
            {filters.view !== 'north-america' && (
              <button
                aria-pressed={isGravel}
                aria-label="Gravel routes"
                onClick={() => update({
                  dataset: 'gravel',
                  site: '',
                  park: '',
                  arch: '',
                  road: '',
                track: '', ...(filters.dataset === 'tracks' ? { trackLayer: false } : {}),
                  garage: '',
                  gravelLayer: true,
                  ...(filters.dataset === 'roads' ? { roadLayer: false } : {}),
                  ...(filters.dataset === 'garages' ? { garageLayer: false } : {}),
                })}
              >
                <Icon name="route" />
                <span className="dataset-label-full">Gravel routes</span>
                <span className="dataset-label-short">Gravel</span>
              </button>
            )}
            <button
              aria-pressed={isTracks}
              aria-label="Race circuits"
              onClick={() => update({
                dataset: 'tracks',
                site: '',
                park: '',
                arch: '',
                road: '',
                garage: '',
                gravel: '',
                ...(filters.dataset === 'garages' ? { garageLayer: false } : {}),
                ...(filters.dataset === 'gravel' ? { gravelLayer: false } : {}),
                trackLayer: true,
                ...(filters.dataset === 'roads' ? { roadLayer: false } : {}),
              })}
            >
              <Icon name="track" />
              <span className="dataset-label-full">Race circuits</span>
              <span className="dataset-label-short">Tracks</span>
            </button>
          </div>
          <SearchFilters
            key={dataset}
            dataset={dataset}
            filters={filters}
            countries={isSites ? countries : isParks ? parkCountries : isRoads ? roadCountries : isGarages ? garageCountries : isGravel ? gravelCountries : isTracks ? trackCountries : archaeologyCountries}
            regions={isRoads ? roadRegions : isTracks ? trackRegions : []}
            evidenceOptions={isRoads ? roadEvidenceOptions : []}
            bands={isGravel ? gravelBands : []}
            yearMin={years.min}
            yearMax={years.max}
            suggestions={searchSuggestions}
            onChange={update}
            onPickSuggestion={pickSuggestion}
          />
          {mobile ? (
            <div className="sheet-height" role="group" aria-label="List height">
              <button type="button" aria-pressed={listHeight === 'peek'} onClick={() => setListHeight('peek')}>Peek</button>
              <button type="button" aria-pressed={listHeight === 'half'} onClick={() => setListHeight('half')}>Half</button>
              <button type="button" aria-pressed={listHeight === 'full'} onClick={() => setListHeight('full')}>Full</button>
              <button type="button" onClick={hideList}>Hide list</button>
            </div>
          ) : null}
          {isSites && !filters.q ? (
            <>
              <CollectionsBar
                collections={collections}
                activeId={collectionId}
                onOpen={(collection) => {
                  setCollectionId(collection?.id ?? '')
                  if (!collection) {
                    setRegionFitKey((key) => key + 1)
                    return
                  }
                  const resolved = resolveCollectionSites(collection, sites)
                  const inView = sitesForView(resolved, filters.view)
                  if (inView.length !== resolved.length) update({ view: 'all' })
                  setRegionFitKey((key) => key + 1)
                }}
              />
              <ProgrammesPanel />
            </>
          ) : null}
          <div className="list-tools">
            <button type="button" onClick={requestNearMe}>Near me</button>
            <label className="field">
              <span>Sort</span>
              <select
                aria-label="Sort list"
                value={listSort}
                onChange={(event) => setListSort(event.target.value as ListSort)}
              >
                <option value="default">Default</option>
                <option value="name">Name</option>
                <option value="distance" disabled={!userLocation}>Distance</option>
              </select>
            </label>
            {locationNote ? <p className="meta" role="status">{locationNote}</p> : null}
          </div>
          {notice ?? <>
            {isRoads && roadsMissing && (
              <p className="notice" role="status">{roadUnavailableMessage}</p>
            )}
            {isGarages && garagesMissing && (
              <p className="notice" role="status">{garagesMessage || 'Garage records are unavailable.'}</p>
            )}
            {isGravel && gravelMissing && (
              <p className="notice" role="status">{gravelUnavailable}</p>
            )}
            {!(isArch && archaeologyMissing) && !(isRoads && roadsMissing) && !(isGarages && garagesMissing) && !(isGravel && gravelMissing) && !(isTracks && tracksMissing) && (
              <div className="summary" role="status">
                <h2>{resultCount}</h2>
                {isSites && <span>{locationCount}</span>}
                {isSites && unmapped > 0 && <span>{unmapped} without a map location</span>}
                {isParks && parksReport && <span>{parksReport.polygonCount} with a boundary</span>}
                {isArch && (
                  <span>
                    {filters.archMinTier <= 1 ? 'All tiers (1–5)' : `Tier ${filters.archMinTier}–5`}
                  </span>
                )}
                {filtered && <button onClick={() => update(isSites
                  ? { q: '', country: '', category: '', danger: false, yearFrom: '', yearTo: '' }
                  : isParks
                    ? { parkQ: '', parkCountry: '' }
                    : isRoads
                      ? { roadQ: '', roadCountry: '', roadRegion: '', roadSeason: 'all', roadEvidence: '' }
                      : isTracks
                        ? { trackQ: '', trackCountry: '', trackRegion: '' }
                      : isGarages
                        ? { garageQ: '', garageCountry: '', garageKind: 'all' }
                      : isGravel
                        ? { gravelQ: '', gravelCountry: '', gravelBand: '' }
                        : { archQ: '', archCountry: '', archEra: 'all', archMinTier: DEFAULT_ARCHAEOLOGY_MIN_TIER })}>Clear filters</button>}
              </div>
            )}
            <div className="results" ref={results}>
              {isSites && filters.insights && total > 0 && <Insights sites={visible} />}
              {isSites ? (
                <SiteList
                  sites={visible}
                  selectedId={filters.site}
                  savedKeys={savedKeySet(personal.travelState)}
                  visitedKeys={visitedKeySet(personal.travelState)}
                  distances={siteDistances}
                  onSelect={selectSite}
                />
              ) : isParks ? (
                <ParkList
                  parks={visibleParks}
                  selectedId={filters.park}
                  savedKeys={savedKeySet(personal.travelState)}
                  visitedKeys={visitedKeySet(personal.travelState)}
                  distances={parkDistances}
                  onSelect={selectPark}
                />
              ) : isRoads ? (
                roadsMissing ? null : (
                  <RoadList
                    roads={visibleRoads}
                    selectedId={filters.road}
                    season={filters.roadSeason}
                    onSelect={selectRoad}
                  />
                )
              ) : isGarages ? (
                <GarageList
                  garages={visibleGarages}
                  selectedId={filters.garage}
                  savedKeys={savedKeySet(personal.travelState)}
                  visitedKeys={visitedKeySet(personal.travelState)}
                  distances={garageDistances}
                  onSelect={selectGarage}
                  missing={garagesMissing}
                  missingMessage={garagesMessage}
                />
              ) : isGravel ? (
                gravelMissing ? null : (
                  <GravelList
                    routes={visibleGravel}
                    selectedId={filters.gravel}
                    onSelect={selectGravel}
                  />
                )
              ) : isTracks ? (
                <TrackList
                  tracks={visibleTracks}
                  selectedId={filters.track}
                  savedKeys={savedKeySet(personal.travelState)}
                  visitedKeys={visitedKeySet(personal.travelState)}
                  distances={trackDistances}
                  missing={tracksMissing}
                  missingMessage={tracksMessage}
                  onSelect={selectTrack}
                />
              ) : (
                <ArchaeologyList
                  sites={visibleArchaeology}
                  selectedId={filters.arch}
                  savedKeys={savedKeySet(personal.travelState)}
                  visitedKeys={visitedKeySet(personal.travelState)}
                  distances={archaeologyDistances}
                  onSelect={selectArchaeology}
                  missing={archaeologyMissing}
                  missingMessage={archaeologyMessage}
                  minTier={filters.archMinTier}
                  hiddenLowerTierCount={hiddenLowerTierCount}
                  onShowAllTiers={() => update({ archMinTier: 1 })}
                  onResetFilters={() => update({
                    archQ: '',
                    archCountry: '',
                    archEra: 'all',
                    archMinTier: DEFAULT_ARCHAEOLOGY_MIN_TIER,
                  })}
                />
              )}
            </div>
          </>}
          </>}
        </aside>
        {showDetail && (
          <aside className="panel detail" ref={detail} aria-label="Place details">
            {notice || !(isSites ? selected : isParks ? selectedPark : isRoads ? selectedRoad : isGarages ? selectedGarage : isGravel ? selectedGravel : isTracks ? selectedTrack : selectedArchaeology) ? <>
              <button className="return" onClick={closeDetail}>
                <Icon name="back" />
                {isSites ? 'Close site' : isParks ? 'Close park' : isRoads ? 'Close road' : isGarages ? 'Close garage' : isGravel ? 'Close gravel route' : isTracks ? 'Close circuit' : 'Close archaeological site'}
              </button>
              {notice ?? (
                <p className="notice">
                  {isArch && archaeologyMissing
                    ? archaeologyMessage || 'Archaeological site records are unavailable.'
                    : isRoads && roadsMissing
                      ? roadUnavailableMessage
                      : isTracks && tracksMissing
                        ? tracksMessage || 'Circuit records are unavailable.'
                      : isGarages && garagesMissing
                        ? garagesMessage || 'Garage records are unavailable.'
                        : isGravel && gravelMissing
                        ? gravelUnavailable
                        : `This ${isParks ? 'park' : isRoads ? 'road' : isGravel ? 'route' : isGarages ? 'garage' : isTracks ? 'circuit' : 'site'} is unavailable.`}
                </p>
              )}
              {isRoads && gpxDownloadFailed && !busy && !roadsRestricted && (
                <p className="notice" role="status">Could not download the GPX file.</p>
              )}
            </> : isSites ? (
              <SiteDetail
                key={selected?.id}
                site={selected}
                view={filters.view}
                matchingLocations={selectedInView?.components.length}
                boundaryRecords={boundaryRecords}
                localFeatures={localFeatures}
                travelState={personal.travelState}
                onCommit={personal.commitTravelState}
                selectedComponentIndex={selectedComponentOriginalIndex}
                onSelectComponent={setSelectedComponentOriginalIndex}
                onGuidePins={personal.online ? setGuidePins : undefined}
                onClose={closeDetail}
              />
            ) : isParks ? (
              <ParkDetail key={selectedPark?.id} park={selectedPark} report={parksReport}
                trailsStatus={visibleTrailsStatus || 'Loading trails…'} geometrySource={parkGeometrySource}
                travelState={personal.travelState} onCommit={personal.commitTravelState} onClose={closeDetail} />
            ) : isRoads ? (
              <RoadDetail
                key={selectedRoad?.id}
                road={selectedRoad}
                roads={roads}
                navigation={roadNavigation.find((item) => item.id === selectedRoad?.id) ?? null}
                navigationFailed={roadNavigationFailed}
                gpxDownloadFailed={gpxDownloadFailed}
                mobile={mobile}
                onClose={closeDetail}
                onSelectRoad={selectRoad}
              />
            ) : isGarages ? (
              <GarageDetail
                key={selectedGarage?.id}
                garage={selectedGarage}
                travelState={personal.travelState}
                onCommit={personal.commitTravelState}
                onClose={closeDetail}
              />
            ) : isGravel ? (
              <GravelDetail
                key={selectedGravel?.id}
                route={selectedGravel}
                sites={sites}
                parks={parks}
                onClose={closeDetail}
                onSelectSite={selectSite}
                onSelectPark={selectPark}
              />
            ) : isTracks ? (
              <TrackDetail
                key={selectedTrack?.id}
                track={selectedTrack}
                travelState={personal.travelState}
                onCommit={personal.commitTravelState}
                onClose={closeDetail}
              />
            ) : (
              <ArchaeologyDetail
                key={selectedArchaeology?.id}
                site={selectedArchaeology}
                travelState={personal.travelState}
                onCommit={personal.commitTravelState}
                onClose={closeDetail}
                onSelectUnescoSite={selectSite}
              />
            )}
          </aside>
        )}

        <div className="map-wrap" id="map" tabIndex={-1} ref={mapWrapRef}>
          <HeritageMap
            area={area}
            onPick={picking ? (point) => chooseArea({ ...point, name: 'Map point', km: 50 }) : undefined}
            cancelPick={openList}
            sites={visible}
            fitSites={fitSites}
            selectedId={filters.site}
            view={filters.view}
            regionFitKey={regionFitKey}
            fitToListedSites={Boolean(activeCollection)}
            onSelect={selectSite}
            parks={parks}
            parkPolygons={visibleParkPolygons}
            parkPoints={visibleParkPoints}
            parkOutlines={visibleParkOutlines}
            parkFitOutlines={parkOutlines}
            parkTrails={visibleTrails}
            selectedParkId={filters.park}
            archaeology={mapArchaeology}
            selectedArchaeologyId={filters.arch}
            roads={mapRoads}
            roadLines={visibleRoadLines}
            roadPoints={visibleRoadPoints}
            selectedRoadId={filters.road}
            garages={mapGarages}
            selectedGarageId={filters.garage}
            garageListFiltered={garageListIsFiltered(filters)}
            gravel={mapGravel}
            gravelLines={visibleGravelLines}
            gravelPoints={visibleGravelPoints}
            selectedGravelId={filters.gravel}
            tracks={mapTracks}
            selectedTrackId={filters.track}
            activeDataset={dataset}
            showSites={showSiteLayers}
            showParks={area ? filters.parkLayer : showParkLayers}
            showArchaeology={showArchaeologyLayers}
            showRoads={area ? filters.roadLayer && filters.view !== 'north-america' : showRoadLayers}
            showGarages={showGarageLayers}
            showGravel={area ? filters.gravelLayer && filters.view !== 'north-america' : showGravelLayers}
            showTracks={showTrackLayers}
            onSelectPark={selectPark}
            onSelectArchaeology={selectArchaeology}
            onSelectRoad={selectRoad}
            onSelectGarage={selectGarage}
            onSelectGravel={selectGravel}
            onSelectTrack={selectTrack}
            hasPanel={showList || showDetail}
            isMobile={mobile}
            mapShellRef={mapWrapRef}
            onExpandedChange={setMapExpanded}
            baseStyle={baseStyle}
            verifiedGeometries={verifiedBoundaryProvider}
            localFeatures={localFeatures}
            showLocalFeatures={showLocalFeatures}
            effective3D={effective3D}
            on3DRuntimeFallback={(reason) => {
              setRuntime3DFallback(reason)
              setTerrain3d(false)
              setBuildings3d(false)
            }}
            activeRoute={personal.activeRoute}
            activeRouteStale={activeRouteStale}
            routeFitKey={personal.routeFitKey}
            offlineStyleResult={offlineStyleResult}
            savedKeys={savedKeySet(personal.travelState)}
            visitedKeys={visitedKeySet(personal.travelState)}
            guidePins={personal.online ? guidePins : []}
            selectedComponentIndex={selectedProjectedComponentIndex >= 0 ? selectedProjectedComponentIndex : null}
            selectedOriginalComponentIndex={selectedComponentOriginalIndex}
            selectedComponentPoint={selectedComponentPoint}
            onViewportChange={setMapBounds}
            onComponentSelect={(siteId, projectedIndex) => {
              if (projectedIndex == null) {
                setSelectedComponentOriginalIndex(null)
                return
              }
              const projected = visible.find((site) => site.id === siteId)
              const full = sites.find((site) => site.id === siteId)
              const point = projected?.components[projectedIndex]
              if (!full || !point) {
                setSelectedComponentOriginalIndex(null)
                return
              }
              const original = originalComponentIndex(full.components, point)
              setSelectedComponentOriginalIndex(original >= 0 ? original : null)
            }}
          />
          <div className="map-top-left">
            {!picking && (
              <MapStyleControls
                baseStyle={baseStyle}
                onBaseStyle={setBaseStyle}
                whLayer={filters.whLayer}
                onToggleWhLayer={() => update({ whLayer: !filters.whLayer })}
                showParkToggle={Boolean(area || filters.view !== 'north-america')}
                parkLayer={filters.parkLayer}
                onToggleParkLayer={() => update({ parkLayer: !filters.parkLayer })}
                parksUnavailable={Boolean(parksMissing || parkError)}
                parksSourceLabel={
                  parksSourceMode === 'osm-open'
                    ? 'Public OSM parks (ODbL 1.0)'
                    : parksSourceMode === 'protected-planet'
                      ? 'Private Protected Planet parks'
                      : undefined
                }
                archLayer={filters.archLayer}
                onToggleArchLayer={() => update({ archLayer: !filters.archLayer })}
                archaeologyUnavailable={archaeologyMissing}
                showRoadToggle={Boolean(area || filters.view !== 'north-america')}
                roadLayer={filters.roadLayer}
                onToggleRoadLayer={() => update({ roadLayer: !filters.roadLayer })}
                roadsUnavailable={Boolean(roadsMissing || roadError)}
                garageLayer={filters.garageLayer}
                onToggleGarageLayer={() => update({ garageLayer: !filters.garageLayer })}
                garagesUnavailable={garagesMissing}
                showGravelToggle={Boolean(area || filters.view !== 'north-america')}
                gravelLayer={filters.gravelLayer}
                onToggleGravelLayer={() => update({ gravelLayer: !filters.gravelLayer })}
                gravelUnavailable={Boolean(gravelMissing || gravelError)}
                trackLayer={filters.trackLayer}
                onToggleTrackLayer={() => update({ trackLayer: !filters.trackLayer })}
                tracksUnavailable={tracksMissing}
                showLocalFeatures={showLocalFeatures}
                onToggleLocalFeatures={() => setShowLocalFeatures((value) => !value)}
                terrain3d={terrain3d}
                buildings3d={buildings3d}
                onToggleTerrain3d={() => {
                  setRuntime3DFallback(null)
                  setTerrain3d((value) => !value)
                }}
                onToggleBuildings3d={() => {
                  setRuntime3DFallback(null)
                  setBuildings3d((value) => !value)
                }}
                capability3D={capability3D}
                effective3D={
                  runtime3DFallback
                    ? { ...effective3D, fallbackActive: true, reason: runtime3DFallback }
                    : effective3D
                }
              />
            )}
            {!planning && <button className="area-launch" ref={launch} onClick={startPlanner}>
              <Icon name="area" size={19} />Explore area
            </button>}
            {planning && mobile && !picking && !showDetail &&
              <button className="area-launch" onClick={showList ? hideList : openList} ref={listButton}>
                <Icon name={showList ? 'area' : 'list'} size={18} />{showList ? 'Full map' : 'Area guide'}
              </button>}
          </div>
          <button className="compass" aria-label="Reset map view" title="Reset map view" onClick={() => {
            if (planning) setRegionFitKey((key) => key + 1)
            else changeView(filters.view)
          }}>
            <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor">
              <circle cx="20" cy="20" r="17" strokeDasharray="1 3.45" />
              <path d="m20 6 6 15-6-3-6 3z" fill="#c35b39" stroke="#c35b39" />
              <path d="m20 34 6-12-6 3-6-3z" fill="currentColor" />
            </svg>
          </button>
          <div className="legend" role="group" aria-label="Map legend" hidden={picking}>
            {showSiteLayers && <>
              <span><i className="swatch cultural" />Cultural <b>{legendSummary.cultural}</b></span>
              <span><i className="swatch natural" />Natural <b>{legendSummary.natural}</b></span>
              <span><i className="swatch mixed" />Mixed <b>{legendSummary.mixed}</b></span>
              <span><i className="swatch danger" />In danger <b>{legendSummary.danger}</b></span>
              {savedVisible && <span>Saved</span>}
              {visitedVisible && <span>Visited</span>}
            </>}
            {showParkLayers && !parksMissing && !parkError && <span><i className="swatch park" />National park</span>}
            {showArchaeologyLayers && !archaeologyMissing && <span><i className="swatch archaeology" />Archaeology</span>}
            {showRoadLayers && !roadsMissing && !roadError && <span><i className="swatch road" />Driving roads</span>}
            {showTrackLayers && !tracksMissing && <span><i className="swatch track" />Race circuits</span>}
            {showGarageLayers && !garagesMissing && <span><i className="swatch garage" />Garages</span>}
            {showGravelLayers && !gravelMissing && !gravelError && <span><i className="swatch gravel" />Gravel routes</span>}
            {!showSiteLayers && (!showParkLayers || parksMissing || parkError) && (!showArchaeologyLayers || archaeologyMissing) && (!showRoadLayers || roadsMissing || roadError) && (!showGravelLayers || gravelMissing || gravelError) && (!showGarageLayers || garagesMissing) && (!showTrackLayers || tracksMissing) && <span>No layers visible</span>}
          </div>
          {mobile && !showList && !planning && (
            <div className="mobile-tools">
              {!showDetail && notice}
              <button ref={listButton} onClick={openList}><Icon name="list" />Show list{!notice && <span>{resultCount}</span>}</button>
              <button onClick={() => setListHeight((current) => current === 'peek' ? 'half' : current === 'half' ? 'full' : 'peek')}>
                {listHeight === 'full' ? 'Peek list' : listHeight === 'half' ? 'Full list' : 'Half list'}
              </button>
              {(selected || selectedPark || selectedArchaeology || selectedRoad || selectedGarage || selectedGravel || selectedTrack) && <button onClick={() => setSheet(showDetail ? 'map' : 'detail')}>
                {showDetail ? 'Hide details' : 'Show details'}
              </button>}
            </div>
          )}
        </div>
      </main>
      <AccountPanel
        open={accountOpen}
        session={personal.session}
        syncBanner={personal.syncBanner}
        onClose={() => setAccountOpen(false)}
        onSignIn={personal.signIn}
        onRegister={personal.register}
        onSignOut={personal.signOut}
        onSyncNow={personal.syncNow}
      />
      <dialog ref={credits} aria-labelledby="credits-title">
        <header>
          <h2 id="credits-title">Wright Travel Guide</h2>
          <button aria-label="Close sources" onClick={() => credits.current?.close()}>
            <Icon name="close" />
          </button>
        </header>
        <p>Heritage sites, archaeological sites, national parks, garages, worldwide race circuits, driving roads, and European gravel routes</p>
        <p>
        World Heritage List facts and coordinates from the{' '}
        <a href="https://data.unesco.org/explore/dataset/whc001/">UNESCO Open Data Hub (whc001)</a>,
        licensed under{' '}
        <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.
        Derived site data is published under CC BY-SA 4.0. Official site pages at{' '}
        <a href="https://whc.unesco.org">whc.unesco.org</a>.
        </p>
        <p>
        Archaeological site records and structured facts from{' '}
        <a href="https://www.wikidata.org">Wikidata</a> (<a href="https://creativecommons.org/publicdomain/zero/1.0/">CC0 1.0</a>).
        Ancient place names, types, and connections from the{' '}
        <a href="https://pleiades.stoa.org">Pleiades</a> gazetteer community (Ancient World Mapping Center, Institute for the Study of the Ancient World, Stoa Consortium, and contributors), licensed{' '}
        <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>.
        </p>
        <p>
        Pictures from Wikimedia Commons. Extracts and article links from{' '}
        <a href="https://en.wikipedia.org">Wikipedia</a> (<a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>).
        Nearby restaurants, accommodations, and tourism from the MICHELIN Guide.
        </p>
        {citation && <p>{citation}</p>}
        <p>
          Race circuit names, towns, lap lengths, and official websites are an independent public list.
          Coordinates come from Wikidata and OpenStreetMap. This atlas is not affiliated with Porsche AG.
        </p>
        <p>
        Map data and archaeological footprint geometry ©{' '}
        <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> (<a href="https://opendatacommons.org/licenses/odbl/">ODbL 1.0</a>), © OpenMapTiles, OpenFreeMap. Offline regional vector packs use <a href="https://docs.protomaps.com/basemaps/downloads">Protomaps Basemaps v4</a> (ODbL 1.0 Produced Work).
        </p>
        <p>Satellite basemap: <a href="https://s2maps.eu">Sentinel-2 cloudless</a> by <a href="https://eox.at">EOX IT Services GmbH</a> (Contains modified Copernicus Sentinel data 2016 &amp; 2017, CC BY 4.0). Elevation &amp; terrain relief: <a href="https://mapterhorn.com/attribution">© Mapterhorn</a>.</p>
        <section className="credits-garages">
          <h3>Garages</h3>
          <p>
            The garage directory is an independent listing of official Porsche centres and independent specialists.
            It is not affiliated with Porsche AG, and it is not a complete dealer list.
            Porsche is a trademark of Dr. Ing. h.c. F. Porsche AG.
            Listings are informational, not endorsements, and networks change.
          </p>
          <p>
            Coordinates come from OpenStreetMap via Nominatim or Photon during ingest.
            Town-only pins are locator coordinates, not a confirmed street address.
          </p>
        </section>
        <section className="credits-roads">
          <h3>Driving roads</h3>
          <p>
            The driving-roads ranking is a personal opinion list. Scores and sub-scores are judgement, not a measured rating.
            A gap of 0.1 or 0.2 is not meaningful. Personal scores, notes, and rankings appear after sign-in.
          </p>
          <p>
            Place search uses Nominatim. Driving lines use the public OSRM demo during ingest only.
            The running app does not call those services. Map data ©{' '}
            <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>.
            Help improve the map at <a href="https://www.openstreetmap.org/fixthemap">openstreetmap.org/fixthemap</a>.
          </p>
          <p>Method weights: {ROAD_METHOD_WEIGHTS.map((item) => `${item.label} ${item.weight}`).join(', ')}.</p>
          <p>
            Season key: {ROAD_SEASON_KEY.map((item) => `${item.label}`).join('; ')}. {ROAD_SEASON_MONTHS}
          </p>
          {roadsNotes?.method?.length ? (
            <ul>
              {roadsNotes.method.map((line) => <li key={line}>{line}</li>)}
            </ul>
          ) : null}
          {roadsNotes?.overhyped?.length ? (
            <>
              <p>Overhyped roads to skip or limit, with a substitute when the text matches one ranked road name:</p>
              <ul>
                {roadsNotes.overhyped.map((item) => {
                  const match = matchUniqueRoadName(item.substitute, roads)
                  return (
                    <li key={item.name}>
                      {item.name}: {item.note}{' '}
                      {match ? (
                        <button
                          type="button"
                          className="road-link"
                          onClick={() => {
                            credits.current?.close()
                            selectRoad(match.id)
                          }}
                        >
                          {item.substitute}
                        </button>
                      ) : (
                        item.substitute
                      )}
                    </li>
                  )
                })}
              </ul>
            </>
          ) : null}
          {roadsNotes?.notes?.length ? (
            <>
              <p>Trip notes from the ranking workbook. These are notes, not map features.</p>
              <ul>
                {roadsNotes.notes.map((line) => <li key={line}>{line}</li>)}
              </ul>
            </>
          ) : (
            <p>Trip notes appear here after sign-in when the roads files include the Notes sheet.</p>
          )}
        </section>
        <section className="credits-roads">
          <h3>Gravel routes</h3>
          <p>
            The European gravel ranking is a personal opinion list. Scores are judgement, not a measured rating.
            Personal scores, notes, and rankings appear after sign-in. Publisher tracks stay out of git and offline packs.
            Display lines are simplified and are not for navigation.
          </p>
          <p>
            Tracks and photos belong to the route publishers. The atlas does not copy photos or GPX files.
            Members-only routes show the catalogue row and publisher link only.
          </p>
        </section>
      </dialog>
    </div>
  )
}
