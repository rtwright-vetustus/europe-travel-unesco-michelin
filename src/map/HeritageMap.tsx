import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  Map as MapLibreMap,
  NavigationControl,
  ScaleControl,
  addProtocol,
  setWorkerUrl,
} from 'maplibre-gl'
import type { GeoJSONSource, MapMouseEvent } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import './map.css'
import type { ArchaeologySite } from '../data/archaeologyTypes'
import type { Garage } from '../data/garageTypes'
import type { FeatureCollection, Park } from '../data/loadParks'
import type { LocalFeature } from '../data/localFeatures'
import { EMPTY_GRAVEL_COLLECTION, type GravelFeatureCollection, type GravelRoute } from '../data/gravelTypes'
import { EMPTY_ROAD_COLLECTION, type Road, type RoadFeatureCollection } from '../data/roadTypes'
import type { Track } from '../data/trackTypes'
import type { Dataset, MapView, Site } from '../data/types'
import { viewBounds } from '../data/filters'
import { circle, type Area, type Point } from '../data/area'
import { computeRouteBounds, routeToGeoJSON, type PlannedRoute } from '../data/routing'
import { registerPmtilesMapLibreProtocol } from '../offline/pmtilesProtocol'
import type { OfflineStyleBuildResult } from '../offline/protomapsStyle'
import { Icon } from '../Icon'
import {
  computeArchaeologyFraming,
  computeGarageFraming,
  computeMappedGaragesFraming,
  computeMapPadding,
  shouldFrameMappedGaragesOnListChange,
  shouldReframeFilteredGaragesOnResize,
  computeParkFraming,
  computeGravelFraming,
  computeRoadFraming,
  computeListedSitesFraming,
  computeSiteFraming,
  computeTrackFraming,
  type VerifiedGeometryInput,
  type VerifiedPropertyGeometry,
} from './framing'
import {
  enterNativeFullscreen,
  exitNativeFullscreen,
  getActiveFullscreenElement,
  resolveFullscreenMode,
} from './fullscreen'
import { measurementToGeoJSON, summarizeMeasurement, type MeasurementPoint } from './measurement'
import { resolveExpandedArchaeologyHit } from './archaeologyHit'
import { mapClickPriority } from './clickPriority'
import { garageChooserAfterCameraChange, uniqueGarageHitIds, type GarageChooser } from './garageHits'
import {
  ClusterTooltipPill,
  MapPreviewCard,
  type ClusterTooltip,
  type PreviewTarget,
} from './MapPreviewCard'
import {
  ARCHAEOLOGY_HIT_LAYERS,
  GARAGE_HIT_LAYERS,
  GRAVEL_HIT_LAYERS,
  PARK_AREA_HIT_LAYERS,
  PARK_POINT_HIT_LAYERS,
  ROAD_HIT_LAYERS,
  SITE_HIT_LAYERS,
  TRACK_HIT_LAYERS,
  mountOverlays,
  syncOverlayData,
  syncOverlayVisibility,
} from './overlays'
import {
  DEFAULT_BASE_STYLE,
  getBaseStyle,
  streetMapFallbackStyle,
  type BaseStyleId,
} from './styles'
import {
  SPRITE_RETRY_ID,
  STYLE_RETRY_ID,
  createTileRecovery,
  isAbortedTileError,
  isBasemapTileSource,
  isSpriteLoadFailure,
  isStyleLoadFailure,
  shouldCountTileFailure,
  tileErrorStatus,
  tileUnavailableNotice,
  type TileCoord,
} from './tileNotice'
import { registerMapSymbols } from './symbolIcons'
import { summarizeCluster } from './symbols'
import {
  MAPTERHORN_TERRAIN_SOURCE_ID,
  WEBGL_MAP_FALLBACK_MESSAGE,
  apply3DViewState,
  probeBrowserWebGL,
  type Effective3DState,
} from './terrain3d'

setWorkerUrl(workerUrl)
void registerPmtilesMapLibreProtocol(addProtocol)

const DEFAULT_3D_STATE: Effective3DState = {
  terrain: false,
  buildings: false,
  fallbackActive: false,
  reason: null,
}

type Props = {
  sites: Site[]
  fitSites: Site[]
  selectedId: string
  view: MapView
  regionFitKey: number
  fitToListedSites?: boolean
  onSelect: (id: string) => void
  parks: Park[]
  parkPolygons: FeatureCollection
  parkPoints: FeatureCollection
  parkOutlines: FeatureCollection
  parkFitOutlines: FeatureCollection
  parkTrails: FeatureCollection
  selectedParkId: string
  archaeology: ArchaeologySite[]
  selectedArchaeologyId: string
  roads?: Road[]
  roadLines?: RoadFeatureCollection | FeatureCollection
  roadPoints?: RoadFeatureCollection | FeatureCollection
  selectedRoadId?: string
  garages?: Garage[]
  selectedGarageId?: string
  garageListFiltered?: boolean
  gravel?: GravelRoute[]
  gravelLines?: GravelFeatureCollection | FeatureCollection
  gravelPoints?: GravelFeatureCollection | FeatureCollection
  selectedGravelId?: string
  tracks?: Track[]
  selectedTrackId?: string
  activeDataset: Dataset
  showSites: boolean
  showParks: boolean
  showArchaeology: boolean
  showRoads?: boolean
  showGarages?: boolean
  showGravel?: boolean
  showTracks?: boolean
  onSelectPark: (id: string) => void
  onSelectArchaeology: (id: string) => void
  onSelectRoad?: (id: string) => void
  onSelectGarage?: (id: string) => void
  onSelectGravel?: (id: string) => void
  onSelectTrack?: (id: string) => void
  area: Area | null
  onPick?: (point: Point) => void
  cancelPick: () => void
  /** Layout awareness for MapLibre padding and fullscreen fallback */
  hasPanel?: boolean
  isMobile?: boolean
  mapShellRef?: RefObject<HTMLDivElement | null>
  onExpandedChange?: (expanded: boolean) => void
  /** Stage 2 map styles, boundaries, local features & optional 3D */
  baseStyle?: BaseStyleId
  verifiedGeometries?: VerifiedGeometryInput
  localFeatures?: LocalFeature[]
  showLocalFeatures?: boolean
  effective3D?: Effective3DState
  on3DRuntimeFallback?: (reason: string) => void
  /** Stage 3A personal itinerary route overlay */
  activeRoute?: PlannedRoute | null
  activeRouteStale?: boolean
  routeFitKey?: number
  savedKeys?: ReadonlySet<string>
  visitedKeys?: ReadonlySet<string>
  guidePins?: readonly { id: string; name: string; lat: number; lon: number }[]
  onViewportChange?: (bounds: { west: number; south: number; east: number; north: number }) => void
  selectedComponentIndex?: number | null
  selectedOriginalComponentIndex?: number | null
  selectedComponentPoint?: { lat: number; lon: number } | null
  onComponentSelect?: (siteId: string, projectedIndex: number | null) => void
  /** Stage 3B offline Protomaps v4 / local data-pack style when offline */
  offlineStyleResult?: OfflineStyleBuildResult | null
}

function areaSignature(area: Area | null): string {
  if (!area) return ''
  return `${area.lat.toFixed(5)}:${area.lon.toFixed(5)}:${area.km}`
}

function resolveVerifiedList(
  input: VerifiedGeometryInput,
  sites: Site[],
): VerifiedPropertyGeometry[] {
  if (!input) return []
  const visibleIds = new Set(sites.map((site) => site.id))
  if (typeof (input as { getAllGeometries?: unknown }).getAllGeometries === 'function') {
    const provider = input as unknown as { getAllGeometries: () => VerifiedPropertyGeometry[] }
    return provider.getAllGeometries().filter((item) => visibleIds.has(item.siteId))
  }
  if (typeof (input as { getSiteGeometry?: unknown }).getSiteGeometry === 'function') {
    const provider = input as { getSiteGeometry: (id: string) => VerifiedPropertyGeometry | null }
    const results: VerifiedPropertyGeometry[] = []
    for (const site of sites) {
      const item = provider.getSiteGeometry(site.id)
      if (item) results.push(item)
    }
    return results
  }
  return Object.values(input as Record<string, VerifiedPropertyGeometry>).filter((item) =>
    visibleIds.has(item.siteId),
  )
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * MapLibre holds a transformed style swap until the current style has loaded,
 * which never happens if that style failed. Discard an unloaded style first.
 */
function dropUnloadedStyle(map: MapLibreMap) {
  if (!map.getStyle()) map.setStyle(null, { transformStyle: undefined })
}

/**
 * style.load fires when the style JSON is ready. isStyleLoaded() stays false
 * until tiles, glyphs, and sprites finish, so overlays must not wait for that.
 */
function styleReadyForOverlays(map: Pick<MapLibreMap, 'getStyle'>): boolean {
  try {
    return Boolean(map.getStyle())
  } catch {
    return false
  }
}

export function HeritageMap({
  sites,
  fitSites,
  selectedId,
  view,
  regionFitKey,
  fitToListedSites = false,
  onSelect,
  parks,
  parkPolygons,
  parkPoints,
  parkOutlines,
  parkFitOutlines,
  parkTrails,
  selectedParkId,
  archaeology,
  selectedArchaeologyId,
  roads = [],
  roadLines = EMPTY_ROAD_COLLECTION,
  roadPoints = EMPTY_ROAD_COLLECTION,
  selectedRoadId = '',
  garages = [],
  selectedGarageId = '',
  garageListFiltered = false,
  gravel = [],
  gravelLines = EMPTY_GRAVEL_COLLECTION,
  gravelPoints = EMPTY_GRAVEL_COLLECTION,
  selectedGravelId = '',
  tracks = [],
  selectedTrackId = '',
  activeDataset,
  showSites,
  showParks,
  showArchaeology,
  showRoads = false,
  showGarages = false,
  showGravel = false,
  showTracks = false,
  onSelectPark,
  onSelectArchaeology,
  onSelectRoad,
  onSelectGarage,
  onSelectGravel,
  onSelectTrack,
  area,
  onPick,
  cancelPick,
  hasPanel = false,
  isMobile = false,
  mapShellRef,
  onExpandedChange,
  baseStyle = DEFAULT_BASE_STYLE,
  verifiedGeometries = null,
  localFeatures = [],
  showLocalFeatures = true,
  effective3D = DEFAULT_3D_STATE,
  on3DRuntimeFallback,
  activeRoute = null,
  activeRouteStale = false,
  routeFitKey = 0,
  savedKeys,
  visitedKeys,
  guidePins = [],
  onViewportChange,
  selectedComponentIndex = null,
  selectedOriginalComponentIndex = null,
  selectedComponentPoint = null,
  onComponentSelect,
  offlineStyleResult = null,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const [webglUnavailable, setWebglUnavailable] = useState(() => !probeBrowserWebGL())
  const [providerNotice, setProviderNotice] = useState('')
  const [dismissedOfflineNotice, setDismissedOfflineNotice] = useState<string | null>(null)
  const effectiveProviderNotice =
    providerNotice ||
    (offlineStyleResult?.fallbackNotice &&
    offlineStyleResult.fallbackNotice !== dismissedOfflineNotice
      ? offlineStyleResult.fallbackNotice
      : '')

  // Interactive distance measurement state (automatically inactive during area crosshair picking)
  const [measuring, setMeasuring] = useState(false)
  const [measurePoints, setMeasurePoints] = useState<MeasurementPoint[]>([])
  const activeMeasuring = measuring && !onPick

  // Fullscreen & expanded-map fallback state
  const [nativeFullscreen, setNativeFullscreen] = useState(false)
  const [fallbackExpanded, setFallbackExpanded] = useState(false)
  const isExpanded = nativeFullscreen || fallbackExpanded

  // Hover / focus / tap preview state
  const [preview, setPreview] = useState<PreviewTarget | null>(null)
  const [clusterTooltip, setClusterTooltip] = useState<ClusterTooltip | null>(null)
  const [garageChooser, setGarageChooser] = useState<GarageChooser | null>(null)
  const [containerSize, setContainerSize] = useState({ width: 800, height: 600 })
  const garageChooserRef = useRef<HTMLDivElement | null>(null)

  const measurementSummary = useMemo(
    () => summarizeMeasurement(activeMeasuring ? measurePoints : []),
    [activeMeasuring, measurePoints],
  )
  const measurementGeoJSON = useMemo(
    () => measurementToGeoJSON(measurementSummary),
    [measurementSummary],
  )
  const verifiedList = useMemo(
    () => resolveVerifiedList(verifiedGeometries, sites),
    [verifiedGeometries, sites],
  )
  const routeGeoJSON = useMemo(
    () => routeToGeoJSON(activeRoute, { stale: activeRouteStale }),
    [activeRoute, activeRouteStale],
  )

  const sitesById = useMemo(() => new Map(sites.map((site) => [site.id, site])), [sites])
  const archaeologyById = useMemo(
    () => new Map(archaeology.map((site) => [site.id, site])),
    [archaeology],
  )

  // Latest-value refs for MapLibre event handlers
  const onSelectRef = useRef(onSelect)
  const onSelectParkRef = useRef(onSelectPark)
  const onSelectArchaeologyRef = useRef(onSelectArchaeology)
  const onSelectRoadRef = useRef(onSelectRoad)
  const onSelectGarageRef = useRef(onSelectGarage)
  const onSelectGravelRef = useRef(onSelectGravel)
  const onSelectTrackRef = useRef(onSelectTrack)
  const onViewportChangeRef = useRef(onViewportChange)
  const onComponentSelectRef = useRef(onComponentSelect)
  const pickRef = useRef(onPick)
  const measuringRef = useRef(activeMeasuring)
  const isExpandedRef = useRef(isExpanded)
  const showParksRef = useRef(showParks)
  const showSitesRef = useRef(showSites)
  const showArchaeologyRef = useRef(showArchaeology)
  const showRoadsRef = useRef(showRoads)
  const showGaragesRef = useRef(showGarages)
  const showGravelRef = useRef(showGravel)
  const showTracksRef = useRef(showTracks)
  const activeDatasetRef = useRef<Dataset>(activeDataset)
  const sitesByIdRef = useRef(sitesById)
  const archaeologyByIdRef = useRef(archaeologyById)
  const previewRef = useRef(preview)
  const fitSitesRef = useRef(fitSites)
  const parksRef = useRef(parks)
  const archaeologyRef = useRef(archaeology)
  const roadsRef = useRef(roads)
  const garagesRef = useRef(garages)
  const tracksRef = useRef(tracks)
  const roadLinesRef = useRef(roadLines)
  const gravelRef = useRef(gravel)
  const gravelLinesRef = useRef(gravelLines)
  const parkFitOutlinesRef = useRef(parkFitOutlines)
  const verifiedGeometriesRef = useRef(verifiedGeometries)
  const effective3DRef = useRef(effective3D)
  const on3DRuntimeFallbackRef = useRef(on3DRuntimeFallback)
  const overlayPayloadRef = useRef({
    sites,
    selectedId,
    selectedComponentIndex,
    parks,
    parkPolygons,
    parkPoints,
    parkOutlines,
    parkTrails,
    selectedParkId,
    archaeology,
    selectedArchaeologyId,
    roads,
    roadLines,
    roadPoints,
    selectedRoadId,
    garages,
    selectedGarageId,
    gravel,
    gravelLines,
    gravelPoints,
    selectedGravelId,
    tracks,
    selectedTrackId,
    showSites,
    area,
    measurementData: measurementGeoJSON,
    verifiedGeometries: verifiedList,
    localFeatures,
    activeRouteData: routeGeoJSON,
    savedKeys,
    visitedKeys,
    guidePins,
  })
  const visibilityRef = useRef({
    showSites,
    showParks,
    showArchaeology,
    showRoads,
    showGarages,
    showGravel,
    showTracks,
    showLocalFeatures,
    selectedParkId,
  })

  // Camera lifecycle refs
  const cameraHoldRef = useRef(false)
  const fittedViewRef = useRef<MapView | null>(null)
  const fittedSelectionRef = useRef('')
  const prevSiteRef = useRef(selectedId)
  const prevComponentIndexRef = useRef<number | null>(selectedComponentIndex)
  const prevOriginalComponentIndexRef = useRef<number | null>(selectedOriginalComponentIndex)
  const prevComponentPointRef = useRef(
    selectedComponentPoint ? `${selectedComponentPoint.lat},${selectedComponentPoint.lon}` : '',
  )
  const prevParkRef = useRef(selectedParkId)
  const prevArchRef = useRef(selectedArchaeologyId)
  const prevRoadRef = useRef(selectedRoadId)
  const prevGarageRef = useRef(selectedGarageId)
  const prevGarageFitSigRef = useRef('')
  const prevGravelRef = useRef(selectedGravelId)
  const prevTrackRef = useRef(selectedTrackId)
  const prevRegionFitKeyRef = useRef(regionFitKey)
  const prevAreaSigRef = useRef(areaSignature(area))
  const currentStyleRef = useRef<BaseStyleId>(baseStyle)
  const streetMapFallbackRef = useRef(false)
  const tileRecoveryRef = useRef<ReturnType<typeof createTileRecovery> | null>(null)
  const currentOfflineStyleKeyRef = useRef<string>(
    offlineStyleResult ? `${offlineStyleResult.mode}:${offlineStyleResult.effectiveStyleId}` : 'online',
  )
  const initialOfflineStyleRef = useRef<OfflineStyleBuildResult | null>(offlineStyleResult)

  useEffect(() => {
    onSelectRef.current = onSelect
    onSelectParkRef.current = onSelectPark
    onSelectArchaeologyRef.current = onSelectArchaeology
    onSelectRoadRef.current = onSelectRoad
    onSelectGarageRef.current = onSelectGarage
    onSelectGravelRef.current = onSelectGravel
    onSelectTrackRef.current = onSelectTrack
    onViewportChangeRef.current = onViewportChange
    onComponentSelectRef.current = onComponentSelect
    pickRef.current = onPick
    measuringRef.current = activeMeasuring
    isExpandedRef.current = isExpanded
    showParksRef.current = showParks
    showSitesRef.current = showSites
    showArchaeologyRef.current = showArchaeology
    showRoadsRef.current = showRoads
    showGaragesRef.current = showGarages
    showGravelRef.current = showGravel
    showTracksRef.current = showTracks
    activeDatasetRef.current = activeDataset
    sitesByIdRef.current = sitesById
    archaeologyByIdRef.current = archaeologyById
    previewRef.current = preview
    fitSitesRef.current = fitSites
    parksRef.current = parks
    archaeologyRef.current = archaeology
    roadsRef.current = roads
    garagesRef.current = garages
    tracksRef.current = tracks
    roadLinesRef.current = roadLines
    gravelRef.current = gravel
    gravelLinesRef.current = gravelLines
    parkFitOutlinesRef.current = parkFitOutlines
    verifiedGeometriesRef.current = verifiedGeometries
    effective3DRef.current = effective3D
    on3DRuntimeFallbackRef.current = on3DRuntimeFallback
    overlayPayloadRef.current = {
      sites,
      selectedId,
      selectedComponentIndex,
      parks,
      parkPolygons,
      parkPoints,
      parkOutlines,
      parkTrails,
      selectedParkId,
      archaeology,
      selectedArchaeologyId,
      roads,
      roadLines,
      roadPoints,
      selectedRoadId,
      garages,
      selectedGarageId,
      gravel,
      gravelLines,
      gravelPoints,
      selectedGravelId,
      tracks,
      selectedTrackId,
      showSites,
      area,
      measurementData: measurementGeoJSON,
      verifiedGeometries: verifiedList,
      localFeatures,
      activeRouteData: routeGeoJSON,
      savedKeys,
      visitedKeys,
      guidePins,
    }
    visibilityRef.current = {
      showSites,
      showParks,
      showArchaeology,
      showRoads,
      showGarages,
      showGravel,
      showTracks,
      showLocalFeatures,
      selectedParkId,
    }
  }, [
    onSelect,
    onSelectPark,
    onSelectArchaeology,
    onSelectRoad,
    onSelectGarage,
    onSelectGravel,
    onSelectTrack,
    onViewportChange,
    onComponentSelect,
    onPick,
    activeMeasuring,
    isExpanded,
    showParks,
    showSites,
    showArchaeology,
    showRoads,
    showGarages,
    showGravel,
    showTracks,
    showLocalFeatures,
    activeDataset,
    sites,
    sitesById,
    savedKeys,
    visitedKeys,
    guidePins,
    archaeologyById,
    preview,
    fitSites,
    parks,
    archaeology,
    parkPolygons,
    parkPoints,
    parkOutlines,
    parkFitOutlines,
    parkTrails,
    selectedId,
    selectedComponentIndex,
    selectedParkId,
    selectedArchaeologyId,
    roads,
    roadLines,
    roadPoints,
    selectedRoadId,
    garages,
    selectedGarageId,
    gravel,
    gravelLines,
    gravelPoints,
    selectedGravelId,
    tracks,
    selectedTrackId,
    area,
    measurementGeoJSON,
    verifiedList,
    verifiedGeometries,
    localFeatures,
    effective3D,
    on3DRuntimeFallback,
    routeGeoJSON,
  ])

  // Notify parent when expanded fallback changes
  useEffect(() => {
    onExpandedChange?.(fallbackExpanded)
  }, [fallbackExpanded, onExpandedChange])

  // Reflect measuring class on shell for crosshair cursor
  useEffect(() => {
    const shell = mapShellRef?.current ?? containerRef.current?.parentElement
    if (!shell) return
    shell.classList.toggle('is-measuring', activeMeasuring)
    return () => {
      shell.classList.remove('is-measuring')
    }
  }, [activeMeasuring, mapShellRef])

  // Escape key handling for measurement, preview dismissal, and expanded-map fallback
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (activeMeasuring) {
        event.preventDefault()
        setMeasurePoints([])
        setMeasuring(false)
        return
      }
      if (preview && preview.trigger !== 'hover') {
        event.preventDefault()
        setPreview(null)
        return
      }
      if (garageChooser) {
        event.preventDefault()
        setGarageChooser(null)
        return
      }
      if (nativeFullscreen) {
        event.preventDefault()
        void exitNativeFullscreen()
        return
      }
      if (fallbackExpanded) {
        event.preventDefault()
        setFallbackExpanded(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeMeasuring, preview, garageChooser, nativeFullscreen, fallbackExpanded])

  useEffect(() => {
    if (!garageChooser) return
    garageChooserRef.current?.querySelector<HTMLButtonElement>('li button')?.focus()
  }, [garageChooser])

  const garageChooserScope = `${activeDataset}:${selectedGarageId}`
  const [garageChooserScopeState, setGarageChooserScopeState] = useState(garageChooserScope)
  if (garageChooserScopeState !== garageChooserScope) {
    setGarageChooserScopeState(garageChooserScope)
    if (garageChooser) setGarageChooser(null)
  }

  // Sync native fullscreen change events
  useEffect(() => {
    const syncFullscreen = () => {
      const shell = mapShellRef?.current ?? containerRef.current?.parentElement
      const active = getActiveFullscreenElement()
      const isActive = Boolean(shell && active === shell)
      setNativeFullscreen(isActive)
      cameraHoldRef.current = true
      requestAnimationFrame(() => mapRef.current?.resize())
    }
    document.addEventListener('fullscreenchange', syncFullscreen)
    document.addEventListener('webkitfullscreenchange', syncFullscreen)
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen)
      document.removeEventListener('webkitfullscreenchange', syncFullscreen)
    }
  }, [mapShellRef])

  // Resize map cleanly when expanded fallback toggles (preserve camera)
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    cameraHoldRef.current = true
    const frame = requestAnimationFrame(() => {
      map.resize()
      const container = map.getContainer()
      setContainerSize({ width: container.clientWidth, height: container.clientHeight })
    })
    return () => cancelAnimationFrame(frame)
  }, [fallbackExpanded])

  const exitExpanded = useCallback(async () => {
    if (nativeFullscreen) await exitNativeFullscreen()
    setFallbackExpanded(false)
  }, [nativeFullscreen])

  const toggleFullscreen = useCallback(async () => {
    const shell = mapShellRef?.current ?? containerRef.current?.parentElement ?? containerRef.current
    if (!shell) return
    cameraHoldRef.current = true

    if (isExpanded) {
      await exitExpanded()
      return
    }

    const mode = resolveFullscreenMode(shell)
    if (mode === 'native') {
      const entered = await enterNativeFullscreen(shell)
      if (!entered) setFallbackExpanded(true)
    } else {
      setFallbackExpanded(true)
    }
  }, [isExpanded, exitExpanded, mapShellRef])

  const toggleMeasure = useCallback(() => {
    setPreview(null)
    setClusterTooltip(null)
    setMeasuring((current) => {
      if (current) setMeasurePoints([])
      return !current
    })
  }, [])

  const openFromPreview = useCallback(
    async (id: string) => {
      const current = previewRef.current
      setPreview(null)
      if (isExpanded) await exitExpanded()
      if (current?.kind === 'archaeology') {
        onSelectArchaeologyRef.current(id)
        return
      }
      onSelectRef.current(id)
    },
    [isExpanded, exitExpanded],
  )

  const focusSelectedSitePreview = useCallback(() => {
    const map = mapRef.current
    if (!map || !selectedId) return
    const site = sitesById.get(selectedId)
    if (!site) return
    const point =
      selectedComponentIndex != null && site.components[selectedComponentIndex]
        ? site.components[selectedComponentIndex]
        : site.representative
    if (!point) return
    const projected = map.project([point.lon, point.lat])
    const container = map.getContainer()
    setContainerSize({ width: container.clientWidth, height: container.clientHeight })
    setPreview({
      site,
      componentName:
        selectedComponentIndex != null ? site.components[selectedComponentIndex]?.name ?? null : null,
      x: projected.x,
      y: projected.y,
      trigger: 'focus',
    })
  }, [selectedId, selectedComponentIndex, sitesById])

  // Initialize MapLibre instance once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    if (!probeBrowserWebGL()) return
    const initialStyle = getBaseStyle(currentStyleRef.current)
    const initialOffline = initialOfflineStyleRef.current

    let map: MapLibreMap
    try {
      map = new MapLibreMap({
        container: containerRef.current,
        style: initialOffline ? initialOffline.style : initialStyle.styleUrl,
        ...(initialOffline
          ? {}
          : {
              transformStyle: (prev, next) =>
                getBaseStyle(currentStyleRef.current).transformStyle(prev, next),
            }),
        fadeDuration: 0,
        center: [10, 50],
        zoom: 3.4,
        minZoom: -1.25,
        maxZoom: 18,
        maxPitch: 0,
        pitchWithRotate: false,
        dragRotate: false,
        renderWorldCopies: false,
        attributionControl: { compact: true },
        canvasContextAttributes: { antialias: true },
      })
    } catch {
      setWebglUnavailable(true)
      return
    }

    map.addControl(new ScaleControl({ maxWidth: 112, unit: 'metric' }), 'bottom-left')
    map.addControl(
      new NavigationControl({ showCompass: false, visualizePitch: false }),
      'bottom-right',
    )
    map.touchZoomRotate.disableRotation()
    map.keyboard.disableRotation()
    mapRef.current = map
    ;(map.getContainer() as HTMLDivElement & { heritageMap?: MapLibreMap }).heritageMap = map
    map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')

    const syncStyleOverlays = () => {
      if (!styleReadyForOverlays(map)) return
      map.setProjection({ type: 'mercator' })
      registerMapSymbols(map)
      mountOverlays(map)
      const zoom = map.getZoom()
      syncOverlayData(map, { ...overlayPayloadRef.current, zoom })
      syncOverlayVisibility(map, { ...visibilityRef.current, zoom })
      apply3DViewState(map, effective3DRef.current, {
        reducedMotion: prefersReducedMotion(),
        onError: (reason) => on3DRuntimeFallbackRef.current?.(reason),
      })
    }

    const restoreMissingOverlays = () => {
      if (!map.getSource('sites')) syncStyleOverlays()
    }

    const applyStreetMapFallback = () => {
      if (currentOfflineStyleKeyRef.current !== 'online') return
      if (streetMapFallbackRef.current && map.getStyle()) {
        syncStyleOverlays()
        return
      }
      streetMapFallbackRef.current = true
      dropUnloadedStyle(map)
      map.setStyle(streetMapFallbackStyle())
    }

    map.on('style.load', syncStyleOverlays)
    map.on('idle', restoreMissingOverlays)

    // Retry transient tile failures per tile. Show the outage notice only after retries run out.
    const isTerrain3D = (sourceId: string) =>
      sourceId === MAPTERHORN_TERRAIN_SOURCE_ID && effective3DRef.current.terrain
    const tileCoord = (event: object): TileCoord | null =>
      ('tile' in event && (event.tile as { tileID?: { canonical?: TileCoord } } | undefined)?.tileID?.canonical) ||
      null
    const recovery = createTileRecovery({
      retry: (sourceId, tiles) => {
        if (sourceId === SPRITE_RETRY_ID) {
          const sprite = map.getStyle()?.sprite
          if (typeof sprite !== 'string') return false
          map.setSprite(sprite)
          return true
        }
        const source = map.getSource(sourceId)
        if (!source) return false
        try {
          if (tiles) {
            // Naming the tiles makes MapLibre fetch them again. Without ids,
            // failed vector tiles stay in the loading state.
            map.refreshTiles(sourceId, tiles)
            return true
          }
          const tiled = source as { url?: string; setUrl?: (url: string) => unknown }
          if (tiled.url && typeof tiled.setUrl === 'function') {
            tiled.setUrl(tiled.url)
            return true
          }
        } catch {
          // Style may have changed before the retry ran.
        }
        return false
      },
      retryStyle: () => {
        const style = getBaseStyle(currentStyleRef.current)
        dropUnloadedStyle(map)
        map.setStyle(style.styleUrl, {
          transformStyle: (prev, next) => style.transformStyle(prev, next),
        })
      },
      onGiveUp: (sourceId) => {
        // Missing sprite icons do not make the map unusable.
        if (sourceId === SPRITE_RETRY_ID) return true
        if (sourceId === STYLE_RETRY_ID) {
          applyStreetMapFallback()
          return false
        }
        if (sourceId !== MAPTERHORN_TERRAIN_SOURCE_ID) return false
        if (isTerrain3D(sourceId)) {
          on3DRuntimeFallbackRef.current?.(
            '3D elevation tiles are temporarily unavailable; switched to 2D view.',
          )
        }
        return true
      },
      onNotice: (visible) =>
        setProviderNotice(visible ? tileUnavailableNotice(getBaseStyle(currentStyleRef.current).label) : ''),
    })
    tileRecoveryRef.current = recovery

    map.on('error', (event) => {
      if (currentOfflineStyleKeyRef.current !== 'online') return
      const sourceId = 'sourceId' in event ? String(event.sourceId ?? '') : ''
      const styleId = currentStyleRef.current
      if (isStyleLoadFailure(sourceId, event.error, getBaseStyle(styleId).styleUrl)) {
        recovery.failStyle(event.error)
        applyStreetMapFallback()
        return
      }
      if (isSpriteLoadFailure(sourceId, event.error)) {
        recovery.fail(SPRITE_RETRY_ID, null, event.error)
        return
      }
      if (!sourceId) return
      if (isTerrain3D(sourceId)) {
        if (!isAbortedTileError(event.error) && tileErrorStatus(event.error) !== 404) {
          recovery.fail(sourceId, tileCoord(event), event.error)
        }
        return
      }
      if (shouldCountTileFailure({ sourceId, error: event.error, styleId })) {
        recovery.fail(sourceId, tileCoord(event), event.error)
      }
    })

    map.on('style.load', () => {
      const sources = map.getStyle()?.sources ?? {}
      if (!('openmaptiles' in sources)) {
        streetMapFallbackRef.current = true
        syncStyleOverlays()
        return
      }
      streetMapFallbackRef.current = false
      recovery.succeedStyle()
    })

    map.on('sourcedata', (event) => {
      const sourceId = String(event.sourceId ?? '')
      if (!isBasemapTileSource(sourceId, currentStyleRef.current) && sourceId !== MAPTERHORN_TERRAIN_SOURCE_ID) return
      if (event.tile) {
        if (event.tile.state === 'loaded') recovery.succeed(sourceId, tileCoord(event))
      } else if (event.sourceDataType === 'metadata') {
        recovery.succeed(sourceId, null)
      }
    })

    map.on('load', () => {
      syncStyleOverlays()
      map.resize()
      const container = map.getContainer()
      setContainerSize({ width: container.clientWidth, height: container.clientHeight })
      container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')
      const bounds = map.getBounds()
      onViewportChangeRef.current?.({
        west: bounds.getWest(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        north: bounds.getNorth(),
      })
    })
    let chooserCamera = {
      zoom: map.getZoom(),
      lng: map.getCenter().lng,
      lat: map.getCenter().lat,
    }
    map.on('move', () => {
      const nextCamera = {
        zoom: map.getZoom(),
        lng: map.getCenter().lng,
        lat: map.getCenter().lat,
      }
      setGarageChooser((current) => garageChooserAfterCameraChange(current, chooserCamera, nextCamera))
      chooserCamera = nextCamera
    })
    map.on('moveend', () => {
      const bounds = map.getBounds()
      onViewportChangeRef.current?.({
        west: bounds.getWest(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        north: bounds.getNorth(),
      })
    })

    map.on('click', async (event: MapMouseEvent) => {
      if (pickRef.current) {
        pickRef.current({ lat: event.lngLat.lat, lon: event.lngLat.lng })
        return
      }

      if (measuringRef.current) {
        setMeasurePoints((current) => [
          ...current,
          { lat: event.lngLat.lat, lon: event.lngLat.lng },
        ])
        return
      }

      const siteLayers = SITE_HIT_LAYERS.filter((id) => map.getLayer(id))
      const parkPointLayers = PARK_POINT_HIT_LAYERS.filter((id) => map.getLayer(id))
      const parkAreaLayers = PARK_AREA_HIT_LAYERS.filter((id) => map.getLayer(id))
      const archLayers = ARCHAEOLOGY_HIT_LAYERS.filter((id) => map.getLayer(id))
      const roadLayers = ROAD_HIT_LAYERS.filter((id) => map.getLayer(id))
      const garageLayers = GARAGE_HIT_LAYERS.filter((id) => map.getLayer(id))
      const gravelLayers = GRAVEL_HIT_LAYERS.filter((id) => map.getLayer(id))
      const trackLayers = TRACK_HIT_LAYERS.filter((id) => map.getLayer(id))

      const tryHitSites = async (): Promise<boolean> => {
        if (!showSitesRef.current || !siteLayers.length) return false
        const siteHits = map.queryRenderedFeatures(event.point, { layers: siteLayers })
        const cluster = siteHits.find((feature) => feature.properties?.cluster_id != null)
        if (cluster && cluster.geometry.type === 'Point') {
          const source = map.getSource('sites') as GeoJSONSource
          const zoom = await source.getClusterExpansionZoom(Number(cluster.properties?.cluster_id))
          setClusterTooltip(null)
          map.easeTo({
            center: cluster.geometry.coordinates as [number, number],
            zoom,
            duration: prefersReducedMotion() ? 0 : 280,
          })
          return true
        }

        const hit = siteHits.find((feature) => feature.properties?.id)
        if (hit && hit.properties?.id) {
          const siteId = String(hit.properties.id)
          const hasComponentIdx =
            hit.layer.id === 'component-points' && hit.properties.componentIndex != null
          const componentIdx = hasComponentIdx ? Number(hit.properties.componentIndex) : null
          onComponentSelectRef.current?.(siteId, componentIdx)

          if (isExpandedRef.current) {
            const site = sitesByIdRef.current.get(siteId)
            if (site && hit.geometry.type === 'Point') {
              const projected = map.project(hit.geometry.coordinates as [number, number])
              const container = map.getContainer()
              setContainerSize({ width: container.clientWidth, height: container.clientHeight })
              setPreview({
                site,
                componentName:
                  typeof hit.properties.componentName === 'string' && hit.properties.componentName
                    ? hit.properties.componentName
                    : null,
                x: projected.x,
                y: projected.y,
                trigger: 'tap',
              })
              return true
            }
          }

          setPreview(null)
          onSelectRef.current(siteId)
          return true
        }
        return false
      }

      const tryHitArchaeology = async (): Promise<boolean> => {
        if (!showArchaeologyRef.current || !archLayers.length) return false
        const archHits = map.queryRenderedFeatures(event.point, { layers: archLayers })
        const cluster = archHits.find((feature) => feature.properties?.cluster_id != null)
        if (cluster && cluster.geometry.type === 'Point') {
          const source = map.getSource('archaeology') as GeoJSONSource
          const zoom = await source.getClusterExpansionZoom(Number(cluster.properties?.cluster_id))
          setClusterTooltip(null)
          map.easeTo({
            center: cluster.geometry.coordinates as [number, number],
            zoom,
            duration: prefersReducedMotion() ? 0 : 280,
          })
          return true
        }
        const archHit = archHits.find((feature) => feature.properties?.id)
        const archId = archHit?.properties?.id
        if (archHit && archId) {
          const siteId = String(archId)
          const action = resolveExpandedArchaeologyHit({
            isExpanded: isExpandedRef.current,
            siteFound: archaeologyByIdRef.current.has(siteId),
            hasPointGeometry: archHit.geometry.type === 'Point',
          })
          if (action === 'preview') {
            const site = archaeologyByIdRef.current.get(siteId)
            if (site && archHit.geometry.type === 'Point') {
              const projected = map.project(archHit.geometry.coordinates as [number, number])
              const container = map.getContainer()
              setContainerSize({ width: container.clientWidth, height: container.clientHeight })
              setPreview({
                kind: 'archaeology',
                archaeology: site,
                x: projected.x,
                y: projected.y,
                trigger: 'tap',
              })
              return true
            }
          }

          setPreview(null)
          onSelectArchaeologyRef.current(siteId)
          return true
        }
        return false
      }

      const tryHitParks = async (): Promise<boolean> => {
        if (!showParksRef.current) return false
        if (parkPointLayers.length) {
          const parkHits = map.queryRenderedFeatures(event.point, { layers: parkPointLayers })
          const cluster = parkHits.find((feature) => feature.properties?.cluster_id != null)
          if (cluster && cluster.geometry.type === 'Point') {
            const source = map.getSource('park-points') as GeoJSONSource
            const zoom = await source.getClusterExpansionZoom(Number(cluster.properties?.cluster_id))
            map.easeTo({
              center: cluster.geometry.coordinates as [number, number],
              zoom,
              duration: prefersReducedMotion() ? 0 : 280,
            })
            return true
          }
          const parkId = parkHits.find((feature) => feature.properties?.id)?.properties?.id
          if (parkId) {
            setPreview(null)
            onSelectParkRef.current(String(parkId))
            return true
          }
        }
        if (parkAreaLayers.length) {
          const parkHits = map.queryRenderedFeatures(event.point, { layers: parkAreaLayers })
          const parkId = parkHits.find((feature) => feature.properties?.id)?.properties?.id
          if (parkId) {
            setPreview(null)
            onSelectParkRef.current(String(parkId))
            return true
          }
        }
        return false
      }

      const tryHitRoads = async (): Promise<boolean> => {
        if (!showRoadsRef.current || !roadLayers.length) return false
        const roadHits = map.queryRenderedFeatures(event.point, { layers: roadLayers })
        const roadId = roadHits.find((feature) => feature.properties?.id)?.properties?.id
        if (roadId) {
          setPreview(null)
          onSelectRoadRef.current?.(String(roadId))
          return true
        }
        return false
      }

      const tryHitGarages = async (): Promise<boolean> => {
        if (!showGaragesRef.current || !garageLayers.length) return false
        const garageHits = map.queryRenderedFeatures(event.point, { layers: garageLayers })
        const garageIds = uniqueGarageHitIds(garageHits)
        if (garageIds.length === 1) {
          setPreview(null)
          setGarageChooser(null)
          onSelectGarageRef.current?.(garageIds[0])
          return true
        }
        if (garageIds.length > 1) {
          setPreview(null)
          setClusterTooltip(null)
          setGarageChooser({ ids: garageIds, x: event.point.x, y: event.point.y })
          return true
        }
        return false
      }

      const tryHitGravel = async (): Promise<boolean> => {
        if (!showGravelRef.current || !gravelLayers.length) return false
        const gravelHits = map.queryRenderedFeatures(event.point, { layers: gravelLayers })
        const gravelId = gravelHits.find((feature) => feature.properties?.id)?.properties?.id
        if (gravelId) {
          setPreview(null)
          onSelectGravelRef.current?.(String(gravelId))
          return true
        }
        return false
      }

      const tryHitTracks = async (): Promise<boolean> => {
        if (!showTracksRef.current || !trackLayers.length) return false
        const trackHits = map.queryRenderedFeatures(event.point, { layers: trackLayers })
        const trackId = trackHits.find((feature) => feature.properties?.id)?.properties?.id
        if (trackId) {
          setPreview(null)
          onSelectTrackRef.current?.(String(trackId))
          return true
        }
        return false
      }

      const order = mapClickPriority(activeDatasetRef.current)
      for (const datasetKey of order) {
        if (datasetKey === 'sites' && (await tryHitSites())) return
        if (datasetKey === 'archaeology' && (await tryHitArchaeology())) return
        if (datasetKey === 'parks' && (await tryHitParks())) return
        if (datasetKey === 'roads' && (await tryHitRoads())) return
        if (datasetKey === 'garages' && (await tryHitGarages())) return
        if (datasetKey === 'gravel' && (await tryHitGravel())) return
        if (datasetKey === 'tracks' && (await tryHitTracks())) return
      }

      setPreview(null)
      setGarageChooser(null)
    })

    // Hover photo preview for sites/components & breakdown pill for clusters
    map.on('mousemove', (event: MapMouseEvent) => {
      if (pickRef.current || measuringRef.current) {
        setClusterTooltip(null)
        return
      }

      const activeSiteLayers = ['site-points', 'component-points'].filter((id) => map.getLayer(id))
      if (showSitesRef.current && activeSiteLayers.length) {
        const hits = map.queryRenderedFeatures(event.point, { layers: activeSiteLayers })
        const hit = hits.find((feature) => feature.properties?.id)
        if (hit && hit.properties?.id && hit.geometry.type === 'Point') {
          const site = sitesByIdRef.current.get(String(hit.properties.id))
          if (site) {
            const projected = map.project(hit.geometry.coordinates as [number, number])
            const container = map.getContainer()
            setContainerSize({ width: container.clientWidth, height: container.clientHeight })
            setClusterTooltip(null)
            setPreview((current) => {
              if (current && current.trigger !== 'hover') return current
              return {
                site,
                componentName:
                  typeof hit.properties?.componentName === 'string' && hit.properties.componentName
                    ? hit.properties.componentName
                    : null,
                x: projected.x,
                y: projected.y,
                trigger: 'hover',
              }
            })
            map.getCanvas().style.cursor = 'pointer'
            return
          }
        }

        if (map.getLayer('site-clusters')) {
          const clusterHits = map.queryRenderedFeatures(event.point, { layers: ['site-clusters'] })
          const cluster = clusterHits.find((feature) => feature.properties?.cluster_id != null)
          if (cluster && cluster.geometry.type === 'Point') {
            const projected = map.project(cluster.geometry.coordinates as [number, number])
            const container = map.getContainer()
            setContainerSize({ width: container.clientWidth, height: container.clientHeight })
            setPreview((current) => (current?.trigger === 'hover' ? null : current))
            setClusterTooltip({
              breakdown: summarizeCluster(cluster.properties as Record<string, unknown>),
              x: projected.x,
              y: projected.y,
            })
            map.getCanvas().style.cursor = 'pointer'
            return
          }
        }
      }

      setClusterTooltip(null)
      setPreview((current) => (current?.trigger === 'hover' ? null : current))

      const visibleInteractive: string[] = []
      if (showSitesRef.current) visibleInteractive.push(...SITE_HIT_LAYERS)
      if (showParksRef.current) visibleInteractive.push(...PARK_POINT_HIT_LAYERS, ...PARK_AREA_HIT_LAYERS)
      if (showArchaeologyRef.current) visibleInteractive.push(...ARCHAEOLOGY_HIT_LAYERS)
      if (showRoadsRef.current) visibleInteractive.push(...ROAD_HIT_LAYERS)
      if (showGaragesRef.current) visibleInteractive.push(...GARAGE_HIT_LAYERS)
      if (showGravelRef.current) visibleInteractive.push(...GRAVEL_HIT_LAYERS)
      const interactive = visibleInteractive.filter((id) => map.getLayer(id))
      const anyHit = interactive.length
        ? map.queryRenderedFeatures(event.point, { layers: interactive }).length > 0
        : false
      map.getCanvas().style.cursor = anyHit ? 'pointer' : ''
    })

    map.on('mouseout', () => {
      setClusterTooltip(null)
      setPreview((current) => (current?.trigger === 'hover' ? null : current))
    })

    map.on('movestart', (event) => {
      if ('originalEvent' in event && event.originalEvent) {
        cameraHoldRef.current = true
      }
      setClusterTooltip(null)
      setPreview((current) => (current?.trigger === 'hover' ? null : current))
    })

    return () => {
      map.off('style.load', syncStyleOverlays)
      map.off('idle', restoreMissingOverlays)
      recovery.reset()
      tileRecoveryRef.current = null
      const container = map.getContainer() as HTMLDivElement & { heritageMap?: MapLibreMap }
      if (container.heritageMap === map) delete container.heritageMap
      map.remove()
      mapRef.current = null
    }
  }, [])

  // Stage 2 & 3B base style switcher — preserves camera, selection, filters, area, overlays & 3D
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const nextOfflineKey = offlineStyleResult
      ? `${offlineStyleResult.mode}:${offlineStyleResult.effectiveStyleId}`
      : 'online'
    if (
      currentStyleRef.current === baseStyle &&
      currentOfflineStyleKeyRef.current === nextOfflineKey
    ) {
      return
    }
    currentStyleRef.current = baseStyle
    currentOfflineStyleKeyRef.current = nextOfflineKey
    cameraHoldRef.current = true
    streetMapFallbackRef.current = false
    tileRecoveryRef.current?.reset()
    dropUnloadedStyle(map)
    setProviderNotice('')
    if (offlineStyleResult) {
      map.setStyle(offlineStyleResult.style)
      return
    }
    const nextStyle = getBaseStyle(baseStyle)
    map.setStyle(nextStyle.styleUrl, {
      transformStyle: (prev, next) => nextStyle.transformStyle(prev, next),
    })
  }, [baseStyle, offlineStyleResult])

  // Apply optional 3D terrain & 3D buildings with safe 2D fallback
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    apply3DViewState(map, effective3D, {
      reducedMotion: prefersReducedMotion(),
      onError: (reason) => on3DRuntimeFallbackRef.current?.(reason),
    })
  }, [effective3D])

  // Sync GeoJSON data into mounted overlay sources
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const sync = () => {
      if (!map.getSource('sites')) return
      const zoom = map.getZoom()
      syncOverlayData(map, {
        ...overlayPayloadRef.current,
        zoom,
      })
      syncOverlayVisibility(map, { ...visibilityRef.current, zoom })
    }

    if (map.getSource('sites')) sync()
    else map.once('load', sync)
    map.on('style.load', sync)
    return () => {
      map.off('load', sync)
      map.off('style.load', sync)
    }
  }, [
    sites,
    selectedId,
    selectedComponentIndex,
    parks,
    parkPolygons,
    parkPoints,
    parkOutlines,
    parkTrails,
    selectedParkId,
    archaeology,
    selectedArchaeologyId,
    roads,
    roadLines,
    roadPoints,
    selectedRoadId,
    garages,
    selectedGarageId,
    gravel,
    gravelLines,
    gravelPoints,
    selectedGravelId,
    tracks,
    selectedTrackId,
    showSites,
    showParks,
    showArchaeology,
    showRoads,
    showGarages,
    showGravel,
    showTracks,
    area,
    measurementGeoJSON,
    verifiedList,
    localFeatures,
    routeGeoJSON,
    savedKeys,
    visitedKeys,
    guidePins,
  ])

  // Zoom-band overlay visibility & component/archaeology source updates
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    let currentBand = -1
    const update = () => {
      if (!map.getSource('components')) return
      const zoom = map.getZoom()
      const band = zoom < 6 ? 0 : zoom < 6.5 ? 1 : zoom < 9 ? 2 : 3
      if (band === currentBand) return
      currentBand = band
      syncOverlayData(map, { ...overlayPayloadRef.current, zoom })
      syncOverlayVisibility(map, { zoom, showSites, showParks, showArchaeology, showRoads, showGarages, showGravel, showTracks, showLocalFeatures, selectedParkId })
    }

    if (map.getSource('sites')) {
      syncOverlayVisibility(map, {
        zoom: map.getZoom(),
        showSites,
        showParks,
        showArchaeology,
        showRoads,
        showGarages,
        showGravel,
        showTracks,
        showLocalFeatures,
        selectedParkId,
      })
      update()
    } else {
      map.once('load', update)
    }
    map.on('zoomend', update)
    return () => {
      map.off('load', update)
      map.off('zoomend', update)
    }
  }, [
    sites,
    selectedId,
    selectedComponentIndex,
    selectedParkId,
    archaeology,
    selectedArchaeologyId,
    selectedGarageId,
    garages,
    showSites,
    showParks,
    showArchaeology,
    showRoads,
    showGarages,
    showGravel,
    showTracks,
    tracks,
    selectedTrackId,
    showLocalFeatures,
  ])

  // Fit active planned/saved route when explicitly requested
  const prevRouteFitKeyRef = useRef(routeFitKey)
  useEffect(() => {
    if (prevRouteFitKeyRef.current === routeFitKey) return
    prevRouteFitKeyRef.current = routeFitKey
    const map = mapRef.current
    const bounds = computeRouteBounds(activeRoute)
    if (!map || !bounds) return
    const { clientWidth, clientHeight } = map.getContainer()
    if (!clientWidth || !clientHeight) return
    const padding = computeMapPadding({
      width: clientWidth,
      height: clientHeight,
      isMobile,
      hasPanel,
      isFullscreen: isExpanded,
    })
    cameraHoldRef.current = true
    map.fitBounds(bounds, {
      padding,
      maxZoom: 15,
      duration: prefersReducedMotion() ? 0 : 320,
    })
  }, [routeFitKey, activeRoute, isMobile, hasPanel, isExpanded])

  // Destination framing & responsive padding
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const fitCurrentView = (duration: number, frameFilteredGarages = false) => {
      map.resize()
      const { clientWidth, clientHeight } = map.getContainer()
      if (!clientHeight || !clientWidth) return
      setContainerSize({ width: clientWidth, height: clientHeight })

      const padding = computeMapPadding({
        width: clientWidth,
        height: clientHeight,
        isMobile,
        hasPanel,
        isFullscreen: isExpanded,
      })

      const fitMappedGarages = () => {
        if (activeDataset !== 'garages' || selectedGarageId) return false
        const mappedGarages = garagesRef.current.filter(
          (garage) => garage.mapped && garage.lat != null && garage.lon != null,
        )
        const target = computeMappedGaragesFraming(mappedGarages)
        if (target) {
          fittedViewRef.current = view
          map.fitBounds(
            [
              [target.bounds.west, target.bounds.south],
              [target.bounds.east, target.bounds.north],
            ],
            target.maxZoom != null
              ? { padding, maxZoom: target.maxZoom, duration: 0 }
              : { padding, duration: 0 },
          )
          return true
        }
        return false
      }

      const selectedGarage = garagesRef.current.find((garage) => garage.id === selectedGarageId)
      if (selectedGarage) {
        if (selectedGarage.mapped) {
          const target = computeGarageFraming(selectedGarage)
          if (target) {
            fittedViewRef.current = view
            fittedSelectionRef.current = `garage:${selectedGarage.id}`
            cameraHoldRef.current = false
            map.fitBounds(
              [
                [target.bounds.west, target.bounds.south],
                [target.bounds.east, target.bounds.north],
              ],
              { padding, maxZoom: target.maxZoom, duration },
            )
            return
          }
        }
        fittedViewRef.current = view
        fittedSelectionRef.current = `garage:${selectedGarage.id}`
        cameraHoldRef.current = true
        return
      }

      const selectedTrack = tracksRef.current.find((track) => track.id === selectedTrackId)
      if (selectedTrack) {
        const target = computeTrackFraming(selectedTrack)
        if (target) {
          fittedViewRef.current = view
          fittedSelectionRef.current = `track:${selectedTrack.id}`
          cameraHoldRef.current = false
          map.fitBounds(
            [
              [target.bounds.west, target.bounds.south],
              [target.bounds.east, target.bounds.north],
            ],
            { padding, maxZoom: target.maxZoom, duration },
          )
          return
        }
      }

      const selectedRoad = roadsRef.current.find((road) => road.id === selectedRoadId)
      if (selectedRoad) {
        const target = computeRoadFraming(selectedRoad, roadLinesRef.current)
        if (target) {
          fittedViewRef.current = view
          fittedSelectionRef.current = `road:${selectedRoad.id}`
          cameraHoldRef.current = false
          map.fitBounds(
            [
              [target.bounds.west, target.bounds.south],
              [target.bounds.east, target.bounds.north],
            ],
            { padding, maxZoom: target.maxZoom, duration },
          )
          return
        }
      }

      const selectedGravel = gravelRef.current.find((route) => route.id === selectedGravelId)
      if (selectedGravel) {
        const target = computeGravelFraming(selectedGravel, gravelLinesRef.current)
        if (target) {
          fittedViewRef.current = view
          fittedSelectionRef.current = `gravel:${selectedGravel.id}`
          cameraHoldRef.current = false
          map.fitBounds(
            [
              [target.bounds.west, target.bounds.south],
              [target.bounds.east, target.bounds.north],
            ],
            { padding, maxZoom: target.maxZoom, duration },
          )
          return
        }
      }

      const selectedPark = parksRef.current.find((park) => park.id === selectedParkId)
      if (selectedPark) {
        const target = computeParkFraming(selectedPark, parkFitOutlinesRef.current)
        if (target) {
          fittedViewRef.current = view
          fittedSelectionRef.current = `park:${selectedPark.id}`
          cameraHoldRef.current = false
          map.fitBounds(
            [
              [target.bounds.west, target.bounds.south],
              [target.bounds.east, target.bounds.north],
            ],
            { padding, maxZoom: target.maxZoom, duration },
          )
          return
        }
      }

      const selectedArch = archaeologyRef.current.find((site) => site.id === selectedArchaeologyId)
      if (selectedArch) {
        const target = computeArchaeologyFraming(selectedArch)
        if (target) {
          fittedViewRef.current = view
          fittedSelectionRef.current = `arch:${selectedArch.id}`
          cameraHoldRef.current = false
          map.fitBounds(
            [
              [target.bounds.west, target.bounds.south],
              [target.bounds.east, target.bounds.north],
            ],
            { padding, maxZoom: target.maxZoom, duration },
          )
          return
        }
      }

      const selectedSite = fitSitesRef.current.find((site) => site.id === selectedId)
      if (selectedSite) {
        const target = computeSiteFraming(selectedSite, {
          verifiedGeometries: verifiedGeometriesRef.current,
          selectedComponentIndex,
          selectedOriginalComponentIndex,
          selectedComponentPoint,
          activeArea: area,
          view,
        })
        if (target) {
          fittedViewRef.current = view
          fittedSelectionRef.current = `site:${selectedSite.id}:${selectedComponentIndex ?? 'all'}:${selectedComponentPoint ? `${selectedComponentPoint.lat},${selectedComponentPoint.lon}` : ''}`
          cameraHoldRef.current = false
          map.fitBounds(
            [
              [target.bounds.west, target.bounds.south],
              [target.bounds.east, target.bounds.north],
            ],
            { padding, maxZoom: target.maxZoom, duration },
          )
          return
        }
      }

      if (cameraHoldRef.current && fittedViewRef.current === view) return

      if (area) {
        fittedViewRef.current = view
        fittedSelectionRef.current = ''
        cameraHoldRef.current = false
        const ring = circle(area)
        const x = ring.map(([lon]) => lon)
        const y = ring.map(([, lat]) => lat)
        map.fitBounds(
          [
            [Math.min(...x), Math.min(...y)],
            [Math.max(...x), Math.max(...y)],
          ],
          {
            padding: { ...padding, bottom: clientHeight < 360 ? 22 : Math.max(padding.bottom, 94) },
            duration,
          },
        )
        return
      }

      fittedSelectionRef.current = ''
      cameraHoldRef.current = false
      const mapped = fitSitesRef.current.filter((site) => site.representative)
      if (fitToListedSites && mapped.length) {
        fittedViewRef.current = view
        const target = computeListedSitesFraming(
          mapped.map((site) => site.representative!),
        )
        if (target) {
          map.fitBounds(
            [
              [target.bounds.west, target.bounds.south],
              [target.bounds.east, target.bounds.north],
            ],
            { padding, maxZoom: target.maxZoom, duration: 0 },
          )
          return
        }
      }

      if (frameFilteredGarages && fitMappedGarages()) return

      const bounds = viewBounds(view)
      if (bounds) {
        fittedViewRef.current = view
        map.fitBounds(bounds, { padding, duration: 0 })
        return
      }

      if (fitMappedGarages()) return
      if (activeDatasetRef.current === 'tracks') {
        const mappedTracks = tracksRef.current.filter(
          (track) => track.mapped && Number.isFinite(track.lat) && Number.isFinite(track.lon),
        )
        if (mappedTracks.length) {
          fittedViewRef.current = view
          const trackLons = mappedTracks.map((track) => track.lon as number)
          const trackLats = mappedTracks.map((track) => track.lat as number)
          map.fitBounds(
            [
              [Math.min(...trackLons), Math.min(...trackLats)],
              [Math.max(...trackLons), Math.max(...trackLats)],
            ],
            { padding, duration: 0 },
          )
          return
        }
      }

      if (!mapped.length) return
      fittedViewRef.current = view
      const lons = mapped.map((site) => site.representative!.lon)
      const lats = mapped.map((site) => site.representative!.lat)
      map.fitBounds(
        [
          [Math.min(...lons), Math.min(...lats)],
          [Math.max(...lons), Math.max(...lats)],
        ],
        { padding, duration: 0 },
      )
    }

    const hadSelection = Boolean(
      prevSiteRef.current || prevParkRef.current || prevArchRef.current || prevRoadRef.current || prevGarageRef.current || prevGravelRef.current || prevTrackRef.current,
    )
    const hasSelection = Boolean(selectedId || selectedParkId || selectedArchaeologyId || selectedRoadId || selectedGarageId || selectedGravelId || selectedTrackId)
    const desiredSelectionKey = selectedGarageId
      ? `garage:${selectedGarageId}`
      : selectedGravelId
        ? `gravel:${selectedGravelId}`
        : selectedTrackId
          ? `track:${selectedTrackId}`
          : selectedRoadId
        ? `road:${selectedRoadId}`
        : selectedParkId
          ? `park:${selectedParkId}`
          : selectedArchaeologyId
            ? `arch:${selectedArchaeologyId}`
            : selectedId
              ? `site:${selectedId}:${selectedComponentIndex ?? 'all'}:${selectedComponentPoint ? `${selectedComponentPoint.lat},${selectedComponentPoint.lon}` : ''}`
              : ''
    const selectionChanged =
      prevSiteRef.current !== selectedId ||
      prevParkRef.current !== selectedParkId ||
      prevArchRef.current !== selectedArchaeologyId ||
      prevRoadRef.current !== selectedRoadId ||
      prevGarageRef.current !== selectedGarageId ||
      prevGravelRef.current !== selectedGravelId ||
      prevTrackRef.current !== selectedTrackId ||
      prevComponentIndexRef.current !== selectedComponentIndex ||
      prevOriginalComponentIndexRef.current !== selectedOriginalComponentIndex ||
      prevComponentPointRef.current !==
        (selectedComponentPoint ? `${selectedComponentPoint.lat},${selectedComponentPoint.lon}` : '')
    const needsDeepLinkFit = Boolean(desiredSelectionKey && fittedSelectionRef.current !== desiredSelectionKey)
    const regionFitRequested = prevRegionFitKeyRef.current !== regionFitKey
    const nextAreaSig = areaSignature(area)
    const areaChanged = prevAreaSigRef.current !== nextAreaSig
    const viewChanged = fittedViewRef.current !== view
    const nextGarageFitSig = activeDataset === 'garages' && !selectedGarageId
      ? garages
        .filter((garage) => garage.mapped && garage.lat != null && garage.lon != null)
        .map((garage) => garage.id)
        .sort()
        .join('|')
      : prevGarageFitSigRef.current
    const garageListChanged = activeDataset === 'garages'
      && !selectedGarageId
      && prevGarageFitSigRef.current !== nextGarageFitSig

    prevRegionFitKeyRef.current = regionFitKey
    prevAreaSigRef.current = nextAreaSig
    prevGarageFitSigRef.current = nextGarageFitSig

    if (regionFitRequested || areaChanged || viewChanged || needsDeepLinkFit || garageListChanged) {
      cameraHoldRef.current = false
    } else if (hadSelection && !hasSelection) {
      // Returning from site/park/archaeology/road detail preserves current camera and active area
      cameraHoldRef.current = true
      fittedSelectionRef.current = ''
    } else if (hasSelection && selectionChanged) {
      cameraHoldRef.current = false
    }

    prevSiteRef.current = selectedId
    prevComponentIndexRef.current = selectedComponentIndex
    prevOriginalComponentIndexRef.current = selectedOriginalComponentIndex
    prevComponentPointRef.current = selectedComponentPoint
      ? `${selectedComponentPoint.lat},${selectedComponentPoint.lon}`
      : ''
    prevParkRef.current = selectedParkId
    prevArchRef.current = selectedArchaeologyId
    prevRoadRef.current = selectedRoadId
    prevGarageRef.current = selectedGarageId
    prevGravelRef.current = selectedGravelId
    prevTrackRef.current = selectedTrackId

    const duration = prefersReducedMotion() ? 0 : 320
    const shouldFit =
      regionFitRequested ||
      areaChanged ||
      viewChanged ||
      needsDeepLinkFit ||
      garageListChanged ||
      (hasSelection && selectionChanged)
    if (shouldFit && !cameraHoldRef.current) {
      const frameFilteredGarages = shouldFrameMappedGaragesOnListChange({
        garageListChanged,
        viewChanged,
        regionFitRequested,
        garageListFiltered,
        hasRegionBounds: Boolean(viewBounds(view)),
      })
      fitCurrentView(duration, frameFilteredGarages)
    }

    const onResize = () => {
      map.resize()
      const container = map.getContainer()
      setContainerSize({ width: container.clientWidth, height: container.clientHeight })
      if (cameraHoldRef.current || pickRef.current || measuringRef.current) return
      fitCurrentView(
        0,
        shouldReframeFilteredGaragesOnResize({
          activeDataset,
          selectedGarageId,
          garageListFiltered,
        }),
      )
    }

    let width = map.getContainer().clientWidth
    let height = map.getContainer().clientHeight
    const observer = new ResizeObserver(() => {
      const container = map.getContainer()
      if (width === container.clientWidth && height === container.clientHeight) return
      width = container.clientWidth
      height = container.clientHeight
      onResize()
    })
    observer.observe(map.getContainer())
    return () => {
      observer.disconnect()
    }
  }, [
    view,
    selectedId,
    selectedComponentIndex,
    selectedOriginalComponentIndex,
    selectedComponentPoint,
    selectedParkId,
    selectedArchaeologyId,
    selectedRoadId,
    selectedGarageId,
    garageListFiltered,
    selectedGravelId,
    selectedTrackId,
    tracks,
    fitSites,
    parks,
    archaeology,
    roads,
    garages,
    activeDataset,
    roadLines,
    gravel,
    gravelLines,
    parkFitOutlines,
    regionFitKey,
    fitToListedSites,
    area,
    isMobile,
    hasPanel,
    isExpanded,
  ])

  return (
    <>
      <div
        ref={containerRef}
        className="map-canvas"
        role="application"
        aria-label="Atlas map of heritage sites, archaeological sites, national parks, driving roads, garages, gravel routes, and race circuits"
      />

      {webglUnavailable && (
        <div className="map-webgl-fallback" role="status" aria-live="polite">
          <p>{WEBGL_MAP_FALLBACK_MESSAGE}</p>
        </div>
      )}

      {effectiveProviderNotice && !onPick && !webglUnavailable && (
        <div className="map-provider-notice" role="status" aria-live="polite">
          <Icon name="warning" size={17} />
          <span>{effectiveProviderNotice}</span>
          <button
            type="button"
            aria-label="Dismiss map notice"
            onClick={() => {
              setProviderNotice('')
              if (offlineStyleResult?.fallbackNotice) {
                setDismissedOfflineNotice(offlineStyleResult.fallbackNotice)
              }
            }}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      {!onPick && !webglUnavailable && (
        <div className="map-atlas-tools" role="toolbar" aria-label="Map tools">
          <button
            type="button"
            className="map-tool-btn"
            aria-pressed={activeMeasuring}
            aria-label={activeMeasuring ? 'Exit distance measurement' : 'Measure distance'}
            title={activeMeasuring ? 'Exit distance measurement (Esc)' : 'Measure distance'}
            onClick={toggleMeasure}
          >
            <Icon name="ruler" size={20} />
          </button>
          <button
            type="button"
            className="map-tool-btn"
            aria-pressed={isExpanded}
            aria-label={isExpanded ? 'Exit full screen map' : 'Explore full screen map'}
            title={isExpanded ? 'Exit full screen (Esc)' : 'Full screen map'}
            onClick={toggleFullscreen}
          >
            <Icon name={isExpanded ? 'compress' : 'expand'} size={20} />
          </button>
          {selectedId && !activeMeasuring && (
            <button
              type="button"
              className="map-tool-btn"
              aria-label="Show photo preview for selected site"
              title="Preview selected site"
              onClick={focusSelectedSitePreview}
            >
              <Icon name="pin" size={20} />
            </button>
          )}
        </div>
      )}

      {activeMeasuring && (
        <div className="measure-toolbar" role="status" aria-live="polite">
          <div className="measure-readout">
            <strong>{measurementSummary.totalLabel}</strong>
            <span>
              {measurePoints.length === 0
                ? 'Tap map to start measuring'
                : measurePoints.length === 1
                  ? 'Tap next point'
                  : `${measurementSummary.segments.length} ${measurementSummary.segments.length === 1 ? 'leg' : 'legs'}`}
            </span>
          </div>
          <div className="measure-actions">
            <button
              type="button"
              disabled={measurePoints.length === 0}
              aria-label="Undo last measurement point"
              onClick={() => setMeasurePoints((points) => points.slice(0, -1))}
            >
              <Icon name="undo" size={16} /> Undo
            </button>
            <button
              type="button"
              disabled={measurePoints.length === 0}
              onClick={() => setMeasurePoints([])}
            >
              Clear
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                setMeasurePoints([])
                setMeasuring(false)
              }}
            >
              Done
            </button>
          </div>
        </div>
      )}

      {preview && !activeMeasuring && !onPick && (
        <MapPreviewCard
          target={preview}
          containerWidth={containerSize.width}
          containerHeight={containerSize.height}
          onOpen={openFromPreview}
          onDismiss={() => setPreview(null)}
        />
      )}

      {clusterTooltip && !preview && !garageChooser && !activeMeasuring && !onPick && (
        <ClusterTooltipPill tooltip={clusterTooltip} containerWidth={containerSize.width} />
      )}

      {garageChooser && !preview && !activeMeasuring && !onPick && (
        <div
          ref={garageChooserRef}
          className="map-garage-chooser"
          role="dialog"
          aria-label="Garages at this location"
          style={{
            left: Math.max(12, Math.min(containerSize.width - 252, garageChooser.x - 120)),
            top: Math.max(12, Math.min(containerSize.height - 220, garageChooser.y + 16)),
          }}
        >
          <div className="map-garage-chooser-head">
            <p>Garages at this location</p>
            <button type="button" onClick={() => setGarageChooser(null)} aria-label="Close garage list">
              Close
            </button>
          </div>
          <ul>
            {garageChooser.ids.map((id) => {
              const garage = garages.find((item) => item.id === id)
              if (!garage) return null
              return (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => {
                      setGarageChooser(null)
                      onSelectGarage?.(id)
                    }}
                  >
                    <strong>{garage.name}</strong>
                    <span>{garage.city}, {garage.country}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {onPick && (
        <>
          <span className="target">
            <Icon name="target" size={36} />
          </span>
          <div className="pick-toolbar">
            <p>Tap the map or pan to the crosshair</p>
            <button type="button" onClick={cancelPick}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                const center = mapRef.current?.getCenter()
                if (center) onPick({ lat: center.lat, lon: center.lng })
              }}
            >
              Use map centre
            </button>
          </div>
        </>
      )}
    </>
  )
}
