import { Icon } from '../Icon'
import { formatGravelOpinionScore } from '../data/gravelFilters'
import type { GravelRoute } from '../data/gravelTypes'

type Props = {
  routes: GravelRoute[]
  selectedId: string
  onSelect: (id: string) => void
}

export function GravelList({ routes, selectedId, onSelect }: Props) {
  if (!routes.length) {
    return (
      <p className="notice">
        <Icon name="search" />
        No gravel routes match these filters. Clear search or filters to see the list again.
      </p>
    )
  }

  return (
    <ul className="site-list gravel-list">
      {routes.map((route) => (
        <li key={route.id}>
          <button
            type="button"
            aria-current={route.id === selectedId ? 'true' : undefined}
            onClick={() => onSelect(route.id)}
          >
            <span className="thumb gravel-thumb">
              <Icon name="route" size={28} />
              {route.rank != null ? <span className="gravel-rank">{route.rank}</span> : null}
            </span>
            <span className="result-text">
              <span className="site-name">{route.name}</span>
              <span className="location">
                <Icon name="pin" size={15} />
                {[route.country, route.region].filter(Boolean).join(' · ')}
              </span>
              <span className="classification">
                <span className="swatch gravel" />
                {route.score != null ? formatGravelOpinionScore(route.score) : null}
                {route.band ? <span className="year">{route.band}</span> : null}
              </span>
              {route.unconfirmed && <span className="meta">Unconfirmed gravel share</span>}
              {route.membersOnly && <span className="meta">Members-only publisher track</span>}
            </span>
            <Icon name="next" size={17} />
          </button>
        </li>
      ))}
    </ul>
  )
}
