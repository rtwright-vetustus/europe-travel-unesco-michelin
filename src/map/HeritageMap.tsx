import { useEffect, useRef } from 'react'
import { Map, NavigationControl, setWorkerUrl } from 'maplibre-gl'
import type { GeoJSONSource, MapMouseEvent, StyleSpecification } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { FeatureCollection, Park } from '../data/loadParks'
import type { MapView, Site } from '../data/types'
import { viewBounds } from '../data/filters'
import { circle, type Area, type Point } from '../data/area'
import { Icon } from '../Icon'

setWorkerUrl(workerUrl)

const CATEGORY_COLOR: Record<string, string> = {
  Cultural: '#c46632',
  Natural: '#268361',
  Mixed: '#7661aa',
}

const PARK_COLOR = '#537525'
const CLUSTER = '#163e5a'
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

function atlasStyle(style: StyleSpecification) {
  for (const layer of style.layers) {
    if (layer.type === 'background') layer.paint = { 'background-color': '#f6f4e8' }
    if (layer.id === 'natural_earth') layer.layout = { visibility: 'none' }
    if (layer.type === 'fill') {
      const colors: Record<string, string> = {
        water: '#bfdfea', landcover_wood: '#c8ddbd', landcover_grass: '#dee7cb', park: '#cadfbe',
      }
      if (colors[layer.id]) layer.paint = { ...layer.paint, 'fill-color': colors[layer.id] }
    }
    if (layer.type === 'line' && layer['source-layer'] === 'boundary') {
      layer.paint = { ...layer.paint, 'line-color': '#999889' }
    }
    if (layer.type === 'symbol' && layer['source-layer'] === 'place') {
      layer.paint = { ...layer.paint, 'text-color': '#52616a', 'text-halo-color': '#faf9ee' }
      if (layer.id.startsWith('label_country')) {
        layer.layout = { ...layer.layout, 'text-transform': 'uppercase', 'text-letter-spacing': 0.12, 'text-size': 12 }
      }
    }
  }
  return style
}

type Props = {
  sites: Site[]
  fitSites: Site[]
  selectedId: string
  view: MapView
  regionFitKey: number
  onSelect: (id: string) => void
  parks: Park[]
  parkPolygons: FeatureCollection
  parkPoints: FeatureCollection
  parkOutlines: FeatureCollection
  parkFitOutlines: FeatureCollection
  parkTrails: FeatureCollection
  selectedParkId: string
  showSites: boolean
  showParks: boolean
  onSelectPark: (id: string) => void
  area: Area | null
  onPick?: (point: Point) => void
  cancelPick: () => void
}

function siteCollection(sites: Site[], selectedId: string) {
  return {
    type: 'FeatureCollection' as const,
    features: sites
      .filter((site) => site.representative)
      .map((site) => ({
        type: 'Feature' as const,
        geometry: {
          type: 'Point' as const,
          coordinates: [site.representative!.lon, site.representative!.lat],
        },
        properties: {
          id: site.id,
          name: site.name,
          category: site.category,
          danger: site.danger ? 1 : 0,
          selected: site.id === selectedId ? 1 : 0,
        },
      })),
  }
}

function componentCollection(sites: Site[], selectedId: string, zoom: number) {
  if (zoom < 6.5) return { type: 'FeatureCollection' as const, features: [] }
  const features = sites.flatMap((site) => {
    return site.components.map((point) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [point.lon, point.lat] },
      properties: {
        id: site.id,
        name: site.name,
        category: site.category,
        danger: site.danger ? 1 : 0,
        selected: site.id === selectedId ? 1 : 0,
      },
    }))
  })
  return { type: 'FeatureCollection' as const, features }
}

function parkBounds(park: Park, outlines: FeatureCollection) {
  if (park.bounds && park.hasPolygon) return park.bounds
  const outline = outlines.features.find((feature) => String(feature.properties?.id) === park.id)
  if (outline) {
    const coords: number[][] = []
    const walk = (node: unknown) => {
      if (!Array.isArray(node)) return
      if (typeof node[0] === 'number' && typeof node[1] === 'number') {
        coords.push(node as number[])
        return
      }
      node.forEach(walk)
    }
    walk(outline.geometry.coordinates)
    if (coords.length) {
      const lons = coords.map((item) => item[0])
      const lats = coords.map((item) => item[1])
      return {
        west: Math.min(...lons),
        south: Math.min(...lats),
        east: Math.max(...lons),
        north: Math.max(...lats),
      }
    }
  }
  if (park.representative) {
    return {
      west: park.representative.lon,
      south: park.representative.lat,
      east: park.representative.lon,
      north: park.representative.lat,
    }
  }
  return park.bounds
}

export function HeritageMap({
  sites,
  fitSites,
  selectedId,
  view,
  regionFitKey,
  onSelect,
  parks,
  parkPolygons,
  parkPoints,
  parkOutlines,
  parkFitOutlines,
  parkTrails,
  selectedParkId,
  showSites,
  showParks,
  onSelectPark,
  area,
  onPick,
  cancelPick,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<Map | null>(null)
  const onSelectRef = useRef(onSelect)
  const onSelectParkRef = useRef(onSelectPark)
  const pickRef = useRef(onPick)
  const showParksRef = useRef(showParks)
  const showSitesRef = useRef(showSites)
  const fitSitesRef = useRef(fitSites)
  const parksRef = useRef(parks)
  const parkFitOutlinesRef = useRef(parkFitOutlines)
  const cameraHoldRef = useRef(false)
  const fittedViewRef = useRef<MapView | null>(null)
  const prevSiteRef = useRef(selectedId)
  const prevParkRef = useRef(selectedParkId)
  const prevRegionFitKeyRef = useRef(regionFitKey)

  useEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])

  useEffect(() => {
    pickRef.current = onPick
  }, [onPick])

  useEffect(() => {
    onSelectParkRef.current = onSelectPark
  }, [onSelectPark])

  useEffect(() => {
    showParksRef.current = showParks
    showSitesRef.current = showSites
  }, [showParks, showSites])

  useEffect(() => {
    fitSitesRef.current = fitSites
    parksRef.current = parks
    parkFitOutlinesRef.current = parkFitOutlines
  }, [fitSites, parks, parkFitOutlines])

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const map = new Map({
      container: containerRef.current,
      style: 'https://tiles.openfreemap.org/styles/liberty',
      transformStyle: (_, style) => atlasStyle(style),
      fadeDuration: 0,
      center: [10, 50],
      zoom: 3.4,
      minZoom: -1.25,
      maxZoom: 16,
      maxPitch: 0,
      pitchWithRotate: false,
      dragRotate: false,
      renderWorldCopies: false,
      attributionControl: { compact: true },
      canvasContextAttributes: { antialias: true },
    })
    map.addControl(new NavigationControl({ showCompass: false, visualizePitch: false }), 'bottom-right')
    map.touchZoomRotate.disableRotation()
    map.keyboard.disableRotation()
    mapRef.current = map
    map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')

    const pinMercator = () => {
      if (!map.isStyleLoaded()) return
      map.setProjection({ type: 'mercator' })
    }
    map.on('style.load', pinMercator)

    map.on('load', () => {
      pinMercator()
      map.resize()
      map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')
      map.addSource('sites', {
        type: 'geojson',
        data: siteCollection([], ''),
        cluster: true,
        clusterRadius: 37,
        clusterMaxZoom: 8,
      })
      map.addSource('components', {
        type: 'geojson',
        data: componentCollection([], '', 0),
      })
      map.addSource('parks', { type: 'geojson', data: EMPTY })
      map.addSource('park-points', {
        type: 'geojson',
        data: EMPTY,
        cluster: true,
        clusterRadius: 46,
        clusterMaxZoom: 5,
      })
      map.addSource('park-osm-outlines', { type: 'geojson', data: EMPTY })
      map.addSource('park-trails', { type: 'geojson', data: EMPTY })
      map.addSource('search-area', { type: 'geojson', data: EMPTY })
      map.addLayer({
        id: 'search-tint', type: 'fill', source: 'search-area',
        paint: { 'fill-color': '#287795', 'fill-opacity': 0.1 },
      })
      map.addLayer({
        id: 'search-ring', type: 'line', source: 'search-area',
        paint: { 'line-color': CLUSTER, 'line-width': 2, 'line-dasharray': [4, 2] },
      })
      map.addLayer({
        id: 'search-origin', type: 'circle', source: 'search-area',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-color': '#f4ce85', 'circle-radius': 10, 'circle-stroke-color': CLUSTER, 'circle-stroke-width': 2 },
      })

      map.addLayer({
        id: 'park-fill',
        type: 'fill',
        source: 'parks',
        paint: { 'fill-color': PARK_COLOR, 'fill-opacity': 0.32 },
      })
      map.addLayer({
        id: 'park-outline',
        type: 'line',
        source: 'parks',
        paint: { 'line-color': PARK_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.2, 10, 2.2] },
      })
      map.addLayer({
        id: 'park-osm-fill',
        type: 'fill',
        source: 'park-osm-outlines',
        paint: { 'fill-color': PARK_COLOR, 'fill-opacity': 0.18 },
      })
      map.addLayer({
        id: 'park-osm-outline',
        type: 'line',
        source: 'park-osm-outlines',
        paint: { 'line-color': PARK_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.2, 10, 2.2], 'line-dasharray': [2, 1] },
      })
      map.addLayer({
        id: 'park-trails',
        type: 'line',
        source: 'park-trails',
        paint: { 'line-color': '#3f4a32', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.2, 12, 2.4] },
      })
      map.addLayer({
        id: 'park-clusters',
        type: 'circle',
        source: 'park-points',
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': PARK_COLOR,
          'circle-radius': ['step', ['get', 'point_count'], 16, 25, 20, 80, 26],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#f7fbfb',
        },
      })
      map.addLayer({
        id: 'park-cluster-count',
        type: 'symbol',
        source: 'park-points',
        filter: ['has', 'point_count'],
        layout: {
          'text-field': '{point_count_abbreviated}',
          'text-font': ['Noto Sans Regular'],
          'text-size': 12,
        },
        paint: { 'text-color': '#f7fbfb' },
      })
      map.addLayer({
        id: 'park-points',
        type: 'circle',
        source: 'park-points',
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-color': PARK_COLOR,
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 5, 8, 7, 12, 9],
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#ffffff',
        },
      })

      map.addLayer({
        id: 'site-halo',
        type: 'circle',
        source: 'sites',
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': CLUSTER,
          'circle-opacity': 0.17,
          'circle-radius': ['step', ['get', 'point_count'], 20, 10, 24, 40, 29, 100, 33],
        },
      })
      map.addLayer({
        id: 'site-clusters',
        type: 'circle',
        source: 'sites',
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': CLUSTER,
          'circle-radius': ['step', ['get', 'point_count'], 14, 10, 18, 40, 23, 100, 27],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      })
      map.addLayer({
        id: 'site-cluster-count',
        type: 'symbol',
        source: 'sites',
        filter: ['has', 'point_count'],
        layout: {
          'text-field': '{point_count_abbreviated}',
          'text-font': ['Noto Sans Bold'],
          'text-size': 13,
          'text-allow-overlap': true,
        },
        paint: { 'text-color': '#f7fbfb' },
      })
      map.addLayer({
        id: 'site-points',
        type: 'circle',
        source: 'sites',
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-color': [
            'match',
            ['get', 'category'],
            'Natural', CATEGORY_COLOR.Natural,
            'Mixed', CATEGORY_COLOR.Mixed,
            CATEGORY_COLOR.Cultural,
          ],
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            3, ['case', ['==', ['get', 'selected'], 1], 9, 6],
            8, ['case', ['==', ['get', 'selected'], 1], 10, 8],
          ],
          'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 3, ['case', ['==', ['get', 'danger'], 1], 3, 1.5]],
          'circle-stroke-color': ['case', ['==', ['get', 'danger'], 1], '#c12d3f', '#ffffff'],
        },
      })
      map.addLayer({
        id: 'component-points',
        type: 'circle',
        source: 'components',
        paint: {
          'circle-color': [
            'match',
            ['get', 'category'],
            'Natural', CATEGORY_COLOR.Natural,
            'Mixed', CATEGORY_COLOR.Mixed,
            CATEGORY_COLOR.Cultural,
          ],
          'circle-radius': ['case', ['==', ['get', 'selected'], 1], 10, 5],
          'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 3, 1.5],
          'circle-stroke-color': ['case', ['==', ['get', 'danger'], 1], '#c12d3f', '#ffffff'],
        },
      })

      map.on('click', async (event: MapMouseEvent) => {
        if (pickRef.current) {
          pickRef.current({ lat: event.lngLat.lat, lon: event.lngLat.lng })
          return
        }
        const siteLayers = ['site-points', 'component-points', 'site-clusters'].filter((id) => map.getLayer(id))
        const parkPointLayers = ['park-points', 'park-clusters'].filter((id) => map.getLayer(id))
        const parkAreaLayers = ['park-fill', 'park-outline', 'park-osm-fill', 'park-osm-outline'].filter((id) => map.getLayer(id))

        if (showSitesRef.current && siteLayers.length) {
          const siteHits = map.queryRenderedFeatures(event.point, { layers: siteLayers })
          const cluster = siteHits.find((feature) => feature.properties?.cluster_id != null)
          if (cluster && cluster.geometry.type === 'Point') {
            const source = map.getSource('sites') as GeoJSONSource
            const zoom = await source.getClusterExpansionZoom(Number(cluster.properties?.cluster_id))
            map.easeTo({ center: cluster.geometry.coordinates as [number, number], zoom })
            return
          }
          const siteId = siteHits.find((feature) => feature.properties?.id)?.properties?.id
          if (siteId) {
            onSelectRef.current(String(siteId))
            return
          }
        }

        if (showParksRef.current && parkPointLayers.length) {
          const parkHits = map.queryRenderedFeatures(event.point, { layers: parkPointLayers })
          const cluster = parkHits.find((feature) => feature.properties?.cluster_id != null)
          if (cluster && cluster.geometry.type === 'Point') {
            const source = map.getSource('park-points') as GeoJSONSource
            const zoom = await source.getClusterExpansionZoom(Number(cluster.properties?.cluster_id))
            map.easeTo({ center: cluster.geometry.coordinates as [number, number], zoom })
            return
          }
          const parkId = parkHits.find((feature) => feature.properties?.id)?.properties?.id
          if (parkId) {
            onSelectParkRef.current(String(parkId))
            return
          }
        }

        if (showParksRef.current && parkAreaLayers.length) {
          const parkHits = map.queryRenderedFeatures(event.point, { layers: parkAreaLayers })
          const parkId = parkHits.find((feature) => feature.properties?.id)?.properties?.id
          if (parkId) onSelectParkRef.current(String(parkId))
        }
      })

      for (const layer of ['site-clusters', 'site-points', 'component-points', 'park-clusters', 'park-points', 'park-fill', 'park-outline', 'park-osm-fill', 'park-osm-outline']) {
        map.on('mouseenter', layer, () => {
          map.getCanvas().style.cursor = 'pointer'
        })
        map.on('mouseleave', layer, () => {
          map.getCanvas().style.cursor = ''
        })
      }
    })

    return () => {
      map.off('style.load', pinMercator)
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const draw = () => {
      const source = map.getSource('search-area') as GeoJSONSource
      source.setData(area ? {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circle(area)] } },
          { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [area.lon, area.lat] } },
        ],
      } : EMPTY)
    }
    if (map.getSource('search-area')) draw()
    else map.once('load', draw)
    return () => { map.off('load', draw) }
  }, [area])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const updateSources = () => {
      const set = (name: string, data: FeatureCollection) => {
        const source = map.getSource(name) as GeoJSONSource | undefined
        source?.setData(data)
      }
      set('sites', siteCollection(sites, selectedId))
      set('parks', parkPolygons)
      set('park-points', parkPoints)
      set('park-osm-outlines', parkOutlines)
      set('park-trails', selectedParkId ? parkTrails : EMPTY)
    }
    if (map.getSource('sites')) updateSources()
    else map.once('load', updateSources)
    return () => { map.off('load', updateSources) }
  }, [sites, selectedId, parkPolygons, parkPoints, parkOutlines, parkTrails, selectedParkId])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    // Zooming only changes the data shown at the two layer thresholds.
    let currentBand = -1
    const update = () => {
      const componentSource = map.getSource('components') as GeoJSONSource | undefined
      if (!componentSource) return
      const zoom = map.getZoom()
      const band = zoom < 6 ? 0 : zoom < 6.5 ? 1 : 2
      if (band === currentBand) return
      currentBand = band
      componentSource.setData(componentCollection(sites, selectedId, zoom))

      const showSitePoints = showSites && zoom < 6.5
      const showParkClusters = showParks && zoom < 6
      const showParkPolygons = showParks && zoom >= 6
      map.setLayoutProperty('site-halo', 'visibility', showSitePoints ? 'visible' : 'none')
      map.setLayoutProperty('site-clusters', 'visibility', showSitePoints ? 'visible' : 'none')
      map.setLayoutProperty('site-cluster-count', 'visibility', showSitePoints ? 'visible' : 'none')
      map.setLayoutProperty('site-points', 'visibility', showSitePoints ? 'visible' : 'none')
      map.setLayoutProperty('component-points', 'visibility', showSites && !showSitePoints ? 'visible' : 'none')
      map.setLayoutProperty('park-clusters', 'visibility', showParkClusters ? 'visible' : 'none')
      map.setLayoutProperty('park-cluster-count', 'visibility', showParkClusters ? 'visible' : 'none')
      map.setLayoutProperty('park-points', 'visibility', showParks ? 'visible' : 'none')
      map.setFilter(
        'park-points',
        zoom < 6
          ? ['!', ['has', 'point_count']]
          : ['all', ['!', ['has', 'point_count']], ['==', ['get', 'hasPolygon'], 0]],
      )
      map.setLayoutProperty('park-fill', 'visibility', showParkPolygons ? 'visible' : 'none')
      map.setLayoutProperty('park-outline', 'visibility', showParkPolygons ? 'visible' : 'none')
      if (map.getLayer('park-osm-fill')) {
        map.setLayoutProperty('park-osm-fill', 'visibility', showParkPolygons ? 'visible' : 'none')
      }
      map.setLayoutProperty('park-osm-outline', 'visibility', showParkPolygons ? 'visible' : 'none')
      map.setLayoutProperty('park-trails', 'visibility', showParks && selectedParkId ? 'visible' : 'none')
    }

    if (map.getSource('sites')) update()
    else map.once('load', update)
    map.on('zoomend', update)
    return () => {
      map.off('load', update)
      map.off('zoomend', update)
    }
  }, [sites, selectedId, selectedParkId, showSites, showParks])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const fitCurrentView = (duration: number) => {
      map.resize()
      const { clientWidth, clientHeight } = map.getContainer()
      if (!clientHeight || !clientWidth) return
      const padding = clientHeight < 360
        ? { top: Math.min(56, Math.floor(clientHeight / 4)), right: 48, bottom: Math.min(48, Math.floor(clientHeight / 4)), left: 24 }
        : { top: 36, right: 24, bottom: clientWidth < 460 ? 140 : 76, left: 24 }
      const selectedPark = parksRef.current.find((park) => park.id === selectedParkId)
      if (selectedPark) {
        const bounds = parkBounds(selectedPark, parkFitOutlinesRef.current)
        if (bounds) {
          fittedViewRef.current = view
          cameraHoldRef.current = false
          map.fitBounds(
            [
              [bounds.west, bounds.south],
              [bounds.east, bounds.north],
            ],
            { padding, maxZoom: 10, duration },
          )
          return
        }
      }
      const selected = fitSitesRef.current.find((site) => site.id === selectedId)
      if (selected?.components.length) {
        const points = selected.components.filter((point) => point.inRegion)
        const use = points.length ? points : selected.components
        const lons = use.map((point) => point.lon)
        const lats = use.map((point) => point.lat)
        fittedViewRef.current = view
        cameraHoldRef.current = false
        map.fitBounds(
          [
            [Math.min(...lons), Math.min(...lats)],
            [Math.max(...lons), Math.max(...lats)],
          ],
          { padding, maxZoom: 8, duration },
        )
        return
      }
      if (area) {
        cameraHoldRef.current = false
        const ring = circle(area)
        const x = ring.map(([lon]) => lon)
        const y = ring.map(([, lat]) => lat)
        map.fitBounds([[Math.min(...x), Math.min(...y)], [Math.max(...x), Math.max(...y)]],
          { padding: { ...padding, bottom: clientHeight < 360 ? 22 : 94 }, duration })
        return
      }
      if (cameraHoldRef.current && fittedViewRef.current === view) return
      fittedViewRef.current = view
      cameraHoldRef.current = false
      const bounds = viewBounds(view)
      if (bounds) {
        map.fitBounds(bounds, { padding, duration: 0 })
        return
      }
      const mapped = fitSitesRef.current.filter((site) => site.representative)
      if (!mapped.length) return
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

    const hadSelection = Boolean(prevSiteRef.current || prevParkRef.current)
    const hasSelection = Boolean(selectedId || selectedParkId)
    const regionFitRequested = prevRegionFitKeyRef.current !== regionFitKey
    prevRegionFitKeyRef.current = regionFitKey
    if (regionFitRequested || (fittedViewRef.current !== null && fittedViewRef.current !== view)) {
      cameraHoldRef.current = false
    } else if (hadSelection && !hasSelection) {
      cameraHoldRef.current = true
    }
    if (hasSelection) cameraHoldRef.current = false
    prevSiteRef.current = selectedId
    prevParkRef.current = selectedParkId

    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280
    fitCurrentView(duration)

    const onResize = () => {
      map.resize()
      if (cameraHoldRef.current || pickRef.current) return
      fitCurrentView(0)
    }
    // An observer also fires on registration. Don't interrupt a selection flight.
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
  }, [view, selectedId, selectedParkId, fitSites, parks, parkFitOutlines, regionFitKey, area])

  return <>
    <div ref={containerRef} className="map-canvas" role="application" aria-label="Heritage and national parks map" />
    {onPick && <>
      <span className="target"><Icon name="target" size={36} /></span>
      <div className="pick-toolbar">
        <p>Tap the map or pan to the crosshair</p>
        <button onClick={cancelPick}>Cancel</button>
        <button className="primary" onClick={() => {
          const center = mapRef.current?.getCenter()
          if (center) onPick({ lat: center.lat, lon: center.lng })
        }}>Use map centre</button>
      </div>
    </>}
  </>
}
