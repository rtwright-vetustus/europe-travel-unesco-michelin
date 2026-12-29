import { useEffect, useState } from 'react'
import type { Trip } from '../data/trips'

type Snapshot = {
  trip: Trip
  ownerDisplayName?: string
}

type Props = {
  token: string
  onClose: () => void
}

export function SharedTripPanel({ token, onClose }: Props) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/trips/shared?token=${encodeURIComponent(token)}`, {
      signal: controller.signal,
      credentials: 'same-origin',
    })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(body.error || 'This share link is unavailable.')
        setSnapshot(body)
        setError('')
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return
        setError(err.message)
      })
    return () => controller.abort()
  }, [token])

  return (
    <div className="planner-body">
      <button type="button" onClick={onClose}>
        Close shared trip
      </button>
      <h2>Shared trip</h2>
      {error ? <p className="empty">{error}</p> : null}
      {!error && !snapshot ? <p className="status">Loading shared trip…</p> : null}
      {snapshot ? (
        <>
          <p className="meta">
            Unlisted snapshot{snapshot.ownerDisplayName ? ` from ${snapshot.ownerDisplayName}` : ''}. Guide listing
            bodies are not included.
          </p>
          <h3>{snapshot.trip.name}</h3>
          {(snapshot.trip.days?.length ? snapshot.trip.days : [{ id: 'day', title: '', date: '', stopIds: snapshot.trip.stops.map((stop) => stop.id) }]).map(
            (day, index) => (
              <section key={day.id}>
                <h4>{day.title || `Day ${index + 1}`}</h4>
                <ul className="place-list">
                  {day.stopIds.map((stopId) => {
                    const stop = snapshot.trip.stops.find((item) => item.id === stopId)
                    if (!stop) return null
                    return (
                      <li key={stop.id}>
                        {stop.name}
                        {stop.city ? ` · ${stop.city}` : ''}
                        {stop.url ? (
                          <>
                            {' · '}
                            <a href={stop.url} target="_blank" rel="noreferrer">
                              Official page
                            </a>
                          </>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              </section>
            ),
          )}
        </>
      ) : null}
    </div>
  )
}
