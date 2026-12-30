import type { LayerSpecification, StyleSpecification } from 'maplibre-gl'

export type BaseStyleId = 'atlas' | 'satellite' | 'terrain' | 'historical'

export type SatelliteConfig = {
  tileUrl: string
  attribution: string
  license: string
  maxZoom: number
  tileSize: number
  imagerySource: 'eox-sentinel2-2016' | 'custom-highres'
  offlineEligible: boolean
  onlineOnly: boolean
}

export type MapStyleDefinition = {
  id: BaseStyleId
  label: string
  description: string
  styleUrl: string
  attribution: string
  license: string
  supports3D: boolean
  supports3DTerrain: boolean
  supports3DBuildings: boolean
  offlineEligible: boolean
  onlineOnly: boolean
  imagerySource?: SatelliteConfig['imagerySource']
  transformStyle: (previous: StyleSpecification | undefined, next: StyleSpecification) => StyleSpecification
}

export const OPENFREEMAP_LIBERTY_URL = 'https://tiles.openfreemap.org/styles/liberty'
export const DEFAULT_BASE_STYLE: BaseStyleId = 'atlas'

export const EOX_SENTINEL2_2016_TILE_URL =
  'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg'
export const EOX_SENTINEL2_2016_ATTRIBUTION =
  '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by <a href="https://eox.at">EOX IT Services GmbH</a> (Contains modified Copernicus Sentinel data 2016 &amp; 2017)'

export const MAPTERHORN_TILE_URL = 'mapterhorn://tiles.mapterhorn.com/{z}/{x}/{y}.webp'
export const MAPTERHORN_TILEJSON_URL = 'https://tiles.mapterhorn.com/tilejson.json'
export const MAPTERHORN_ATTRIBUTION =
  '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>'

export const SATELLITE_SOURCE_ID = 'satellite-imagery'
export const SATELLITE_UNDERLAY_SOURCE_ID = 'satellite-imagery-underlay'
export const SATELLITE_UNDERLAY_MAXZOOM = 7
export const MAPTERHORN_HILLSHADE_SOURCE_ID = 'mapterhorn-hillshade'
export const MAPTERHORN_UNDERLAY_SOURCE_ID = 'mapterhorn-hillshade-underlay'
export const MAPTERHORN_UNDERLAY_MAXZOOM = 8

export const ATLAS_PALETTE = {
  paper: '#f5f2e6',
  water: '#c2dde8',
  waterShore: '#9ac0d0',
  river: '#8dbcd0',
  wood: '#cadcc0',
  grass: '#dde6ca',
  park: '#cde0be',
  parkOutline: '#8fb384',
  residential: '#ece7d6',
  sand: '#efe8d2',
  wetland: '#cde0d8',
  ice: '#eef4f5',
  building: '#e3ddd0',
  buildingOutline: '#ccc4b4',
  borderCountry: '#8b8d82',
  borderRegion: '#b2b0a2',
  roadMotorway: '#e6c893',
  roadMotorwayCasing: '#c7a46c',
  roadPrimary: '#efe0c2',
  roadPrimaryCasing: '#cfc0a3',
  roadSecondary: '#f8f3e6',
  roadSecondaryCasing: '#d6cebe',
  roadMinor: '#fdfcf8',
  roadMinorCasing: '#dcd6c8',
  roadPath: '#8f8472',
  rail: '#a8a499',
  labelCountry: '#4a5a64',
  labelState: '#737f84',
  labelCity: '#233746',
  labelTown: '#3d4f5c',
  labelVillage: '#566773',
  labelWater: '#4a7589',
  labelRoad: '#586269',
  labelPoi: '#3b4e5a',
  halo: '#f7f4e8',
} as const

export const HISTORICAL_PALETTE = {
  paper: '#f2ead9',
  water: '#c8d6d9',
  waterShore: '#94aab0',
  river: '#8ea8b0',
  wood: '#d5dbc4',
  grass: '#e5e3cf',
  park: '#d9dfc7',
  parkOutline: '#9aa485',
  residential: '#e9dfc9',
  building: '#ddd1bc',
  buildingOutline: '#bfb096',
  borderCountry: '#6f5e4b',
  borderRegion: '#a3937f',
  roadMajor: '#e3d5bc',
  roadMajorCasing: '#c3b296',
  roadMinor: '#efe6d4',
  roadMinorCasing: '#cfc1a9',
  roadPath: '#7a5a3a',
  labelHistoric: '#6e2b14',
  labelPlace: '#3b2e21',
  labelMuted: '#6b5c4d',
  labelWater: '#436470',
  halo: '#f6efe0',
} as const

export const HISTORIC_POI_CLASSES = [
  'castle',
  'ruins',
  'archaeological_site',
  'monument',
  'memorial',
  'palace',
  'fort',
  'city_gate',
  'battlefield',
  'museum',
  'attraction',
  'place_of_worship',
  'cathedral',
  'monastery',
  'abbey',
  'wayside_shrine',
  'heritage',
] as const

type MutableLayer = LayerSpecification & {
  minzoom?: number
  maxzoom?: number
  paint?: Record<string, unknown>
  layout?: Record<string, unknown>
  'source-layer'?: string
  filter?: unknown
}

function readViteEnv(): Record<string, string | undefined> {
  try {
    const metaEnv = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
    if (metaEnv && typeof metaEnv === 'object') return metaEnv
  } catch {
    // Running outside Vite (e.g. Node unit tests)
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  return proc?.env ?? {}
}

/**
 * Resolves the Satellite raster imagery configuration.
 * - Default: EOX Sentinel-2 Cloudless 2016 (CC BY 4.0, offline-eligible, ~10 m resolution)
 * - Optional override via VITE_SATELLITE_TILE_URL: flagged online-only and strictly excluded
 *   from offline region packs unless a separately cleared archive is used.
 */
export function resolveSatelliteConfig(
  env: Record<string, string | undefined> = readViteEnv(),
): SatelliteConfig {
  const customUrl = String(env?.VITE_SATELLITE_TILE_URL ?? '').trim()
  if (customUrl && /\{z\}/.test(customUrl) && /\{x\}/.test(customUrl) && /\{y\}/.test(customUrl)) {
    const rawZoom = Number(env?.VITE_SATELLITE_MAX_ZOOM)
    const maxZoom = Number.isFinite(rawZoom) && rawZoom >= 10 && rawZoom <= 20 ? rawZoom : 18
    const customAttribution = String(env?.VITE_SATELLITE_ATTRIBUTION ?? '').trim()
    return {
      tileUrl: customUrl,
      attribution:
        customAttribution || 'High-resolution satellite imagery (online only; see provider terms)',
      license: 'Configured imagery provider (online-only)',
      maxZoom,
      tileSize: 256,
      imagerySource: 'custom-highres',
      offlineEligible: false,
      onlineOnly: true,
    }
  }

  return {
    tileUrl: EOX_SENTINEL2_2016_TILE_URL,
    attribution: EOX_SENTINEL2_2016_ATTRIBUTION,
    license: 'CC BY 4.0',
    maxZoom: 14,
    tileSize: 256,
    imagerySource: 'eox-sentinel2-2016',
    offlineEligible: true,
    onlineOnly: false,
  }
}

function cloneLayer(rawLayer: LayerSpecification): MutableLayer {
  return {
    ...rawLayer,
    ...(rawLayer.paint ? { paint: { ...rawLayer.paint } } : {}),
    ...(rawLayer.layout ? { layout: { ...rawLayer.layout } } : {}),
  } as MutableLayer
}

function setZoomRange(layer: MutableLayer, minzoom?: number, maxzoom?: number) {
  if (minzoom !== undefined) layer.minzoom = minzoom
  if (maxzoom !== undefined) layer.maxzoom = maxzoom
}

function applyAtlasLayer(rawLayer: LayerSpecification): LayerSpecification {
  const layer = cloneLayer(rawLayer)
  const id = layer.id
  const sourceLayer = layer['source-layer']

  if (layer.type === 'background') {
    layer.paint = { 'background-color': ATLAS_PALETTE.paper }
    return layer
  }

  if (id === 'natural_earth' && layer.type === 'raster') {
    layer.layout = { ...layer.layout, visibility: 'visible' }
    layer.minzoom = 0
    // OpenFreeMap Natural Earth tiles stop at z6; z7 requests 404.
    layer.maxzoom = 6
    layer.paint = {
      ...layer.paint,
      'raster-opacity': ['interpolate', ['linear'], ['zoom'], 0, 0.34, 4.5, 0.24, 6, 0],
      'raster-saturation': -0.65,
      'raster-contrast': -0.08,
      'raster-brightness-min': 0.14,
    }
    return layer
  }

  if (id === 'water' && layer.type === 'fill') {
    layer.paint = {
      ...layer.paint,
      'fill-color': ATLAS_PALETTE.water,
      'fill-outline-color': ATLAS_PALETTE.waterShore,
    }
    return layer
  }

  if (sourceLayer === 'waterway' && layer.type === 'line') {
    if (id === 'waterway_river') {
      setZoomRange(layer, 3)
      layer.paint = {
        ...layer.paint,
        'line-color': ATLAS_PALETTE.river,
        'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.6, 7, 1.3, 12, 2.4, 15, 3.6],
      }
    } else {
      setZoomRange(layer, 9)
      layer.paint = {
        ...layer.paint,
        'line-color': ATLAS_PALETTE.river,
        'line-opacity': 0.8,
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 13, 1.2, 16, 2],
      }
    }
    return layer
  }

  if (layer.type === 'fill') {
    if (id === 'landcover_wood') {
      setZoomRange(layer, 5.5)
      layer.paint = {
        ...layer.paint,
        'fill-color': ATLAS_PALETTE.wood,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 5.5, 0.18, 8, 0.55, 13, 0.68],
      }
      return layer
    }
    if (id === 'landcover_grass') {
      setZoomRange(layer, 7)
      layer.paint = {
        ...layer.paint,
        'fill-color': ATLAS_PALETTE.grass,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.2, 11, 0.45],
      }
      return layer
    }
    if (id === 'park') {
      setZoomRange(layer, 6)
      layer.paint = {
        ...layer.paint,
        'fill-color': ATLAS_PALETTE.park,
        'fill-outline-color': ATLAS_PALETTE.parkOutline,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.28, 10, 0.52, 14, 0.62],
      }
      return layer
    }
    if (id === 'landuse_residential') {
      setZoomRange(layer, 8, 13)
      layer.paint = {
        ...layer.paint,
        'fill-color': ATLAS_PALETTE.residential,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.25, 11, 0.48, 13, 0.12],
      }
      return layer
    }
    if (id === 'landcover_sand') {
      setZoomRange(layer, 7)
      layer.paint = { ...layer.paint, 'fill-color': ATLAS_PALETTE.sand, 'fill-opacity': 0.55 }
      return layer
    }
    if (id === 'landcover_wetland') {
      setZoomRange(layer, 10)
      layer.paint = { ...layer.paint, 'fill-color': ATLAS_PALETTE.wetland, 'fill-opacity': 0.5 }
      return layer
    }
    if (id === 'landcover_ice') {
      layer.paint = { ...layer.paint, 'fill-color': ATLAS_PALETTE.ice, 'fill-opacity': 0.75 }
      return layer
    }
    if (id === 'building') {
      layer.minzoom = 13
      delete layer.maxzoom
      layer.paint = {
        ...layer.paint,
        'fill-color': ATLAS_PALETTE.building,
        'fill-outline-color': ATLAS_PALETTE.buildingOutline,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0.45, 15, 0.82],
      }
      return layer
    }
  }

  if (id === 'building-3d') {
    layer.minzoom = 14.5
    layer.layout = { ...layer.layout, visibility: 'none' }
    layer.paint = {
      ...layer.paint,
      'fill-extrusion-color': ATLAS_PALETTE.building,
      'fill-extrusion-opacity': 0.82,
    }
    return layer
  }

  if (sourceLayer === 'boundary' && layer.type === 'line') {
    if (id === 'boundary_2' || id === 'boundary_disputed') {
      layer.paint = {
        ...layer.paint,
        'line-color': ATLAS_PALETTE.borderCountry,
        'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.65, 6, 1.15, 10, 1.7],
        'line-opacity': 0.85,
      }
    } else {
      setZoomRange(layer, 6)
      layer.paint = {
        ...layer.paint,
        'line-color': ATLAS_PALETTE.borderRegion,
        'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.45, 10, 0.9],
        'line-dasharray': [3, 2],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.35, 9, 0.75],
      }
    }
    return layer
  }

  if (id === 'park_outline' && layer.type === 'line') {
    setZoomRange(layer, 8)
    layer.paint = {
      ...layer.paint,
      'line-color': ATLAS_PALETTE.parkOutline,
      'line-width': 0.8,
      'line-opacity': 0.65,
    }
    return layer
  }

  if (sourceLayer === 'transportation' && layer.type === 'line') {
    const isCasing = id.includes('casing')
    const isTunnel = id.startsWith('tunnel_')
    if (id.includes('motorway')) {
      setZoomRange(layer, 6)
      layer.paint = {
        ...layer.paint,
        'line-color': isCasing ? ATLAS_PALETTE.roadMotorwayCasing : ATLAS_PALETTE.roadMotorway,
        'line-width': isCasing
          ? ['interpolate', ['linear'], ['zoom'], 6, 1.2, 10, 2.8, 14, 5.6, 17, 9.5]
          : ['interpolate', ['linear'], ['zoom'], 6, 0.65, 10, 1.7, 14, 4.0, 17, 7.6],
        ...(isTunnel ? { 'line-opacity': 0.55 } : {}),
      }
      return layer
    }
    if (id.includes('trunk_primary')) {
      setZoomRange(layer, 7)
      layer.paint = {
        ...layer.paint,
        'line-color': isCasing ? ATLAS_PALETTE.roadPrimaryCasing : ATLAS_PALETTE.roadPrimary,
        'line-width': isCasing
          ? ['interpolate', ['linear'], ['zoom'], 7, 1.0, 11, 2.4, 15, 5.2, 17, 8.2]
          : ['interpolate', ['linear'], ['zoom'], 7, 0.55, 11, 1.45, 15, 3.6, 17, 6.4],
        ...(isTunnel ? { 'line-opacity': 0.55 } : {}),
      }
      return layer
    }
    if (id.includes('secondary_tertiary')) {
      setZoomRange(layer, 8.5)
      layer.paint = {
        ...layer.paint,
        'line-color': isCasing ? ATLAS_PALETTE.roadSecondaryCasing : ATLAS_PALETTE.roadSecondary,
        'line-width': isCasing
          ? ['interpolate', ['linear'], ['zoom'], 8.5, 0.9, 12, 2.0, 15, 4.4, 17, 7.2]
          : ['interpolate', ['linear'], ['zoom'], 8.5, 0.45, 12, 1.2, 15, 3.0, 17, 5.6],
        ...(isTunnel ? { 'line-opacity': 0.55 } : {}),
      }
      return layer
    }
    if (id.includes('minor') || id.includes('street') || id.includes('service_track') || id.includes('link')) {
      setZoomRange(layer, 11.5)
      layer.paint = {
        ...layer.paint,
        'line-color': isCasing ? ATLAS_PALETTE.roadMinorCasing : ATLAS_PALETTE.roadMinor,
        'line-width': isCasing
          ? ['interpolate', ['linear'], ['zoom'], 11.5, 0.9, 14, 2.4, 17, 5.4]
          : ['interpolate', ['linear'], ['zoom'], 11.5, 0.5, 14, 1.45, 17, 4.0],
        ...(isTunnel ? { 'line-opacity': 0.5 } : {}),
      }
      return layer
    }
    if (id.includes('path_pedestrian')) {
      setZoomRange(layer, 12.8)
      layer.paint = {
        ...layer.paint,
        'line-color': isCasing ? ATLAS_PALETTE.halo : ATLAS_PALETTE.roadPath,
        'line-width': isCasing
          ? ['interpolate', ['linear'], ['zoom'], 12.8, 1.2, 16, 2.8]
          : ['interpolate', ['linear'], ['zoom'], 12.8, 0.75, 16, 1.6],
        ...(isCasing ? {} : { 'line-dasharray': [2.2, 1.6] }),
        'line-opacity': 0.85,
      }
      return layer
    }
    if (id.includes('rail')) {
      setZoomRange(layer, 9.5)
      layer.paint = {
        ...layer.paint,
        'line-color': ATLAS_PALETTE.rail,
        'line-opacity': 0.6,
      }
      return layer
    }
  }

  if (layer.type === 'symbol') {
    if (sourceLayer === 'place') {
      if (id.startsWith('label_country')) {
        layer.layout = {
          ...layer.layout,
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.14,
          'text-size': ['interpolate', ['linear'], ['zoom'], 2, 10, 5, 12.5, 8, 14],
          'text-padding': 6,
          'text-allow-overlap': false,
        }
        layer.paint = {
          ...layer.paint,
          'text-color': ATLAS_PALETTE.labelCountry,
          'text-halo-color': ATLAS_PALETTE.halo,
          'text-halo-width': 1.6,
        }
        return layer
      }
      if (id === 'label_state') {
        setZoomRange(layer, 5, 8.5)
        layer.layout = {
          ...layer.layout,
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.1,
          'text-size': ['interpolate', ['linear'], ['zoom'], 5, 9.5, 8, 11],
          'text-padding': 8,
          'text-allow-overlap': false,
        }
        layer.paint = {
          ...layer.paint,
          'text-color': ATLAS_PALETTE.labelState,
          'text-halo-color': ATLAS_PALETTE.halo,
          'text-halo-width': 1.3,
        }
        return layer
      }
      if (id === 'label_city_capital' || id === 'label_city') {
        setZoomRange(layer, 3)
        layer.layout = {
          ...layer.layout,
          'text-size':
            id === 'label_city_capital'
              ? ['interpolate', ['linear'], ['zoom'], 3, 11, 8, 13.5, 12, 16]
              : ['interpolate', ['linear'], ['zoom'], 3, 10, 9, 12.5, 13, 15],
          'text-padding': 5,
          'text-allow-overlap': false,
        }
        layer.paint = {
          ...layer.paint,
          'text-color': ATLAS_PALETTE.labelCity,
          'text-halo-color': ATLAS_PALETTE.halo,
          'text-halo-width': 1.5,
        }
        return layer
      }
      if (id === 'label_town') {
        setZoomRange(layer, 6)
        layer.layout = {
          ...layer.layout,
          'text-size': ['interpolate', ['linear'], ['zoom'], 6, 10, 12, 12.5],
          'text-padding': 5,
          'text-allow-overlap': false,
        }
        layer.paint = {
          ...layer.paint,
          'text-color': ATLAS_PALETTE.labelTown,
          'text-halo-color': ATLAS_PALETTE.halo,
          'text-halo-width': 1.4,
        }
        return layer
      }
      if (id === 'label_village' || id === 'label_other') {
        setZoomRange(layer, id === 'label_village' ? 10 : 11)
        layer.layout = {
          ...layer.layout,
          'text-size': ['interpolate', ['linear'], ['zoom'], 10, 9.5, 14, 11.5],
          'text-padding': 4,
          'text-allow-overlap': false,
        }
        layer.paint = {
          ...layer.paint,
          'text-color': ATLAS_PALETTE.labelVillage,
          'text-halo-color': ATLAS_PALETTE.halo,
          'text-halo-width': 1.2,
        }
        return layer
      }
    }

    if (sourceLayer === 'water_name' || id === 'waterway_line_label') {
      layer.layout = {
        ...layer.layout,
        'text-padding': 6,
        'text-allow-overlap': false,
      }
      layer.paint = {
        ...layer.paint,
        'text-color': ATLAS_PALETTE.labelWater,
        'text-halo-color': ATLAS_PALETTE.water,
        'text-halo-width': 1.2,
      }
      return layer
    }

    if (sourceLayer === 'poi') {
      if (id === 'poi_r1') setZoomRange(layer, 13)
      else if (id === 'poi_r7') setZoomRange(layer, 14.5)
      else if (id === 'poi_r20') setZoomRange(layer, 16)
      else if (id === 'poi_transit') setZoomRange(layer, 13.5)

      layer.layout = {
        ...layer.layout,
        'text-padding': 4,
        'icon-padding': 3,
        'text-allow-overlap': false,
        'icon-allow-overlap': false,
      }
      layer.paint = {
        ...layer.paint,
        'text-color': ATLAS_PALETTE.labelPoi,
        'text-halo-color': ATLAS_PALETTE.halo,
        'text-halo-width': 1.3,
      }
      return layer
    }

    if (sourceLayer === 'transportation_name') {
      if (id.includes('shield')) {
        setZoomRange(layer, 9.5)
      } else if (id === 'highway-name-major') {
        setZoomRange(layer, 12.5)
      } else if (id === 'highway-name-minor') {
        setZoomRange(layer, 14)
      } else if (id === 'highway-name-path') {
        setZoomRange(layer, 14.5)
      }
      layer.layout = {
        ...layer.layout,
        'text-padding': 4,
        'text-allow-overlap': false,
      }
      layer.paint = {
        ...layer.paint,
        'text-color': ATLAS_PALETTE.labelRoad,
        'text-halo-color': ATLAS_PALETTE.halo,
        'text-halo-width': 1.3,
      }
      return layer
    }
  }

  return layer
}

export function buildAtlasStyle(style: StyleSpecification): StyleSpecification {
  const naturalEarth = style.sources?.ne2_shaded
  const sources =
    naturalEarth && naturalEarth.type === 'raster'
      ? {
          ...style.sources,
          ne2_shaded: { ...naturalEarth, maxzoom: 6 },
        }
      : style.sources
  return {
    ...style,
    sources,
    layers: style.layers.map(applyAtlasLayer),
  }
}

/**
 * Satellite style:
 * Defaults to open EOX Sentinel-2 Cloudless 2016 (CC BY 4.0, offline-eligible) or an
 * optional env-configured high-resolution online-only tile URL, with crisp high-contrast
 * place, road, boundary, and landmark labels overlaid.
 */
export function buildSatelliteStyle(
  style: StyleSpecification,
  env: Record<string, string | undefined> = readViteEnv(),
): StyleSpecification {
  const sat = resolveSatelliteConfig(env)
  const sources = {
    ...style.sources,
    [SATELLITE_UNDERLAY_SOURCE_ID]: {
      type: 'raster' as const,
      tiles: [sat.tileUrl],
      tileSize: sat.tileSize,
      minzoom: 0,
      maxzoom: Math.min(SATELLITE_UNDERLAY_MAXZOOM, sat.maxZoom),
      attribution: sat.attribution,
    },
    [SATELLITE_SOURCE_ID]: {
      type: 'raster' as const,
      tiles: [sat.tileUrl],
      tileSize: sat.tileSize,
      minzoom: 0,
      maxzoom: sat.maxZoom,
      attribution: sat.attribution,
    },
  }

  const transformed: LayerSpecification[] = []
  let insertedSatellite = false

  const insertSatelliteLayers = () => {
    if (insertedSatellite) return
    transformed.push({
      id: 'satellite-imagery-underlay-layer',
      type: 'raster',
      source: SATELLITE_UNDERLAY_SOURCE_ID,
      minzoom: 0,
      maxzoom: SATELLITE_UNDERLAY_MAXZOOM,
      paint: {
        'raster-opacity': 1,
        'raster-saturation': 0.06,
        'raster-contrast': 0.06,
        'raster-fade-duration': 0,
      },
    })
    transformed.push({
      id: 'satellite-imagery-layer',
      type: 'raster',
      source: SATELLITE_SOURCE_ID,
      minzoom: 0,
      paint: {
        'raster-opacity': 1,
        'raster-saturation': 0.06,
        'raster-contrast': 0.06,
      },
    })
    insertedSatellite = true
  }

  for (const rawLayer of style.layers) {
    const layer = cloneLayer(rawLayer)
    const id = layer.id
    const sourceLayer = layer['source-layer']

    if (layer.type === 'background') {
      layer.paint = { 'background-color': '#10212e' }
      transformed.push(layer)
      if (!style.layers.some((entry) => entry.id === 'natural_earth')) {
        insertSatelliteLayers()
      }
      continue
    }

    // Keep Natural Earth under imagery so a zoom-out still shows land while Sentinel-2 tiles arrive.
    if (id === 'natural_earth' && layer.type === 'raster') {
      layer.layout = { ...layer.layout, visibility: 'visible' }
      layer.minzoom = 0
      layer.maxzoom = 6
      layer.paint = {
        ...layer.paint,
        'raster-opacity': 1,
        'raster-fade-duration': 0,
      }
      transformed.push(layer)
      insertSatelliteLayers()
      continue
    }

    // Hide opaque basemap fills so imagery remains completely unobstructed
    if (
      layer.type === 'fill' &&
      sourceLayer !== 'building' &&
      id !== 'building'
    ) {
      layer.layout = { ...layer.layout, visibility: 'none' }
      transformed.push(layer)
      continue
    }

    if (id === 'building' && layer.type === 'fill') {
      // Subtle translucent footprints at close zoom so destinations stay legible over 10m Sentinel-2
      layer.minzoom = 14.5
      delete layer.maxzoom
      layer.paint = {
        ...layer.paint,
        'fill-color': '#f5f2e6',
        'fill-outline-color': 'rgba(255, 254, 250, 0.55)',
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0.14, 16.5, 0.24],
      }
      transformed.push(layer)
      continue
    }

    if (id === 'building-3d') {
      layer.minzoom = 14.5
      layer.layout = { ...layer.layout, visibility: 'none' }
      layer.paint = {
        ...layer.paint,
        'fill-extrusion-color': '#e9e2d2',
        'fill-extrusion-opacity': 0.72,
      }
      transformed.push(layer)
      continue
    }

    if (sourceLayer === 'boundary' && layer.type === 'line') {
      layer.paint = {
        ...layer.paint,
        'line-color': id === 'boundary_2' || id === 'boundary_disputed' ? '#f4e8c6' : 'rgba(244, 232, 198, 0.55)',
        'line-opacity': id === 'boundary_2' || id === 'boundary_disputed' ? 0.85 : 0.55,
      }
      transformed.push(layer)
      continue
    }

    if (sourceLayer === 'transportation' && layer.type === 'line') {
      const isCasing = id.includes('casing')
      if (isCasing) {
        layer.paint = { ...layer.paint, 'line-color': 'rgba(10, 22, 34, 0.65)', 'line-opacity': 0.6 }
      } else if (id.includes('motorway') || id.includes('trunk_primary')) {
        setZoomRange(layer, 7)
        layer.paint = { ...layer.paint, 'line-color': '#f5d48c', 'line-opacity': 0.72 }
      } else if (id.includes('secondary_tertiary')) {
        setZoomRange(layer, 9.5)
        layer.paint = { ...layer.paint, 'line-color': 'rgba(255, 250, 235, 0.68)', 'line-opacity': 0.65 }
      } else if (id.includes('path_pedestrian')) {
        setZoomRange(layer, 13.5)
        layer.paint = {
          ...layer.paint,
          'line-color': '#ffe8b8',
          'line-dasharray': [2.2, 1.6],
          'line-opacity': 0.82,
        }
      } else {
        setZoomRange(layer, 13)
        layer.paint = { ...layer.paint, 'line-color': 'rgba(255, 254, 250, 0.52)', 'line-opacity': 0.5 }
      }
      transformed.push(layer)
      continue
    }

    if (sourceLayer === 'waterway' && layer.type === 'line') {
      setZoomRange(layer, 8)
      layer.paint = { ...layer.paint, 'line-color': 'rgba(147, 209, 235, 0.65)', 'line-opacity': 0.5 }
      transformed.push(layer)
      continue
    }

    if (layer.type === 'symbol') {
      if (sourceLayer === 'poi') {
        if (id === 'poi_r1') setZoomRange(layer, 13)
        else if (id === 'poi_r7') setZoomRange(layer, 14.5)
        else if (id === 'poi_r20') setZoomRange(layer, 16)
      }
      layer.layout = {
        ...layer.layout,
        'text-padding': 5,
        'text-allow-overlap': false,
      }
      layer.paint = {
        ...layer.paint,
        'text-color': sourceLayer === 'water_name' ? '#c8ecfa' : '#ffffff',
        'text-halo-color': 'rgba(9, 22, 34, 0.9)',
        'text-halo-width': 2,
        'text-halo-blur': 0.4,
      }
      transformed.push(layer)
      continue
    }

    transformed.push(layer)
  }

  if (!insertedSatellite) {
    transformed.unshift(
      {
        id: 'satellite-imagery-underlay-layer',
        type: 'raster',
        source: SATELLITE_UNDERLAY_SOURCE_ID,
        minzoom: 0,
        paint: { 'raster-opacity': 1, 'raster-fade-duration': 0 },
      },
      {
        id: 'satellite-imagery-layer',
        type: 'raster',
        source: SATELLITE_SOURCE_ID,
        minzoom: 0,
        paint: { 'raster-opacity': 1 },
      },
    )
  }

  return {
    ...style,
    sources,
    layers: transformed,
  }
}

/**
 * Generates stepped elevation contour bands rendered natively via MapLibre's GPU
 * `color-relief` layer directly from Mapterhorn Terrarium DEM tiles (zero extra tile requests).
 */
export function buildContourColorRamp(): unknown[] {
  const transparent = 'rgba(110, 78, 46, 0)'
  const major = 'rgba(110, 78, 46, 0.42)'
  const minor = 'rgba(128, 96, 62, 0.24)'
  const stops: unknown[] = ['interpolate', ['linear'], ['elevation'], -50, transparent]

  const elevations = [
    100, 200, 300, 400, 500, 600, 750, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 2750, 3000,
    3500, 4000, 4500,
  ]
  for (const elev of elevations) {
    const isMajor = elev % 500 === 0
    const bandHalf = elev >= 1000 ? 7 : 4
    stops.push(elev - bandHalf, transparent)
    stops.push(elev, isMajor ? major : minor)
    stops.push(elev + bandHalf, transparent)
  }
  return stops
}

/**
 * Terrain style:
 * Uses Mapterhorn open elevation tiles (Terrarium encoding, 512px) for hypsometric tinting,
 * multidirectional hillshade relief, zoom-gated contour bands, and prominent walking trails.
 */
export function buildTerrainStyle(style: StyleSpecification): StyleSpecification {
  const atlas = buildAtlasStyle(style)
  const sources = {
    ...atlas.sources,
    [MAPTERHORN_UNDERLAY_SOURCE_ID]: {
      type: 'raster-dem' as const,
      tiles: [MAPTERHORN_TILE_URL],
      encoding: 'terrarium' as const,
      tileSize: 512,
      minzoom: 2,
      maxzoom: MAPTERHORN_UNDERLAY_MAXZOOM,
      attribution: MAPTERHORN_ATTRIBUTION,
    },
    [MAPTERHORN_HILLSHADE_SOURCE_ID]: {
      type: 'raster-dem' as const,
      tiles: [MAPTERHORN_TILE_URL],
      encoding: 'terrarium' as const,
      tileSize: 512,
      minzoom: 2,
      maxzoom: 15,
      attribution: MAPTERHORN_ATTRIBUTION,
    },
  }

  const terrainLayers: LayerSpecification[] = [
    {
      id: 'terrain-hypsometric-underlay',
      type: 'color-relief',
      source: MAPTERHORN_UNDERLAY_SOURCE_ID,
      minzoom: 3,
      maxzoom: MAPTERHORN_UNDERLAY_MAXZOOM,
      paint: {
        'color-relief-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.22, 8, 0.34, 13, 0.28],
        'color-relief-color': [
          'interpolate',
          ['linear'],
          ['elevation'],
          0,
          '#e9eedf',
          200,
          '#dfe6cf',
          600,
          '#e7e1c4',
          1200,
          '#dec8a4',
          1800,
          '#d3b48c',
          2500,
          '#d8cfc4',
          3400,
          '#f3f5f6',
        ],
      },
    } as unknown as LayerSpecification,
    {
      id: 'terrain-hillshade-underlay',
      type: 'hillshade',
      source: MAPTERHORN_UNDERLAY_SOURCE_ID,
      minzoom: 3,
      maxzoom: MAPTERHORN_UNDERLAY_MAXZOOM,
      paint: {
        'hillshade-method': 'multidirectional',
        'hillshade-exaggeration': 0.48,
        'hillshade-shadow-color': ['#4d4336', '#3d4c54', '#5c4b39', '#473e34'],
        'hillshade-highlight-color': ['#fffdf5', '#f7f4e8', '#fff8e6', '#ffffff'],
        'hillshade-illumination-direction': [270, 315, 0, 45],
        'hillshade-illumination-altitude': [35, 42, 35, 30],
      },
    } as unknown as LayerSpecification,
    {
      id: 'terrain-hypsometric',
      type: 'color-relief',
      source: MAPTERHORN_HILLSHADE_SOURCE_ID,
      minzoom: 3,
      paint: {
        'color-relief-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.22, 8, 0.34, 13, 0.28],
        'color-relief-color': [
          'interpolate',
          ['linear'],
          ['elevation'],
          0,
          '#e9eedf',
          200,
          '#dfe6cf',
          600,
          '#e7e1c4',
          1200,
          '#dec8a4',
          1800,
          '#d3b48c',
          2500,
          '#d8cfc4',
          3400,
          '#f3f5f6',
        ],
      },
    } as unknown as LayerSpecification,
    {
      id: 'terrain-hillshade',
      type: 'hillshade',
      source: MAPTERHORN_HILLSHADE_SOURCE_ID,
      minzoom: 3,
      paint: {
        'hillshade-method': 'multidirectional',
        'hillshade-exaggeration': 0.48,
        'hillshade-shadow-color': ['#4d4336', '#3d4c54', '#5c4b39', '#473e34'],
        'hillshade-highlight-color': ['#fffdf5', '#f7f4e8', '#fff8e6', '#ffffff'],
        'hillshade-illumination-direction': [270, 315, 0, 45],
        'hillshade-illumination-altitude': [35, 42, 35, 30],
      },
    } as unknown as LayerSpecification,
    {
      id: 'terrain-contours',
      type: 'color-relief',
      source: MAPTERHORN_HILLSHADE_SOURCE_ID,
      minzoom: 9,
      paint: {
        'color-relief-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0.4, 12, 0.78],
        'color-relief-color': buildContourColorRamp(),
      },
    } as unknown as LayerSpecification,
  ]

  const out: LayerSpecification[] = []
  let insertedTerrain = false

  for (const rawLayer of atlas.layers) {
    const layer = cloneLayer(rawLayer)
    const id = layer.id
    const sourceLayer = layer['source-layer']

    // Slightly soften landcover fills so Mapterhorn relief & contours read clearly beneath
    if (
      layer.type === 'fill' &&
      (id === 'landcover_wood' || id === 'landcover_grass' || id === 'park')
    ) {
      layer.paint = {
        ...layer.paint,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.16, 11, 0.34],
      }
    }

    // Emphasize walking trails, mountain tracks, and footpath names
    if (sourceLayer === 'transportation' && layer.type === 'line') {
      const isCasing = id.includes('casing')
      if (id.includes('path_pedestrian')) {
        setZoomRange(layer, 10.5)
        layer.paint = {
          ...layer.paint,
          'line-color': isCasing ? '#faf6ea' : '#7b4322',
          'line-width': isCasing
            ? ['interpolate', ['linear'], ['zoom'], 10.5, 1.8, 15, 3.8]
            : ['interpolate', ['linear'], ['zoom'], 10.5, 1.0, 15, 2.2],
          ...(isCasing ? {} : { 'line-dasharray': [2.6, 1.5] }),
          'line-opacity': 0.94,
        }
      } else if (id.includes('service_track')) {
        setZoomRange(layer, 11)
        layer.paint = {
          ...layer.paint,
          'line-color': isCasing ? '#f8f4e8' : '#956a42',
          'line-width': isCasing
            ? ['interpolate', ['linear'], ['zoom'], 11, 1.4, 15, 3.2]
            : ['interpolate', ['linear'], ['zoom'], 11, 0.8, 15, 1.8],
          ...(isCasing ? {} : { 'line-dasharray': [3.4, 1.6] }),
          'line-opacity': 0.86,
        }
      }
    }

    if (id === 'highway-name-path' && layer.type === 'symbol') {
      setZoomRange(layer, 12.5)
      layer.paint = {
        ...layer.paint,
        'text-color': '#5d341a',
        'text-halo-color': '#fbf8ee',
        'text-halo-width': 1.6,
      }
    }

    out.push(layer)

    // Place Mapterhorn hypsometric + hillshade + contours right above landcover/park fills and below water/roads
    if (!insertedTerrain && (id === 'landcover_wetland' || id === 'park' || id === 'natural_earth')) {
      if (id === 'landcover_wetland' || !atlas.layers.some((l) => l.id === 'landcover_wetland')) {
        out.push(...terrainLayers)
        insertedTerrain = true
      }
    }
  }

  if (!insertedTerrain) {
    out.splice(Math.min(1, out.length), 0, ...terrainLayers)
  }

  return {
    ...atlas,
    sources,
    layers: out,
  }
}

/**
 * Historical style:
 * Highlights historic landmarks, archaeological sites, and verified heritage boundaries
 * over a warm parchment, restrained modern reference map.
 */
export function buildHistoricalStyle(style: StyleSpecification): StyleSpecification {
  const atlas = buildAtlasStyle(style)
  const out: LayerSpecification[] = []
  let poiSourceName = 'openmaptiles'
  let insertedHistoricPoi = false

  for (const rawLayer of atlas.layers) {
    const layer = cloneLayer(rawLayer)
    const id = layer.id
    const sourceLayer = layer['source-layer']

    if (sourceLayer === 'poi' && 'source' in layer && typeof layer.source === 'string') {
      poiSourceName = layer.source
    }

    if (layer.type === 'background') {
      layer.paint = { 'background-color': HISTORICAL_PALETTE.paper }
      out.push(layer)
      continue
    }

    if (id === 'water' && layer.type === 'fill') {
      layer.paint = {
        ...layer.paint,
        'fill-color': HISTORICAL_PALETTE.water,
        'fill-outline-color': HISTORICAL_PALETTE.waterShore,
      }
      out.push(layer)
      continue
    }

    if (sourceLayer === 'waterway' && layer.type === 'line') {
      layer.paint = { ...layer.paint, 'line-color': HISTORICAL_PALETTE.river }
      out.push(layer)
      continue
    }

    if (layer.type === 'fill') {
      if (id === 'landcover_wood') {
        layer.paint = { ...layer.paint, 'fill-color': HISTORICAL_PALETTE.wood }
      } else if (id === 'landcover_grass') {
        layer.paint = { ...layer.paint, 'fill-color': HISTORICAL_PALETTE.grass }
      } else if (id === 'park') {
        layer.paint = {
          ...layer.paint,
          'fill-color': HISTORICAL_PALETTE.park,
          'fill-outline-color': HISTORICAL_PALETTE.parkOutline,
        }
      } else if (id === 'landuse_residential') {
        layer.paint = { ...layer.paint, 'fill-color': HISTORICAL_PALETTE.residential }
      } else if (id === 'building') {
        layer.minzoom = 13
        layer.paint = {
          ...layer.paint,
          'fill-color': HISTORICAL_PALETTE.building,
          'fill-outline-color': HISTORICAL_PALETTE.buildingOutline,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0.5, 15, 0.86],
        }
      }
      out.push(layer)
      continue
    }

    if (sourceLayer === 'boundary' && layer.type === 'line') {
      layer.paint = {
        ...layer.paint,
        'line-color':
          id === 'boundary_2' || id === 'boundary_disputed'
            ? HISTORICAL_PALETTE.borderCountry
            : HISTORICAL_PALETTE.borderRegion,
      }
      out.push(layer)
      continue
    }

    if (sourceLayer === 'transportation' && layer.type === 'line') {
      const isCasing = id.includes('casing')
      if (id.includes('path_pedestrian')) {
        setZoomRange(layer, 12.5)
        layer.paint = {
          ...layer.paint,
          'line-color': isCasing ? HISTORICAL_PALETTE.halo : HISTORICAL_PALETTE.roadPath,
          'line-opacity': 0.82,
        }
      } else if (id.includes('motorway') || id.includes('trunk_primary')) {
        // Restrained modern arterial weights so heritage boundaries and monuments stay primary
        layer.paint = {
          ...layer.paint,
          'line-color': isCasing ? HISTORICAL_PALETTE.roadMajorCasing : HISTORICAL_PALETTE.roadMajor,
          'line-opacity': 0.72,
        }
      } else {
        layer.paint = {
          ...layer.paint,
          'line-color': isCasing ? HISTORICAL_PALETTE.roadMinorCasing : HISTORICAL_PALETTE.roadMinor,
          'line-opacity': 0.68,
        }
      }
      out.push(layer)
      continue
    }

    if (layer.type === 'symbol') {
      if (sourceLayer === 'poi') {
        // Insert dedicated historic & archaeological landmark emphasis layer right before standard POIs
        if (!insertedHistoricPoi) {
          out.push({
            id: 'historical-poi-landmarks',
            type: 'symbol',
            source: poiSourceName,
            'source-layer': 'poi',
            minzoom: 11.5,
            filter: [
              'any',
              ['in', ['get', 'subclass'], ['literal', [...HISTORIC_POI_CLASSES]]],
              ['in', ['get', 'class'], ['literal', ['historic', 'castle', 'museum', 'attraction', 'place_of_worship']]],
            ],
            layout: {
              'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
              'text-font': ['Noto Sans Bold'],
              'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 10.5, 15, 12.5],
              'text-max-width': 11,
              'text-padding': 4,
              'text-allow-overlap': false,
            },
            paint: {
              'text-color': HISTORICAL_PALETTE.labelHistoric,
              'text-halo-color': HISTORICAL_PALETTE.halo,
              'text-halo-width': 1.8,
            },
          } as unknown as LayerSpecification)
          insertedHistoricPoi = true
        }

        // Mute commercial/modern POIs to keep historic/archaeological landmarks clear
        if (id === 'poi_r20') setZoomRange(layer, 16.5)
        else if (id === 'poi_r7') setZoomRange(layer, 15.5)
        layer.paint = {
          ...layer.paint,
          'text-color': HISTORICAL_PALETTE.labelMuted,
          'text-halo-color': HISTORICAL_PALETTE.halo,
          'text-opacity': 0.72,
        }
        out.push(layer)
        continue
      }

      if (sourceLayer === 'place') {
        layer.paint = {
          ...layer.paint,
          'text-color': id.startsWith('label_city')
            ? HISTORICAL_PALETTE.labelPlace
            : HISTORICAL_PALETTE.labelMuted,
          'text-halo-color': HISTORICAL_PALETTE.halo,
        }
      } else if (sourceLayer === 'water_name') {
        layer.paint = {
          ...layer.paint,
          'text-color': HISTORICAL_PALETTE.labelWater,
          'text-halo-color': HISTORICAL_PALETTE.water,
        }
      } else {
        layer.paint = {
          ...layer.paint,
          'text-color': HISTORICAL_PALETTE.labelMuted,
          'text-halo-color': HISTORICAL_PALETTE.halo,
        }
      }
      out.push(layer)
      continue
    }

    out.push(layer)
  }

  return {
    ...atlas,
    layers: out,
  }
}

function createDefaultStyles(
  env: Record<string, string | undefined> = readViteEnv(),
): Map<BaseStyleId, MapStyleDefinition> {
  const sat = resolveSatelliteConfig(env)
  return new Map<BaseStyleId, MapStyleDefinition>([
    [
      'atlas',
      {
        id: 'atlas',
        label: 'Atlas',
        description:
          'Progressive cartographic reference map with muted relief and heritage hierarchy.',
        styleUrl: OPENFREEMAP_LIBERTY_URL,
        attribution: '© OpenStreetMap contributors, © OpenMapTiles, OpenFreeMap',
        license: 'ODbL 1.0 / CC BY',
        supports3D: true,
        supports3DTerrain: true,
        supports3DBuildings: true,
        offlineEligible: true,
        onlineOnly: false,
        transformStyle: (_previous, next) => buildAtlasStyle(next),
      },
    ],
    [
      'satellite',
      {
        id: 'satellite',
        label: 'Satellite',
        description: sat.onlineOnly
          ? 'Configured high-resolution satellite imagery (online only) with crisp place and landmark labels.'
          : 'EOX Sentinel-2 Cloudless 2016 imagery (CC BY 4.0, offline-safe) with legible place and road labels.',
        styleUrl: OPENFREEMAP_LIBERTY_URL,
        attribution: `${sat.attribution} · Labels © OpenStreetMap contributors`,
        license: sat.license,
        supports3D: true,
        supports3DTerrain: true,
        supports3DBuildings: true,
        offlineEligible: sat.offlineEligible,
        onlineOnly: sat.onlineOnly,
        imagerySource: sat.imagerySource,
        transformStyle: (_previous, next) => buildSatelliteStyle(next, env),
      },
    ],
    [
      'terrain',
      {
        id: 'terrain',
        label: 'Terrain',
        description:
          'Mapterhorn shaded hillshade relief, elevation contours, and highlighted walking trails.',
        styleUrl: OPENFREEMAP_LIBERTY_URL,
        attribution: `${MAPTERHORN_ATTRIBUTION} · Map data © OpenStreetMap contributors`,
        license: 'Open DEM (CC BY / permissive) & ODbL 1.0',
        supports3D: true,
        supports3DTerrain: true,
        supports3DBuildings: true,
        offlineEligible: true,
        onlineOnly: false,
        transformStyle: (_previous, next) => buildTerrainStyle(next),
      },
    ],
    [
      'historical',
      {
        id: 'historical',
        label: 'Historical',
        description:
          'Historic landmarks, archaeological sites, and heritage boundaries on a restrained parchment reference map.',
        styleUrl: OPENFREEMAP_LIBERTY_URL,
        attribution: '© OpenStreetMap contributors, © OpenMapTiles, OpenFreeMap',
        license: 'ODbL 1.0 / CC BY',
        supports3D: true,
        supports3DTerrain: true,
        supports3DBuildings: true,
        offlineEligible: true,
        onlineOnly: false,
        transformStyle: (_previous, next) => buildHistoricalStyle(next),
      },
    ],
  ])
}

const styleRegistry = createDefaultStyles()

export function registerBaseStyle(definition: MapStyleDefinition): void {
  styleRegistry.set(definition.id, definition)
}

export function getBaseStyle(id: BaseStyleId = DEFAULT_BASE_STYLE): MapStyleDefinition {
  return styleRegistry.get(id) ?? styleRegistry.get(DEFAULT_BASE_STYLE)!
}

export function listBaseStyles(): MapStyleDefinition[] {
  return [...styleRegistry.values()]
}

export function createBaseStyleRegistry(
  env: Record<string, string | undefined>,
): MapStyleDefinition[] {
  return [...createDefaultStyles(env).values()]
}
