import { Icon } from '../Icon'
import { formatOpinionScore, roadSeasonFlagLabel, selectedSeasonFlag } from '../data/roadMatch'
import type { Road, RoadSeason } from '../data/roadTypes'

type Props = {
  roads: Road[]
  selectedId: string
  season: RoadSeason | 'all'
  onSelect: (id: string) => void
}

export function RoadList({ roads, selectedId, season, onSelect }: Props) {
  if (!roads.length) {
    return (
      <p className="notice">
        <Icon name="search" />
        No driving roads match these filters. Clear search or filters to see the list again.
      </p>
    )
  }

  return (
    <ul className="site-list road-list">
      {roads.map((road) => {
        const flag = selectedSeasonFlag(road, season)
        return (
          <li key={road.id}>
            <button
              type="button"
              aria-current={road.id === selectedId ? 'true' : undefined}
              onClick={() => onSelect(road.id)}
            >
              <span className="thumb road-thumb">
                <Icon name="road" size={28} />
                <span className="road-rank">{road.rank}</span>
              </span>
              <span className="result-text">
                <span className="site-name">{road.name}</span>
                <span className="location">
                  <Icon name="pin" size={15} />
                  {[road.country, road.region].filter(Boolean).join(' · ')}
                </span>
                <span className="classification">
                  <span className="swatch road" />
                  {formatOpinionScore(road.score)}
                  {flag && (
                    <span className="year">
                      {season[0].toUpperCase() + season.slice(1)}: {roadSeasonFlagLabel(flag)}
                    </span>
                  )}
                </span>
                {!road.sourceChecked && <span className="meta">Not source-checked</span>}
              </span>
              <Icon name="next" size={17} />
            </button>
          </li>
        )
      })}
    </ul>
  )
}
