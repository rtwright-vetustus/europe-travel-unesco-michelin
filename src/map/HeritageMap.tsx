import { useEffect, useRef } from 'react'
import { Map, NavigationControl, setWorkerUrl } from 'maplibre-gl'
import type { GeoJSONSource, MapLayerMouseEvent } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { MapView, Site } from '../data/types'
import { viewBounds } from '../data/filters'

setWorkerUrl(workerUrl)

const CATEGORY_COLOR: Record<string, string> = {
  Cultural: '#8a5a32',
  Natural: '#2f6b4f',
  Mixed: '#1f6f78',
}

type Props = {
  sites: Site[]
  selectedId: string
  view: MapView
  onSelect: (id: string) => void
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

export function HeritageMap({ sites, selectedId, view, onSelect }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<Map | null>(null)
  const onSelectRef = useRef(onSelect)

  useEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])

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

      map.on('click', 'site-clusters', async (event: MapLayerMouseEvent) => {
        const feature = event.features?.[0]
        const clusterId = feature?.properties?.cluster_id
        const source = map.getSource('sites') as GeoJSONSource
        if (clusterId == null || !feature || feature.geometry.type !== 'Point') return
        const zoom = await source.getClusterExpansionZoom(clusterId)
        map.easeTo({ center: feature.geometry.coordinates as [number, number], zoom })
      })
      map.on('click', 'site-points', (event: MapLayerMouseEvent) => {
        const id = event.features?.[0]?.properties?.id
        if (id) onSelectRef.current(String(id))
      })
      map.on('click', 'component-points', (event: MapLayerMouseEvent) => {
        const id = event.features?.[0]?.properties?.id
        if (id) onSelectRef.current(String(id))
      })
      for (const layer of ['site-clusters', 'site-points', 'component-points']) {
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
      if (!siteSource || !componentSource) return
      const zoom = map.getZoom()
      siteSource.setData(siteCollection(sites))
      componentSource.setData(componentCollection(sites, selectedId, zoom))
      const showSites = zoom < 6.5 && !selectedId
      map.setLayoutProperty('site-clusters', 'visibility', showSites ? 'visible' : 'none')
      map.setLayoutProperty('site-cluster-count', 'visibility', showSites ? 'visible' : 'none')
      map.setLayoutProperty('site-points', 'visibility', showSites ? 'visible' : 'none')
      map.setLayoutProperty('component-points', 'visibility', showSites ? 'none' : 'visible')
    }

    if (map.isStyleLoaded() && map.getSource('sites')) update()
    else map.once('load', update)
    map.on('zoomend', update)
    return () => {
      map.off('zoomend', update)
    }
  }, [sites, selectedId])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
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
        { padding: 48, maxZoom: 8, duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 600 },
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
  }, [view, selectedId, sites])

  return <div ref={containerRef} className="map-canvas" role="application" aria-label="World Heritage map" />
}
