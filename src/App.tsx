import { useEffect, useMemo, useState } from 'react'
import { applyFilters, filtersFromSearch, searchFromFilters, uniqueCountries, yearBounds } from './data/filters'
import { loadSites } from './data/loadSites'
import type { Filters, Site } from './data/types'
import { HeritageMap } from './map/HeritageMap'
import { Insights } from './panels/Insights'
import { SearchFilters } from './panels/SearchFilters'
import { SiteDetail } from './panels/SiteDetail'
import { SiteList } from './panels/SiteList'

export default function App() {
  const [sites, setSites] = useState<Site[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState<Filters>(() => filtersFromSearch(window.location.search))
  const [sheet, setSheet] = useState<'list' | 'detail'>(() => (
    filtersFromSearch(window.location.search).site ? 'detail' : 'list'
  ))

  useEffect(() => {
    loadSites()
      .then(setSites)
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false))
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

  const visible = useMemo(() => applyFilters(sites, filters), [sites, filters])
  const selected = sites.find((site) => site.id === filters.site) ?? null
  const countries = useMemo(() => uniqueCountries(sites), [sites])
  const years = useMemo(() => (sites.length ? yearBounds(sites) : { min: 1978, max: 2026 }), [sites])

  function update(patch: Partial<Filters>) {
    setFilters((current) => ({ ...current, ...patch }))
  }

  function selectSite(id: string) {
    update({ site: id })
    setSheet('detail')
  }

  const cultural = visible.filter((site) => site.category === 'Cultural').length
  const natural = visible.filter((site) => site.category === 'Natural').length
  const mixed = visible.filter((site) => site.category === 'Mixed').length
  const danger = visible.filter((site) => site.danger).length
  const unmapped = visible.filter((site) => !site.mapped).length

  return (
    <div className="app">
      <a className="skip-link" href="#site-list">Skip to site list</a>
      <header className="header">
        <div className="header-row">
          <div className="brand">
            <h1>World Heritage sites</h1>
            <p>Europe and North America</p>
          </div>
          <div className="view-row" role="group" aria-label="Map view">
            <button type="button" className="btn" aria-pressed={filters.view === 'europe'} onClick={() => update({ view: 'europe', site: '' })}>Europe</button>
            <button type="button" className="btn" aria-pressed={filters.view === 'north-america'} onClick={() => update({ view: 'north-america', site: '' })}>North America</button>
            <button type="button" className="btn" aria-pressed={filters.view === 'all'} onClick={() => update({ view: 'all', site: '' })}>All sites</button>
            <button type="button" className="btn" aria-pressed={filters.insights} onClick={() => update({ insights: !filters.insights })}>
              {filters.insights ? 'Hide insights' : 'Show insights'}
            </button>
          </div>
        </div>
      </header>

      <div className="summary" aria-live="polite">
        {loading ? <p className="status">Loading sites…</p> : null}
        {error ? <p className="status">{error}</p> : null}
        {!loading && !error ? (
          <p className="status">
            {visible.length} {visible.length === 1 ? 'site' : 'sites'} · {cultural} cultural · {natural} natural · {mixed} mixed · {danger} in danger
            {unmapped ? ` · ${unmapped} without a map location` : ''}
          </p>
        ) : null}
      </div>

      {filters.insights ? <Insights sites={visible} /> : null}

      <div className="workspace">
        <aside id="site-list" className={`panel ${sheet === 'list' ? 'open' : ''}`}>
          <SearchFilters
            filters={filters}
            countries={countries}
            yearMin={years.min}
            yearMax={years.max}
            onChange={update}
          />
          <SiteList sites={visible} selectedId={filters.site} onSelect={selectSite} />
        </aside>

        <div className="map-wrap">
          <HeritageMap
            sites={visible}
            selectedId={filters.site}
            view={filters.view}
            onSelect={selectSite}
          />
          <div className="legend" aria-label="Map legend">
            <div><span className="swatch" style={{ background: '#8a5a32' }} />Cultural</div>
            <div><span className="swatch" style={{ background: '#2f6b4f' }} />Natural</div>
            <div><span className="swatch" style={{ background: '#1f6f78' }} />Mixed</div>
            <div><span className="swatch" style={{ background: '#fff', border: '2px solid #9b2c2c' }} />In danger</div>
          </div>
          <button type="button" className="btn sheet-toggle" onClick={() => setSheet(sheet === 'list' ? 'detail' : 'list')}>
            {sheet === 'list' ? 'Show site details' : 'Show site list'}
          </button>
        </div>

        <aside className={`panel detail ${sheet === 'detail' ? 'open' : ''}`}>
          <SiteDetail site={selected} onClose={() => { update({ site: '' }); setSheet('list') }} />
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
        Map data © OpenStreetMap contributors, © OpenMapTiles, OpenFreeMap.
      </footer>
    </div>
  )
}
