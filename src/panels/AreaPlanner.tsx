import { useEffect, useRef, useState } from 'react'
import { Icon } from '../Icon'
import { countLocations, formatKm, guideListings, guideSites, mapLink, radii, type Area, type Listing, type Stop } from '../data/area'
import { cachedGuides, findLocal } from '../data/areaGuide'
import type { Site } from '../data/types'
import type { Park } from '../data/loadParks'
import './area.css'

type Props = {
  active: boolean
  area: Area | null
  sites: Site[]
  matches: (Site & { distance: number })[]
  parks: (Park & { distance: number })[]
  parkStatus: string
  siteStatus: string
  onArea: (area: Area | null) => void
  onPick: () => void
  onClose: () => void
  onSite: (id: string) => void
  onPark: (id: string) => void
}

const tripKey = 'wright.travel.stops.v1'
const presets = [
  { name: 'Paris', id: '600' },
  { name: 'Rome', id: '91' },
  { name: 'Ávila', id: '348' },
]

function readTrip(): Stop[] {
  try {
    const saved = JSON.parse(localStorage.getItem(tripKey) ?? '[]')
    return Array.isArray(saved) ? saved.filter((item) => item?.key && item.name && typeof item.url === 'string') : []
  } catch {
    return []
  }
}

function normal(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function ChooseArea({ sites, onArea, onPick, siteStatus, active: visible }: Props) {
  const [search, setSearch] = useState('')
  const [location, setLocation] = useState('')
  const request = useRef(0)
  useEffect(() => () => { request.current++ }, [visible])
  const query = normal(search.trim())
  const suggestions = query
    ? sites.filter((site) => site.components.length && normal([site.name, ...site.states].join(' ')).includes(query))
      .slice(0, 12).map((site) => ({ site, name: site.name }))
    : presets.flatMap(({ name, id }) => {
      const site = sites.find((item) => item.id === id)
      return site?.components.length ? [{ site, name }] : []
    })

  function locate() {
    if (!navigator.geolocation) return setLocation('Location unavailable. Pick a point on the map instead.')
    const ticket = ++request.current
    setLocation('Finding your location…')
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (ticket === request.current) onArea({ name: 'Near me', lat: coords.latitude, lon: coords.longitude, km: 10 })
    }, () => {
      if (ticket === request.current) setLocation('Location unavailable. Pick a point on the map instead.')
    }, { timeout: 10000, maximumAge: 60000 })
  }

  return <div className="planner-body">
    <h2>Where are you headed?</h2>
    <p className="meta">Choose a base to find UNESCO sites, parks, restaurants and hotels nearby.</p>
    <div className="base-actions">
      <button className="primary" onClick={() => { setLocation(''); onPick() }}><Icon name="pin" size={17} />Pick on map</button>
      <button onClick={locate} disabled={location === 'Finding your location…'}><Icon name="target" size={17} />Near me</button>
    </div>
    {location && <p role="status" className="meta">{location}</p>}
    <label className="search">
      <Icon name="search" />
      <input type="search" value={search} aria-label="Find a UNESCO site or country" placeholder="UNESCO site or country"
        onChange={(event) => setSearch(event.target.value)} />
    </label>
    <h3>{query ? 'Matching sites' : 'Day trip ideas'}</h3>
    {siteStatus && <p role="status">{siteStatus}</p>}
    {!siteStatus && !suggestions.length && <p className="meta">No matching sites. Try a different name or pick on the map.</p>}
    {suggestions.map(({ site, name }) => {
      const options = query ? site.components : site.components.slice(0, 1)
      return options.map((point, i) => (
        <button className="base-row" key={`${site.id}:${i}`} onClick={() => onArea({ name, lat: point.lat, lon: point.lon, km: 50 })}>
          {site.image && <img loading="lazy" width="76" height="58" src={site.image.value.thumbUrl} alt=""
            onError={(event) => { event.currentTarget.hidden = true }} />}
          <span>{name}
            <small>{options.length > 1
              ? point.name || `${point.iso2?.toUpperCase() ?? ''} · ${point.lat.toFixed(3)}, ${point.lon.toFixed(3)}`
              : site.states.join(', ')}</small>
          </span>
          <Icon name="next" size={16} />
        </button>
      ))
    })}
  </div>
}

type Trip = {
  stops: Stop[]
  change: (stops: Stop[]) => void
}

function Save({ stop, trip }: { stop: Stop; trip: Trip }) {
  const saved = trip.stops.some((item) => item.key === stop.key)
  return <button className="save-stop" aria-pressed={saved} aria-label={`${saved ? 'Remove' : 'Save'} ${stop.name}`}
    title={saved ? 'Remove from trip' : 'Save to trip'}
    onClick={() => trip.change(saved ? trip.stops.filter((item) => item.key !== stop.key) : [...trip.stops, stop])}>
    <Icon name={saved ? 'check' : 'save'} />
  </button>
}

function TripList({ trip }: { trip: Trip }) {
  const [copy, setCopy] = useState('')
  const text = trip.stops.map((stop, i) => `${i + 1}. ${stop.name}${stop.city ? `, ${stop.city}` : ''}\n${mapLink(stop)}`).join('\n\n')
  async function copyPlan() {
    try {
      await navigator.clipboard.writeText(text)
      setCopy('Copied')
    } catch {
      setCopy('manual')
    }
  }
  return <div className="planner-body">
    <h2>My trip</h2>
    <p className="meta">{trip.stops.length ? 'Saved on this device. Move stops up to set your visiting order.' : 'Save places with the bookmark button to build your trip.'}</p>
    {trip.stops.map((stop, index) => (
      <div className="stop-row" key={stop.key}>
        <div className="stop-copy">
          <small>{index + 1} · {stop.kind}{stop.city && ` · ${stop.city}`}</small>
          <strong>{stop.name}</strong>
          <a href={mapLink(stop)} target="_blank" rel="noreferrer">Open in Maps</a>
        </div>
        {index > 0 && <button aria-label={`Move ${stop.name} up`} onClick={() => {
          const next = [...trip.stops]
          next.splice(index - 1, 0, ...next.splice(index, 1))
          trip.change(next)
        }}><Icon name="up" /></button>}
        <Save stop={stop} trip={trip} />
      </div>
    ))}
    {!!text && <button className="primary copy-trip" onClick={copyPlan}>{copy === 'Copied' ? 'Copied' : 'Copy trip with map links'}</button>}
    {copy === 'manual' && <textarea readOnly aria-label="Copy trip manually" value={text} onFocus={(event) => event.currentTarget.select()} />}
  </div>
}

const sections = [
  ['UNESCO', 'heritage'], ['Food', 'food'], ['Hotels', 'bed'], ['Parks', 'park'],
] as const

function Overview({ active, area, sites, matches, parks, parkStatus, siteStatus, onArea, onSite, onPark, trip }: Props & { area: Area; trip: Trip }) {
  const [tab, setTab] = useState<string>('UNESCO')
  const [result, setResult] = useState<{ area: Area; listings: Listing[]; error: string } | null>(null)
  const guide = result?.area === area ? result.listings : []
  const status = result?.area === area ? result.error : 'Checking local Guide listings…'
  const [local, setLocal] = useState<Listing[] | null>(null)
  const [localStatus, setLocalStatus] = useState('')
  const request = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    const ids = guideSites(sites, area).map((s) => s.id)
    cachedGuides(ids, controller.signal).then((guides) => {
      if (controller.signal.aborted) return
      setResult({ area, listings: guideListings(guides, area), error: '' })
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ area, listings: [], error: 'The local MICHELIN Guide could not be loaded.' })
    })
    return () => controller.abort()
  }, [active, area, sites])

  useEffect(() => () => request.current?.abort(), [])

  async function searchLocal() {
    const controller = new AbortController()
    request.current = controller
    setLocalStatus('Searching…')
    try {
      setLocal(await findLocal(area, controller.signal))
      setLocalStatus('')
    } catch {
      if (!controller.signal.aborted) setLocalStatus('OpenStreetMap is unavailable. Try again later.')
    }
  }

  const dining = tab === 'Food'
  const kind = dining ? 'Restaurant' : 'Hotel'
  const suggestions = guide.filter((item) => item.kind === kind)
  const nearby = local?.filter((item) => item.kind === kind).slice(0, 12)
  const counts = [
    siteStatus ? '—' : matches.length,
    ...['Restaurant', 'Hotel'].map((type) => {
      const total = guide.filter((item) => item.kind === type).length + Math.min(12, local?.filter((item) => item.kind === type).length ?? 0)
      return total || (status || !local ? '—' : 0)
    }),
    parkStatus ? '—' : parks.length,
  ]
  function listing(item: Listing) {
    return <div key={item.key} className="stop-row">
      <div className="stop-copy">
        {item.url ? <a href={item.url} target="_blank" rel="noreferrer">{item.name}</a> : <strong>{item.name}</strong>}
        <small>{[item.city, item.distance != null && formatKm(item.distance), item.detail].filter(Boolean).join(' · ')}</small>
        {item.point && <a className="map-link" href={mapLink(item)} target="_blank" rel="noreferrer">Open in Maps</a>}
      </div>
      <Save stop={item} trip={trip} />
    </div>
  }

  const localSearch = <>
    <button className="local-search" disabled={localStatus === 'Searching…'} onClick={searchLocal}>
      <Icon name="search" size={17} />Find food and hotels within 2 km
    </button>
    <p className="meta" role="status">{localStatus || 'Sends the centre point to OpenStreetMap for local restaurants and hotels.'}</p>
  </>

  return <div className="planner-body">
    <div className="area-title">
      <h2 tabIndex={-1}>{area.name}
        {area.name === 'Map point' && <small>{area.lat.toFixed(4)}°, {area.lon.toFixed(4)}°</small>}
      </h2>
      <button onClick={() => onArea(null)}>Change</button>
    </div>
    <div className="radii" role="group" aria-label="Search radius">
      {radii.map((km) => <button key={km} aria-pressed={area.km === km} aria-label={`${km} km radius`}
        onClick={() => onArea({ ...area, km })}>{km}</button>)}
      <span>km</span>
    </div>
    <div className="categories" role="group" aria-label="Area overview">
      {sections.map(([label, icon], i) => <button key={label} aria-pressed={tab === label} onClick={() => setTab(label)}>
        <span><Icon name={icon} size={17} />{counts[i]}</span>{label}
      </button>)}
    </div>
    {tab === 'UNESCO' && <>
      <h3>World Heritage sites</h3>
      <p className="meta" role="status">{siteStatus || (matches.length
        ? `${matches.length} ${matches.length === 1 ? 'site' : 'sites'} (${countLocations(matches)} ${countLocations(matches) === 1 ? 'location' : 'locations'}) within ${area.km} km. Straight-line distances to the nearest listed location.`
        : 'No UNESCO locations in this area. Try a larger radius or a different base.')}</p>
      {!guide.length && !local && !status && localSearch}
      {local && <p className="meta" role="status">{local.length ? 'Local results are in Food and Hotels.' : 'No places returned within 2 km.'}</p>}
      {matches.map((site) => (
        <div key={site.id} className="stop-row">
          <button className="stop-copy" onClick={() => onSite(site.id)}>
            {site.image && <img loading="lazy" src={site.image.value.thumbUrl} width="72" height="68" alt=""
              onError={(event) => { event.currentTarget.hidden = true }} />}
            <span>{site.name}
              <small>{formatKm(site.distance)} · {site.category}{site.danger && ' · In danger'}
                {site.components.length > 1 && ` · ${site.components.length} locations`}</small>
            </span>
          </button>
          <Save trip={trip} stop={{ key: `site:${site.id}`, name: site.name, kind: 'UNESCO', point: site.representative!, url: site.unescoUrl }} />
        </div>
      ))}
    </>}
    {tab === 'Parks' && <>
      <h3>National parks</h3>
      <p className="meta">{parkStatus || (parks.length ? 'Straight-line distances to European park markers, not entrances or boundaries.' : 'No park markers within this radius. Coverage is limited to Europe.')}</p>
      {parks.map((park) => {
        const name = park.nameEnglish || park.name
        return <div className="stop-row" key={park.id}>
          <button className="stop-copy" onClick={() => onPark(park.id)}>
            <span>{name}<small>{formatKm(park.distance)} · {park.countries.join(', ')}</small></span>
          </button>
          <Save trip={trip} stop={{ key: `park:${park.id}`, name, kind: 'Park', point: park.representative!, url: park.protectedPlanetUrl }} />
        </div>
      })}
    </>}
    {(dining || tab === 'Hotels') && <>
      <h3>{dining ? 'Restaurants' : 'Hotels'} near your base</h3>
      {nearby ? <>
        <p className="meta">{nearby.length ? 'OpenStreetMap · up to 12 results within 2 km, by straight-line distance.' : 'No matching OpenStreetMap places returned within 2 km.'}</p>
        {nearby.map(listing)}
      </> : localSearch}
      <h3>MICHELIN Guide</h3>
      <p className="meta" role="status">{status || (suggestions.length
        ? 'City suggestions from saved Guide listings near regional sites. Venues without distances may be outside the radius.'
        : 'No saved city listings here. Open a site to check its Guide coverage.')}</p>
      {suggestions.map(listing)}
      <p className="meta">MICHELIN Guide via Anakin · Personal use only. © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>.</p>
    </>}
  </div>
}

export function AreaPlanner(props: Props) {
  const [stops, setStops] = useState(readTrip)
  const [saved, setSaved] = useState(false)
  const [temporary, setTemporary] = useState(false)
  const trip = {
    stops,
    change(next: Stop[]) {
      setStops(next)
      try {
        localStorage.setItem(tripKey, JSON.stringify(next))
        setTemporary(false)
      } catch {
        setTemporary(true)
      }
    },
  }
  return <>
    <div className="planner-head">
      <Icon name="area" /><strong>Area guide</strong>
      <button aria-pressed={saved} onClick={() => setSaved(!saved)}>
        <Icon name={saved ? 'back' : 'save'} size={16} />{saved ? 'Back' : `My trip (${stops.length})`}
      </button>
      <button aria-label="Close area guide" onClick={props.onClose}><Icon name="close" /></button>
    </div>
    {temporary && <p className="notice" role="alert">Storage unavailable. Stops will be lost when this guide closes.</p>}
    {saved && <TripList key={stops.map((s) => s.key).join('|')} trip={trip} />}
    <div hidden={saved}>
      {props.area
        ? <Overview {...props} area={props.area} key={`${props.area.lat},${props.area.lon}`} trip={trip} />
        : <ChooseArea {...props} key={String(props.active && !saved)} />}
    </div>
  </>
}
