import type { Garage } from '../data/garageTypes'
import { garagePlaceKey } from '../data/placeKeys'
import { Icon } from '../Icon'
import { PlaceStatusLabel } from './PlaceActions'
import { MISSING_GARAGES_MESSAGE } from '../data/loadGarages'

type Props = {
  garages: Garage[]
  selectedId: string
  savedKeys?: ReadonlySet<string>
  visitedKeys?: ReadonlySet<string>
  distances?: ReadonlyMap<string, number>
  onSelect: (id: string) => void
  missing?: boolean
  missingMessage?: string | null
}

function kindLabel(kind: Garage['kind']) {
  return kind === 'official' ? 'Official' : 'Independent'
}

export function GarageList({
  garages,
  selectedId,
  savedKeys,
  visitedKeys,
  distances,
  onSelect,
  missing = false,
  missingMessage = null,
}: Props) {
  if (missing) {
    return (
      <div className="notice" role="status">
        <Icon name="warning" />
        <div>
          <p>{missingMessage || MISSING_GARAGES_MESSAGE}</p>
          <p className="meta">World Heritage sites, parks, archaeology, and roads remain available.</p>
        </div>
      </div>
    )
  }

  if (!garages.length) {
    return <p className="notice"><Icon name="search" />No garages match these filters. Clear search, country, or kind to see the list again.</p>
  }

  return (
    <ul className="site-list park-list">
      {garages.map((garage) => (
        <li key={garage.id}>
          <button
            type="button"
            aria-current={garage.id === selectedId ? 'true' : undefined}
            onClick={() => onSelect(garage.id)}
          >
            <span className="thumb"><Icon name="car" size={32} /></span>
            <span className="result-text">
              <span className="site-name">{garage.name}</span>
              <span className="location"><Icon name="pin" size={15} />{garage.city}, {garage.country}</span>
              <span className="classification">
                <span className="swatch garage" />{kindLabel(garage.kind)}
                {distances?.get(garage.id) != null && <span className="year">{distances.get(garage.id)!.toFixed(1)} km</span>}
                <PlaceStatusLabel
                  saved={Boolean(savedKeys?.has(garagePlaceKey(garage.id)))}
                  visited={Boolean(visitedKeys?.has(garagePlaceKey(garage.id)))}
                />
              </span>
              {!garage.mapped && <span className="meta">No map location</span>}
            </span>
            <Icon name="next" size={17} />
          </button>
        </li>
      ))}
    </ul>
  )
}
