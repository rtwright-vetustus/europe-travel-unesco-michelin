import { anchorComponent, distance, type Area, type Point } from '../data/area.ts'
import type { ArchaeologySite } from '../data/archaeologyTypes.ts'
import type { Garage } from '../data/garageTypes.ts'
import { componentsForView } from '../data/geography.ts'
import type { FeatureCollection, Park } from '../data/loadParks'
import type { GravelFeatureCollection, GravelRoute } from '../data/gravelTypes'
import type { Road, RoadFeatureCollection } from '../data/roadTypes'
import type { Track } from '../data/trackTypes'
import type { ComponentPoint, MapView, Site } from '../data/types'

export type LngLatBoundsBox = {
  west: number
  south: number
  east: number
  north: number
}

export type GeometryPrecision =
  | 'property-boundary'
  | 'buffer-zone'
  | 'approximate-outline'
  | 'locator-point'

/**
 * Clean Stage 2 hook for verified UNESCO property/component polygons.
 * Stage 2 can supply a map or provider implementation without changing
 * destination framing, camera persistence, or overlay orchestration.
 */
export type VerifiedPropertyGeometry = {
  siteId: string
  componentIndex?: number | null
  precision: GeometryPrecision
  bounds?: LngLatBoundsBox | null
  geometry?: { type: string; coordinates: unknown } | null
  source?: string
}

export type VerifiedGeometryProvider = {
  getSiteGeometry: (
    siteId: string,
    componentIndex?: number | null,
  ) => VerifiedPropertyGeometry | null
}

export type VerifiedGeometryInput =
  | VerifiedGeometryProvider
  | Record<string, VerifiedPropertyGeometry>
  | null
  | undefined

export type FramingSource =
  | 'verified-geometry'
  | 'component-bounds'
  | 'component-focus'
  | 'place-fallback'
  | 'park-bounds'
  | 'park-fallback'
  | 'archaeology-fallback'
  | 'garage-fallback'
  | 'road-bounds'
  | 'road-fallback'
  | 'gravel-bounds'
  | 'gravel-fallback'
  | 'track-fallback'

export type PlaceScale = 'monument' | 'estate' | 'landscape' | 'natural-park'

export type CameraTarget = {
  bounds: LngLatBoundsBox
  maxZoom: number
  source: FramingSource
  placeScale?: PlaceScale
}

export type MapPadding = {
  top: number
  right: number
  bottom: number
  left: number
}

export type PaddingContext = {
  width: number
  height: number
  isMobile: boolean
  hasPanel: boolean
  isFullscreen?: boolean
  panelInset?: Partial<MapPadding>
}

export type CameraSnapshot = {
  center: { lon: number; lat: number }
  zoom: number
}

const EARTH_KM = 6371
const RAD = Math.PI / 180
const NON_DEGENERATE_SPAN_DEG = 0.0005

const ESTATE_OR_CENTRE_RE =
  /\b(palace\s+and\s+park|palace\s+of|ch[aâ]teau|royal\s+domain|royal\s+estate|gardens?\s+and\s+castle|historic\s+(?:centre|center|town|city|area|district|ensemble|quarter)|old\s+(?:town|city)|walled\s+(?:town|city)|spa\s+town|archaeological\s+(?:area|park|zones?|ensemble)|pompeii|herculaneum|alhambra|versailles|fontainebleau|sch[oö]nbrunn|sanssouci|blenheim|citadel|fortress|kremlin|venice|florence|bruges|siena|toledo|salamanca|segovia|qu[eé]bec|bath|edinburgh)\b/i

const LANDSCAPE_RE =
  /\b(cultural\s+landscape|valley|vineyard\w*|wine\s+region|mining\s+region|mining\s+landscape|hunting\s+landscape|coastal|coast|island\w*|archipelago|lagoon|canal\s+du\s+midi|rideau\s+canal|cinque\s+terre|wachau|loire|rhine|douro|langhe|val\s+d[’']orcia|amalfi|portovenere)\b/i

const MONUMENT_RE =
  /\b(cathedral|church|basilica|chapel|abbey|monastery|baptistery|tower|bridge|aqueduct|viaduct|lighthouse|opera|theatre|theater|house|villa|mansion|museum|university|library|synagogue|mosque|column|statue|memorial|acropolis|stonehenge|cave|rock\s+art|mill|ironworks|factory|observatory|belfry|castle)\b/i

const PLACE_FALLBACK_CONFIG: Record<PlaceScale, { radiusKm: number; maxZoom: number }> = {
  monument: { radiusKm: 0.65, maxZoom: 15.5 },
  estate: { radiusKm: 1.5, maxZoom: 14.5 },
  landscape: { radiusKm: 6.5, maxZoom: 13 },
  'natural-park': { radiusKm: 12, maxZoom: 12.5 },
}

export function boundsFromCoordinates(coordinates: unknown): LngLatBoundsBox | null {
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  let count = 0

  const walk = (node: unknown) => {
    if (!Array.isArray(node)) return
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      const lon = node[0]
      const lat = node[1]
      if (Number.isFinite(lon) && Number.isFinite(lat)) {
        if (lon < west) west = lon
        if (lon > east) east = lon
        if (lat < south) south = lat
        if (lat > north) north = lat
        count += 1
      }
      return
    }
    for (const child of node) walk(child)
  }

  walk(coordinates)
  return count > 0 ? { west, south, east, north } : null
}

export function boundsFromPoints(points: Point[]): LngLatBoundsBox | null {
  if (!points.length) return null
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  for (const point of points) {
    if (point.lon < west) west = point.lon
    if (point.lon > east) east = point.lon
    if (point.lat < south) south = point.lat
    if (point.lat > north) north = point.lat
  }
  return { west, south, east, north }
}

export function boundsAroundPoint(point: Point, radiusKm: number): LngLatBoundsBox {
  const safeRadius = Math.max(0.15, radiusKm)
  const dLat = (safeRadius / EARTH_KM) / RAD
  const cosLat = Math.max(0.12, Math.cos(point.lat * RAD))
  const dLon = dLat / cosLat
  return {
    west: Math.max(-180, point.lon - dLon),
    south: Math.max(-85, point.lat - dLat),
    east: Math.min(180, point.lon + dLon),
    north: Math.min(85, point.lat + dLat),
  }
}

export function isNonDegenerateBounds(bounds: LngLatBoundsBox | null | undefined): bounds is LngLatBoundsBox {
  if (!bounds) return false
  return (
    Math.abs(bounds.east - bounds.west) >= NON_DEGENERATE_SPAN_DEG ||
    Math.abs(bounds.north - bounds.south) >= NON_DEGENERATE_SPAN_DEG
  )
}

export function inferPlaceScale(site: Pick<Site, 'name' | 'category'> & Partial<Pick<Site, 'shortDescription'>>): PlaceScale {
  if (site.category === 'Natural') return 'natural-park'
  const name = site.name ?? ''
  if (ESTATE_OR_CENTRE_RE.test(name)) return 'estate'
  if (LANDSCAPE_RE.test(name)) return 'landscape'
  if (MONUMENT_RE.test(name)) return 'monument'
  if (site.category === 'Mixed') return 'landscape'
  return 'estate'
}

function lookupVerifiedGeometry(
  input: VerifiedGeometryInput,
  siteId: string,
  componentIndex?: number | null,
): VerifiedPropertyGeometry | null {
  if (!input) return null
  if (typeof (input as VerifiedGeometryProvider).getSiteGeometry === 'function') {
    return (input as VerifiedGeometryProvider).getSiteGeometry(siteId, componentIndex)
  }
  const map = input as Record<string, VerifiedPropertyGeometry>
  if (componentIndex != null) {
    const componentKey = `${siteId}:${componentIndex}`
    if (map[componentKey]) return map[componentKey]
  }
  return map[siteId] ?? null
}

function selectRelevantComponents(
  site: Site,
  activeArea?: Area | null,
  view?: MapView,
): ComponentPoint[] {
  if (!site.components.length) return []

  if (activeArea) {
    const inArea = site.components.filter((point) => distance(activeArea, point) <= activeArea.km)
    if (inArea.length) return inArea
  }

  if (view && view !== 'all') {
    const inView = componentsForView(site.components, view)
    if (inView.length) return inView
  }

  const inRegion = site.components.filter((point) => point.inRegion)
  return inRegion.length ? inRegion : site.components
}

export type SiteFramingOptions = {
  verifiedGeometries?: VerifiedGeometryInput
  selectedComponentIndex?: number | null
  selectedOriginalComponentIndex?: number | null
  selectedComponentPoint?: { lat: number; lon: number } | null
  activeArea?: Area | null
  view?: MapView
}

/**
 * Destination framing priority:
 * 1. Verified property / component geometry (Stage 2 polygon hook)
 * 2. Relevant component bounds (multi-component properties, scoped by active area or region view)
 * 3. Place-specific fallback box around the anchored component point (removes universal zoom-8 ceiling)
 */
export function computeSiteFraming(
  site: Site,
  options: SiteFramingOptions = {},
): CameraTarget | null {
  const {
    verifiedGeometries,
    selectedComponentIndex = null,
    selectedOriginalComponentIndex = null,
    selectedComponentPoint = null,
    activeArea = null,
    view,
  } = options

  // Tier 1: Verified property/component geometry
  const verified = lookupVerifiedGeometry(
    verifiedGeometries,
    site.id,
    selectedOriginalComponentIndex ?? selectedComponentIndex,
  )
  if (verified && verified.precision !== 'locator-point') {
    const verifiedBounds =
      verified.bounds ?? (verified.geometry ? boundsFromCoordinates(verified.geometry.coordinates) : null)
    if (isNonDegenerateBounds(verifiedBounds)) {
      return {
        bounds: verifiedBounds,
        maxZoom: 16,
        source: 'verified-geometry',
      }
    }
  }

  const placeScale = inferPlaceScale(site)
  const fallback = PLACE_FALLBACK_CONFIG[placeScale]

  // Focused single component (user tapped a specific component of a serial property)
  const focusedComponent =
    selectedComponentPoint ??
    (selectedComponentIndex != null &&
    selectedComponentIndex >= 0 &&
    selectedComponentIndex < site.components.length
      ? site.components[selectedComponentIndex]
      : null)
  if (focusedComponent) {
    const componentRadius = Math.min(fallback.radiusKm, placeScale === 'natural-park' ? 6 : 1.2)
    return {
      bounds: boundsAroundPoint(focusedComponent, componentRadius),
      maxZoom: Math.max(fallback.maxZoom, 14.5),
      source: 'component-focus',
      placeScale,
    }
  }

  // Tier 2: Relevant component bounds
  const relevant = selectRelevantComponents(site, activeArea, view)
  if (relevant.length > 1) {
    const componentBounds = boundsFromPoints(relevant)
    if (isNonDegenerateBounds(componentBounds)) {
      const spanDeg = Math.max(
        componentBounds.east - componentBounds.west,
        componentBounds.north - componentBounds.south,
      )
      // Give tight urban/estate component clusters high detail; never cap at zoom 8
      const maxZoom = spanDeg < 0.05 ? 15.5 : 15
      return {
        bounds: componentBounds,
        maxZoom,
        source: 'component-bounds',
        placeScale,
      }
    }
  }

  // Tier 3: Place-specific fallback anchored to a real component
  const anchor = anchorComponent(relevant) ?? site.representative
  if (!anchor) return null
  return {
    bounds: boundsAroundPoint(anchor, fallback.radiusKm),
    maxZoom: fallback.maxZoom,
    source: 'place-fallback',
    placeScale,
  }
}

export function extractParkBounds(park: Park, outlines: FeatureCollection): LngLatBoundsBox | null {
  if (park.bounds && park.hasPolygon && isNonDegenerateBounds(park.bounds)) {
    return park.bounds
  }
  const outline = outlines.features.find((feature) => String(feature.properties?.id) === park.id)
  if (outline) {
    const outlineBounds = boundsFromCoordinates(outline.geometry.coordinates)
    if (isNonDegenerateBounds(outlineBounds)) return outlineBounds
  }
  if (isNonDegenerateBounds(park.bounds)) return park.bounds
  return null
}

export function computeParkFraming(park: Park, outlines: FeatureCollection): CameraTarget | null {
  const bounds = extractParkBounds(park, outlines)
  if (bounds) {
    return {
      bounds,
      maxZoom: 14,
      source: 'park-bounds',
    }
  }
  if (park.representative) {
    return {
      bounds: boundsAroundPoint(park.representative, 8),
      maxZoom: 12.5,
      source: 'park-fallback',
    }
  }
  return null
}

function padRoadBounds(bounds: LngLatBoundsBox): LngLatBoundsBox {
  const lonPad = Math.max(0.02, (bounds.east - bounds.west) * 0.12)
  const latPad = Math.max(0.015, (bounds.north - bounds.south) * 0.12)
  return {
    west: bounds.west - lonPad,
    south: bounds.south - latPad,
    east: bounds.east + lonPad,
    north: bounds.north + latPad,
  }
}

export function computeRoadFraming(
  road: Pick<Road, 'id' | 'mapped' | 'start' | 'end' | 'via' | 'routePoints' | 'representative'>,
  lines: RoadFeatureCollection | FeatureCollection,
): CameraTarget | null {
  const line = lines.features.find((feature) => String(feature.properties?.id ?? '') === road.id)
  if (road.mapped && line) {
    const bounds = boundsFromCoordinates(line.geometry.coordinates)
    if (isNonDegenerateBounds(bounds)) {
      return {
        bounds: padRoadBounds(bounds),
        maxZoom: 13.5,
        source: 'road-bounds',
      }
    }
  }

  const sampled = [
    ...(road.routePoints ?? []),
    road.start,
    road.end,
    ...(road.via ?? []),
  ].filter((point): point is { lat: number; lon: number } =>
    Boolean(point && Number.isFinite(point.lat) && Number.isFinite(point.lon)),
  )
  const sampledBounds = boundsFromPoints(sampled)
  if (road.mapped && isNonDegenerateBounds(sampledBounds)) {
    return {
      bounds: padRoadBounds(sampledBounds),
      maxZoom: 13.5,
      source: 'road-bounds',
    }
  }

  const fallback = [
    road.representative,
    road.start,
    road.end,
    ...(road.via ?? []),
    ...(road.routePoints ?? []),
  ].find((point): point is { lat: number; lon: number } =>
    Boolean(point && Number.isFinite(point.lat) && Number.isFinite(point.lon)),
  ) ?? null
  if (fallback) {
    return {
      bounds: boundsAroundPoint({ lat: fallback.lat, lon: fallback.lon }, 8),
      maxZoom: 12,
      source: 'road-fallback',
    }
  }
  return null
}

export function computeGravelFraming(
  route: Pick<GravelRoute, 'id' | 'mapped' | 'lineDrawn' | 'start' | 'end' | 'representative' | 'membersOnly'>,
  lines: GravelFeatureCollection | FeatureCollection,
): CameraTarget | null {
  if (route.membersOnly) return null
  const line = lines.features.find((feature) => String(feature.properties?.id ?? '') === route.id)
  if (route.lineDrawn && line) {
    const bounds = boundsFromCoordinates(line.geometry.coordinates)
    if (isNonDegenerateBounds(bounds)) {
      return {
        bounds: padRoadBounds(bounds),
        maxZoom: 13.5,
        source: 'gravel-bounds',
      }
    }
  }
  const fallback = route.representative ?? route.start ?? route.end ?? null
  if (fallback && Number.isFinite(fallback.lat) && Number.isFinite(fallback.lon)) {
    return {
      bounds: boundsAroundPoint(fallback, 8),
      maxZoom: 12,
      source: 'gravel-fallback',
    }
  }
  return null
}

export function computeArchaeologyFraming(
  site: Pick<ArchaeologySite, 'lat' | 'lon' | 'tier' | 'areaHa' | 'osmAreaHa'>,
): CameraTarget | null {
  if (!Number.isFinite(site.lat) || !Number.isFinite(site.lon)) return null
  const areaHa = site.areaHa ?? site.osmAreaHa
  let radiusKm: number
  let maxZoom: number
  if (areaHa != null && areaHa > 0) {
    const equivRadiusKm = Math.sqrt(areaHa / 100 / Math.PI)
    radiusKm = Math.max(0.6, Math.min(8, equivRadiusKm * 3.5))
    maxZoom = areaHa >= 100 ? 13 : areaHa >= 10 ? 14 : 15
  } else if (site.tier >= 5) {
    radiusKm = 2.5
    maxZoom = 13.5
  } else if (site.tier === 4) {
    radiusKm = 1.5
    maxZoom = 14
  } else if (site.tier === 3) {
    radiusKm = 1.0
    maxZoom = 14.5
  } else {
    radiusKm = 0.65
    maxZoom = 15
  }
  return {
    bounds: boundsAroundPoint({ lat: site.lat, lon: site.lon }, radiusKm),
    maxZoom,
    source: 'archaeology-fallback',
  }
}

export function garageListIsFiltered(filters: {
  garageQ?: string
  garageCountry?: string
  garageKind?: string
}): boolean {
  return Boolean(
    filters.garageQ?.trim() ||
      filters.garageCountry ||
      (filters.garageKind && filters.garageKind !== 'all'),
  )
}

export function shouldReframeFilteredGaragesOnResize(options: {
  activeDataset: string
  selectedGarageId?: string
  garageListFiltered: boolean
}): boolean {
  return options.activeDataset === 'garages' && !options.selectedGarageId && options.garageListFiltered
}

export function shouldFrameMappedGaragesOnListChange(options: {
  garageListChanged: boolean
  viewChanged: boolean
  regionFitRequested: boolean
  garageListFiltered: boolean
  hasRegionBounds: boolean
}): boolean {
  if (!options.garageListChanged || options.viewChanged || options.regionFitRequested) return false
  return options.garageListFiltered || !options.hasRegionBounds
}

export function computeGarageFraming(
  garage: Pick<Garage, 'lat' | 'lon' | 'coordinatePrecision'>,
): CameraTarget | null {
  if (garage.lat == null || garage.lon == null) return null
  if (!Number.isFinite(garage.lat) || !Number.isFinite(garage.lon)) return null
  const cityOnly = garage.coordinatePrecision === 'city-only'
  return {
    bounds: boundsAroundPoint({ lat: garage.lat, lon: garage.lon }, cityOnly ? 4 : 0.8),
    maxZoom: cityOnly ? 12 : 14.5,
    source: 'garage-fallback',
  }
}

export type MappedGarageFramingPoint = Pick<Garage, 'lat' | 'lon' | 'coordinatePrecision'> & {
  mapped?: boolean
}

export type MappedGaragesFraming = {
  bounds: LngLatBoundsBox
  maxZoom?: number
  source: FramingSource
}

/**
 * Frame the remaining mapped garages. One pin, or several pins that share a
 * zero-area or near-zero-area extent, use the same locator box as a selected
 * garage. A city-only pin in that cluster keeps the city-only locator.
 * A spread of pins keeps the raw min/max fit.
 */
export function computeMappedGaragesFraming(
  garages: readonly MappedGarageFramingPoint[],
): MappedGaragesFraming | null {
  const mapped = garages.filter(
    (garage) =>
      garage.mapped !== false &&
      garage.lat != null &&
      garage.lon != null &&
      Number.isFinite(garage.lat) &&
      Number.isFinite(garage.lon),
  )
  if (!mapped.length) return null

  const points = mapped.map((garage) => ({
    lat: garage.lat as number,
    lon: garage.lon as number,
  }))
  const bounds = boundsFromPoints(points)
  if (!bounds) return null

  if (mapped.length === 1 || !isNonDegenerateBounds(bounds)) {
    const cityOnly = mapped.some((garage) => garage.coordinatePrecision === 'city-only')
    return computeGarageFraming({
      lat: mapped[0].lat,
      lon: mapped[0].lon,
      coordinatePrecision: cityOnly ? 'city-only' : mapped[0].coordinatePrecision,
    })
  }

  return {
    bounds,
    source: 'garage-fallback',
  }
}

export function computeTrackFraming(track: Pick<Track, 'lat' | 'lon' | 'mapped'>): CameraTarget | null {
  if (!track.mapped || !Number.isFinite(track.lat) || !Number.isFinite(track.lon)) return null
  return {
    bounds: boundsAroundPoint({ lat: track.lat as number, lon: track.lon as number }, 2.2),
    maxZoom: 13.5,
    source: 'track-fallback',
  }
}

/** Readable collection overview. A single listed point must not fitBounds to zoom 18. */
export const LISTED_SITES_MAX_ZOOM = 13
const LISTED_SITES_SINGLE_RADIUS_KM = 6.5

export type ListedSitesFraming = {
  bounds: LngLatBoundsBox
  maxZoom: number
}

/**
 * Frame the sites listed by a curated collection. One site, or several sites
 * that share a zero-area extent, opens on a landscape-scale box so the river
 * and nearby land stay visible. A spread of sites keeps the min/max fit, still
 * capped so a tight cluster cannot zoom to street level.
 */
export function computeListedSitesFraming(
  points: readonly Point[],
): ListedSitesFraming | null {
  const mapped = points.filter(
    (point) => Number.isFinite(point.lat) && Number.isFinite(point.lon),
  )
  if (!mapped.length) return null

  if (mapped.length === 1) {
    return {
      bounds: boundsAroundPoint(mapped[0], LISTED_SITES_SINGLE_RADIUS_KM),
      maxZoom: LISTED_SITES_MAX_ZOOM,
    }
  }

  const bounds = boundsFromPoints(mapped)
  if (!bounds) return null
  if (!isNonDegenerateBounds(bounds)) {
    return {
      bounds: boundsAroundPoint(mapped[0], LISTED_SITES_SINGLE_RADIUS_KM),
      maxZoom: LISTED_SITES_MAX_ZOOM,
    }
  }

  return { bounds, maxZoom: LISTED_SITES_MAX_ZOOM }
}

/**
 * Computes MapLibre fitBounds padding that accounts for map controls,
 * legends, mobile bottom sheets, side-panel overlays, and compact landscape viewports.
 * Always clamps total horizontal/vertical padding below 65% of container dimensions.
 */
export function computeMapPadding(context: PaddingContext): MapPadding {
  const { width, height, isMobile, hasPanel, isFullscreen = false, panelInset } = context

  let top = 72
  let right = 74
  let bottom = 88
  let left = 28

  if (isFullscreen) {
    top = 68
    right = 72
    bottom = 84
    left = 28
  } else if (height < 360) {
    // Compact mobile landscape or mobile map strip above an open bottom sheet
    top = Math.min(54, Math.floor(height * 0.24))
    right = 56
    bottom = Math.min(44, Math.floor(height * 0.22))
    left = 20
  } else if (isMobile) {
    top = hasPanel ? 54 : 74
    right = 64
    // Full mobile map displays floating legend + "Show list" bar at the bottom
    bottom = hasPanel ? 48 : 168
    left = 20
  } else {
    top = 74
    right = 76
    bottom = 96
    left = 32
  }

  if (panelInset) {
    top += panelInset.top ?? 0
    right += panelInset.right ?? 0
    bottom += panelInset.bottom ?? 0
    left += panelInset.left ?? 0
  }

  // Safety clamp so MapLibre never receives impossible padding
  const maxHorizontal = Math.max(0, Math.floor(width * 0.65))
  const totalHorizontal = left + right
  if (totalHorizontal > maxHorizontal && totalHorizontal > 0) {
    const scale = maxHorizontal / totalHorizontal
    left = Math.floor(left * scale)
    right = Math.floor(right * scale)
  }

  const maxVertical = Math.max(0, Math.floor(height * 0.65))
  const totalVertical = top + bottom
  if (totalVertical > maxVertical && totalVertical > 0) {
    const scale = maxVertical / totalVertical
    top = Math.floor(top * scale)
    bottom = Math.floor(bottom * scale)
  }

  return { top, right, bottom, left }
}

/**
 * Estimates the resulting Web Mercator zoom level (512px tile scale, matching MapLibre GL)
 * when fitting `bounds` inside a viewport of `width x height` with `padding`.
 */
export function estimateZoomForBounds(
  bounds: LngLatBoundsBox,
  viewport: { width: number; height: number },
  padding: MapPadding,
  maxZoom = 18,
): number {
  const usableWidth = Math.max(1, viewport.width - padding.left - padding.right)
  const usableHeight = Math.max(1, viewport.height - padding.top - padding.bottom)

  const lonFraction = Math.abs(bounds.east - bounds.west) / 360
  const projectLat = (lat: number) => {
    const sin = Math.sin(Math.max(-85, Math.min(85, lat)) * RAD)
    const y = 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)
    return Math.max(0, Math.min(1, y))
  }
  const latFraction = Math.abs(projectLat(bounds.south) - projectLat(bounds.north))

  const zoomX = lonFraction > 0 ? Math.log2(usableWidth / (512 * lonFraction)) : maxZoom
  const zoomY = latFraction > 0 ? Math.log2(usableHeight / (512 * latFraction)) : maxZoom
  return Math.min(maxZoom, zoomX, zoomY)
}
