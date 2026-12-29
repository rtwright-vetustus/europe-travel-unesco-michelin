import { distance } from '../data/area'
import type { Site } from '../data/types'
import type { Trip } from '../data/trips'

type Props = {
  trip: Trip
  sites: Site[]
  onAdd: (site: Site) => void
}

function walkingMinutes(km: number) {
  return Math.max(1, Math.round((km / 4.5) * 60))
}

export function DaySuggestions({ trip, sites, onAdd }: Props) {
  const used = new Set(
    trip.stops.map((stop) => (stop.key.startsWith('site:') ? stop.key.slice(5).split(':')[0] : '')),
  )
  const anchors = trip.stops.filter((stop) => stop.point)
  const suggestions = sites
    .filter((site) => site.representative && !used.has(site.id))
    .map((site) => {
      const nearest = anchors.length
        ? Math.min(...anchors.map((stop) => distance(stop.point!, site.representative!)))
        : 0
      return { site, nearest }
    })
    .filter((item) => !anchors.length || item.nearest <= 80)
    .sort((a, b) => a.nearest - b.nearest)
    .slice(0, 5)

  if (!suggestions.length) {
    return <p className="meta">No further atlas sites sit near this trip.</p>
  }

  return (
    <section>
      <h3>Day suggestions</h3>
      <p className="meta">These suggestions use only places already loaded in the atlas.</p>
      <ul className="place-list">
        {suggestions.map(({ site, nearest }) => (
          <li key={site.id}>
            <strong>{site.name}</strong>
            <p className="meta">
              {nearest
                ? nearest <= 12
                  ? `${nearest.toFixed(1)} km straight-line · about ${walkingMinutes(nearest)} min walking estimate`
                  : `${nearest.toFixed(1)} km straight-line from the trip`
                : site.states.join(', ')}
            </p>
            <button type="button" onClick={() => onAdd(site)}>
              Add to trip
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
