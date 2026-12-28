import { useEffect, useMemo, useState } from 'react'
import {
  activeDataset,
  applyFilters,
  applyParkFilters,
  filtersFromSearch,
  parksVisible,
  searchFromFilters,
  sitesVisible,
  uniqueCountries,
  uniqueParkCountries,
  yearBounds,
} from './data/filters'
import { citationFromReport, loadParkTrails, loadParks, type FeatureCollection, type Park, type ParksReport } from './data/loadParks'
import { loadSites } from './data/loadSites'
import type { Filters, Site } from './data/types'
import { HeritageMap } from './map/HeritageMap'
import { Insights } from './panels/Insights'
import { ParkDetail } from './panels/ParkDetail'
import { ParkFilters } from './panels/ParkFilters'
import { ParkList } from './panels/ParkList'
import { SearchFilters } from './panels/SearchFilters'
import { SiteDetail } from './panels/SiteDetail'
import { SiteList } from './panels/SiteList'

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

function filterParkCollection(collection: FeatureCollection, ids: Set<string>): FeatureCollection {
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
  const [error, setError] = useState('')
  const [parkError, setParkError] = useState('')
  const [loading, setLoading] = useState(true)
  const [parksLoading, setParksLoading] = useState(true)
  const [trailsStatus, setTrailsStatus] = useState('')
  const [trailsParkId, setTrailsParkId] = useState('')
  const [filters, setFilters] = useState<Filters>(() => filtersFromSearch(window.location.search))
  const [regionFitKey, setRegionFitKey] = useState(0)
  const [sheet, setSheet] = useState<'map' | 'list' | 'detail'>(() => {
    const initial = filtersFromSearch(window.location.search)
    if (initial.site || initial.park) return 'detail'
    return window.matchMedia('(max-width: 960px)').matches ? 'map' : 'list'
  })

  useEffect(() => {
    loadSites()
      .then(setSites)
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    loadParks()
      .then((data) => {
        setParks(data.parks)
        setParkPolygons(data.polygons)
        setParkPoints(data.points)
        setParkOutlines(data.outlines)
        setParksReport(data.report)
        setParksMissing(data.missing)
      })
      .catch((err: Error) => setParkError(err.message))
      .finally(() => setParksLoading(false))
  }, [])

  useEffect(() => {
    const next = `${window.location.pathname}${searchFromFilters(filters)}`
    window.history.replaceState(null, '', next)
  }, [filters])

  useEffect(() => {
    const onPop = () => setFilters(filtersFromSearch(window.location.search))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    if (!filters.park) {
      return
    }
    const controller = new AbortController()
    loadParkTrails(filters.park, controller.signal)
      .then((collection) => {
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
        if (err.name === 'AbortError') return
        setParkTrails(EMPTY)
        setTrailsParkId(filters.park)
        setTrailsStatus('Trails are unavailable.')
      })
    return () => controller.abort()
  }, [filters.park])

  const visible = useMemo(() => applyFilters(sites, filters), [sites, filters])
  const visibleParks = useMemo(() => applyParkFilters(parks, filters), [parks, filters])
  const dataset = activeDataset(filters)
  const mapParks = dataset === 'parks' ? visibleParks : parks
  const mapParkIds = useMemo(() => new Set(mapParks.map((park) => park.id)), [mapParks])
  const visibleParkPolygons = useMemo(() => filterParkCollection(parkPolygons, mapParkIds), [parkPolygons, mapParkIds])
  const visibleParkPoints = useMemo(() => filterParkCollection(parkPoints, mapParkIds), [parkPoints, mapParkIds])
  const visibleParkOutlines = useMemo(() => filterParkCollection(parkOutlines, mapParkIds), [parkOutlines, mapParkIds])
  const selected = sites.find((site) => site.id === filters.site) ?? null
  const selectedPark = parks.find((park) => park.id === filters.park) ?? null
  const trailsReady = Boolean(filters.park) && trailsParkId === filters.park
  const visibleTrails = trailsReady ? parkTrails : EMPTY
  const visibleTrailsStatus = trailsReady ? trailsStatus : ''
  const countries = useMemo(() => uniqueCountries(sites), [sites])
  const parkCountries = useMemo(() => uniqueParkCountries(parks), [parks])
  const years = useMemo(() => (sites.length ? yearBounds(sites) : { min: 1978, max: 2026 }), [sites])
  const showParkLayers = parksVisible(filters)
  const showSiteLayers = sitesVisible(filters)

  function update(patch: Partial<Filters>) {
    setFilters((current) => ({ ...current, ...patch }))
  }

  function selectSite(id: string) {
    update({ site: id, park: '', dataset: 'sites' })
    setSheet('detail')
  }

  function selectPark(id: string) {
    update({ park: id, site: '', dataset: 'parks' })
    setSheet('detail')
  }

  function changeView(view: Filters['view']) {
    setRegionFitKey((current) => current + 1)
    if (view === 'north-america') {
      update({ view, site: '', park: '', dataset: 'sites' })
      return
    }
    update({ view, site: '', park: '' })
  }

  const cultural = visible.filter((site) => site.category === 'Cultural').length
  const natural = visible.filter((site) => site.category === 'Natural').length
  const mixed = visible.filter((site) => site.category === 'Mixed').length
  const danger = visible.filter((site) => site.danger).length
  const unmapped = visible.filter((site) => !site.mapped).length
  const citation = citationFromReport(parksReport)
  const parkGeometrySource = selectedPark
    ? selectedPark.boundaryAvailable
      ? 'Protected Planet'
      : parkOutlines.features.some((feature) => String(feature.properties?.id) === selectedPark.id)
        ? 'OpenStreetMap'
        : selectedPark.geometrySource
    : ''

  return (
    <div className="app">
      <a
        className="skip-link"
        href="#site-list"
        onClick={() => setSheet('list')}
      >
        Skip to list
      </a>
      <header className="header">
        <div className="header-row">
          <div className="brand">
            <h1>Heritage sites and national parks</h1>
            <p>Europe and North America</p>
          </div>
          <div className="view-row" role="group" aria-label="Map view">
            <button type="button" className="btn" aria-pressed={filters.view === 'europe'} onClick={() => changeView('europe')}>Europe</button>
            <button type="button" className="btn" aria-pressed={filters.view === 'north-america'} onClick={() => changeView('north-america')}>North America</button>
            <button type="button" className="btn" aria-pressed={filters.view === 'all'} onClick={() => changeView('all')}>All sites</button>
            {dataset === 'sites' ? (
              <button type="button" className="btn" aria-pressed={filters.insights} onClick={() => update({ insights: !filters.insights })}>
                {filters.insights ? 'Hide insights' : 'Show insights'}
              </button>
            ) : null}
          </div>
          <div className="view-row" role="group" aria-label="Map layers">
            <button type="button" className="btn" aria-pressed={filters.whLayer} onClick={() => update({ whLayer: !filters.whLayer })}>
              World Heritage
            </button>
            {filters.view !== 'north-america' ? (
              <button type="button" className="btn" aria-pressed={filters.parkLayer} onClick={() => update({ parkLayer: !filters.parkLayer })}>
                National parks
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <div className="summary" aria-live="polite">
        {loading ? <p className="status">Loading sites…</p> : null}
        {error ? <p className="status">{error}</p> : null}
        {dataset === 'parks' && parksLoading ? <p className="status">Loading parks…</p> : null}
        {dataset === 'parks' && parkError ? <p className="status">{parkError}</p> : null}
        {dataset === 'parks' && parksMissing && !parksLoading ? (
          <p className="status">Park files are missing. Run npm run ingest:parks, then reload.</p>
        ) : null}
        {!loading && !error && dataset === 'sites' ? (
          <p className="status">
            {visible.length} {visible.length === 1 ? 'site' : 'sites'} · {cultural} cultural · {natural} natural · {mixed} mixed · {danger} in danger
            {unmapped ? ` · ${unmapped} without a map location` : ''}
          </p>
        ) : null}
        {dataset === 'parks' && !parksLoading && !parksMissing ? (
          <p className="status">
            {visibleParks.length} {visibleParks.length === 1 ? 'park' : 'parks'}
            {parksReport ? ` · ${parksReport.polygonCount} with a boundary` : ''}
          </p>
        ) : null}
        {filters.park && visibleTrailsStatus ? <p className="status">{visibleTrailsStatus}</p> : null}
        {filters.park && !visibleTrailsStatus ? <p className="status">Loading trails…</p> : null}
      </div>

      {filters.insights && dataset === 'sites' ? <Insights sites={visible} /> : null}

      <div className="workspace">
        <aside id="site-list" className={`panel ${sheet === 'list' ? 'open' : ''}`}>
          <div className="sheet-handle" aria-hidden="true" />
          <div className="dataset-switch" role="group" aria-label="Dataset">
            <button
              type="button"
              className="btn"
              aria-pressed={dataset === 'sites'}
              onClick={() => update({ dataset: 'sites', park: '' })}
            >
              World Heritage sites
            </button>
            {filters.view !== 'north-america' ? (
              <button
                type="button"
                className="btn"
                aria-pressed={dataset === 'parks'}
                onClick={() => update({ dataset: 'parks', site: '' })}
              >
                National parks
              </button>
            ) : null}
          </div>
          {dataset === 'sites' ? (
            <>
              <SearchFilters
                filters={filters}
                countries={countries}
                yearMin={years.min}
                yearMax={years.max}
                onChange={update}
              />
              <SiteList sites={visible} selectedId={filters.site} onSelect={selectSite} />
            </>
          ) : (
            <>
              <ParkFilters filters={filters} countries={parkCountries} onChange={update} />
              <ParkList
                parks={visibleParks}
                selectedId={filters.park}
                missing={parksMissing}
                onSelect={selectPark}
              />
            </>
          )}
        </aside>

        <div className="map-wrap">
          <HeritageMap
            sites={visible}
            fitSites={sites}
            selectedId={filters.site}
            view={filters.view}
            regionFitKey={regionFitKey}
            onSelect={selectSite}
            parks={parks}
            parkPolygons={visibleParkPolygons}
            parkPoints={visibleParkPoints}
            parkOutlines={visibleParkOutlines}
            parkFitOutlines={parkOutlines}
            parkTrails={visibleTrails}
            selectedParkId={filters.park}
            showSites={showSiteLayers}
            showParks={showParkLayers}
            onSelectPark={selectPark}
            sheetOpen={sheet !== 'map'}
          />
          <div className="legend" aria-label="Map legend">
            <div><span className="swatch" style={{ background: 'var(--cultural)' }} />Cultural</div>
            <div><span className="swatch" style={{ background: '#2f6b4f' }} />Natural</div>
            <div><span className="swatch" style={{ background: '#1f6f78' }} />Mixed</div>
            <div><span className="swatch" style={{ background: '#fff', border: '2px solid #9b2c2c' }} />In danger</div>
            {filters.view !== 'north-america' ? (
              <div><span className="swatch park-swatch" />National park</div>
            ) : null}
          </div>
          <div className="sheet-toggle">
            <button
              type="button"
              className="btn"
              aria-pressed={sheet === 'list'}
              onClick={() => setSheet(sheet === 'list' ? 'map' : 'list')}
            >
              {sheet === 'list' ? 'Hide list' : 'Show list'}
            </button>
            <button
              type="button"
              className="btn"
              aria-pressed={sheet === 'detail'}
              onClick={() => setSheet(sheet === 'detail' ? 'map' : 'detail')}
            >
              {sheet === 'detail' ? 'Hide details' : 'Show details'}
            </button>
          </div>
        </div>

        <aside className={`panel detail ${sheet === 'detail' ? 'open' : ''}`}>
          <div className="sheet-handle" aria-hidden="true" />
          {dataset === 'parks' ? (
            <ParkDetail
              key={selectedPark?.id ?? 'none'}
              park={selectedPark}
              report={parksReport}
              trailsStatus={visibleTrailsStatus || (filters.park ? 'Loading trails…' : '')}
              geometrySource={parkGeometrySource}
              onClose={() => { update({ park: '' }); setSheet(window.matchMedia('(max-width: 960px)').matches ? 'map' : 'list') }}
            />
          ) : (
            <SiteDetail site={selected} onClose={() => { update({ site: '' }); setSheet(window.matchMedia('(max-width: 960px)').matches ? 'map' : 'list') }} />
          )}
        </aside>
      </div>

      <footer className="footer">
        Site facts from the UNESCO World Heritage Centre list.
        {' '}
        <a href="https://whc.unesco.org">whc.unesco.org</a>.
        {' '}
        Copyright © 1992 - 2026 UNESCO/World Heritage Centre. All rights reserved.
        Pictures from Wikimedia Commons. Extracts from Wikipedia.
        Nearby restaurants and hotels from the MICHELIN Guide, for personal use.
        {citation ? ` ${citation}` : ''}
        {' '}
        Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, © OpenMapTiles, OpenFreeMap.
      </footer>
    </div>
  )
}
