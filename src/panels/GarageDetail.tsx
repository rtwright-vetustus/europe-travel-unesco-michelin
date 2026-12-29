import { Icon } from '../Icon'
import type { Garage } from '../data/garageTypes'
import { garagePlaceKey } from '../data/placeKeys'
import type { PersonalTravelState } from '../data/trips'
import { PlaceActions } from './PlaceActions'
import { PlaceAudio } from './PlaceAudio'

type Props = {
  garage: Garage | null
  travelState: PersonalTravelState
  onCommit: (
    updater: (current: PersonalTravelState) => PersonalTravelState,
    kind: string,
    summary: string,
  ) => void
  onClose: () => void
}

export function GarageDetail({ garage, travelState, onCommit, onClose }: Props) {
  if (!garage) {
    return (
      <div className="detail-body">
        <p className="empty">Select a garage on the map or in the list to see its town, note, and trip actions.</p>
      </div>
    )
  }

  const point = garage.mapped && garage.lat != null && garage.lon != null
    ? { lat: garage.lat, lon: garage.lon }
    : undefined
  const kindLabel = garage.kind === 'official' ? 'Official' : 'Independent'

  return (
    <article className="detail-body">
      <button type="button" onClick={onClose}><Icon name="back" />Close garage</button>
      <h2>{garage.name}</h2>
      <p className="meta">{garage.city}, {garage.country} · {kindLabel}</p>
      <PlaceActions
        place={{
          key: garagePlaceKey(garage.id),
          name: garage.name,
          kind: 'Garage',
          url: garage.website || '',
          city: garage.city,
          point,
          locationPrecision: garage.coordinatePrecision,
        }}
        travelState={travelState}
        onCommit={onCommit}
      />
      <PlaceAudio text={`${garage.name}. ${garage.city}, ${garage.country}. ${garage.note}`} />
      <section>
        <h3>Listing</h3>
        <p>{garage.note}</p>
        {garage.website ? (
          <p>
            <a href={garage.website} target="_blank" rel="noreferrer">Business website</a>
          </p>
        ) : (
          <p className="meta">No confirmed website is listed for this garage.</p>
        )}
      </section>
      <section>
        <h3>Map location</h3>
        {!garage.mapped ? (
          <p className="meta">This garage has no map location. The list entry is kept for trip planning by name.</p>
        ) : garage.coordinatePrecision === 'city-only' ? (
          <p className="meta">
            These points are town locator coordinates. They are not a confirmed street address.
          </p>
        ) : (
          <p className="meta">The pin uses a confirmed business location from OpenStreetMap.</p>
        )}
        {point ? <p className="meta">{point.lat.toFixed(4)}°, {point.lon.toFixed(4)}°</p> : null}
      </section>
      <p className="meta">
        This directory is independent and is not affiliated with Porsche AG. It is not a complete dealer list.
        Listings are informational, not endorsements, and networks change.
      </p>
    </article>
  )
}
