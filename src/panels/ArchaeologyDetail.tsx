import { Icon } from '../Icon'
import { formatAreaHa } from '../data/archaeologyFilters'
import { ARCHAEOLOGY_ERA_LABELS, type ArchaeologySite } from '../data/archaeologyTypes'
import { archaeologyPlaceKey } from '../data/placeKeys'
import type { PersonalTravelState } from '../data/trips'
import { PlaceActions } from './PlaceActions'
import { PlaceAudio } from './PlaceAudio'
import './archaeology.css'

export type ArchaeologyDetailProps = {
  site: ArchaeologySite | null
  travelState: PersonalTravelState
  onCommit: (
    updater: (current: PersonalTravelState) => PersonalTravelState,
    kind: string,
    summary: string,
  ) => void
  onClose: () => void
  onSelectUnescoSite?: (unescoId: string) => void
}

function unescoListNumber(unescoId: string): string {
  const match = /^\d+/.exec(unescoId.trim())
  return match ? match[0] : unescoId.trim()
}

export function ArchaeologyDetail({ site, travelState, onCommit, onClose, onSelectUnescoSite }: ArchaeologyDetailProps) {
  if (!site) {
    return (
      <div className="detail-body">
        <p className="empty">
          Select an archaeological site on the map or in the list to see its tier, period, and sources.
        </p>
      </div>
    )
  }

  const erasText = site.eras.length
    ? site.eras.map((era) => ARCHAEOLOGY_ERA_LABELS[era] ?? era).join(', ')
    : ARCHAEOLOGY_ERA_LABELS.other
  const pleiadesId = site.pleiadesId || site.pleiades?.id || null
  const pleiadesUrl = pleiadesId
    ? `https://pleiades.stoa.org/places/${encodeURIComponent(pleiadesId)}`
    : null
  const wikidataUrl = `https://www.wikidata.org/wiki/${encodeURIComponent(site.id)}`
  const unescoUrl = site.unescoId
    ? `https://whc.unesco.org/en/list/${encodeURIComponent(unescoListNumber(site.unescoId))}`
    : null

  return (
    <article className="detail-body arch-detail">
      <button type="button" onClick={onClose}>
        <Icon name="back" />Close archaeological site
      </button>

      <h2>{site.name}</h2>
      <p className="meta arch-detail-meta">
        <span className={`arch-tier-badge arch-tier-${site.tier}`}>Tier {site.tier}</span>
        <span>{site.country}</span>
        <span>· {erasText}</span>
      </p>
      <PlaceActions
        place={{
          key: archaeologyPlaceKey(site.id),
          name: site.name,
          kind: 'Archaeology',
          url: site.wikipediaUrl || `https://www.wikidata.org/wiki/${site.id}`,
          city: site.country,
          point: { lat: site.lat, lon: site.lon },
          locationPrecision: 'confirmed',
        }}
        travelState={travelState}
        onCommit={onCommit}
      />
      <PlaceAudio text={`${site.name}. ${site.country}. ${erasText}.`} />

      <section>
        <h3>Visit facts</h3>
        <p>{erasText}{site.unescoId ? ` · Linked World Heritage property ${site.unescoId}` : ''}</p>
      </section>

      <section>
        <h3>Tier and scoring</h3>
        <dl className="arch-scores">
          <div className="arch-score-card">
            <dt>Overall tier</dt>
            <dd>Tier {site.tier} / 5</dd>
          </div>
          <div className="arch-score-card">
            <dt>Size score</dt>
            <dd>{site.sizeScore} / 5</dd>
          </div>
          <div className="arch-score-card">
            <dt>Materiality</dt>
            <dd>{site.materialityScore} / 5</dd>
          </div>
        </dl>
        {site.tierReasons.length > 0 ? (
          <ul className="arch-reasons">
            {site.tierReasons.map((reason, index) => (
              <li key={`${index}:${reason}`}>{reason}</li>
            ))}
          </ul>
        ) : (
          <p className="meta">No scoring notes recorded for this site.</p>
        )}
      </section>

      <section>
        <h3>Facts</h3>
        <dl className="arch-facts">
          <div>
            <dt>Era</dt>
            <dd>{erasText}</dd>
          </div>
          {site.periods.length > 0 && (
            <div>
              <dt>Periods</dt>
              <dd>{site.periods.join(', ')}</dd>
            </div>
          )}
          {site.cultures.length > 0 && (
            <div>
              <dt>Cultures</dt>
              <dd>{site.cultures.join(', ')}</dd>
            </div>
          )}
          {site.classes.length > 0 && (
            <div>
              <dt>Site type</dt>
              <dd>{site.classes.join(', ')}</dd>
            </div>
          )}
          {site.designations.length > 0 && (
            <div>
              <dt>Heritage designations</dt>
              <dd>{site.designations.join(', ')}</dd>
            </div>
          )}
          {site.areaHa != null && (
            <div>
              <dt>Area (Wikidata)</dt>
              <dd>{formatAreaHa(site.areaHa)}</dd>
            </div>
          )}
          {site.osmAreaHa != null && (
            <div>
              <dt>Polygon area (OpenStreetMap)</dt>
              <dd>{formatAreaHa(site.osmAreaHa)}</dd>
            </div>
          )}
          <div>
            <dt>Wikipedia sitelinks</dt>
            <dd>{site.sitelinks}</dd>
          </div>
          <div>
            <dt>Coordinates</dt>
            <dd>{site.lat.toFixed(4)}°, {site.lon.toFixed(4)}°</dd>
          </div>
        </dl>
      </section>

      {site.unescoId && (
        <section>
          <h3>World Heritage</h3>
          <p>This site matches UNESCO World Heritage property {site.unescoId}.</p>
          {onSelectUnescoSite && (
            <button
              type="button"
              className="arch-wh-jump"
              onClick={() => onSelectUnescoSite(site.unescoId!)}
            >
              <Icon name="heritage" size={18} />
              Open World Heritage record
            </button>
          )}
          {unescoUrl && (
            <p className="meta">
              <a href={unescoUrl} target="_blank" rel="noreferrer">
                UNESCO World Heritage Centre page
              </a>
            </p>
          )}
        </section>
      )}

      {(pleiadesUrl || site.pleiades) && (
        <section>
          <h3>Pleiades gazetteer</h3>
          <dl className="arch-facts">
            {site.pleiades?.title && (
              <div>
                <dt>Gazetteer title</dt>
                <dd>{site.pleiades.title}</dd>
              </div>
            )}
            {site.pleiades && site.pleiades.names.length > 0 && (
              <div>
                <dt>Ancient and attested names</dt>
                <dd>{site.pleiades.names.join(', ')}</dd>
              </div>
            )}
            {site.pleiades && site.pleiades.placeTypes.length > 0 && (
              <div>
                <dt>Place types</dt>
                <dd>{site.pleiades.placeTypes.join(', ')}</dd>
              </div>
            )}
            {site.pleiades && site.pleiades.connectsWith.length > 0 && (
              <div>
                <dt>Connected ancient places</dt>
                <dd>{site.pleiades.connectsWith.join(', ')}</dd>
              </div>
            )}
          </dl>
          {site.pleiades?.coordMismatchKm != null && site.pleiades.coordMismatchKm > 25 && (
            <p className="meta">
              Pleiades representative point differs from Wikidata coordinates by {Math.round(site.pleiades.coordMismatchKm)} km; the map uses Wikidata coordinates.
            </p>
          )}
          {pleiadesUrl && (
            <p>
              <a href={pleiadesUrl} target="_blank" rel="noreferrer">
                Pleiades place {pleiadesId}
              </a>
            </p>
          )}
          <p className="meta">
            Gazetteer enrichment from the <a href="https://pleiades.stoa.org" target="_blank" rel="noreferrer">Pleiades</a> community, licensed CC BY 3.0.
          </p>
        </section>
      )}

      <section>
        <h3>Sources</h3>
        <ul className="arch-links">
          <li>
            <a href={wikidataUrl} target="_blank" rel="noreferrer">
              Wikidata item ({site.id})
            </a>
          </li>
          {site.wikipediaUrl && (
            <li>
              <a href={site.wikipediaUrl} target="_blank" rel="noreferrer">
                Wikipedia article
              </a>
            </li>
          )}
          {pleiadesUrl && (
            <li>
              <a href={pleiadesUrl} target="_blank" rel="noreferrer">
                Pleiades record ({pleiadesId})
              </a>
            </li>
          )}
        </ul>
        <p className="meta">
          Structured facts from <a href="https://www.wikidata.org" target="_blank" rel="noreferrer">Wikidata</a> (CC0).
          {site.wikipediaUrl ? ' Wikipedia text is licensed CC BY-SA 4.0.' : ''}
        </p>
        {(site.source === 'osm' || site.osmAreaHa != null) && (
          <p className="meta">
            {site.source === 'osm'
              ? 'Site record and geometry sourced from '
              : 'Site footprint area derived from '}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
              OpenStreetMap contributors
            </a>{' '}
            (ODbL).
          </p>
        )}
      </section>
    </article>
  )
}
