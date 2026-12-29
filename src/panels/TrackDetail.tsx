import { Icon } from '../Icon'
import { trackPlaceKey } from '../data/placeKeys'
import { TRACK_REGION_LABELS, type Track } from '../data/trackTypes'
import type { PersonalTravelState } from '../data/trips'
import { PlaceActions } from './PlaceActions'

type Props = {
  track: Track | null
  travelState: PersonalTravelState
  onCommit: (
    updater: (current: PersonalTravelState) => PersonalTravelState,
    kind: string,
    summary: string,
  ) => void
  onClose: () => void
}

export function TrackDetail({ track, travelState, onCommit, onClose }: Props) {
  if (!track) {
    return (
      <div className="detail-body">
        <p className="empty">Select a circuit on the map or in the list to see its length, location, and official site.</p>
      </div>
    )
  }

  const mapped = Boolean(track.mapped && track.lat != null && track.lon != null)

  return (
    <article className="detail-body track-detail">
      <button type="button" onClick={onClose}>
        <Icon name="back" />Close circuit
      </button>
      <h2>{track.name}</h2>
      <p className="meta">
        {[track.locality, track.country, TRACK_REGION_LABELS[track.region]].filter(Boolean).join(' · ')}
      </p>
      <PlaceActions
        place={{
          key: trackPlaceKey(track.id),
          name: track.name,
          kind: 'Track',
          url: track.officialUrl,
          city: track.locality,
          ...(mapped ? { point: { lat: track.lat as number, lon: track.lon as number } } : {}),
          locationPrecision: mapped ? 'confirmed' : 'city-only',
        }}
        travelState={travelState}
        onCommit={onCommit}
      />
      <section>
        <h3>Circuit facts</h3>
        <p>{track.note}</p>
        <p>Lap length {track.lengthKm.toLocaleString(undefined, { maximumFractionDigits: 3 })} km.</p>
        {!mapped && <p>This circuit is listed, but it does not yet have a verified map point.</p>}
      </section>
      <p>
        <a href={track.officialUrl} target="_blank" rel="noreferrer">
          Official circuit website
        </a>
      </p>
    </article>
  )
}
