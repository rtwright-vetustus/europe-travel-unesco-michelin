import type { Site } from '../data/types'
import { siteFamilyMarked } from '../data/placeKeys'
import { Icon } from '../Icon'
import { PlaceStatusLabel } from './PlaceActions'

type Props = {
  sites: Site[]
  selectedId: string
  savedKeys?: ReadonlySet<string>
  visitedKeys?: ReadonlySet<string>
  distances?: ReadonlyMap<string, number>
  onSelect: (id: string) => void
}

export function SiteList({ sites, selectedId, savedKeys, visitedKeys, distances, onSelect }: Props) {
  if (!sites.length) {
    return <p className="notice"><Icon name="search" />No sites match these filters. Clear search or filters to see the list again.</p>
  }

  return (
    <ul className="site-list">
      {sites.map((site) => (
        <li key={site.id}>
          <button
            type="button"
            aria-current={site.id === selectedId ? 'true' : undefined}
            onClick={() => onSelect(site.id)}
          >
            <span className="thumb">
              <Icon name={site.category === 'Natural' ? 'park' : 'heritage'} size={32} />
              {site.image && (
              <img
                src={site.image.value.thumbUrl}
                alt=""
                width={108}
                height={96}
                loading="lazy"
                onError={(event) => { event.currentTarget.hidden = true }}
              />
              )}
            </span>
            <span className="result-text">
              <span className="site-name">{site.name}</span>
              <span className="location" title={site.states.join(', ')}>
                <Icon name="pin" size={15} />
                {site.states.length > 2 ? `${site.states[0]} +${site.states.length - 1} more` : site.states.join(', ')}
              </span>
              <span className="classification">
                <span className={`swatch ${site.category.toLowerCase()}`} />{site.category}
                {site.year && <span className="year">{site.year}</span>}
                {site.components.length > 1 && <span className="year">{site.components.length} locations</span>}
                {site.danger && <strong>In danger</strong>}
                {distances?.get(site.id) != null && <span className="year">{distances.get(site.id)!.toFixed(1)} km</span>}
                <PlaceStatusLabel
                  saved={Boolean(savedKeys && siteFamilyMarked(savedKeys, site.id))}
                  visited={Boolean(visitedKeys && siteFamilyMarked(visitedKeys, site.id))}
                />
              </span>
              {!site.mapped && <span className="meta">Location unavailable</span>}
            </span>
            <Icon name="next" size={17} />
          </button>
        </li>
      ))}
    </ul>
  )
}
