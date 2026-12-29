import type { Park } from '../data/loadParks'
import { parkPlaceKey } from '../data/placeKeys'
import { Icon } from '../Icon'
import { PlaceStatusLabel } from './PlaceActions'

type Props = {
  parks: Park[]
  selectedId: string
  savedKeys?: ReadonlySet<string>
  visitedKeys?: ReadonlySet<string>
  distances?: ReadonlyMap<string, number>
  onSelect: (id: string) => void
}

export function ParkList({ parks, selectedId, savedKeys, visitedKeys, distances, onSelect }: Props) {
  if (!parks.length) {
    return <p className="notice"><Icon name="search" />No parks match these filters. Clear search or country to see the list again.</p>
  }

  return (
    <ul className="site-list park-list">
      {parks.map((park) => (
        <li key={park.id}>
          <button
            type="button"
            aria-current={park.id === selectedId ? 'true' : undefined}
            onClick={() => onSelect(park.id)}
          >
            <span className="thumb"><Icon name="park" size={32} /></span>
            <span className="result-text">
              <span className="site-name">{park.nameEnglish || park.name}</span>
              <span className="location"><Icon name="pin" size={15} />{park.countries.join(', ')}</span>
              <span className="classification">
                <span className="swatch park" />{park.designation}
                {distances?.get(park.id) != null && <span className="year">{distances.get(park.id)!.toFixed(1)} km</span>}
                <PlaceStatusLabel
                  saved={Boolean(savedKeys?.has(parkPlaceKey(park.id)))}
                  visited={Boolean(visitedKeys?.has(parkPlaceKey(park.id)))}
                />
              </span>
              {!park.boundaryAvailable && <span className="meta">Boundary unavailable</span>}
            </span>
            <Icon name="next" size={17} />
          </button>
        </li>
      ))}
    </ul>
  )
}
