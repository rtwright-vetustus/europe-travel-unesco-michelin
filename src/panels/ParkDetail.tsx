import { useEffect, useState } from 'react'
import { Icon } from '../Icon'
import {
  citationFromReport,
  loadParkImage,
  type Park,
  type ParkImage,
  type ParksReport,
} from '../data/loadParks'

type Props = {
  park: Park | null
  report: ParksReport | null
  trailsStatus: string
  geometrySource: string
  onClose: () => void
}

export function ParkDetail({ park, report, trailsStatus, geometrySource, onClose }: Props) {
  const [image, setImage] = useState<ParkImage | null>(null)
  const [imageError, setImageError] = useState('')
  const [imageLoading, setImageLoading] = useState(Boolean(park))

  useEffect(() => {
    if (!park) return
    const controller = new AbortController()
    loadParkImage(park.id, controller.signal)
      .then(setImage)
      .catch((err: Error) => {
        if (err.name === 'AbortError') return
        setImageError(err.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setImageLoading(false)
      })
    return () => controller.abort()
  }, [park])

  if (!park) {
    return (
      <div className="detail-body">
        <p className="empty">Select a park on the map or in the list to see its picture and facts.</p>
      </div>
    )
  }

  const citation = citationFromReport(report)
  const isPublicOsmPark = Boolean(park.osmId || park.id.startsWith('osm-'))

  return (
    <article className="detail-body">
      <button type="button" onClick={onClose}><Icon name="back" />Close park</button>
      {!isPublicOsmPark && imageLoading ? <p className="status">Loading picture…</p> : null}
      {image && !imageError ? (
        <img
          className="hero-photo"
          src={image.previewUrl}
          onError={() => setImageError('The park picture could not load.')}
          alt={image.title}
          width={640}
          height={180}
        />
      ) : null}
      {!isPublicOsmPark && !imageLoading && !image && !imageError ? (
        <p className="empty">No reusable Europeana picture is available for this park.</p>
      ) : null}
      {imageError ? <p className="empty">{imageError}</p> : null}
      <h2>{park.nameEnglish || park.name}</h2>
      <p className="meta">{park.countries.join(', ')} · {park.designation}</p>
      <section>
        <h3>Facts</h3>
        <p>IUCN category: {park.iucnCategory || 'Not listed'}</p>
        <p>Legal status: {park.legalStatus || 'Not listed'}</p>
        <p>Reported area: {park.reportedArea != null ? `${park.reportedArea} km²` : 'Not listed'}</p>
        <p>Geometry source: {geometrySource}</p>
        {isPublicOsmPark ? (
          <p className="meta">
            Public OpenStreetMap national park boundary (ODbL 1.0), cleared for public viewing and offline packs.
          </p>
        ) : !park.boundaryAvailable ? (
          <p className="meta">The official boundary is unavailable.</p>
        ) : null}
        {!isPublicOsmPark ? <p className="meta" role="status">{trailsStatus}</p> : null}
      </section>
      <section>
        <h3>Sources</h3>
        <p>
          {isPublicOsmPark ? (
            <a href={park.osmUrl || park.protectedPlanetUrl} target="_blank" rel="noreferrer">
              OpenStreetMap relation page
            </a>
          ) : (
            <a href={park.protectedPlanetUrl} target="_blank" rel="noreferrer">
              Protected Planet page
            </a>
          )}
        </p>
        {image ? (
          <p className="meta">
            Picture: {image.provider || 'Europeana provider'}. Rights: {image.rights}.{' '}
            <a href={image.guid}>Europeana record</a>
          </p>
        ) : null}
        {citation ? <p className="meta">{citation}</p> : null}
        <p className="meta">
          {isPublicOsmPark
            ? 'National park boundaries © '
            : 'Trails and fallback outlines © '}
          <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> (ODbL 1.0)
        </p>
      </section>
    </article>
  )
}
