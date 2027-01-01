import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import { anchorComponent, circle, type Area } from '../data/area.ts'
import { filterVisibleArchaeologyForZoom } from '../data/archaeologyFilters.ts'
import type { ArchaeologySite } from '../data/archaeologyTypes.ts'
import type { Garage } from '../data/garageTypes.ts'
import { localFeaturesToGeoJSON, type LocalFeature } from '../data/localFeatures.ts'
import type { FeatureCollection, Park } from '../data/loadParks'
import type { GravelFeatureCollection, GravelRoute } from '../data/gravelTypes'
import type { Road, RoadFeatureCollection } from '../data/roadTypes'
import { siteFamilyMarked } from '../data/placeKeys.ts'
import type { Track } from '../data/trackTypes'
import type { Site } from '../data/types'
import type { VerifiedPropertyGeometry } from './framing'
import {
  ARCHAEOLOGY_COLOR,
  CATEGORY_COLOR,
  CLUSTER_COLOR,
  DANGER_COLOR,
  GARAGE_COLOR,
  PARK_COLOR,
  ROAD_COLOR,
  GRAVEL_COLOR,
  TRACK_COLOR,
  SELECTED_ACCENT_COLOR,
  classifySiteSymbol,
  symbolIconId,
} from './symbols.ts'
import { PARK_ICON_BASE, PARK_ICON_SELECTED } from './symbolIcons.ts'

export const EMPTY_COLLECTION: FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
}

export type GuidePin = {
  id: string
  name: string
  lat: number
  lon: number
}

export function guidePinCollection(pins: readonly GuidePin[] = []): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: pins
      .filter((pin) => Number.isFinite(pin.lat) && Number.isFinite(pin.lon))
      .map((pin) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [pin.lon, pin.lat] },
        properties: { id: pin.id, name: pin.name },
      })),
  }
}

export const SITE_HIT_LAYERS = ['site-points', 'component-points', 'site-clusters'] as const
export const PARK_POINT_HIT_LAYERS = ['park-points', 'park-clusters'] as const
export const PARK_AREA_HIT_LAYERS = [
  'park-fill',
  'park-outline',
  'park-osm-fill',
  'park-osm-outline',
] as const
export const ARCHAEOLOGY_HIT_LAYERS = ['archaeology-points', 'archaeology-clusters'] as const
export const ROAD_HIT_LAYERS = ['road-points', 'road-lines-hit', 'road-lines', 'road-lines-selected'] as const
export const GARAGE_HIT_LAYERS = ['garage-points'] as const
export const GRAVEL_HIT_LAYERS = ['gravel-points', 'gravel-lines-hit', 'gravel-lines', 'gravel-lines-selected'] as const
export const TRACK_HIT_LAYERS = ['track-points'] as const

export const INTERACTIVE_LAYERS = [
  ...SITE_HIT_LAYERS,
  ...PARK_POINT_HIT_LAYERS,
  ...PARK_AREA_HIT_LAYERS,
  ...ARCHAEOLOGY_HIT_LAYERS,
  ...ROAD_HIT_LAYERS,
  ...GARAGE_HIT_LAYERS,
  ...GRAVEL_HIT_LAYERS,
  ...TRACK_HIT_LAYERS,
] as const

/**
 * Entrance and local-access markers appear once a covered site is framed.
 * Versailles opens near zoom 13.2 on desktop and 12.0 on a phone, so 11.8
 * keeps those listed markers on the map. The Europe overview stays near zoom 3.
 */
export const LOCAL_FEATURE_POINT_MINZOOM = 11.8

function roadFeatureId(feature: { properties: Record<string, unknown> | null }): string {
  return String(feature.properties?.id ?? feature.properties?.roadId ?? '')
}

function asFeatureCollection(
  collection: RoadFeatureCollection | GravelFeatureCollection | FeatureCollection | null | undefined,
): FeatureCollection {
  if (!collection || !Array.isArray(collection.features)) return EMPTY_COLLECTION
  return collection as FeatureCollection
}

export function filterRoadCollection(
  collection: RoadFeatureCollection | FeatureCollection,
  ids: Set<string>,
): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: asFeatureCollection(collection).features.filter((feature) => ids.has(roadFeatureId(feature))),
  }
}

export function roadLineCollection(
  roads: readonly Road[],
  lines: RoadFeatureCollection | FeatureCollection,
  selectedId: string,
): FeatureCollection {
  const source = asFeatureCollection(lines)
  const byId = new Map(roads.map((road) => [road.id, road]))
  const features: FeatureCollection['features'] = []
  const seen = new Set<string>()

  for (const feature of source.features) {
    const id = roadFeatureId(feature)
    const road = byId.get(id)
    if (!id || !road?.mapped) continue
    if (feature.geometry.type !== 'LineString' && feature.geometry.type !== 'MultiLineString') continue
    seen.add(id)
    features.push({
      type: 'Feature',
      properties: {
        ...(feature.properties ?? {}),
        id,
        name: road.name,
        selected: id === selectedId ? 1 : 0,
      },
      geometry: feature.geometry,
    })
  }

  for (const road of roads) {
    if (!road.mapped || seen.has(road.id)) continue
    const coordinates = (road.routePoints ?? [])
      .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon))
      .map((point) => [point.lon, point.lat])
    if (
      coordinates.length < 2 &&
      road.start &&
      road.end &&
      Number.isFinite(road.start.lat) &&
      Number.isFinite(road.start.lon) &&
      Number.isFinite(road.end.lat) &&
      Number.isFinite(road.end.lon)
    ) {
      coordinates.push([road.start.lon as number, road.start.lat as number], [road.end.lon as number, road.end.lat as number])
    }
    if (coordinates.length < 2) continue
    features.push({
      type: 'Feature',
      properties: { id: road.id, name: road.name, selected: road.id === selectedId ? 1 : 0 },
      geometry: { type: 'LineString', coordinates },
    })
  }

  return { type: 'FeatureCollection', features }
}

export function roadPointCollection(
  roads: readonly Road[],
  points: RoadFeatureCollection | FeatureCollection,
  selectedId: string,
): FeatureCollection {
  const source = asFeatureCollection(points)
  const byId = new Map(roads.map((road) => [road.id, road]))
  const features: FeatureCollection['features'] = []
  const seen = new Set<string>()

  for (const feature of source.features) {
    const id = roadFeatureId(feature)
    const road = byId.get(id)
    if (!id || !road || feature.geometry.type !== 'Point') continue
    seen.add(id)
    features.push({
      type: 'Feature',
      properties: {
        ...(feature.properties ?? {}),
        id,
        name: road.name,
        selected: id === selectedId ? 1 : 0,
      },
      geometry: feature.geometry,
    })
  }

  for (const road of roads) {
    if (seen.has(road.id)) continue
    let added = false
    const pushPoint = (
      point: { lat: number | null; lon: number | null; name?: string | null } | null | undefined,
      kind: string,
    ) => {
      if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return
      added = true
      features.push({
        type: 'Feature',
        properties: {
          id: road.id,
          name: road.name,
          kind,
          selected: road.id === selectedId ? 1 : 0,
        },
        geometry: { type: 'Point', coordinates: [point.lon as number, point.lat as number] },
      })
    }
    pushPoint(road.start, 'start')
    pushPoint(road.end, 'end')
    for (const via of road.via ?? []) pushPoint(via, 'via')
    if (!added) pushPoint(road.representative, 'representative')
  }

  return { type: 'FeatureCollection', features }
}

function gravelFeatureId(feature: { properties: Record<string, unknown> | null }): string {
  return String(feature.properties?.id ?? '')
}

export function filterGravelCollection(
  collection: GravelFeatureCollection | FeatureCollection,
  ids: Set<string>,
): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: asFeatureCollection(collection).features.filter((feature) =>
      ids.has(gravelFeatureId(feature)),
    ),
  }
}

export function gravelLineCollection(
  routes: readonly GravelRoute[],
  lines: GravelFeatureCollection | FeatureCollection,
  selectedId: string,
): FeatureCollection {
  const source = asFeatureCollection(lines)
  const byId = new Map(routes.map((route) => [route.id, route]))
  const features: FeatureCollection['features'] = []
  for (const feature of source.features) {
    const id = gravelFeatureId(feature)
    const route = byId.get(id)
    if (!id || !route?.lineDrawn || route.membersOnly) continue
    if (feature.geometry.type !== 'LineString' && feature.geometry.type !== 'MultiLineString') continue
    features.push({
      type: 'Feature',
      properties: {
        ...(feature.properties ?? {}),
        id,
        name: route.name,
        selected: id === selectedId ? 1 : 0,
      },
      geometry: feature.geometry,
    })
  }
  return { type: 'FeatureCollection', features }
}

export function gravelPointCollection(
  routes: readonly GravelRoute[],
  points: GravelFeatureCollection | FeatureCollection,
  selectedId: string,
): FeatureCollection {
  const source = asFeatureCollection(points)
  const byId = new Map(routes.map((route) => [route.id, route]))
  const features: FeatureCollection['features'] = []
  const seen = new Set<string>()
  for (const feature of source.features) {
    const id = gravelFeatureId(feature)
    const route = byId.get(id)
    if (!id || !route || route.membersOnly || feature.geometry.type !== 'Point') continue
    seen.add(id)
    features.push({
      type: 'Feature',
      properties: {
        ...(feature.properties ?? {}),
        id,
        name: route.name,
        selected: id === selectedId ? 1 : 0,
      },
      geometry: feature.geometry,
    })
  }
  for (const route of routes) {
    if (seen.has(route.id) || route.membersOnly || !route.start) continue
    features.push({
      type: 'Feature',
      properties: {
        id: route.id,
        name: route.name,
        kind: 'start',
        selected: route.id === selectedId ? 1 : 0,
      },
      geometry: { type: 'Point', coordinates: [route.start.lon, route.start.lat] },
    })
  }
  return { type: 'FeatureCollection', features }
}

export function siteCollection(
  sites: Site[],
  selectedId: string,
  savedKeys: ReadonlySet<string> = new Set(),
  visitedKeys: ReadonlySet<string> = new Set(),
): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: sites.flatMap((site) => {
      const pin = anchorComponent(site.components) ?? site.representative
      if (!pin) return []
      const selected = site.id === selectedId
      const symbolKind = classifySiteSymbol(site)
      return [
        {
          type: 'Feature' as const,
          geometry: {
            type: 'Point' as const,
            coordinates: [pin.lon, pin.lat],
          },
          properties: {
            id: site.id,
            name: site.name,
            category: site.category,
            symbolKind,
            iconId: symbolIconId(symbolKind, site.category, site.danger, selected),
            danger: site.danger ? 1 : 0,
            selected: selected ? 1 : 0,
            saved: siteFamilyMarked(savedKeys, site.id) ? 1 : 0,
            visited: siteFamilyMarked(visitedKeys, site.id) ? 1 : 0,
          },
        },
      ]
    }),
  }
}

export function componentCollection(
  sites: Site[],
  selectedId: string,
  selectedComponentIndex: number | null,
  zoom: number,
): FeatureCollection {
  if (zoom < 6.5) return EMPTY_COLLECTION
  const features = sites.flatMap((site) => {
    const symbolKind = classifySiteSymbol(site)
    return site.components.map((point, index) => {
      const isSelectedSite = site.id === selectedId
      const isSelectedComponent =
        isSelectedSite &&
        (selectedComponentIndex == null || selectedComponentIndex === index)
      return {
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [point.lon, point.lat] },
        properties: {
          id: site.id,
          name: site.name,
          componentIndex: index,
          componentName: point.name ?? '',
          category: site.category,
          symbolKind,
          iconId: symbolIconId(symbolKind, site.category, site.danger, isSelectedComponent),
          danger: site.danger ? 1 : 0,
          selected: isSelectedComponent ? 1 : 0,
        },
      }
    })
  })
  return { type: 'FeatureCollection', features }
}

export function archaeologyCollection(
  sites: readonly ArchaeologySite[],
  selectedId: string,
  zoom: number,
  showSites: boolean,
  savedKeys: ReadonlySet<string> = new Set(),
  visitedKeys: ReadonlySet<string> = new Set(),
): FeatureCollection {
  const visible = filterVisibleArchaeologyForZoom(sites, zoom, showSites)
  return {
    type: 'FeatureCollection',
    features: visible.map((site) => ({
      type: 'Feature' as const,
      geometry: {
        type: 'Point' as const,
        coordinates: [site.lon, site.lat],
      },
      properties: {
        id: site.id,
        name: site.name,
        country: site.country,
        tier: site.tier,
        selected: site.id === selectedId ? 1 : 0,
        saved: savedKeys.has(`arch:${site.id}`) ? 1 : 0,
        visited: visitedKeys.has(`arch:${site.id}`) ? 1 : 0,
      },
    })),
  }
}

export function garageCollection(
  garages: readonly Garage[],
  selectedId: string,
  savedKeys: ReadonlySet<string> = new Set(),
  visitedKeys: ReadonlySet<string> = new Set(),
): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: garages
      .filter((garage) => garage.mapped && garage.lat != null && garage.lon != null)
      .map((garage) => ({
        type: 'Feature' as const,
        geometry: {
          type: 'Point' as const,
          coordinates: [garage.lon as number, garage.lat as number],
        },
        properties: {
          id: garage.id,
          name: garage.name,
          kind: garage.kind,
          selected: garage.id === selectedId ? 1 : 0,
          saved: savedKeys.has(`garage:${garage.id}`) ? 1 : 0,
          visited: visitedKeys.has(`garage:${garage.id}`) ? 1 : 0,
        },
      })),
  }
}

export function trackCollection(
  tracks: readonly Track[],
  selectedId: string,
  savedKeys: ReadonlySet<string> = new Set(),
  visitedKeys: ReadonlySet<string> = new Set(),
): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: tracks.flatMap((track) => {
      if (!track.mapped || !Number.isFinite(track.lat) || !Number.isFinite(track.lon)) return []
      return [{
        type: 'Feature' as const,
        geometry: {
          type: 'Point' as const,
          coordinates: [track.lon as number, track.lat as number],
        },
        properties: {
          id: track.id,
          name: track.name,
          country: track.country,
          selected: track.id === selectedId ? 1 : 0,
          saved: savedKeys.has(`track:${track.id}`) ? 1 : 0,
          visited: visitedKeys.has(`track:${track.id}`) ? 1 : 0,
        },
      }]
    }),
  }
}

export function selectedLabelCollection(
  sites: Site[],
  selectedId: string,
  selectedComponentIndex: number | null,
  parks: Park[],
  selectedParkId: string,
  archaeology: readonly ArchaeologySite[] = [],
  selectedArchaeologyId = '',
  roads: readonly Road[] = [],
  selectedRoadId = '',
  garages: readonly Garage[] = [],
  selectedGarageId = '',
  gravel: readonly GravelRoute[] = [],
  selectedGravelId = '',
  tracks: readonly Track[] = [],
  selectedTrackId = '',
): FeatureCollection {
  const features: FeatureCollection['features'] = []

  if (selectedId) {
    const site = sites.find((item) => item.id === selectedId)
    if (site) {
      const focused =
        selectedComponentIndex != null &&
        selectedComponentIndex >= 0 &&
        selectedComponentIndex < site.components.length
          ? site.components[selectedComponentIndex]
          : null

      if (focused) {
        const label =
          focused.name && focused.name !== site.name
            ? `${site.name}\n${focused.name}`
            : site.name
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [focused.lon, focused.lat] },
          properties: { label, kind: 'site', id: site.id },
        })
      } else if (site.components.length > 1) {
        const points = site.components.filter((point) => point.inRegion)
        const target = points.length ? points : site.components
        const anchor = anchorComponent(target)
        const labeled =
          target.length <= 8 ? target : anchor ? [anchor] : [target[0]]
        for (const point of labeled) {
          const label = point.name && point.name !== site.name ? point.name : site.name
          features.push({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [point.lon, point.lat] },
            properties: { label, kind: 'site', id: site.id },
          })
        }
      } else {
        const pin = anchorComponent(site.components) ?? site.representative
        if (pin) {
          features.push({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [pin.lon, pin.lat] },
            properties: { label: site.name, kind: 'site', id: site.id },
          })
        }
      }
    }
  }

  if (selectedParkId) {
    const park = parks.find((item) => item.id === selectedParkId)
    if (park?.representative) {
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [park.representative.lon, park.representative.lat],
        },
        properties: { label: park.nameEnglish || park.name, kind: 'park', id: park.id },
      })
    }
  }

  if (selectedArchaeologyId) {
    const archSite = archaeology.find((item) => item.id === selectedArchaeologyId)
    if (archSite && Number.isFinite(archSite.lat) && Number.isFinite(archSite.lon)) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [archSite.lon, archSite.lat] },
        properties: { label: archSite.name, kind: 'archaeology', id: archSite.id },
      })
    }
  }

  if (selectedGarageId) {
    const garage = garages.find((item) => item.id === selectedGarageId)
    if (garage?.mapped && garage.lat != null && garage.lon != null) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [garage.lon, garage.lat] },
        properties: { label: garage.name, kind: 'garage', id: garage.id },
      })
    }
  }

  if (selectedRoadId) {
    const road = roads.find((item) => item.id === selectedRoadId)
    const point = [
      road?.representative,
      road?.start,
      road?.end,
      ...(road?.via ?? []),
      ...(road?.routePoints ?? []),
    ].find((item) => item && Number.isFinite(item.lat) && Number.isFinite(item.lon))
    if (road && point && Number.isFinite(point.lat) && Number.isFinite(point.lon)) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [point.lon as number, point.lat as number] },
        properties: { label: road.name, kind: 'road', id: road.id },
      })
    }
  }

  if (selectedGravelId) {
    const route = gravel.find((item) => item.id === selectedGravelId)
    const point = route?.representative ?? route?.start ?? route?.end ?? null
    if (route && point) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [point.lon, point.lat] },
        properties: { label: route.name, kind: 'gravel', id: route.id },
      })
    }
  }

  if (selectedTrackId) {
    const track = tracks.find((item) => item.id === selectedTrackId)
    if (track?.mapped && track.lat != null && track.lon != null && Number.isFinite(track.lat) && Number.isFinite(track.lon)) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [track.lon, track.lat] },
        properties: { label: track.name, kind: 'track', id: track.id },
      })
    }
  }

  return { type: 'FeatureCollection', features }
}

export function areaCollection(area: Area | null): FeatureCollection {
  if (!area) return EMPTY_COLLECTION
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { kind: 'ring' },
        geometry: { type: 'Polygon', coordinates: [circle(area)] },
      },
      {
        type: 'Feature',
        properties: { kind: 'origin' },
        geometry: { type: 'Point', coordinates: [area.lon, area.lat] },
      },
    ],
  }
}

/**
 * Strictly excludes `locator-point` and non-polygon geometries so a marker is never
 * rendered or misrepresented as an official heritage boundary.
 */
export function verifiedBoundariesCollection(
  geometries: VerifiedPropertyGeometry[],
  selectedSiteId: string,
): FeatureCollection {
  if (!geometries.length) return EMPTY_COLLECTION
  const features: FeatureCollection['features'] = []
  for (const item of geometries) {
    if (!item.geometry || item.precision === 'locator-point') continue
    if (item.geometry.type !== 'Polygon' && item.geometry.type !== 'MultiPolygon') continue
    features.push({
      type: 'Feature',
      properties: {
        siteId: item.siteId,
        precision: item.precision,
        source: item.source ?? '',
        selected: item.siteId === selectedSiteId ? 1 : 0,
      },
      geometry: item.geometry,
    })
  }
  return { type: 'FeatureCollection', features }
}

function addSourceIfMissing(
  map: MapLibreMap,
  id: string,
  spec: Parameters<MapLibreMap['addSource']>[1],
) {
  if (!map.getSource(id)) map.addSource(id, spec)
}

function addLayerIfMissing(map: MapLibreMap, spec: Parameters<MapLibreMap['addLayer']>[0]) {
  if (!map.getLayer(spec.id)) map.addLayer(spec)
}

/**
 * Mounts all heritage, park, area, verified-boundary, local-feature, label, and measurement overlays.
 * Idempotent so every base style switch (`Atlas`, `Satellite`, `Terrain`, `Historical`) preserves
 * all overlays and camera state cleanly.
 */
export function mountOverlays(map: MapLibreMap): void {
  addSourceIfMissing(map, 'search-area', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'verified-boundaries', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'local-features', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'guide-pins', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'parks', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'park-osm-outlines', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'park-trails', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'park-points', {
    type: 'geojson',
    data: EMPTY_COLLECTION,
    cluster: true,
    clusterRadius: 46,
    clusterMaxZoom: 5,
  })
  addSourceIfMissing(map, 'archaeology', {
    type: 'geojson',
    data: EMPTY_COLLECTION,
    cluster: true,
    clusterRadius: 42,
    clusterMaxZoom: 8.5,
  })
  addSourceIfMissing(map, 'roads', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'road-points', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'garage-points', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'gravel', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'gravel-points', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'tracks', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'sites', {
    type: 'geojson',
    data: EMPTY_COLLECTION,
    cluster: true,
    clusterRadius: 38,
    clusterMaxZoom: 7.5,
    clusterProperties: {
      culturalCount: ['+', ['case', ['==', ['get', 'category'], 'Cultural'], 1, 0]],
      naturalCount: ['+', ['case', ['==', ['get', 'category'], 'Natural'], 1, 0]],
      mixedCount: ['+', ['case', ['==', ['get', 'category'], 'Mixed'], 1, 0]],
      dangerCount: ['+', ['get', 'danger']],
    },
  })
  addSourceIfMissing(map, 'components', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'selected-labels', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'active-route', { type: 'geojson', data: EMPTY_COLLECTION })
  addSourceIfMissing(map, 'measurement', { type: 'geojson', data: EMPTY_COLLECTION })

  // 1. Search area overlay
  addLayerIfMissing(map, {
    id: 'search-tint',
    type: 'fill',
    source: 'search-area',
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': '#287795', 'fill-opacity': 0.09 },
  })
  addLayerIfMissing(map, {
    id: 'search-ring',
    type: 'line',
    source: 'search-area',
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'line-color': CLUSTER_COLOR, 'line-width': 2, 'line-dasharray': [4, 2] },
  })
  addLayerIfMissing(map, {
    id: 'search-origin',
    type: 'circle',
    source: 'search-area',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-color': '#f4ce85',
      'circle-radius': 8,
      'circle-stroke-color': CLUSTER_COLOR,
      'circle-stroke-width': 2.2,
    },
  })

  // 2. Verified UNESCO boundaries — strictly separated by precision type
  addLayerIfMissing(map, {
    id: 'verified-boundary-buffer-fill',
    type: 'fill',
    source: 'verified-boundaries',
    filter: ['==', ['get', 'precision'], 'buffer-zone'],
    paint: {
      'fill-color': '#7661aa',
      'fill-opacity': ['case', ['==', ['get', 'selected'], 1], 0.1, 0.05],
    },
  })
  addLayerIfMissing(map, {
    id: 'verified-boundary-buffer',
    type: 'line',
    source: 'verified-boundaries',
    filter: ['==', ['get', 'precision'], 'buffer-zone'],
    paint: {
      'line-color': '#7661aa',
      'line-width': ['case', ['==', ['get', 'selected'], 1], 2.0, 1.4],
      'line-dasharray': [4, 2.5],
      'line-opacity': 0.85,
    },
  })
  addLayerIfMissing(map, {
    id: 'verified-boundary-approx-fill',
    type: 'fill',
    source: 'verified-boundaries',
    filter: ['==', ['get', 'precision'], 'approximate-outline'],
    paint: {
      'fill-color': '#c78c2e',
      'fill-opacity': ['case', ['==', ['get', 'selected'], 1], 0.15, 0.08],
    },
  })
  addLayerIfMissing(map, {
    id: 'verified-boundary-approx-outline',
    type: 'line',
    source: 'verified-boundaries',
    filter: ['==', ['get', 'precision'], 'approximate-outline'],
    paint: {
      'line-color': '#9b6b1e',
      'line-width': ['case', ['==', ['get', 'selected'], 1], 2.2, 1.3],
      'line-dasharray': [2.6, 1.8],
      'line-opacity': 0.9,
    },
  })
  addLayerIfMissing(map, {
    id: 'verified-boundary-fill',
    type: 'fill',
    source: 'verified-boundaries',
    filter: ['==', ['get', 'precision'], 'property-boundary'],
    paint: {
      'fill-color': '#c46632',
      'fill-opacity': ['case', ['==', ['get', 'selected'], 1], 0.24, 0.12],
    },
  })
  addLayerIfMissing(map, {
    id: 'verified-boundary-outline',
    type: 'line',
    source: 'verified-boundaries',
    filter: ['==', ['get', 'precision'], 'property-boundary'],
    paint: {
      'line-color': '#9b4a20',
      'line-width': ['case', ['==', ['get', 'selected'], 1], 2.6, 1.5],
    },
  })

  // 3. National parks (private Protected Planet when authorised, or public OSM ODbL 1.0)
  addLayerIfMissing(map, {
    id: 'park-fill',
    type: 'fill',
    source: 'parks',
    paint: { 'fill-color': PARK_COLOR, 'fill-opacity': 0.28 },
  })
  addLayerIfMissing(map, {
    id: 'park-outline',
    type: 'line',
    source: 'parks',
    paint: {
      'line-color': PARK_COLOR,
      'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.2, 10, 2.2],
    },
  })
  addLayerIfMissing(map, {
    id: 'park-osm-fill',
    type: 'fill',
    source: 'park-osm-outlines',
    paint: { 'fill-color': PARK_COLOR, 'fill-opacity': 0.18 },
  })
  addLayerIfMissing(map, {
    id: 'park-osm-outline',
    type: 'line',
    source: 'park-osm-outlines',
    paint: {
      'line-color': PARK_COLOR,
      'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.2, 10, 2.2],
      'line-dasharray': [2, 1],
    },
  })
  addLayerIfMissing(map, {
    id: 'park-trails',
    type: 'line',
    source: 'park-trails',
    paint: {
      'line-color': '#3f4a32',
      'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.2, 12, 2.4],
    },
  })
  addLayerIfMissing(map, {
    id: 'park-clusters',
    type: 'circle',
    source: 'park-points',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': PARK_COLOR,
      'circle-radius': ['step', ['get', 'point_count'], 15, 25, 19, 80, 24],
      'circle-stroke-width': 2,
      'circle-stroke-color': '#f7fbfb',
    },
  })
  addLayerIfMissing(map, {
    id: 'park-cluster-count',
    type: 'symbol',
    source: 'park-points',
    filter: ['has', 'point_count'],
    layout: {
      'text-field': '{point_count_abbreviated}',
      'text-font': ['Noto Sans Bold'],
      'text-size': 12,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': '#f7fbfb' },
  })
  addLayerIfMissing(map, {
    id: 'park-personal-halo',
    type: 'circle',
    source: 'park-points',
    filter: ['all', ['!', ['has', 'point_count']], ['any', ['==', ['get', 'saved'], 1], ['==', ['get', 'visited'], 1]]],
    paint: {
      'circle-radius': 12,
      'circle-color': 'transparent',
      'circle-stroke-width': 2.5,
      'circle-stroke-color': ['case', ['==', ['get', 'visited'], 1], '#1e5879', '#c46632'],
    },
  })
  addLayerIfMissing(map, {
    id: 'park-points',
    type: 'symbol',
    source: 'park-points',
    filter: ['!', ['has', 'point_count']],
    layout: {
      'icon-image': PARK_ICON_BASE,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 3, 0.7, 8, 0.9, 13, 1.05],
      'icon-allow-overlap': true,
    },
  })

  // 3a. Driving roads: thin unselected lines, thicker selected line, start/end/via points
  addLayerIfMissing(map, {
    id: 'road-lines-hit',
    type: 'line',
    source: 'roads',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ROAD_COLOR,
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 10, 10, 16],
      'line-opacity': 0,
    },
  })
  addLayerIfMissing(map, {
    id: 'road-lines',
    type: 'line',
    source: 'roads',
    filter: ['!=', ['get', 'selected'], 1],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ROAD_COLOR,
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1.4, 10, 2.4],
      'line-opacity': 0.82,
    },
  })
  addLayerIfMissing(map, {
    id: 'road-lines-selected',
    type: 'line',
    source: 'roads',
    filter: ['==', ['get', 'selected'], 1],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ROAD_COLOR,
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 3.4, 10, 5.2],
      'line-opacity': 0.96,
    },
  })
  addLayerIfMissing(map, {
    id: 'road-points',
    type: 'circle',
    source: 'road-points',
    paint: {
      'circle-color': ROAD_COLOR,
      'circle-radius': ['case', ['==', ['get', 'selected'], 1], 6.5, 4.2],
      'circle-stroke-color': ['case', ['==', ['get', 'selected'], 1], SELECTED_ACCENT_COLOR, '#fffefa'],
      'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 2.4, 1.6],
    },
  })

  addLayerIfMissing(map, {
    id: 'gravel-lines-hit',
    type: 'line',
    source: 'gravel',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': GRAVEL_COLOR,
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 10, 10, 16],
      'line-opacity': 0,
    },
  })
  addLayerIfMissing(map, {
    id: 'gravel-lines',
    type: 'line',
    source: 'gravel',
    filter: ['!=', ['get', 'selected'], 1],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': GRAVEL_COLOR,
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1.4, 10, 2.4],
      'line-opacity': 0.82,
    },
  })
  addLayerIfMissing(map, {
    id: 'gravel-lines-selected',
    type: 'line',
    source: 'gravel',
    filter: ['==', ['get', 'selected'], 1],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': GRAVEL_COLOR,
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 3.4, 10, 5.2],
      'line-opacity': 0.96,
    },
  })
  addLayerIfMissing(map, {
    id: 'gravel-points',
    type: 'circle',
    source: 'gravel-points',
    paint: {
      'circle-color': GRAVEL_COLOR,
      'circle-radius': ['case', ['==', ['get', 'selected'], 1], 6.5, 4.2],
      'circle-stroke-color': ['case', ['==', ['get', 'selected'], 1], SELECTED_ACCENT_COLOR, '#fffefa'],
      'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 2.4, 1.6],
    },
  })

  // 3b. Archaeological sites (tiered clustered overlay)
  addLayerIfMissing(map, {
    id: 'archaeology-clusters',
    type: 'circle',
    source: 'archaeology',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': ARCHAEOLOGY_COLOR,
      'circle-radius': ['step', ['get', 'point_count'], 14, 20, 18, 80, 23],
      'circle-stroke-width': 2,
      'circle-stroke-color': '#fffefa',
    },
  })
  addLayerIfMissing(map, {
    id: 'archaeology-cluster-count',
    type: 'symbol',
    source: 'archaeology',
    filter: ['has', 'point_count'],
    layout: {
      'text-field': '{point_count_abbreviated}',
      'text-font': ['Noto Sans Bold'],
      'text-size': 12,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': '#fffefa' },
  })
  addLayerIfMissing(map, {
    id: 'archaeology-personal-halo',
    type: 'circle',
    source: 'archaeology',
    filter: ['all', ['!', ['has', 'point_count']], ['any', ['==', ['get', 'saved'], 1], ['==', ['get', 'visited'], 1]]],
    paint: {
      'circle-radius': 11,
      'circle-color': 'transparent',
      'circle-stroke-width': 2.4,
      'circle-stroke-color': ['case', ['==', ['get', 'visited'], 1], '#1e5879', '#c46632'],
    },
  })
  addLayerIfMissing(map, {
    id: 'archaeology-points',
    type: 'circle',
    source: 'archaeology',
    filter: ['!', ['has', 'point_count']],
    layout: {
      'circle-sort-key': [
        '+',
        ['get', 'tier'],
        ['case', ['==', ['get', 'selected'], 1], 10, 0],
      ],
    },
    paint: {
      'circle-color': ARCHAEOLOGY_COLOR,
      'circle-radius': [
        'case',
        ['==', ['get', 'selected'], 1],
        ['match', ['get', 'tier'], 5, 13, 4, 11, 3, 9.5, 2, 8, 7],
        ['match', ['get', 'tier'], 5, 10.5, 4, 8.5, 3, 7, 2, 5.5, 4.5],
      ],
      'circle-stroke-color': [
        'case',
        ['==', ['get', 'selected'], 1],
        SELECTED_ACCENT_COLOR,
        '#fffefa',
      ],
      'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 3, 1.8],
    },
  })
  addLayerIfMissing(map, {
    id: 'garage-personal-halo',
    type: 'circle',
    source: 'garage-points',
    filter: ['any', ['==', ['get', 'saved'], 1], ['==', ['get', 'visited'], 1]],
    paint: {
      'circle-radius': 11,
      'circle-color': 'transparent',
      'circle-stroke-width': 2.4,
      'circle-stroke-color': ['case', ['==', ['get', 'visited'], 1], '#1e5879', '#c46632'],
    },
  })
  addLayerIfMissing(map, {
    id: 'garage-points',
    type: 'circle',
    source: 'garage-points',
    paint: {
      'circle-color': GARAGE_COLOR,
      'circle-radius': ['case', ['==', ['get', 'selected'], 1], 10, 7],
      'circle-stroke-color': ['case', ['==', ['get', 'selected'], 1], SELECTED_ACCENT_COLOR, '#fffefa'],
      'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 3, 1.8],
    },
  })

  addLayerIfMissing(map, {
    id: 'track-points',
    type: 'circle',
    source: 'tracks',
    paint: {
      'circle-color': TRACK_COLOR,
      'circle-radius': ['case', ['==', ['get', 'selected'], 1], 8.5, 6],
      'circle-stroke-color': ['case', ['==', ['get', 'selected'], 1], SELECTED_ACCENT_COLOR, '#fffefa'],
      'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 2.6, 1.6],
    },
  })

  // 4. Zoom-gated local features: accessible paths, confirmed entrances, parking, viewpoints & landmarks
  addLayerIfMissing(map, {
    id: 'local-accessible-paths',
    type: 'line',
    source: 'local-features',
    minzoom: 13.5,
    filter: ['==', ['get', 'kind'], 'accessible-path'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#147d64',
      'line-width': ['interpolate', ['linear'], ['zoom'], 13.5, 2, 16, 4],
      'line-opacity': 0.88,
    },
  })
  addLayerIfMissing(map, {
    id: 'local-feature-points',
    type: 'circle',
    source: 'local-features',
    minzoom: LOCAL_FEATURE_POINT_MINZOOM,
    filter: ['!=', ['get', 'kind'], 'accessible-path'],
    paint: {
      'circle-color': [
        'match',
        ['get', 'kind'],
        'entrance',
        '#0d5c63',
        'parking',
        '#2563eb',
        'viewpoint',
        '#7c3aed',
        'attraction',
        '#b45309',
        '#475569',
      ],
      'circle-radius': ['case', ['==', ['get', 'isPrimaryEntrance'], 1], 7, 5.5],
      'circle-stroke-color': '#fffefa',
      'circle-stroke-width': 2,
    },
  })
  addLayerIfMissing(map, {
    id: 'local-feature-labels',
    type: 'symbol',
    source: 'local-features',
    minzoom: 14.2,
    filter: ['!=', ['get', 'kind'], 'accessible-path'],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-anchor': 'top',
      'text-offset': [0, 0.85],
      'text-max-width': 12,
      'text-padding': 4,
      'text-allow-overlap': false,
    },
    paint: {
      'text-color': '#163246',
      'text-halo-color': '#fffefa',
      'text-halo-width': 1.8,
    },
  })

  // 5. Category-aware site clusters (continental & regional overview)
  const clusterFillExpression = [
    'case',
    ['>=', ['/', ['get', 'naturalCount'], ['get', 'point_count']], 0.75],
    CATEGORY_COLOR.Natural,
    ['>=', ['/', ['get', 'culturalCount'], ['get', 'point_count']], 0.75],
    CATEGORY_COLOR.Cultural,
    ['>=', ['/', ['get', 'mixedCount'], ['get', 'point_count']], 0.75],
    CATEGORY_COLOR.Mixed,
    CLUSTER_COLOR,
  ] as unknown as string

  addLayerIfMissing(map, {
    id: 'site-halo',
    type: 'circle',
    source: 'sites',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': clusterFillExpression,
      'circle-opacity': 0.2,
      'circle-radius': ['step', ['get', 'point_count'], 20, 10, 24, 40, 29, 100, 34],
    },
  })
  addLayerIfMissing(map, {
    id: 'site-clusters',
    type: 'circle',
    source: 'sites',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': clusterFillExpression,
      'circle-radius': ['step', ['get', 'point_count'], 14, 10, 18, 40, 23, 100, 27],
      'circle-stroke-width': ['case', ['>', ['get', 'dangerCount'], 0], 2.5, 2],
      'circle-stroke-color': ['case', ['>', ['get', 'dangerCount'], 0], '#f9d6d8', '#fffefa'],
    },
  })
  addLayerIfMissing(map, {
    id: 'site-cluster-count',
    type: 'symbol',
    source: 'sites',
    filter: ['has', 'point_count'],
    layout: {
      'text-field': '{point_count_abbreviated}',
      'text-font': ['Noto Sans Bold'],
      'text-size': 12.5,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': '#fffefa' },
  })

  // 6. Rich architectural / archaeological / natural / neutral symbol markers
  addLayerIfMissing(map, {
    id: 'site-personal-halo',
    type: 'circle',
    source: 'sites',
    filter: ['all', ['!', ['has', 'point_count']], ['any', ['==', ['get', 'saved'], 1], ['==', ['get', 'visited'], 1]]],
    paint: {
      'circle-radius': 13,
      'circle-color': 'transparent',
      'circle-stroke-width': 2.6,
      'circle-stroke-color': ['case', ['==', ['get', 'visited'], 1], '#1e5879', '#c46632'],
    },
  })
  addLayerIfMissing(map, {
    id: 'guide-pins',
    type: 'circle',
    source: 'guide-pins',
    paint: {
      'circle-radius': 6,
      'circle-color': '#8a3d2f',
      'circle-stroke-width': 1.5,
      'circle-stroke-color': '#fffefa',
    },
  })
  addLayerIfMissing(map, {
    id: 'site-points',
    type: 'symbol',
    source: 'sites',
    filter: ['!', ['has', 'point_count']],
    layout: {
      'icon-image': ['get', 'iconId'],
      'icon-size': [
        'interpolate',
        ['linear'],
        ['zoom'],
        2.5,
        ['case', ['==', ['get', 'selected'], 1], 0.96, 0.72],
        6.5,
        ['case', ['==', ['get', 'selected'], 1], 1.1, 0.88],
      ],
      'icon-allow-overlap': true,
      // Keep the marker visible, but do not reserve collision space that hides city names.
      'icon-ignore-placement': true,
      'symbol-sort-key': ['case', ['==', ['get', 'selected'], 1], 100, 10],
    },
  })

  addLayerIfMissing(map, {
    id: 'component-points',
    type: 'symbol',
    source: 'components',
    layout: {
      'icon-image': ['get', 'iconId'],
      'icon-size': [
        'interpolate',
        ['linear'],
        ['zoom'],
        6.5,
        ['case', ['==', ['get', 'selected'], 1], 1.08, 0.82],
        11,
        ['case', ['==', ['get', 'selected'], 1], 1.18, 0.95],
        15,
        ['case', ['==', ['get', 'selected'], 1], 1.24, 1.05],
      ],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'symbol-sort-key': ['case', ['==', ['get', 'selected'], 1], 100, 10],
    },
  })

  // 7. Selected destination cartographic label
  addLayerIfMissing(map, {
    id: 'selected-destination-label',
    type: 'symbol',
    source: 'selected-labels',
    layout: {
      'text-field': ['get', 'label'],
      'text-font': ['Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 4, 12, 10, 13.5, 14, 14.5],
      'text-anchor': 'top',
      'text-offset': [0, 1.4],
      'text-max-width': 16,
      'text-padding': 4,
      'text-allow-overlap': true,
      'text-optional': false,
    },
    paint: {
      'text-color': '#112e43',
      'text-halo-color': '#fffefa',
      'text-halo-width': 2.2,
      'text-halo-blur': 0.4,
    },
  })

  // 7b. Active walking / driving route overlay (Stage 3A)
  addLayerIfMissing(map, {
    id: 'route-line-casing',
    type: 'line',
    source: 'active-route',
    filter: ['==', ['get', 'kind'], 'route-line'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#fffefa',
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 5.5, 12, 8],
      'line-opacity': 0.94,
    },
  })
  addLayerIfMissing(map, {
    id: 'route-line-solid',
    type: 'line',
    source: 'active-route',
    filter: [
      'all',
      ['==', ['get', 'kind'], 'route-line'],
      ['==', ['get', 'mode'], 'driving'],
      ['==', ['get', 'stale'], 0],
    ],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#1e5879',
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 3, 12, 4.8],
      'line-opacity': 0.95,
    },
  })
  addLayerIfMissing(map, {
    id: 'route-line-dashed',
    type: 'line',
    source: 'active-route',
    filter: [
      'all',
      ['==', ['get', 'kind'], 'route-line'],
      ['any', ['==', ['get', 'mode'], 'walking'], ['==', ['get', 'stale'], 1]],
    ],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['case', ['==', ['get', 'stale'], 1], '#c46632', '#268361'],
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 3, 12, 4.5],
      'line-dasharray': [2.2, 1.4],
      'line-opacity': 0.95,
    },
  })
  addLayerIfMissing(map, {
    id: 'route-stop-markers',
    type: 'circle',
    source: 'active-route',
    filter: ['==', ['get', 'kind'], 'route-stop'],
    paint: {
      'circle-color': ['case', ['==', ['get', 'stale'], 1], '#c46632', '#112e43'],
      'circle-radius': 10,
      'circle-stroke-color': '#fffefa',
      'circle-stroke-width': 2.2,
    },
  })
  addLayerIfMissing(map, {
    id: 'route-stop-numbers',
    type: 'symbol',
    source: 'active-route',
    filter: ['==', ['get', 'kind'], 'route-stop'],
    layout: {
      'text-field': ['get', 'order'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': '#fffefa' },
  })
  // 8. Distance measurement overlay
  addLayerIfMissing(map, {
    id: 'measure-line-casing',
    type: 'line',
    source: 'measurement',
    filter: ['==', ['get', 'kind'], 'line'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#fffefa', 'line-width': 5.5, 'line-opacity': 0.92 },
  })
  addLayerIfMissing(map, {
    id: 'measure-line',
    type: 'line',
    source: 'measurement',
    filter: ['==', ['get', 'kind'], 'line'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#112e43', 'line-width': 2.8, 'line-dasharray': [2.2, 1.5] },
  })
  addLayerIfMissing(map, {
    id: 'measure-vertices',
    type: 'circle',
    source: 'measurement',
    filter: ['==', ['get', 'kind'], 'vertex'],
    paint: {
      'circle-color': ['case', ['==', ['get', 'isEnd'], 1], '#f4ce85', '#fffefa'],
      'circle-radius': ['case', ['==', ['get', 'isEnd'], 1], 6.5, 5],
      'circle-stroke-color': '#112e43',
      'circle-stroke-width': 2.2,
    },
  })
  addLayerIfMissing(map, {
    id: 'measure-segment-labels',
    type: 'symbol',
    source: 'measurement',
    filter: ['==', ['get', 'kind'], 'segment-label'],
    layout: {
      'text-field': ['get', 'label'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 12,
      'text-offset': [0, -1],
      'text-allow-overlap': true,
    },
    paint: {
      'text-color': '#112e43',
      'text-halo-color': '#fffefa',
      'text-halo-width': 2.2,
    },
  })
}

export type OverlayDataPayload = {
  sites: Site[]
  selectedId: string
  selectedComponentIndex: number | null
  parks: Park[]
  parkPolygons: FeatureCollection
  parkPoints: FeatureCollection
  parkOutlines: FeatureCollection
  parkTrails: FeatureCollection
  selectedParkId: string
  archaeology: ArchaeologySite[]
  selectedArchaeologyId: string
  roads: Road[]
  roadLines: FeatureCollection
  roadPoints: FeatureCollection
  selectedRoadId: string
  garages: Garage[]
  selectedGarageId: string
  gravel: GravelRoute[]
  gravelLines: GravelFeatureCollection | FeatureCollection
  gravelPoints: GravelFeatureCollection | FeatureCollection
  selectedGravelId: string
  tracks: Track[]
  selectedTrackId: string
  showSites: boolean
  area: Area | null
  measurementData: FeatureCollection
  verifiedGeometries: VerifiedPropertyGeometry[]
  localFeatures?: LocalFeature[]
  activeRouteData?: FeatureCollection
  zoom: number
  savedKeys?: ReadonlySet<string>
  visitedKeys?: ReadonlySet<string>
  guidePins?: readonly GuidePin[]
}

function setSourceData(map: MapLibreMap, name: string, data: FeatureCollection) {
  const source = map.getSource(name) as GeoJSONSource | undefined
  source?.setData(data)
}

export function syncOverlayData(map: MapLibreMap, payload: OverlayDataPayload): void {
  const savedKeys = payload.savedKeys ?? new Set<string>()
  const visitedKeys = payload.visitedKeys ?? new Set<string>()
  setSourceData(map, 'sites', siteCollection(payload.sites, payload.selectedId, savedKeys, visitedKeys))
  setSourceData(
    map,
    'components',
    componentCollection(
      payload.sites,
      payload.selectedId,
      payload.selectedComponentIndex,
      payload.zoom,
    ),
  )
  setSourceData(
    map,
    'selected-labels',
    selectedLabelCollection(
      payload.sites,
      payload.selectedId,
      payload.selectedComponentIndex,
      payload.parks,
      payload.selectedParkId,
      payload.archaeology,
      payload.selectedArchaeologyId,
      payload.roads,
      payload.selectedRoadId,
      payload.garages,
      payload.selectedGarageId,
      payload.gravel,
      payload.selectedGravelId,
      payload.tracks,
      payload.selectedTrackId,
    ),
  )
  setSourceData(map, 'roads', roadLineCollection(payload.roads, payload.roadLines, payload.selectedRoadId))
  setSourceData(map, 'road-points', roadPointCollection(payload.roads, payload.roadPoints, payload.selectedRoadId))
  setSourceData(map, 'gravel', gravelLineCollection(payload.gravel, payload.gravelLines, payload.selectedGravelId))
  setSourceData(map, 'gravel-points', gravelPointCollection(payload.gravel, payload.gravelPoints, payload.selectedGravelId))
  setSourceData(
    map,
    'tracks',
    trackCollection(payload.tracks ?? [], payload.selectedTrackId ?? '', savedKeys, visitedKeys),
  )
  setSourceData(map, 'parks', payload.parkPolygons)
  setSourceData(map, 'park-points', {
    ...payload.parkPoints,
    features: payload.parkPoints.features.map((feature) => {
      const id = String(feature.properties?.id ?? '')
      return {
        ...feature,
        properties: {
          ...(feature.properties ?? {}),
          saved: savedKeys.has(`park:${id}`) ? 1 : 0,
          visited: visitedKeys.has(`park:${id}`) ? 1 : 0,
        },
      }
    }),
  })
  setSourceData(map, 'park-osm-outlines', payload.parkOutlines)
  setSourceData(map, 'park-trails', payload.selectedParkId ? payload.parkTrails : EMPTY_COLLECTION)
  setSourceData(
    map,
    'archaeology',
    archaeologyCollection(
      payload.archaeology,
      payload.selectedArchaeologyId,
      payload.zoom,
      payload.showSites,
      savedKeys,
      visitedKeys,
    ),
  )
  setSourceData(
    map,
    'garage-points',
    garageCollection(payload.garages ?? [], payload.selectedGarageId ?? '', savedKeys, visitedKeys),
  )
  setSourceData(map, 'guide-pins', guidePinCollection(payload.guidePins))
  setSourceData(map, 'search-area', areaCollection(payload.area))
  setSourceData(map, 'active-route', payload.activeRouteData ?? EMPTY_COLLECTION)
  setSourceData(map, 'measurement', payload.measurementData)
  setSourceData(
    map,
    'verified-boundaries',
    verifiedBoundariesCollection(payload.verifiedGeometries, payload.selectedId),
  )
  setSourceData(
    map,
    'local-features',
    payload.localFeatures?.length ? localFeaturesToGeoJSON(payload.localFeatures) : EMPTY_COLLECTION,
  )

  if (map.getLayer('park-points')) {
    map.setLayoutProperty('park-points', 'icon-image', [
      'case',
      ['==', ['to-string', ['get', 'id']], payload.selectedParkId || '__none__'],
      PARK_ICON_SELECTED,
      PARK_ICON_BASE,
    ])
  }
}

export type OverlayVisibilityState = {
  zoom: number
  showSites: boolean
  showParks: boolean
  showArchaeology: boolean
  showRoads: boolean
  showGarages: boolean
  showGravel: boolean
  showTracks: boolean
  showLocalFeatures?: boolean
  selectedParkId: string
}

function setVisible(map: MapLibreMap, layerId: string, visible: boolean) {
  if (map.getLayer(layerId)) {
    map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none')
  }
}

export function syncOverlayVisibility(map: MapLibreMap, state: OverlayVisibilityState): void {
  const { zoom, showSites, showParks, showArchaeology, showRoads, showGarages, showGravel, showTracks, showLocalFeatures = true, selectedParkId } = state
  const showSiteOverview = showSites && zoom < 6.5
  const showSiteComponents = showSites && zoom >= 6.5
  const showParkClusters = showParks && zoom < 6
  const showParkPolygons = showParks && zoom >= 6

  setVisible(map, 'site-halo', showSiteOverview)
  setVisible(map, 'site-clusters', showSiteOverview)
  setVisible(map, 'site-cluster-count', showSiteOverview)
  setVisible(map, 'site-points', showSiteOverview)
  setVisible(map, 'component-points', showSiteComponents)

  setVisible(map, 'park-clusters', showParkClusters)
  setVisible(map, 'park-cluster-count', showParkClusters)
  setVisible(map, 'park-points', showParks)
  if (map.getLayer('park-points')) {
    map.setFilter(
      'park-points',
      zoom < 6
        ? ['!', ['has', 'point_count']]
        : ['all', ['!', ['has', 'point_count']], ['==', ['get', 'hasPolygon'], 0]],
    )
  }
  setVisible(map, 'park-fill', showParkPolygons)
  setVisible(map, 'park-outline', showParkPolygons)
  setVisible(map, 'park-osm-fill', showParkPolygons)
  setVisible(map, 'park-osm-outline', showParkPolygons)
  setVisible(map, 'park-trails', showParks && Boolean(selectedParkId))
  setVisible(map, 'archaeology-clusters', showArchaeology)
  setVisible(map, 'archaeology-cluster-count', showArchaeology)
  setVisible(map, 'archaeology-points', showArchaeology)
  setVisible(map, 'road-lines-hit', showRoads)
  setVisible(map, 'road-lines', showRoads)
  setVisible(map, 'road-lines-selected', showRoads)
  setVisible(map, 'road-points', showRoads)
  setVisible(map, 'garage-personal-halo', showGarages)
  setVisible(map, 'garage-points', showGarages)
  setVisible(map, 'gravel-lines-hit', showGravel)
  setVisible(map, 'gravel-lines', showGravel)
  setVisible(map, 'gravel-lines-selected', showGravel)
  setVisible(map, 'gravel-points', showGravel)
  setVisible(map, 'track-points', showTracks)

  setVisible(map, 'verified-boundary-buffer-fill', showSites)
  setVisible(map, 'verified-boundary-buffer', showSites)
  setVisible(map, 'verified-boundary-approx-fill', showSites)
  setVisible(map, 'verified-boundary-approx-outline', showSites)
  setVisible(map, 'verified-boundary-fill', showSites)
  setVisible(map, 'verified-boundary-outline', showSites)

  setVisible(map, 'local-accessible-paths', showLocalFeatures)
  setVisible(map, 'local-feature-points', showLocalFeatures)
  setVisible(map, 'local-feature-labels', showLocalFeatures)
  setVisible(map, 'guide-pins', true)

  setVisible(map, 'selected-destination-label', showSites || showParks || showArchaeology || showRoads || showGarages || showGravel || showTracks)
}

export { DANGER_COLOR }
