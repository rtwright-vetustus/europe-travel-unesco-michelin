import { useEffect, useState } from 'react'
import { Icon } from '../Icon'
import {
  formatOpinionScore,
  formatRoadRank,
  matchUniqueRoadName,
  roadDirectionsUrl,
  roadListLabel,
  roadSeasonFlagLabel,
} from '../data/roadMatch'
import { ROAD_SEASONS, type Road, type RoadNavigation } from '../data/roadTypes'

type Props = {
  road: Road | null
  roads: readonly Road[]
  navigation?: RoadNavigation | null
  navigationFailed?: boolean
  gpxDownloadFailed?: boolean
  mobile?: boolean
  onClose: () => void
  onSelectRoad: (id: string) => void
}

function gpxResponseIsFile(response: Response): boolean {
  if (!response.ok || response.redirected) return false
  const type = response.headers.get('content-type') || ''
  return /(?:gpx|xml)/i.test(type)
}

function listed(value: string | number | null | undefined): string {
  if (value == null) return 'Not listed'
  const text = String(value).trim()
  return text || 'Not listed'
}

function AdviceText({
  text,
  roads,
  onSelectRoad,
}: {
  text: string
  roads: readonly Road[]
  onSelectRoad: (id: string) => void
}) {
  const match = matchUniqueRoadName(text, roads)
  if (!text.trim()) return <>Not listed</>
  if (!match) return <>{text}</>
  return (
    <button type="button" className="road-link" onClick={() => onSelectRoad(match.id)}>
      {text}
    </button>
  )
}

export function RoadDetail({
  road,
  roads,
  navigation = null,
  navigationFailed = false,
  gpxDownloadFailed = false,
  mobile = false,
  onClose,
  onSelectRoad,
}: Props) {
  const [downloadError, setDownloadError] = useState(
    gpxDownloadFailed ? 'Could not download the GPX file.' : '',
  )
  const [gpxReady, setGpxReady] = useState(false)
  const gpxHref = road ? `/api/roads/gpx?id=${encodeURIComponent(road.id)}` : ''
  const gpxKind = navigation?.gpxKind ?? null

  useEffect(() => {
    if (!road || navigationFailed || !gpxKind) return
    const controller = new AbortController()
    fetch(gpxHref, { credentials: 'same-origin', redirect: 'manual', signal: controller.signal })
      .then((response) => {
        if (!gpxResponseIsFile(response)) throw new Error('Could not download the GPX file.')
        setGpxReady(true)
      })
      .catch((error: Error) => {
        if (error.name === 'AbortError') return
        setDownloadError('Could not download the GPX file.')
      })
    return () => controller.abort()
  }, [road, navigationFailed, gpxKind, gpxHref])

  if (!road) {
    return (
      <div className="detail-body">
        <p className="empty">Select a driving road in the list to see its seasons and route notes.</p>
      </div>
    )
  }

  const mapsUrl = (mobile ? navigation?.mapsUrlMobile : navigation?.mapsUrl)
    || roadDirectionsUrl(road, { mobile })
  const fullMapsUrl = navigation?.mapsUrl || roadDirectionsUrl(road)
  const mobileMapsUrl = navigation?.mapsUrlMobile || roadDirectionsUrl(road, { mobile: true })
  const showBothMaps = Boolean(navigation?.mobileSafe || (fullMapsUrl && mobileMapsUrl && fullMapsUrl !== mobileMapsUrl))
  const route = [road.startName, ...(road.viaNames ?? []), road.endName].filter(Boolean).join(' → ')
  const rankLabel = road.rank != null
    ? (road.list === 'extra' ? roadListLabel(road.list) : `Rank ${formatRoadRank(road.rank)}`)
    : ''
  const justMissedLabel = road.list === 'justMissed' && road.rank != null ? 'Just missed' : ''
  const placeLabel = [road.country, road.region].filter(Boolean).join(' · ')
  const headingMeta = [rankLabel, justMissedLabel, placeLabel].filter(Boolean).join(' · ')

  return (
    <article className="detail-body">
      <button type="button" onClick={onClose}>
        <Icon name="back" />
        Close road
      </button>
      <h2>{road.name}</h2>
      <p className="meta">{headingMeta}</p>
      {road.score != null ? (
        <p>{formatOpinionScore(road.score)}. Scores are a personal opinion, not a measured rating.</p>
      ) : road.list === 'extra' && road.rank != null ? (
        <p className="meta">This coverage road is unranked and has no personal opinion score.</p>
      ) : null}
      {!road.sourceChecked && (
        <p className="notice road-warning" role="status">
          <Icon name="warning" />
          This road is not source-checked. Confirm the route, status, and surface before relying on it.
        </p>
      )}
      {!road.mapped && <p className="meta">This road has no stored map location yet.</p>}

      <section>
        <h3>Route</h3>
        <p>{listed(route)}</p>
        <p>Miles: {listed(road.miles)}</p>
        <p>
          Km: {listed(road.km)}
          {road.lengthEstimated ? ' (estimate)' : ''}
        </p>
        {road.loop && <p className="meta">This is a loop.</p>}
        {road.list === 'extra' && (
          <>
            <p>High point: {listed(road.highPoint)}</p>
            <p>Driving time: {listed(road.drivingTime)}</p>
            <p>Toll: {listed(road.toll)}</p>
            <p>Season window: {listed(road.seasonWindow)}</p>
          </>
        )}
      </section>

      <section>
        <h3>Navigation</h3>
        {mapsUrl ? (
          <p>
            <a href={mapsUrl} target="_blank" rel="noreferrer">
              Send to Google Maps
            </a>
          </p>
        ) : (
          <p>Google Maps directions are not available for this road.</p>
        )}
        {showBothMaps && fullMapsUrl && mobileMapsUrl && (
          <>
            <p>
              <a href={fullMapsUrl} target="_blank" rel="noreferrer">
                Google Maps with every via
              </a>
            </p>
            <p>
              <a href={mobileMapsUrl} target="_blank" rel="noreferrer">
                Google Maps for a mobile browser
              </a>
            </p>
            <p className="meta">A mobile browser keeps at most 3 vias. The fuller link keeps every via.</p>
          </>
        )}
        {navigationFailed ? (
          <p className="notice" role="status">Could not load navigation for this road.</p>
        ) : gpxKind && gpxReady ? (
          <p>
            <a href={gpxHref}>
              {gpxKind === 'track' ? 'Download GPX track' : 'Download GPX route'}
            </a>
          </p>
        ) : gpxKind && !downloadError ? (
          <p className="meta">Checking the GPX file…</p>
        ) : gpxKind ? null : (
          <p className="meta">No GPX file is stored for this road.</p>
        )}
        {gpxKind === 'route' && !navigationFailed && (
          <p className="meta">This GPX is a sparse route of the named points, not the road line.</p>
        )}
        {downloadError && <p className="notice" role="status">{downloadError}</p>}
      </section>

      <section>
        <h3>Seasons</h3>
        {ROAD_SEASONS.map((season) => (
          <p key={season}>
            {season[0].toUpperCase() + season.slice(1)}: {roadSeasonFlagLabel(road.seasons[season])}
          </p>
        ))}
      </section>

      {road.list === 'extra' && road.notes ? (
        <section>
          <h3>Coverage notes</h3>
          <p>{road.notes}</p>
        </section>
      ) : null}

      <section>
        <h3>Driving notes</h3>
        <p>Character: {listed(road.character)}</p>
        <p>Surface: {listed(road.surface)}</p>
        <p>Best time of day: {listed(road.timeOfDay)}</p>
        <p>Cost: {listed(road.cost)}</p>
        <p>Main drawback: {listed(road.drawback)}</p>
        <p>
          Quieter or better option nearby:{' '}
          <AdviceText text={road.nearbyAlternative} roads={roads} onSelectRoad={onSelectRoad} />
        </p>
        <p>Pairs with: {listed(road.pairsWith)}</p>
      </section>

      {road.drivingScore != null || road.trafficScore != null || road.surfaceScore != null || road.sceneryScore != null ? (
        <section>
          <h3>Opinion sub-scores</h3>
          <p>Driving: {listed(road.drivingScore)} / 10</p>
          <p>Low traffic: {listed(road.trafficScore)} / 10</p>
          <p>Surface: {listed(road.surfaceScore)} / 10</p>
          <p>Scenery: {listed(road.sceneryScore)} / 10</p>
          <p className="meta">A gap of 0.1 or 0.2 is not meaningful.</p>
        </section>
      ) : null}

      <section>
        <h3>Sources</h3>
        <p>Evidence: {listed(road.evidence)}</p>
        {road.officialUrl || road.sourceUrl ? (
          <p>
            <a href={road.officialUrl || road.sourceUrl} target="_blank" rel="noreferrer">
              Official source
            </a>
          </p>
        ) : (
          <p>Source page: Not listed</p>
        )}
        {road.porscheTrailsUrl ? (
          <p>
            <a href={road.porscheTrailsUrl} target="_blank" rel="noreferrer">
              Porsche Trails page
            </a>
          </p>
        ) : null}
        {road.relatedRankedIds?.length ? (
          <p>
            Related ranked roads:{' '}
            {road.relatedRankedIds.map((id, index) => {
              const related = roads.find((item) => item.id === id)
              return (
                <span key={id}>
                  {index ? ', ' : ''}
                  {related ? (
                    <button type="button" className="road-link" onClick={() => onSelectRoad(related.id)}>
                      {related.name}
                    </button>
                  ) : id}
                </span>
              )
            })}
          </p>
        ) : null}
      </section>
    </article>
  )
}
