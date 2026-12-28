import type { Park } from '../data/loadParks'

type Props = {
  parks: Park[]
  selectedId: string
  missing: boolean
  onSelect: (id: string) => void
}

export function ParkList({ parks, selectedId, missing, onSelect }: Props) {
  if (missing) {
    return <p className="empty" style={{ padding: 16 }}>Park files are missing. Run npm run ingest:parks, then reload.</p>
  }
  if (!parks.length) {
    return <p className="empty" style={{ padding: 16 }}>No parks match these filters. Clear search or country to see the list again.</p>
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
            <span>
              <p className="site-name">{park.nameEnglish || park.name}</p>
              <p className="meta">
                {park.countries.join(', ')} · {park.designation}
                {!park.boundaryAvailable ? ' · Boundary unavailable' : ''}
              </p>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
