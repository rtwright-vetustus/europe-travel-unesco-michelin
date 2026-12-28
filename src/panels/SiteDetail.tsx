import { useEffect, useState } from 'react'
import { Icon } from '../Icon'
import { loadNearbyMichelin, type NearbyMichelin } from '../data/loadMichelin'
import type { Site } from '../data/types'

type Props = {
  site: Site | null
  onClose: () => void
}

function placeLabel(item: { city: string; country: string }) {
  return [item.city, item.country].filter(Boolean).join(', ')
}

function NearbyGuide({ siteId }: { siteId: string }) {
  const [nearby, setNearby] = useState<NearbyMichelin | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    loadNearbyMichelin(siteId, controller.signal)
      .then((result) => {
        setNearby(result)
        setError('')
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return
        setError(err.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [siteId])

  return (
    <section>
      <h3>Nearby MICHELIN Guide</h3>
      {loading ? <p className="status">Loading Guide listings…</p> : null}
      {error ? <p className="empty">{error}</p> : null}
      {!loading && !error && nearby?.note ? <p className="empty">{nearby.note}</p> : null}
      {!loading && !error && nearby && !nearby.note ? (
        <>
          {nearby.place?.city ? (
            <p className="meta">
              Listings for {placeLabel(nearby.place)}. These are Guide entries for that city, not a walking route from the site.
            </p>
          ) : null}
          <h4>Restaurants</h4>
          {nearby.restaurants.length ? (
            <ul className="place-list">
              {nearby.restaurants.map((item) => (
                <li key={item.id || item.name}>
                  {item.url ? <a href={item.url}>{item.name}</a> : <span>{item.name}</span>}
                  <p className="meta">
                    {[item.distinction, item.cuisine, item.price, item.distanceKm != null ? `${item.distanceKm} km` : '']
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">No MICHELIN Guide restaurants were returned for this city.</p>
          )}
          <h4>Hotels</h4>
          {nearby.hotels.length ? (
            <ul className="place-list">
              {nearby.hotels.map((item) => (
                <li key={item.id || item.name}>
                  {item.url ? <a href={item.url}>{item.name}</a> : <span>{item.name}</span>}
                  <p className="meta">{[item.distinction, placeLabel(item)].filter(Boolean).join(' · ')}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">No MICHELIN Guide hotels were returned for this city.</p>
          )}
          <p className="meta">
            Guide listings from the{' '}
            <a href="https://guide.michelin.com">MICHELIN Guide</a>
            {' '}via Anakin. Open a name to read the official page. Personal, non-commercial use only.
          </p>
        </>
      ) : null}
    </section>
  )
}

export function SiteDetail({ site, onClose }: Props) {
  const [photoFailed, setPhotoFailed] = useState(false)
  if (!site) {
    return (
      <div className="detail-body">
        <p className="empty">Select a site on the map or in the list to see its picture and facts.</p>
      </div>
    )
  }

  const outside = site.components.filter((point) => !point.inRegion)

  return (
    <article className="detail-body">
      <button type="button" onClick={onClose}><Icon name="back" />Close site</button>
      {site.image && !photoFailed ? (
        <img
          className="hero-photo"
          src={site.image.value.thumbUrl}
          onError={() => setPhotoFailed(true)}
          alt={site.name}
          width={640}
          height={180}
        />
      ) : (
        <p className="empty">{photoFailed ? 'The site picture could not load.' : 'No public picture is available for this site.'}</p>
      )}
      <h2>{site.name}</h2>
      <p className="meta">
        {site.states.join(', ')} · {site.category}
        {site.year ? ` · Inscribed ${site.year}` : ''}
        {site.danger ? ' · In danger' : ''}
      </p>
      <section>
        <h3>Facts</h3>
        <p>Criteria: {site.criteria || 'Not listed'}</p>
        <p>Site locations: {site.components.length || 'Unavailable'}</p>
        <p className="meta">These points are UNESCO locator coordinates. They are not property boundaries.</p>
        {site.coordinateSource !== 'unesco-xml' ? (
          <p className="meta">Coordinate source: {site.coordinateSource}</p>
        ) : null}
        {outside.length ? (
          <p>{outside.length} component locations lie outside Europe and North America.</p>
        ) : null}
      </section>
      <section>
        <h3>Wikipedia extract</h3>
        {site.extract?.value.text ? (
          <>
            <p>{site.extract.value.text}</p>
            <p className="meta">
              Text from <a href={site.extract.value.pageUrl}>Wikipedia</a>, licensed {site.extract.license}.
            </p>
          </>
        ) : (
          <p className="empty">No Wikipedia extract is available for this site.</p>
        )}
      </section>
      {site.shortDescription ? (
        <section>
          <h3>UNESCO excerpt</h3>
          <p>{site.shortDescription}</p>
        </section>
      ) : null}
      <NearbyGuide key={site.id} siteId={site.id} />
      <section>
        <h3>Sources</h3>
        <p>
          <a href={site.unescoUrl}>UNESCO World Heritage Centre page</a>
        </p>
        {site.image ? (
          <p className="meta">
            Picture: {site.image.value.author}. License: {site.image.value.license}.{' '}
            <a href={site.image.value.fileUrl}>Commons file</a>
          </p>
        ) : null}
        <p className="meta">Copyright © 1992 - 2026 UNESCO/World Heritage Centre. All rights reserved.</p>
      </section>
    </article>
  )
}
