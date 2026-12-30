import { Icon } from '../Icon'
import { distance, formatKm } from '../data/area'
import { formatGravelOpinionScore } from '../data/gravelFilters'
import type { GravelRoute } from '../data/gravelTypes'
import type { Park } from '../data/loadParks'
import type { Site } from '../data/types'

type Props = {
  route: GravelRoute | null
  sites: readonly Site[]
  parks: readonly Park[]
  onClose: () => void
  onSelectSite: (id: string) => void
  onSelectPark: (id: string) => void
}

function listed(value: string | number | null | undefined): string {
  if (value == null) return 'Not listed'
  const text = String(value).trim()
  return text || 'Not listed'
}

function climateC(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '—'
  return String(value)
}

function nearbySites(route: GravelRoute, sites: readonly Site[], km = 50) {
  const origin = route.representative ?? route.start
  if (!origin) return []
  return sites
    .flatMap((site) => {
      const point = site.representative ?? site.components[0]
      if (!point) return []
      const dist = distance(origin, point)
      return dist <= km ? [{ site, dist }] : []
    })
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 8)
}

function nearbyParks(route: GravelRoute, parks: readonly Park[], km = 50) {
  const origin = route.representative ?? route.start
  if (!origin) return []
  return parks
    .flatMap((park) => {
      if (!park.representative) return []
      const dist = distance(origin, park.representative)
      return dist <= km ? [{ park, dist }] : []
    })
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 8)
}

export function GravelDetail({ route, sites, parks, onClose, onSelectSite, onSelectPark }: Props) {
  if (!route) {
    return (
      <div className="detail-body">
        <p className="empty">Select a gravel route in the list to see its surface and route notes.</p>
      </div>
    )
  }

  const heritage = nearbySites(route, sites)
  const nearby = nearbyParks(route, parks)
  const profile = route.profile ?? []
  const maxProfile = profile.length ? Math.max(...profile) : 0
  const minProfile = profile.length ? Math.min(...profile) : 0
  const span = Math.max(1, maxProfile - minProfile)

  return (
    <article className="detail-body">
      <button type="button" onClick={onClose}>
        <Icon name="back" />
        Close gravel route
      </button>
      <h2>{route.name}</h2>
      <p className="meta">
        {route.rank != null ? `Rank ${route.rank} · ` : ''}
        {[route.country, route.region].filter(Boolean).join(' · ')}
      </p>
      {route.score != null ? (
        <p>{formatGravelOpinionScore(route.score)}. Scores are a personal opinion, not a measured rating.</p>
      ) : null}
      <p className="notice gravel-warning" role="status">
        <Icon name="warning" />
        Not for navigation. Publisher tracks are simplified for atlas display only.
      </p>
      {route.membersOnly && (
        <p className="notice" role="status">
          This publisher keeps the GPX for members. The atlas shows the catalogue row and publisher link only.
        </p>
      )}
      {route.unconfirmed && (
        <p className="notice gravel-warning" role="status">
          <Icon name="warning" />
          The gravel share for this route is unconfirmed. Check the publisher page before riding.
        </p>
      )}
      {!route.mapped && !route.membersOnly && <p className="meta">This route has no stored map location yet.</p>}
      {route.mapped && !route.lineDrawn && !route.membersOnly && (
        <p className="meta">A start marker is shown. No publisher track is stored for this route.</p>
      )}

      <section>
        <h3>Route</h3>
        <p>{[route.startName, route.finishName].filter(Boolean).join(' → ') || 'Not listed'}</p>
        <p>Shape: {listed(route.shape)}</p>
        <p>Km: {listed(route.km)}</p>
        <p>Distance band: {listed(route.band)}</p>
        <p>Ascent: {route.ascentM == null ? 'Not listed' : `${route.ascentM} m`}</p>
        <p>Typical days: {listed(route.days)}</p>
        <p>Best months: {listed(route.months)}</p>
        {route.reason ? <p>{route.reason}</p> : null}
      </section>

      {profile.length > 1 && (
        <section>
          <h3>Elevation profile</h3>
          <svg className="gravel-profile" viewBox="0 0 240 64" role="img" aria-label="Simplified elevation profile">
            <polyline
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              points={profile
                .map((value, index) => {
                  const x = (index / (profile.length - 1)) * 240
                  const y = 60 - ((value - minProfile) / span) * 52
                  return `${x},${y}`
                })
                .join(' ')}
            />
          </svg>
          <p className="meta">
            {minProfile}–{maxProfile} m. Short profile for detail only.
          </p>
        </section>
      )}

      <section>
        <h3>Surface and riding</h3>
        <p>Surface: {listed(route.surface)}</p>
        <p>Unpaved: {route.unpavedPct == null ? 'Not listed' : `${route.unpavedPct}%`}</p>
        {route.osmUnpavedPct != null && <p>OSM unpaved share: {route.osmUnpavedPct}%</p>}
        <p>Technical difficulty: {listed(route.technical)} / 5 (estimate)</p>
        <p>Fitness: {listed(route.fitness)} / 5 (estimate)</p>
        <p>Minimum tyre: {listed(route.tyre)}</p>
        <p>Water or food gaps: {listed(route.gaps)}</p>
        <p>Main hazard or restriction: {listed(route.hazard)}</p>
        <p>Gravel check: {listed(route.gravelCheck)}</p>
      </section>

      {route.climate?.length ? (
        <section>
          <h3>Climate</h3>
          <p className="meta">Monthly figures from the private enrichment table.</p>
          {route.climate.map((month) => (
            <p key={month.month}>
              {month.month}: {climateC(month.lowC)} to {climateC(month.highC)} °C
              {month.rainMm != null ? ` · ${month.rainMm} mm` : ''}
            </p>
          ))}
        </section>
      ) : null}

      {route.flags?.length ? (
        <section>
          <h3>QA flags</h3>
          <ul>
            {route.flags.map((flag) => (
              <li key={flag}>{flag}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {route.ridingQuality != null || route.scenery != null || route.lowTraffic != null || route.reliability != null ? (
        <section>
          <h3>Opinion sub-scores</h3>
          <p>Riding quality: {listed(route.ridingQuality)} / 45</p>
          <p>Scenery: {listed(route.scenery)} / 25</p>
          <p>Low traffic: {listed(route.lowTraffic)} / 15</p>
          <p>Reliability: {listed(route.reliability)} / 15</p>
        </section>
      ) : null}

      <section>
        <h3>Nearby heritage</h3>
        {!route.mapped && <p className="meta">Nearby places need a stored start location.</p>}
        {heritage.map(({ site, dist }) => (
          <p key={site.id}>
            <button type="button" className="road-link" onClick={() => onSelectSite(site.id)}>
              {site.name}
            </button>
            {' · '}
            {formatKm(dist)}
          </p>
        ))}
        {route.mapped && !heritage.length && <p className="meta">No World Heritage sites within 50 km of the start.</p>}
        {nearby.map(({ park, dist }) => (
          <p key={park.id}>
            <button type="button" className="road-link" onClick={() => onSelectPark(park.id)}>
              {park.nameEnglish || park.name}
            </button>
            {' · '}
            {formatKm(dist)}
          </p>
        ))}
        {route.mapped && !nearby.length && <p className="meta">No national parks within 50 km of the start.</p>}
      </section>

      <section>
        <h3>Publisher</h3>
        <p>Confidence: {listed(route.confidence)}</p>
        <p>Date checked: {listed(route.dateChecked)}</p>
        {route.publisherUrl ? (
          <p>
            <a href={route.publisherUrl} target="_blank" rel="noreferrer">
              Publisher page
            </a>
          </p>
        ) : (
          <p>Publisher page: Not listed</p>
        )}
        {route.publisherGpxUrl ? (
          <p>
            <a href={route.publisherGpxUrl} target="_blank" rel="noreferrer">
              Publisher GPX link
            </a>
          </p>
        ) : null}
      </section>
    </article>
  )
}
