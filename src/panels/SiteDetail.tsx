import { useEffect, useState } from 'react'
import { Icon } from '../Icon'
import { mapLink } from '../data/area'
import { ARCHAEOLOGY_ERA_LABELS } from '../data/archaeologyTypes'
import {
  resolveSiteBoundarySummary,
  type VerifiedBoundaryRecord,
} from '../data/boundaries'
import { componentRegion } from '../data/geography'
import { loadNearbyMichelin, type NearbyMichelin } from '../data/loadMichelin'
import {
  getConfirmedEntrances,
  localFeaturesForSite,
  type LocalFeature,
} from '../data/localFeatures'
import type { MapView, Site } from '../data/types'

type Props = {
  site: Site | null
  view?: MapView
  matchingLocations?: number
  boundaryRecords?: readonly VerifiedBoundaryRecord[]
  localFeatures?: readonly LocalFeature[]
  onClose: () => void
}

function boundaryBadgeInfo(precision: ReturnType<typeof resolveSiteBoundarySummary>['primaryPrecision']): {
  label: string
  className: string
} {
  if (precision === 'property-boundary') {
    return { label: 'Verified property boundary', className: 'precision-badge is-property' }
  }
  if (precision === 'approximate-outline') {
    return { label: 'Approximate outline', className: 'precision-badge is-approximate' }
  }
  if (precision === 'buffer-zone') {
    return { label: 'Buffer zone only', className: 'precision-badge is-buffer' }
  }
  return { label: 'Locator point only', className: 'precision-badge is-missing' }
}

function boundaryRecordLabel(precision: VerifiedBoundaryRecord['precision']): string {
  if (precision === 'property-boundary') return 'Property boundary'
  if (precision === 'buffer-zone') return 'Buffer zone'
  return 'Approximate outline'
}

function featureCategoryLabel(kind: LocalFeature['kind']): string {
  if (kind === 'entrance') return 'Confirmed entrance'
  if (kind === 'accessible-path') return 'Step-free path'
  if (kind === 'parking') return 'Parking'
  if (kind === 'viewpoint') return 'Viewpoint'
  return 'Nearby landmark'
}

function featureAccessDetail(feature: LocalFeature): string {
  return [
    feature.wheelchair === 'yes'
      ? 'Step-free'
      : feature.wheelchair === 'limited'
        ? 'Limited wheelchair access'
        : '',
    feature.access && feature.access !== 'yes' ? `Access: ${feature.access}` : '',
    feature.fee === 'yes' ? 'Paid' : feature.fee === 'no' ? 'Free' : '',
  ]
    .filter(Boolean)
    .join(' · ')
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
      <p className="meta">Restaurants, accommodations, and tourism from the MICHELIN Guide.</p>
      {loading ? <p className="status">Loading Guide listings…</p> : null}
      {error ? (
        <>
          <p className="empty">{error}</p>
          <p className="meta">
            Visit the <a href="https://guide.michelin.com" target="_blank" rel="noreferrer">MICHELIN Guide</a> directly.
          </p>
        </>
      ) : null}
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
          <h4>Accommodations</h4>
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
            <p className="empty">No MICHELIN Guide accommodations were returned for this city.</p>
          )}
          <h4>Tourism</h4>
          {(nearby.tourism ?? []).length ? (
            <ul className="place-list">
              {(nearby.tourism ?? []).map((item) => (
                <li key={item.id || item.name}>
                  {item.url ? <a href={item.url}>{item.name}</a> : <span>{item.name}</span>}
                  <p className="meta">{[item.category, item.excerpt].filter(Boolean).join(' · ')}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">No MICHELIN Guide tourism notes were returned for this city.</p>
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

export function SiteDetail({
  site,
  view = 'all',
  matchingLocations,
  boundaryRecords = [],
  localFeatures = [],
  onClose,
}: Props) {
  const [photoFailed, setPhotoFailed] = useState(false)
  if (!site) {
    return (
      <div className="detail-body">
        <p className="empty">Select a site on the map or in the list to see its picture and facts.</p>
      </div>
    )
  }

  const europeCount = site.components.filter((point) => componentRegion(point) === 'europe').length
  const northAmericaCount = site.components.filter((point) => componentRegion(point) === 'north-america').length
  const outsideCount = site.components.filter((point) => componentRegion(point) === 'other').length
  const viewLabel = view === 'europe' ? 'Europe' : view === 'north-america' ? 'North America' : ''
  const scopedNote =
    viewLabel && matchingLocations != null && matchingLocations < site.components.length
      ? ` (${matchingLocations} in ${viewLabel})`
      : ''
  const boundarySummary = resolveSiteBoundarySummary(site, boundaryRecords)
  const badge = boundaryBadgeInfo(boundarySummary.primaryPrecision)
  const siteEntrances = getConfirmedEntrances(site.id, localFeatures)
  const siteLocalFeatures = localFeaturesForSite(site.id, localFeatures).filter(
    (item) => item.kind !== 'entrance',
  )
  const namedEras = (site.eras ?? []).filter((era) => era !== 'other')
  const erasLabel = namedEras.length
    ? namedEras.map((era) => ARCHAEOLOGY_ERA_LABELS[era] ?? era).join(', ')
    : ''
  const pleiadesId = site.pleiadesId || site.pleiades?.id || null
  const pleiadesUrl = pleiadesId
    ? `https://pleiades.stoa.org/places/${encodeURIComponent(pleiadesId)}`
    : null
  const hasArchaeologyMeta = Boolean(
    erasLabel ||
    (site.cultures && site.cultures.length > 0) ||
    (site.periods && site.periods.length > 0) ||
    site.tier != null ||
    pleiadesUrl,
  )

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
        <p>
          Site locations: {site.components.length ? `${site.components.length}${scopedNote}` : 'Unavailable'}
        </p>
        {europeCount > 0 && northAmericaCount > 0 ? (
          <p className="meta">
            Transcontinental property: {europeCount} in Europe and {northAmericaCount} in North America (counted once in All sites).
          </p>
        ) : null}
        <p className="meta">These points are UNESCO locator coordinates. They are not property boundaries.</p>
        {site.coordinateSource !== 'unesco-datahub' && site.coordinateSource !== 'unesco-xml' ? (
          <p className="meta">Coordinate source: {site.coordinateSource}</p>
        ) : null}
        {outsideCount ? (
          <p>
            {outsideCount} {outsideCount === 1 ? 'component location lies' : 'component locations lie'} outside geographic Europe and North America.
          </p>
        ) : null}
      </section>
      <section aria-labelledby="boundary-provenance-heading">
        <h3 id="boundary-provenance-heading">Boundary &amp; provenance</h3>
        <div className="provenance-card">
          <div>
            <span className={badge.className}>{badge.label}</span>
          </div>
          {boundarySummary.records.length ? (
            <ul className="place-list">
              {boundarySummary.records.map((record, index) => (
                <li key={`${record.siteId}:${record.osmId ?? record.componentIndex ?? index}:${record.precision}`}>
                  <strong>{record.componentName || boundaryRecordLabel(record.precision)}</strong>
                  <p className="meta">
                    {[
                      boundaryRecordLabel(record.precision),
                      record.areaKm2 != null ? `${record.areaKm2} km²` : '',
                      `Verified ${record.lastVerified}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="meta">
                    Source:{' '}
                    {record.sourceUrl ? (
                      <a href={record.sourceUrl} target="_blank" rel="noreferrer">{record.source}</a>
                    ) : (
                      record.source
                    )}
                    {' · '}License:{' '}
                    {record.licenseUrl ? (
                      <a href={record.licenseUrl} target="_blank" rel="noreferrer">{record.license}</a>
                    ) : (
                      record.license
                    )}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
          {boundarySummary.missingNotice ? (
            <p className="meta">{boundarySummary.missingNotice}</p>
          ) : null}
        </div>
      </section>
      {(siteEntrances.length > 0 || siteLocalFeatures.length > 0) ? (
        <section aria-labelledby="local-access-heading">
          <h3 id="local-access-heading">Confirmed entrances &amp; local access</h3>
          {siteEntrances.length ? (
            <>
              <h4>Confirmed visitor entrances</h4>
              <ul className="place-list">
                {siteEntrances.slice(0, 6).map((entrance) => (
                  <li key={entrance.id}>
                    <strong>
                      {entrance.name}
                      {entrance.isPrimaryEntrance ? ' (Primary)' : ''}
                    </strong>
                    <p className="meta">
                      {[
                        'Confirmed coordinates',
                        featureAccessDetail(entrance),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <p className="meta">
                      <a
                        href={mapLink({
                          key: entrance.id,
                          name: entrance.name,
                          kind: 'UNESCO',
                          point: entrance.point,
                          url: entrance.osmUrl ?? site.unescoUrl,
                        })}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open entrance in Maps
                      </a>
                      {entrance.osmUrl ? (
                        <>
                          {' · '}
                          <a href={entrance.osmUrl} target="_blank" rel="noreferrer">OpenStreetMap</a>
                        </>
                      ) : null}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {siteLocalFeatures.length ? (
            <>
              <h4>Nearby access, parking &amp; viewpoints</h4>
              <ul className="place-list">
                {siteLocalFeatures.slice(0, 8).map((feature) => (
                  <li key={feature.id}>
                    <strong>{feature.name}</strong>
                    <p className="meta">
                      {[featureCategoryLabel(feature.kind), featureAccessDetail(feature)]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <p className="meta">
            Local access features © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> (ODbL 1.0).
          </p>
        </section>
      ) : null}
      {hasArchaeologyMeta ? (
        <section>
          <h3>Period &amp; heritage tier</h3>
          {site.tier != null ? (
            <p className="arch-detail-meta">
              <span className={`arch-tier-badge arch-tier-${site.tier}`}>Tier {site.tier}</span>
              {site.sizeScore != null && site.materialityScore != null ? (
                <span className="meta">
                  Size {site.sizeScore}/5 · Materiality {site.materialityScore}/5
                </span>
              ) : null}
            </p>
          ) : null}
          {erasLabel ? <p>Era: {erasLabel}</p> : null}
          {site.periods && site.periods.length > 0 ? <p>Periods: {site.periods.join(', ')}</p> : null}
          {site.cultures && site.cultures.length > 0 ? <p>Cultures: {site.cultures.join(', ')}</p> : null}
          {pleiadesUrl ? (
            <p>
              Pleiades:{' '}
              <a href={pleiadesUrl} target="_blank" rel="noreferrer">
                {site.pleiades?.title ? `${site.pleiades.title} (${pleiadesId})` : `Place ${pleiadesId}`}
              </a>
            </p>
          ) : null}
          {pleiadesUrl ? (
            <p className="meta">
              Gazetteer links from <a href="https://pleiades.stoa.org" target="_blank" rel="noreferrer">Pleiades</a> (CC BY 3.0).
            </p>
          ) : null}
        </section>
      ) : null}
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
            Picture: {site.image.value.author}. License:{' '}
            {site.image.value.licenseUrl ? (
              <a href={site.image.value.licenseUrl} target="_blank" rel="noreferrer">{site.image.value.license}</a>
            ) : (
              site.image.value.license
            )}
            . <a href={site.image.value.fileUrl} target="_blank" rel="noreferrer">Commons file</a>
          </p>
        ) : null}
        <p className="meta">
          World Heritage List data from{' '}
          <a href="https://data.unesco.org/explore/dataset/whc001/">UNESCO Open Data Hub (whc001)</a>,
          licensed{' '}
          <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.
        </p>
      </section>
    </article>
  )
}
