import { Icon } from '../Icon'
import { formatOpinionScore, formatRoadRank, roadListLabel, roadSeasonFlagLabel, selectedSeasonFlag } from '../data/roadMatch'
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

  const showRanking = roads.some((road) => road.rank != null || road.score != null)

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
                {road.rank != null ? <span className="road-rank">{formatRoadRank(road.rank)}</span> : null}
              </span>
              <span className="result-text">
                <span className="site-name">{road.name}</span>
                <span className="location">
                  <Icon name="pin" size={15} />
                  {[road.country, road.region].filter(Boolean).join(' · ')}
                </span>
                <span className="classification">
                  <span className="swatch road" />
                  {showRanking && road.list === 'extra' ? roadListLabel(road.list) : null}
                  {road.score != null
                    ? `${road.list === 'extra' ? ' · ' : ''}${formatOpinionScore(road.score)}`
                    : null}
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
