import { useState } from 'react'
import { Icon } from '../Icon'
import { placeStatus, type PlaceActionInput } from '../data/placeKeys'
import { buildExternalStopLinks } from '../data/routing'
import {
  addStopToTrip,
  markPlaceVisited,
  removeSavedPlace,
  savePlace,
  unmarkPlaceVisited,
  type PersonalTravelState,
} from '../data/trips'

type Props = {
  place: PlaceActionInput
  travelState: PersonalTravelState
  onCommit: (
    updater: (current: PersonalTravelState) => PersonalTravelState,
    kind: string,
    summary: string,
  ) => void
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10)
}

export function PlaceActions({ place, travelState, onCommit }: Props) {
  const status = placeStatus(travelState, place.key)
  const onTrip = travelState.trips.some((trip) => trip.stops.some((stop) => stop.key === place.key))
  const [shareNote, setShareNote] = useState('')
  const links = buildExternalStopLinks({
    id: place.key,
    key: place.key,
    name: place.name,
    kind: place.kind,
    url: place.url ?? '',
    city: place.city,
    point: place.point,
    locationPrecision: place.locationPrecision ?? (place.point ? 'confirmed' : 'city-only'),
    notes: '',
    revision: 1,
    addedAt: '',
    updatedAt: '',
  })

  async function sharePlace() {
    const url = window.location.href
    try {
      if (navigator.share) {
        await navigator.share({ title: place.name, url })
        setShareNote('Shared')
        return
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
    }
    try {
      await navigator.clipboard.writeText(url)
      setShareNote('Link copied')
    } catch {
      setShareNote('Copy the address bar to share this place')
    }
  }

  return (
    <div className="place-actions" role="group" aria-label={`Actions for ${place.name}`}>
      <button
        type="button"
        aria-pressed={status.saved}
        onClick={() =>
          onCommit(
            (current) =>
              status.saved
                ? removeSavedPlace(current, place.key)
                : savePlace(current, {
                    key: place.key,
                    name: place.name,
                    kind: place.kind,
                    url: place.url,
                    city: place.city,
                    point: place.point,
                    locationPrecision: place.locationPrecision,
                  }),
            status.saved ? 'unsave-place' : 'save-place',
            status.saved ? `Removed ${place.name} from saved places` : `Saved ${place.name}`,
          )
        }
      >
        <Icon name={status.saved ? 'check' : 'save'} size={18} />
        {status.saved ? 'Saved' : 'Save'}
      </button>
      <button
        type="button"
        className="primary"
        aria-pressed={onTrip}
        onClick={() =>
          onCommit(
            (current) =>
              addStopToTrip(current, current.activeTripId, {
                key: place.key,
                name: place.name,
                kind: place.kind,
                url: place.url,
                city: place.city,
                point: place.point,
                locationPrecision: place.locationPrecision,
              }),
            'add-stop',
            `Added ${place.name} to the active trip`,
          )
        }
      >
        <Icon name="plus" size={18} />
        {onTrip ? 'On trip' : 'Add to trip'}
      </button>
      <button
        type="button"
        aria-pressed={status.visited}
        onClick={() =>
          onCommit(
            (current) =>
              status.visited
                ? unmarkPlaceVisited(current, place.key)
                : markPlaceVisited(current, {
                    placeKey: place.key,
                    name: place.name,
                    kind: place.kind,
                    visitedDate: todayIsoDate(),
                  }),
            status.visited ? 'unmark-visited' : 'mark-visited',
            status.visited ? `Cleared visited mark for ${place.name}` : `Marked ${place.name} visited`,
          )
        }
      >
        <Icon name="calendar" size={18} />
        {status.visited ? 'Visited' : 'Mark visited'}
      </button>
      <a className="place-action-link" href={links.googleMaps} target="_blank" rel="noreferrer">
        Google Maps
      </a>
      <a className="place-action-link" href={links.appleMaps} target="_blank" rel="noreferrer">
        Apple Maps
      </a>
      <a className="place-action-link" href={links.openStreetMap} target="_blank" rel="noreferrer">
        OpenStreetMap
      </a>
      <button type="button" onClick={() => void sharePlace()}>
        <Icon name="external" size={18} />
        Share
      </button>
      {shareNote ? <p className="meta place-share-note" role="status">{shareNote}</p> : null}
    </div>
  )
}

export function PlaceStatusLabel({ saved, visited }: { saved: boolean; visited: boolean }) {
  if (!saved && !visited) return null
  return (
    <span className="place-status">
      {saved ? <span className="place-status-saved">Saved</span> : null}
      {visited ? <span className="place-status-visited">Visited</span> : null}
    </span>
  )
}
