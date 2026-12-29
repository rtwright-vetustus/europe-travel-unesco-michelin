import type { Site } from '../data/types'
import type { PersonalTravelState, Trip } from '../data/trips'

type Props = {
  trip: Trip
  sites: Site[]
  travelState: PersonalTravelState
}

export function TripRecap({ trip, sites, travelState }: Props) {
  const visitedStops = trip.stops.filter((stop) => travelState.visitedPlaces[stop.key])
  const countries = new Set<string>()
  const criteria = new Set<string>()
  for (const stop of visitedStops) {
    if (stop.key.startsWith('site:')) {
      const siteId = stop.key.slice(5).split(':')[0]
      const site = sites.find((item) => item.id === siteId)
      if (site) {
        site.states.forEach((state) => countries.add(state))
        if (site.criteria) criteria.add(site.criteria)
      }
    } else if (stop.city) {
      countries.add(stop.city)
    }
  }

  const mapped = visitedStops.filter((stop) => stop.point)
  const lats = mapped.map((stop) => stop.point!.lat)
  const lons = mapped.map((stop) => stop.point!.lon)
  const minLat = mapped.length ? Math.min(...lats) : 0
  const maxLat = mapped.length ? Math.max(...lats) : 0
  const minLon = mapped.length ? Math.min(...lons) : 0
  const maxLon = mapped.length ? Math.max(...lons) : 0
  const latSpan = Math.max(0.2, maxLat - minLat)
  const lonSpan = Math.max(0.2, maxLon - minLon)

  return (
    <section className="trip-recap">
      <h3>Trip recap</h3>
      <p>
        {visitedStops.length} visited stop{visitedStops.length === 1 ? '' : 's'} · {countries.size}{' '}
        {countries.size === 1 ? 'country' : 'countries'}
      </p>
      {visitedStops.length === 0 ? (
        <p className="empty">Mark a trip stop visited to start the recap.</p>
      ) : mapped.length ? (
        <svg className="visited-map" viewBox="0 0 100 60" role="img" aria-label="Visited stops map">
          {mapped.map((stop) => {
            const x = 8 + ((stop.point!.lon - minLon) / lonSpan) * 84
            const y = 8 + ((maxLat - stop.point!.lat) / latSpan) * 44
            return (
              <circle key={stop.id} cx={x} cy={y} r="2.4">
                <title>{stop.name}</title>
              </circle>
            )
          })}
        </svg>
      ) : (
        <p className="meta">Visited stops without map points stay on the list below.</p>
      )}
      {criteria.size ? <p className="meta">Criteria: {[...criteria].join('; ')}</p> : null}
      <ul className="place-list">
        {visitedStops.map((stop) => (
          <li key={stop.id}>
            {stop.name} · {travelState.visitedPlaces[stop.key]?.visitedDate || 'Undated'}
          </li>
        ))}
      </ul>
      <p className="meta">Photos you add stay on this device or in private account storage.</p>
    </section>
  )
}
