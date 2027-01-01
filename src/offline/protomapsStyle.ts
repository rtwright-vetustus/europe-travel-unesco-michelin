import type { LayerSpecification, StyleSpecification } from 'maplibre-gl'
import {
  ATLAS_PALETTE,
  HISTORICAL_PALETTE,
  resolveSatelliteConfig,
  type BaseStyleId,
} from '../map/styles.ts'
import { isClearedPublicAssetUrl } from './rightsFilter.ts'

/**
 * Official Protomaps Basemaps v4 vector tile layer schema.
 * Reference: https://docs.protomaps.com/basemaps/layers (Version 4).
 *
 * Note: Protomaps v4 uses Tilezen-derived plural layer names (`buildings`, `boundaries`,
 * `places`, `pois`, `roads`) rather than OpenMapTiles singular names (`building`, `boundary`,
 * `place`, `poi`, `transportation`). Validating every offline style against this schema
 * prevents silent missing layers when rendering Protomaps PMTiles archives offline.
 */
export const PROTOMAPS_BASEMAP_SCHEMA_VERSION = '4' as const
export const PROTOMAPS_VECTOR_SOURCE_ID = 'protomaps'

export type ProtomapsGeometryType = 'Polygon' | 'LineString' | 'Point'

export type ProtomapsLayerSpec = {
  geometries: readonly ProtomapsGeometryType[]
  kinds: readonly string[]
  kindDetails?: readonly string[]
  description: string
}

export const PROTOMAPS_BASEMAP_LAYERS: Record<string, ProtomapsLayerSpec> = Object.freeze({
  earth: {
    geometries: ['Polygon'],
    kinds: ['earth'],
    description: 'Landmass polygons from Natural Earth (z0-5) and OSMCoastline (z6+).',
  },
  water: {
    geometries: ['Polygon', 'LineString', 'Point'],
    kinds: ['water', 'lake', 'playa', 'ocean', 'other'],
    kindDetails: [
      'basin',
      'canal',
      'ditch',
      'dock',
      'drain',
      'lake',
      'reservoir',
      'river',
      'riverbank',
      'stream',
    ],
    description: 'Oceans, lakes, rivers, streams, and water label points.',
  },
  landcover: {
    geometries: ['Polygon'],
    kinds: ['barren', 'farmland', 'forest', 'glacier', 'grassland', 'scrub', 'urban_area'],
    description: 'Daylight landcover polygons for z0-z7.',
  },
  landuse: {
    geometries: ['Polygon'],
    kinds: [
      'aerodrome',
      'attraction',
      'bare_rock',
      'beach',
      'cafe',
      'camp_site',
      'cemetery',
      'college',
      'commercial',
      'dog_park',
      'farmland',
      'farmyard',
      'footway',
      'forest',
      'garden',
      'glacier',
      'golf_course',
      'grass',
      'grocery',
      'hospital',
      'hotel',
      'industrial',
      'kindergarten',
      'library',
      'marina',
      'meadow',
      'military',
      'national_park',
      'nature_reserve',
      'neighbourhood',
      'orchard',
      'other',
      'park',
      'pedestrian',
      'pier',
      'pitch',
      'platform',
      'playground',
      'post_office',
      'protected_area',
      'railway',
      'recreation_ground',
      'residential',
      'runway',
      'sand',
      'school',
      'scrub',
      'stadium',
      'supermarket',
      'taxiway',
      'townhall',
      'university',
      'wetland',
      'wood',
      'zoo',
    ],
    description: 'Curated OpenStreetMap landuse, parks, woods, and civic polygons.',
  },
  buildings: {
    geometries: ['Polygon', 'Point'],
    kinds: ['address', 'building', 'building_part'],
    description: 'Building footprints (z0-14 merged, z15+ individual) and address points.',
  },
  boundaries: {
    geometries: ['LineString'],
    kinds: ['country', 'region', 'county', 'locality'],
    description: 'Administrative boundaries with kind_detail admin_level and disputed flag.',
  },
  roads: {
    geometries: ['LineString'],
    kinds: [
      'highway',
      'major_road',
      'minor_road',
      'path',
      'aerialway',
      'ferry',
      'pier',
      'rail',
      'aeroway',
    ],
    kindDetails: [
      'motorway',
      'motorway_link',
      'trunk',
      'trunk_link',
      'primary',
      'primary_link',
      'secondary',
      'secondary_link',
      'tertiary',
      'tertiary_link',
      'residential',
      'service',
      'unclassified',
      'road',
      'raceway',
      'pedestrian',
      'track',
      'path',
      'cycleway',
      'bridleway',
      'steps',
      'corridor',
      'sidewalk',
      'crossing',
      'driveway',
      'parking_aisle',
      'alley',
      'pier',
      'runway',
      'taxiway',
      'light_rail',
      'subway',
      'tram',
      'funicular',
    ],
    description: 'Linear roads, walking paths, tracks, rails, and piers.',
  },
  transit: {
    geometries: ['LineString'],
    kinds: [],
    description: 'Scheduled passenger transit lines (reserved/empty in v4).',
  },
  places: {
    geometries: ['Point'],
    kinds: ['country', 'region', 'locality', 'macrohood', 'neighbourhood'],
    kindDetails: [
      'allotments',
      'city',
      'country',
      'farm',
      'hamlet',
      'isolated_dwelling',
      'locality',
      'neighbourhood',
      'province',
      'quarter',
      'scientific_station',
      'state',
      'town',
      'village',
    ],
    description: 'Country, region, city, town, village, and neighbourhood label points.',
  },
  pois: {
    geometries: ['Point'],
    kinds: [
      'aerodrome',
      'alpine_hut',
      'artwork',
      'attraction',
      'beach',
      'bed_and_breakfast',
      'bus_stop',
      'cafe',
      'camp_site',
      'cemetery',
      'college',
      'forest',
      'garden',
      'guest_house',
      'hospital',
      'hostel',
      'hotel',
      'information',
      'landmark',
      'library',
      'marina',
      'memorial',
      'national_park',
      'nature_reserve',
      'park',
      'parking',
      'peak',
      'picnic_site',
      'post_office',
      'ranger_station',
      'school',
      'shelter',
      'stadium',
      'station',
      'toilets',
      'townhall',
      'university',
      'viewpoint',
      'wayside_cross',
      'wilderness_hut',
      'zoo',
    ],
    description: 'QRank-ranked OpenStreetMap points of interest.',
  },
})

export type StyleValidationIssue = {
  severity: 'error' | 'warning'
  layerId?: string
  sourceId?: string
  message: string
}

export type ProtomapsStyleValidationResult = {
  valid: boolean
  schemaVersion: typeof PROTOMAPS_BASEMAP_SCHEMA_VERSION
  checkedLayers: number
  sourceLayersUsed: string[]
  errors: StyleValidationIssue[]
  warnings: StyleValidationIssue[]
}

function layerTypeCompatibleWithGeometries(
  layerType: string,
  geometries: readonly ProtomapsGeometryType[],
): boolean {
  if (layerType === 'fill' || layerType === 'fill-extrusion') {
    return geometries.includes('Polygon')
  }
  if (layerType === 'line') {
    return geometries.includes('LineString') || geometries.includes('Polygon')
  }
  if (layerType === 'symbol' || layerType === 'circle') {
    return geometries.includes('Point') || geometries.includes('LineString') || geometries.includes('Polygon')
  }
  return false
}

function extractKindFilterLiterals(filter: unknown): string[] {
  if (!Array.isArray(filter) || filter.length === 0) return []
  const op = filter[0]
  if (op === '==' && Array.isArray(filter[1]) && filter[1][0] === 'get' && filter[1][1] === 'kind') {
    return typeof filter[2] === 'string' ? [filter[2]] : []
  }
  if (op === 'in' && Array.isArray(filter[1]) && filter[1][0] === 'get' && filter[1][1] === 'kind') {
    const rhs = filter[2]
    if (Array.isArray(rhs) && rhs[0] === 'literal' && Array.isArray(rhs[1])) {
      return rhs[1].filter((v): v is string => typeof v === 'string')
    }
  }
  if (op === 'all' || op === 'any') {
    const nested: string[] = []
    for (let i = 1; i < filter.length; i += 1) {
      nested.push(...extractKindFilterLiterals(filter[i]))
    }
    return nested
  }
  return []
}

/**
 * Validates an offline MapLibre style specification against the Protomaps Basemaps v4
 * layer schema and offline rights-clearance rules.
 */
export function validateProtomapsOfflineStyle(
  style: StyleSpecification,
  options: {
    vectorSourceId?: string
    env?: Record<string, string | undefined>
  } = {},
): ProtomapsStyleValidationResult {
  const vectorSourceId = options.vectorSourceId ?? PROTOMAPS_VECTOR_SOURCE_ID
  const errors: StyleValidationIssue[] = []
  const warnings: StyleValidationIssue[] = []
  const sourceLayersUsed = new Set<string>()
  let checkedLayers = 0

  if (!style || style.version !== 8) {
    errors.push({ severity: 'error', message: 'Offline MapLibre style must declare version 8.' })
  }

  const sources = (style?.sources ?? {}) as Record<string, Record<string, unknown>>
  for (const [sourceId, source] of Object.entries(sources)) {
    const urlsToCheck: string[] = []
    if (typeof source.url === 'string') urlsToCheck.push(source.url)
    if (Array.isArray(source.tiles)) {
      for (const tile of source.tiles) {
        if (typeof tile === 'string') urlsToCheck.push(tile)
      }
    }
    for (const url of urlsToCheck) {
      const stripped = url.startsWith('pmtiles://') ? url.slice('pmtiles://'.length) : url
      if (stripped.startsWith('local-pack/')) continue
      if (!isClearedPublicAssetUrl(stripped, options.env)) {
        errors.push({
          severity: 'error',
          sourceId,
          message: `Offline style source "${sourceId}" references restricted or online-only URL: ${url}`,
        })
      }
    }
    if (source.type === 'vector' && sourceId === vectorSourceId) {
      const attr = String(source.attribution ?? '')
      if (!/openstreetmap/i.test(attr)) {
        errors.push({
          severity: 'error',
          sourceId,
          message: 'Protomaps offline vector source must include OpenStreetMap ODbL attribution.',
        })
      }
    }
  }

  if (typeof style?.glyphs === 'string' && !isClearedPublicAssetUrl(style.glyphs, options.env)) {
    errors.push({
      severity: 'error',
      message: `Offline style glyphs URL is not cleared for offline packs: ${style.glyphs}`,
    })
  }

  const layers = Array.isArray(style?.layers) ? style.layers : []
  if (!layers.some((layer) => layer.type === 'background')) {
    warnings.push({
      severity: 'warning',
      message: 'Offline style has no background layer; blank tiles may flash.',
    })
  }

  for (const rawLayer of layers) {
    const layer = rawLayer as LayerSpecification & {
      source?: string
      'source-layer'?: string
      filter?: unknown
    }
    if (layer.type === 'background') continue
    if (!layer.source) continue
    if (!(layer.source in sources)) {
      errors.push({
        severity: 'error',
        layerId: layer.id,
        message: `Layer "${layer.id}" references missing source "${layer.source}".`,
      })
      continue
    }

    const source = sources[layer.source]
    if (source.type !== 'vector') continue

    checkedLayers += 1
    const sourceLayer = layer['source-layer']
    if (!sourceLayer) {
      errors.push({
        severity: 'error',
        layerId: layer.id,
        message: `Vector layer "${layer.id}" is missing a source-layer.`,
      })
      continue
    }

    const schemaSpec = PROTOMAPS_BASEMAP_LAYERS[sourceLayer]
    if (!schemaSpec) {
      errors.push({
        severity: 'error',
        layerId: layer.id,
        message: `Layer "${layer.id}" references unknown Protomaps v4 source-layer "${sourceLayer}". Valid layers: ${Object.keys(PROTOMAPS_BASEMAP_LAYERS).join(', ')}.`,
      })
      continue
    }

    sourceLayersUsed.add(sourceLayer)

    if (!layerTypeCompatibleWithGeometries(layer.type, schemaSpec.geometries)) {
      errors.push({
        severity: 'error',
        layerId: layer.id,
        message: `Layer "${layer.id}" type "${layer.type}" is incompatible with Protomaps v4 source-layer "${sourceLayer}" geometries (${schemaSpec.geometries.join(', ')}).`,
      })
    }

    if (schemaSpec.kinds.length > 0 && layer.filter) {
      const kindsInFilter = extractKindFilterLiterals(layer.filter)
      for (const kind of kindsInFilter) {
        if (!schemaSpec.kinds.includes(kind)) {
          errors.push({
            severity: 'error',
            layerId: layer.id,
            message: `Layer "${layer.id}" filters source-layer "${sourceLayer}" by unknown kind "${kind}".`,
          })
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    schemaVersion: PROTOMAPS_BASEMAP_SCHEMA_VERSION,
    checkedLayers,
    sourceLayersUsed: [...sourceLayersUsed].sort(),
    errors,
    warnings,
  }
}

export type OfflineStyleOptions = {
  styleId: BaseStyleId
  /** Local `pmtiles://local-pack/<packId>` or cleared remote `pmtiles://https://...` URL */
  pmtilesUrl?: string | null
  /** Optional offline/cached glyphs URL (OpenFreeMap / Protomaps PBF glyphs) */
  glyphsUrl?: string | null
  /** Regional coverage GeoJSON box for local data-pack fallback when no PMTiles archive is present */
  regionPolygon?: { type: 'FeatureCollection'; features: unknown[] } | null
  env?: Record<string, string | undefined>
}

export type OfflineStyleBuildResult = {
  style: StyleSpecification
  effectiveStyleId: BaseStyleId
  mode: 'protomaps-pmtiles' | 'local-data-fallback'
  fallbackNotice: string | null
  validation: ProtomapsStyleValidationResult
}

export const OFFLINE_GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf'

export const OFFLINE_STREET_MAP_NOT_STORED =
  'The street map is not stored. Saved sites and markers remain available offline.'

export const OFFLINE_NO_AREA_DOWNLOADED =
  'You are offline. The street map is not stored. Download an area while online to keep its sites and markers on this device.'

function hasDownloadedRegion(
  regionPolygon: OfflineStyleOptions['regionPolygon'],
): boolean {
  return Boolean(regionPolygon && Array.isArray(regionPolygon.features) && regionPolygon.features.length > 0)
}

function offlineDataPackNotice(
  regionPolygon: OfflineStyleOptions['regionPolygon'],
  satelliteNotice: string | null,
): string {
  const streetMapNotice = hasDownloadedRegion(regionPolygon)
    ? OFFLINE_STREET_MAP_NOT_STORED
    : OFFLINE_NO_AREA_DOWNLOADED
  return satelliteNotice ? `${satelliteNotice} ${streetMapNotice}` : streetMapNotice
}

/**
 * Builds a validated offline MapLibre StyleSpecification conforming to the
 * Protomaps Basemaps v4 layer schema.
 *
 * - Never embeds online-only satellite tile URLs (e.g. Esri / MapTiler / custom VITE_SATELLITE_TILE_URL).
 * - When a local Protomaps `.pmtiles` archive is present, renders full vector basemap layers
 *   (`earth`, `landcover`, `landuse`, `water`, `buildings`, `boundaries`, `roads`, `places`, `pois`).
 * - When no PMTiles archive is downloaded yet (local heritage & vector data pack fallback),
 *   renders a zero-network-error cartographic canvas with the downloaded region boundary,
 *   heritage polygons, open OSM national parks, local features/entrances, and saved routes.
 */
export function buildOfflineProtomapsStyle(options: OfflineStyleOptions): OfflineStyleBuildResult {
  const sat = resolveSatelliteConfig(options.env)
  let effectiveStyleId: BaseStyleId = options.styleId
  let fallbackNotice: string | null = null

  if (options.styleId === 'satellite' && (sat.onlineOnly || !sat.offlineEligible)) {
    effectiveStyleId = 'atlas'
    fallbackNotice =
      'High-resolution satellite imagery is online-only and excluded from offline packs. Showing offline Atlas vector style.'
  } else if (options.styleId === 'satellite') {
    effectiveStyleId = 'atlas'
    fallbackNotice =
      'Offline region pack uses Protomaps vector styling while offline (live satellite tiles resume when online).'
  }

  const isHistorical = effectiveStyleId === 'historical'
  const isTerrain = effectiveStyleId === 'terrain'
  const palette = isHistorical
    ? {
        paper: HISTORICAL_PALETTE.paper,
        water: HISTORICAL_PALETTE.water,
        waterShore: HISTORICAL_PALETTE.waterShore,
        river: HISTORICAL_PALETTE.river,
        wood: HISTORICAL_PALETTE.wood,
        grass: HISTORICAL_PALETTE.grass,
        park: HISTORICAL_PALETTE.park,
        parkOutline: HISTORICAL_PALETTE.parkOutline,
        residential: HISTORICAL_PALETTE.residential,
        building: HISTORICAL_PALETTE.building,
        buildingOutline: HISTORICAL_PALETTE.buildingOutline,
        borderCountry: HISTORICAL_PALETTE.borderCountry,
        borderRegion: HISTORICAL_PALETTE.borderRegion,
        roadMajor: HISTORICAL_PALETTE.roadMajor,
        roadMajorCasing: HISTORICAL_PALETTE.roadMajorCasing,
        roadMinor: HISTORICAL_PALETTE.roadMinor,
        roadMinorCasing: HISTORICAL_PALETTE.roadMinorCasing,
        roadPath: HISTORICAL_PALETTE.roadPath,
        labelPlace: HISTORICAL_PALETTE.labelPlace,
        labelMuted: HISTORICAL_PALETTE.labelMuted,
        labelWater: HISTORICAL_PALETTE.labelWater,
        labelPoi: HISTORICAL_PALETTE.labelHistoric,
        halo: HISTORICAL_PALETTE.halo,
      }
    : {
        paper: ATLAS_PALETTE.paper,
        water: ATLAS_PALETTE.water,
        waterShore: ATLAS_PALETTE.waterShore,
        river: ATLAS_PALETTE.river,
        wood: ATLAS_PALETTE.wood,
        grass: ATLAS_PALETTE.grass,
        park: ATLAS_PALETTE.park,
        parkOutline: ATLAS_PALETTE.parkOutline,
        residential: ATLAS_PALETTE.residential,
        building: ATLAS_PALETTE.building,
        buildingOutline: ATLAS_PALETTE.buildingOutline,
        borderCountry: ATLAS_PALETTE.borderCountry,
        borderRegion: ATLAS_PALETTE.borderRegion,
        roadMajor: ATLAS_PALETTE.roadPrimary,
        roadMajorCasing: ATLAS_PALETTE.roadPrimaryCasing,
        roadMinor: ATLAS_PALETTE.roadMinor,
        roadMinorCasing: ATLAS_PALETTE.roadMinorCasing,
        roadPath: isTerrain ? '#7b4322' : ATLAS_PALETTE.roadPath,
        labelPlace: ATLAS_PALETTE.labelCity,
        labelMuted: ATLAS_PALETTE.labelTown,
        labelWater: ATLAS_PALETTE.labelWater,
        labelPoi: ATLAS_PALETTE.labelPoi,
        halo: ATLAS_PALETTE.halo,
      }

  const glyphs = options.glyphsUrl || OFFLINE_GLYPHS_URL
  const hasPmtiles = Boolean(options.pmtilesUrl && options.pmtilesUrl.trim())

  if (!hasPmtiles) {
    const fallbackStyle: StyleSpecification = {
      version: 8,
      name: `Wright Travel Guide Offline (${effectiveStyleId})`,
      glyphs,
      sources: {
        'offline-region-extent': {
          type: 'geojson',
          data: options.regionPolygon ?? {
            type: 'FeatureCollection',
            features: [],
          },
        } as StyleSpecification['sources'][string],
      },
      layers: [
        {
          id: 'offline-background',
          type: 'background',
          paint: { 'background-color': palette.paper },
        },
        {
          id: 'offline-region-fill',
          type: 'fill',
          source: 'offline-region-extent',
          paint: {
            'fill-color': '#e9efe7',
            'fill-opacity': 0.45,
          },
        },
        {
          id: 'offline-region-outline',
          type: 'line',
          source: 'offline-region-extent',
          paint: {
            'line-color': '#1e5879',
            'line-width': 1.5,
            'line-dasharray': [4, 3],
            'line-opacity': 0.7,
          },
        },
      ],
    }

    const validation = validateProtomapsOfflineStyle(fallbackStyle, { env: options.env })
    return {
      style: fallbackStyle,
      effectiveStyleId,
      mode: 'local-data-fallback',
      fallbackNotice: offlineDataPackNotice(options.regionPolygon, fallbackNotice),
      validation,
    }
  }

  const normalizedPmtilesUrl = options.pmtilesUrl!.startsWith('pmtiles://')
    ? options.pmtilesUrl!
    : `pmtiles://${options.pmtilesUrl!}`

  const layers: LayerSpecification[] = [
    {
      id: 'offline-background',
      type: 'background',
      paint: { 'background-color': palette.water },
    },
    {
      id: 'pm-earth',
      type: 'fill',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'earth',
      paint: { 'fill-color': palette.paper },
    },
    {
      id: 'pm-landcover-forest',
      type: 'fill',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'landcover',
      minzoom: 0,
      maxzoom: 8,
      filter: ['in', ['get', 'kind'], ['literal', ['forest', 'grassland', 'scrub']]],
      paint: {
        'fill-color': palette.wood,
        'fill-opacity': 0.32,
      },
    },
    {
      id: 'pm-landuse-parks',
      type: 'fill',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'landuse',
      minzoom: 6,
      filter: [
        'in',
        ['get', 'kind'],
        ['literal', ['park', 'national_park', 'nature_reserve', 'forest', 'wood', 'garden']],
      ],
      paint: {
        'fill-color': palette.park,
        'fill-outline-color': palette.parkOutline,
        'fill-opacity': isTerrain ? 0.36 : 0.54,
      },
    },
    {
      id: 'pm-landuse-residential',
      type: 'fill',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'landuse',
      minzoom: 8,
      maxzoom: 14,
      filter: ['in', ['get', 'kind'], ['literal', ['residential', 'commercial', 'industrial']]],
      paint: {
        'fill-color': palette.residential,
        'fill-opacity': 0.4,
      },
    },
    {
      id: 'pm-water-fill',
      type: 'fill',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'water',
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: {
        'fill-color': palette.water,
        'fill-outline-color': palette.waterShore,
      },
    },
    {
      id: 'pm-water-lines',
      type: 'line',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'water',
      minzoom: 4,
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: {
        'line-color': palette.river,
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.6, 10, 1.5, 14, 2.8],
      },
    },
    {
      id: 'pm-buildings',
      type: 'fill',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'buildings',
      minzoom: 13,
      filter: ['in', ['get', 'kind'], ['literal', ['building', 'building_part']]],
      paint: {
        'fill-color': palette.building,
        'fill-outline-color': palette.buildingOutline,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0.45, 15, 0.85],
      },
    },
    {
      id: 'pm-boundaries-country',
      type: 'line',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'boundaries',
      filter: ['==', ['get', 'kind'], 'country'],
      paint: {
        'line-color': palette.borderCountry,
        'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.7, 8, 1.5],
        'line-opacity': 0.85,
      },
    },
    {
      id: 'pm-boundaries-region',
      type: 'line',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'boundaries',
      minzoom: 6,
      filter: ['in', ['get', 'kind'], ['literal', ['region', 'county']]],
      paint: {
        'line-color': palette.borderRegion,
        'line-width': 0.8,
        'line-dasharray': [3, 2],
        'line-opacity': 0.7,
      },
    },
    {
      id: 'pm-roads-rail',
      type: 'line',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'roads',
      minzoom: 9.5,
      filter: ['==', ['get', 'kind'], 'rail'],
      paint: {
        'line-color': ATLAS_PALETTE.rail,
        'line-width': 1,
        'line-dasharray': [3, 2],
        'line-opacity': 0.6,
      },
    },
    {
      id: 'pm-roads-path',
      type: 'line',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'roads',
      minzoom: isTerrain ? 10.5 : 12.5,
      filter: ['==', ['get', 'kind'], 'path'],
      paint: {
        'line-color': palette.roadPath,
        'line-width': ['interpolate', ['linear'], ['zoom'], 10.5, 0.8, 15, 1.9],
        'line-dasharray': [2.4, 1.6],
        'line-opacity': 0.9,
      },
    },
    {
      id: 'pm-roads-minor',
      type: 'line',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'roads',
      minzoom: 11.5,
      filter: ['==', ['get', 'kind'], 'minor_road'],
      paint: {
        'line-color': palette.roadMinor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 11.5, 0.7, 15, 3.0],
      },
    },
    {
      id: 'pm-roads-major-casing',
      type: 'line',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'roads',
      minzoom: 7,
      filter: ['in', ['get', 'kind'], ['literal', ['major_road', 'highway']]],
      paint: {
        'line-color': palette.roadMajorCasing,
        'line-width': ['interpolate', ['linear'], ['zoom'], 7, 1.2, 12, 3.2, 15, 6.2],
      },
    },
    {
      id: 'pm-roads-major',
      type: 'line',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'roads',
      minzoom: 7,
      filter: ['in', ['get', 'kind'], ['literal', ['major_road', 'highway']]],
      paint: {
        'line-color': palette.roadMajor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.7, 12, 2.0, 15, 4.4],
      },
    },
    {
      id: 'pm-places-country',
      type: 'symbol',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'places',
      maxzoom: 8.5,
      filter: ['==', ['get', 'kind'], 'country'],
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
        'text-font': ['Noto Sans Bold'],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.14,
        'text-size': ['interpolate', ['linear'], ['zoom'], 2, 10, 6, 13],
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': palette.labelMuted,
        'text-halo-color': palette.halo,
        'text-halo-width': 1.5,
      },
    },
    {
      id: 'pm-places-locality',
      type: 'symbol',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'places',
      minzoom: 4,
      filter: ['in', ['get', 'kind'], ['literal', ['locality', 'neighbourhood']]],
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 4, 10, 10, 13, 14, 15],
        'text-padding': 5,
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': palette.labelPlace,
        'text-halo-color': palette.halo,
        'text-halo-width': 1.5,
      },
    },
    {
      id: 'pm-water-labels',
      type: 'symbol',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'water',
      minzoom: 6,
      filter: ['==', ['geometry-type'], 'Point'],
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
        'text-font': ['Noto Sans Italic'],
        'text-size': 11,
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': palette.labelWater,
        'text-halo-color': palette.water,
        'text-halo-width': 1.2,
      },
    },
    {
      id: 'pm-pois-landmarks',
      type: 'symbol',
      source: PROTOMAPS_VECTOR_SOURCE_ID,
      'source-layer': 'pois',
      minzoom: isHistorical ? 11.5 : 13,
      filter: [
        'in',
        ['get', 'kind'],
        [
          'literal',
          [
            'attraction',
            'landmark',
            'memorial',
            'artwork',
            'park',
            'national_park',
            'viewpoint',
            'station',
            'parking',
            'information',
          ],
        ],
      ],
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10.5, 15, 12.5],
        'text-max-width': 10,
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': palette.labelPoi,
        'text-halo-color': palette.halo,
        'text-halo-width': 1.5,
      },
    },
  ]

  const style: StyleSpecification = {
    version: 8,
    name: `Wright Travel Guide Offline Protomaps (${effectiveStyleId})`,
    glyphs,
    sources: {
      [PROTOMAPS_VECTOR_SOURCE_ID]: {
        type: 'vector',
        url: normalizedPmtilesUrl,
        attribution:
          '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> (ODbL 1.0) · Basemap by <a href="https://protomaps.com">Protomaps</a>',
      },
    },
    layers,
  }

  const validation = validateProtomapsOfflineStyle(style, { env: options.env })
  return {
    style,
    effectiveStyleId,
    mode: 'protomaps-pmtiles',
    fallbackNotice,
    validation,
  }
}
