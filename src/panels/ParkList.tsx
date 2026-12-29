import type { Park } from '../data/loadParks'
import { Icon } from '../Icon'

type Props = {
  parks: Park[]
  selectedId: string
  onSelect: (id: string) => void
}

export function ParkList({ parks, selectedId, onSelect }: Props) {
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
              <span className="classification"><span className="swatch park" />{park.designation}</span>
              {!park.boundaryAvailable && <span className="meta">Boundary unavailable</span>}
            </span>
            <Icon name="next" size={17} />
          </button>
        </li>
      ))}
    </ul>
  )
}
