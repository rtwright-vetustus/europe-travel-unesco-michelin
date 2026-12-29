import { Icon } from '../Icon'
import { trackPlaceKey } from '../data/placeKeys'
import { TRACK_REGION_LABELS, type Track } from '../data/trackTypes'
import { PlaceStatusLabel } from './PlaceActions'

type Props = {
  tracks: Track[]
  selectedId: string
  savedKeys?: ReadonlySet<string>
  visitedKeys?: ReadonlySet<string>
  distances?: ReadonlyMap<string, number>
  missing?: boolean
  missingMessage?: string | null
  onSelect: (id: string) => void
}

export function TrackList({
  tracks,
  selectedId,
  savedKeys,
  visitedKeys,
  distances,
  missing = false,
  missingMessage = null,
  onSelect,
}: Props) {
  if (missing) {
    return (
      <p className="notice" role="status">
        <Icon name="warning" />
        {missingMessage || 'Track records are unavailable.'}
      </p>
    )
  }

  if (!tracks.length) {
    return (
      <p className="notice">
        <Icon name="search" />
        No circuits match these filters. Clear search or filters to see the list again.
      </p>
    )
  }

  return (
    <ul className="site-list track-list">
      {tracks.map((track) => {
        const key = trackPlaceKey(track.id)
        const distance = distances?.get(track.id)
        return (
          <li key={track.id}>
            <button
              type="button"
              aria-current={track.id === selectedId ? 'true' : undefined}
              onClick={() => onSelect(track.id)}
            >
              <span className="thumb track-thumb">
                <Icon name="track" size={28} />
              </span>
              <span className="result-text">
                <span className="site-name">{track.name}</span>
                <span className="location">
                  <Icon name="pin" size={15} />
                  {[track.locality, track.country].filter(Boolean).join(' · ')}
                </span>
                <span className="classification">
                  <span className="swatch track" />
                  {track.lengthKm.toLocaleString(undefined, { maximumFractionDigits: 3 })} km
                  <span className="year">{TRACK_REGION_LABELS[track.region]}</span>
                  {!track.mapped && <span className="year">No map location</span>}
                  {distance != null && <span className="year">{distance.toFixed(0)} km away</span>}
                </span>
                <PlaceStatusLabel
                  saved={Boolean(savedKeys?.has(key))}
                  visited={Boolean(visitedKeys?.has(key))}
                />
              </span>
              <Icon name="next" size={17} />
            </button>
          </li>
        )
      })}
    </ul>
  )
}
