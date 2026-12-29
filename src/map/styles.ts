import type { LayerSpecification, StyleSpecification } from 'maplibre-gl'

export type BaseStyleId = 'atlas' | 'satellite' | 'terrain' | 'historical'

export type MapStyleDefinition = {
  id: BaseStyleId
  label: string
  description: string
  styleUrl: string
  attribution: string
  supports3D?: boolean
  transformStyle: (previous: StyleSpecification | undefined, next: StyleSpecification) => StyleSpecification
}

export const OPENFREEMAP_LIBERTY_URL = 'https://tiles.openfreemap.org/styles/liberty'
export const DEFAULT_BASE_STYLE: BaseStyleId = 'atlas'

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

type MutableLayer = LayerSpecification & {
  minzoom?: number
  maxzoom?: number
  paint?: Record<string, unknown>
  layout?: Record<string, unknown>
  'source-layer'?: string
}

function setZoomRange(layer: MutableLayer, minzoom?: number, maxzoom?: number) {
  if (minzoom !== undefined) layer.minzoom = minzoom
  if (maxzoom !== undefined) layer.maxzoom = maxzoom
}

function applyAtlasLayer(rawLayer: LayerSpecification): LayerSpecification {
  const layer: MutableLayer = {
    ...rawLayer,
    ...(rawLayer.paint ? { paint: { ...rawLayer.paint } } : {}),
    ...(rawLayer.layout ? { layout: { ...rawLayer.layout } } : {}),
  } as MutableLayer

  const id = layer.id
  const sourceLayer = layer['source-layer']

  // Foundation paper background
  if (layer.type === 'background') {
    layer.paint = { 'background-color': ATLAS_PALETTE.paper }
    return layer
  }

  // Continental scale: keep Natural Earth shaded relief muted rather than hidden
  if (id === 'natural_earth' && layer.type === 'raster') {
    layer.layout = { ...layer.layout, visibility: 'visible' }
    layer.minzoom = 0
    layer.maxzoom = 7.5
    layer.paint = {
      ...layer.paint,
      'raster-opacity': ['interpolate', ['linear'], ['zoom'], 0, 0.34, 4.5, 0.24, 7, 0],
      'raster-saturation': -0.65,
      'raster-contrast': -0.08,
      'raster-brightness-min': 0.14,
    }
    return layer
  }

  // Water & coastlines (visible across all scales, refined river hierarchy)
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

  // Regional scale landcover & parks (introduced at zoom 5.5-8)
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
      // Town scale: keep clean 2D building footprints through maxZoom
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

  // Keep 3D buildings off in 2D Atlas (Stage 2 enables optional 3D cleanly)
  if (id === 'building-3d') {
    layer.layout = { ...layer.layout, visibility: 'none' }
    return layer
  }

  // Boundaries: countries at continental scale, fine regional borders at regional scale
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

  // Transportation: restrained road weights, progressive emergence by scale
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
      // Town scale: walking paths and estate promenades (e.g. Versailles gardens)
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

  // Labels & POI hierarchy with clean collision handling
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
        setZoomRange(layer, id === 'label_city_capital' ? 3.5 : 4.5)
        layer.layout = {
          ...layer.layout,
          'text-size': id === 'label_city_capital'
            ? ['interpolate', ['linear'], ['zoom'], 4, 11, 8, 13.5, 12, 16]
            : ['interpolate', ['linear'], ['zoom'], 5, 10, 9, 12.5, 13, 15],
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
        setZoomRange(layer, 7)
        layer.layout = {
          ...layer.layout,
          'text-size': ['interpolate', ['linear'], ['zoom'], 7, 10, 12, 12.5],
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
      // Town scale: prioritise named landmarks with disciplined collision padding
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
  return {
    ...style,
    layers: style.layers.map(applyAtlasLayer),
  }
}

const styleRegistry = new Map<BaseStyleId, MapStyleDefinition>([
  [
    'atlas',
    {
      id: 'atlas',
      label: 'Atlas',
      description: 'Progressive cartographic reference map with muted relief and heritage hierarchy.',
      styleUrl: OPENFREEMAP_LIBERTY_URL,
      attribution: '© OpenStreetMap contributors, © OpenMapTiles, OpenFreeMap',
      supports3D: false,
      transformStyle: (_previous, next) => buildAtlasStyle(next),
    },
  ],
])

export function registerBaseStyle(definition: MapStyleDefinition): void {
  styleRegistry.set(definition.id, definition)
}

export function getBaseStyle(id: BaseStyleId = DEFAULT_BASE_STYLE): MapStyleDefinition {
  return styleRegistry.get(id) ?? styleRegistry.get(DEFAULT_BASE_STYLE)!
}

export function listBaseStyles(): MapStyleDefinition[] {
  return [...styleRegistry.values()]
}
