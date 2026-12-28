import { useEffect, useRef } from 'react'
import { Map, NavigationControl, setWorkerUrl } from 'maplibre-gl'
import type { GeoJSONSource, MapMouseEvent } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { FeatureCollection, Park } from '../data/loadParks'
import type { MapView, Site } from '../data/types'
import { viewBounds } from '../data/filters'

setWorkerUrl(workerUrl)

const CATEGORY_COLOR: Record<string, string> = {
  Cultural: '#8a5a32',
  Natural: '#2f6b4f',
  Mixed: '#1f6f78',
}

const PARK_COLOR = '#7c6a3a'
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

type Props = {
  sites: Site[]
  selectedId: string
  view: MapView
  onSelect: (id: string) => void
  parks: Park[]
  parkPolygons: FeatureCollection
  parkPoints: FeatureCollection
  parkOutlines: FeatureCollection
  parkTrails: FeatureCollection
  selectedParkId: string
  showSites: boolean
  showParks: boolean
  onSelectPark: (id: string) => void
}

function siteCollection(sites: Site[]) {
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
        },
      })),
  }
}

function componentCollection(sites: Site[], selectedId: string, zoom: number) {
  const showAll = zoom >= 6.5
  const features = sites.flatMap((site) => {
    if (selectedId) {
      if (site.id !== selectedId) return []
    } else if (!showAll) {
      return []
    }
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
  selectedId,
  view,
  onSelect,
  parks,
  parkPolygons,
  parkPoints,
  parkOutlines,
  parkTrails,
  selectedParkId,
  showSites,
  showParks,
  onSelectPark,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<Map | null>(null)
  const onSelectRef = useRef(onSelect)
  const onSelectParkRef = useRef(onSelectPark)
  const showParksRef = useRef(showParks)
  const showSitesRef = useRef(showSites)

  useEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])

  useEffect(() => {
    onSelectParkRef.current = onSelectPark
  }, [onSelectPark])

  useEffect(() => {
    showParksRef.current = showParks
    showSitesRef.current = showSites
  }, [showParks, showSites])

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const map = new Map({
      container: containerRef.current,
      style: 'https://tiles.openfreemap.org/styles/liberty',
      center: [10, 50],
      zoom: 3.4,
    })
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    mapRef.current = map

    map.on('load', () => {
      map.addSource('sites', {
        type: 'geojson',
        data: siteCollection([]),
        cluster: true,
        clusterRadius: 46,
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

      map.addLayer({
        id: 'park-fill',
        type: 'fill',
        source: 'parks',
        paint: { 'fill-color': PARK_COLOR, 'fill-opacity': 0.28 },
      })
      map.addLayer({
        id: 'park-outline',
        type: 'line',
        source: 'parks',
        paint: { 'line-color': PARK_COLOR, 'line-width': 1.5 },
      })
      map.addLayer({
        id: 'park-osm-outline',
        type: 'line',
        source: 'park-osm-outlines',
        paint: { 'line-color': PARK_COLOR, 'line-width': 1.5, 'line-dasharray': [2, 1] },
      })
      map.addLayer({
        id: 'park-trails',
        type: 'line',
        source: 'park-trails',
        paint: { 'line-color': '#3f4a32', 'line-width': 1.5 },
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
          'circle-radius': 6,
          'circle-stroke-width': 1,
          'circle-stroke-color': '#ffffff',
        },
      })

      map.addLayer({
        id: 'site-clusters',
        type: 'circle',
        source: 'sites',
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': '#1f6f78',
          'circle-radius': ['step', ['get', 'point_count'], 16, 25, 20, 80, 26],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#f7fbfb',
        },
      })
      map.addLayer({
        id: 'site-cluster-count',
        type: 'symbol',
        source: 'sites',
        filter: ['has', 'point_count'],
        layout: {
          'text-field': '{point_count_abbreviated}',
          'text-font': ['Noto Sans Regular'],
          'text-size': 12,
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
          'circle-radius': 6,
          'circle-stroke-width': ['case', ['==', ['get', 'danger'], 1], 3, 1],
          'circle-stroke-color': ['case', ['==', ['get', 'danger'], 1], '#9b2c2c', '#ffffff'],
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
          'circle-radius': ['case', ['==', ['get', 'selected'], 1], 7, 4],
          'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 2, 1],
          'circle-stroke-color': '#ffffff',
        },
      })

      map.on('click', async (event: MapMouseEvent) => {
        const siteLayers = ['site-points', 'component-points', 'site-clusters'].filter((id) => map.getLayer(id))
        const parkPointLayers = ['park-points', 'park-clusters'].filter((id) => map.getLayer(id))
        const parkAreaLayers = ['park-fill', 'park-outline', 'park-osm-outline'].filter((id) => map.getLayer(id))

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

      for (const layer of ['site-clusters', 'site-points', 'component-points', 'park-clusters', 'park-points', 'park-fill', 'park-outline', 'park-osm-outline']) {
        map.on('mouseenter', layer, () => {
          map.getCanvas().style.cursor = 'pointer'
        })
        map.on('mouseleave', layer, () => {
          map.getCanvas().style.cursor = ''
        })
      }
    })

    return () => {
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const update = () => {
      const siteSource = map.getSource('sites') as GeoJSONSource | undefined
      const componentSource = map.getSource('components') as GeoJSONSource | undefined
      const parkSource = map.getSource('parks') as GeoJSONSource | undefined
      const parkPointSource = map.getSource('park-points') as GeoJSONSource | undefined
      const outlineSource = map.getSource('park-osm-outlines') as GeoJSONSource | undefined
      const trailSource = map.getSource('park-trails') as GeoJSONSource | undefined
      if (!siteSource || !componentSource || !parkSource || !parkPointSource || !outlineSource || !trailSource) return
      const zoom = map.getZoom()
      siteSource.setData(siteCollection(sites))
      componentSource.setData(componentCollection(sites, selectedId, zoom))
      parkSource.setData(parkPolygons)
      parkPointSource.setData(parkPoints)
      outlineSource.setData(parkOutlines)
      trailSource.setData(selectedParkId ? parkTrails : EMPTY)

      const showSitePoints = showSites && zoom < 6.5 && !selectedId
      const showParkClusters = showParks && zoom < 6
      const showParkPolygons = showParks && zoom >= 6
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
      map.setLayoutProperty('park-osm-outline', 'visibility', showParkPolygons ? 'visible' : 'none')
      map.setLayoutProperty('park-trails', 'visibility', showParks && selectedParkId ? 'visible' : 'none')
    }

    if (map.isStyleLoaded() && map.getSource('sites')) update()
    else map.once('load', update)
    map.on('zoomend', update)
    return () => {
      map.off('zoomend', update)
    }
  }, [sites, selectedId, parkPolygons, parkPoints, parkOutlines, parkTrails, selectedParkId, showSites, showParks])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 600
    const selectedPark = parks.find((park) => park.id === selectedParkId)
    if (selectedPark) {
      const bounds = parkBounds(selectedPark, parkOutlines)
      if (bounds) {
        map.fitBounds(
          [
            [bounds.west, bounds.south],
            [bounds.east, bounds.north],
          ],
          { padding: 48, maxZoom: 10, duration },
        )
        return
      }
    }
    const selected = sites.find((site) => site.id === selectedId)
    if (selected?.components.length) {
      const points = selected.components.filter((point) => point.inRegion)
      const use = points.length ? points : selected.components
      const lons = use.map((point) => point.lon)
      const lats = use.map((point) => point.lat)
      map.fitBounds(
        [
          [Math.min(...lons), Math.min(...lats)],
          [Math.max(...lons), Math.max(...lats)],
        ],
        { padding: 48, maxZoom: 8, duration },
      )
      return
    }
    const bounds = viewBounds(view)
    if (bounds) {
      map.fitBounds(bounds, { padding: 24, duration: 0 })
      return
    }
    const mapped = sites.filter((site) => site.representative)
    if (!mapped.length) return
    const lons = mapped.map((site) => site.representative!.lon)
    const lats = mapped.map((site) => site.representative!.lat)
    map.fitBounds(
      [
        [Math.min(...lons), Math.min(...lats)],
        [Math.max(...lons), Math.max(...lats)],
      ],
      { padding: 24, duration: 0 },
    )
  }, [view, selectedId, sites, selectedParkId, parks, parkOutlines])

  return <div ref={containerRef} className="map-canvas" role="application" aria-label="Heritage and national parks map" />
}
