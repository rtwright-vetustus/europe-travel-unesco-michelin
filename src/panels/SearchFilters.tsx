import { useEffect, useRef, useState } from 'react'
import { Icon } from '../Icon'
import {
  ARCHAEOLOGY_ERA_LABELS,
  DEFAULT_ARCHAEOLOGY_MIN_TIER,
  type ArchaeologyEra,
  type ArchaeologyTier,
} from '../data/archaeologyTypes'
import { ROAD_SEASONS } from '../data/roadTypes'
import type { SearchHit } from '../data/typedSearch'
import { TRACK_REGION_LABELS, type TrackRegion } from '../data/trackTypes'
import type { Dataset, Filters } from '../data/types'

type Props = {
  dataset: Dataset
  filters: Filters
  countries: string[]
  regions?: string[]
  evidenceOptions?: string[]
  bands?: string[]
  yearMin: number
  yearMax: number
  suggestions?: SearchHit[]
  onChange: (patch: Partial<Filters>) => void
  onPickSuggestion?: (hit: SearchHit) => void
}

const ARCH_ERAS: readonly ArchaeologyEra[] = ['prehistoric', 'greek', 'roman', 'other']

export function SearchFilters({
  dataset,
  filters,
  countries,
  regions = [],
  evidenceOptions = [],
  bands = [],
  yearMin,
  yearMax,
  suggestions = [],
  onChange,
  onPickSuggestion,
}: Props) {
  const [expanded, setExpanded] = useState(false)
  const [suggestionsOpen, setSuggestionsOpen] = useState(true)
  const searchRowRef = useRef<HTMLDivElement>(null)
  const parks = dataset === 'parks'
  const archaeology = dataset === 'archaeology'
  const roads = dataset === 'roads'
  const garages = dataset === 'garages'
  const gravel = dataset === 'gravel'
  const tracks = dataset === 'tracks'
  const country = parks
    ? filters.parkCountry
    : archaeology
      ? filters.archCountry
      : roads
        ? filters.roadCountry
        : garages
          ? filters.garageCountry
          : gravel
            ? filters.gravelCountry
            : tracks
              ? filters.trackCountry
              : filters.country
  const query = parks ? filters.parkQ : archaeology ? filters.archQ : roads ? filters.roadQ : garages ? filters.garageQ : gravel ? filters.gravelQ : tracks ? filters.trackQ : filters.q
  const showSuggestions = suggestionsOpen && query.trim().length >= 1 && suggestions.length > 0

  useEffect(() => {
    if (!showSuggestions) return
    const closeIfOutside = (event: PointerEvent) => {
      if (!searchRowRef.current?.contains(event.target as Node)) {
        setSuggestionsOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeIfOutside)
    return () => document.removeEventListener('pointerdown', closeIfOutside)
  }, [showSuggestions])

  const count = parks
    ? Number(Boolean(country))
    : archaeology
      ? [
          country,
          filters.archEra !== 'all',
          filters.archMinTier !== DEFAULT_ARCHAEOLOGY_MIN_TIER,
        ].filter(Boolean).length
      : roads
        ? [
            country,
            filters.roadRegion,
            filters.roadSeason !== 'all',
            filters.roadEvidence,
          ].filter(Boolean).length
        : tracks
          ? [country, filters.trackRegion].filter(Boolean).length
        : garages
          ? [country, filters.garageKind !== 'all'].filter(Boolean).length
        : gravel
          ? [country, filters.gravelBand].filter(Boolean).length
          : [country, filters.category, filters.yearFrom, filters.yearTo, filters.danger].filter(Boolean).length

  return (
    <form className="filters" onSubmit={(event) => event.preventDefault()}>
      <div className="search-row" ref={searchRowRef}>
        <label className="search">
          <Icon name="search" />
          <input
            type="search"
            aria-autocomplete="list"
            aria-expanded={showSuggestions}
            aria-controls="search-suggestions"
            aria-label={
              parks
                ? 'Search parks'
                : archaeology
                  ? 'Search archaeological sites'
                  : roads
                    ? 'Search driving roads'
                    : garages
                      ? 'Search garages'
                    : gravel
                      ? 'Search gravel routes'
                    : tracks
                      ? 'Search circuits'
                      : 'Search sites'
            }
            placeholder={
              archaeology
                ? 'Name, country, culture, or Pleiades'
                : roads
                  ? 'Name, country, or region'
                  : garages || tracks
                    ? 'Name, town, or country'
                    : gravel
                      ? 'Name, country, or region'
                      : 'Name or country'
            }
            value={query}
            onFocus={() => setSuggestionsOpen(true)}
            onPointerDown={() => setSuggestionsOpen(true)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                setSuggestionsOpen(false)
                return
              }
              if (event.key === 'Enter') {
                event.preventDefault()
                setSuggestionsOpen(false)
              }
            }}
            onChange={(event) => {
              setSuggestionsOpen(true)
              onChange(
                parks
                  ? { parkQ: event.target.value }
                  : archaeology
                    ? { archQ: event.target.value }
                    : roads
                      ? { roadQ: event.target.value }
                      : garages
                        ? { garageQ: event.target.value }
                      : gravel
                        ? { gravelQ: event.target.value }
                      : tracks
                        ? { trackQ: event.target.value }
                        : { q: event.target.value },
              )
            }}
          />
        </label>
        {showSuggestions ? (
          <ul className="search-suggest" id="search-suggestions" role="listbox" aria-label="Search suggestions">
            {suggestions.map((hit) => (
              <li key={`${hit.type}:${hit.id}`}>
                <button
                  type="button"
                  role="option"
                  onClick={() => {
                    setSuggestionsOpen(false)
                    onPickSuggestion?.(hit)
                  }}
                >
                  <span className="search-suggest-type">{hit.type}</span>
                  <strong>{hit.label}</strong>
                  <span className="meta">{hit.detail}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <button type="button" className="filter-toggle" aria-expanded={expanded} aria-controls="filter-fields"
          onClick={() => setExpanded(!expanded)}>
          <Icon name="filters" size={18} /> Filters{count > 0 && ` (${count})`}
        </button>
      </div>
      <div className="filter-fields" id="filter-fields" hidden={!expanded}>
      <label className="field">
        <span>Country</span>
        <select
          value={country}
          onChange={(event) =>
            onChange(
              parks
                ? { parkCountry: event.target.value }
                : archaeology
                  ? { archCountry: event.target.value }
                  : roads
                    ? { roadCountry: event.target.value }
                    : garages
                      ? { garageCountry: event.target.value }
                    : gravel
                      ? { gravelCountry: event.target.value }
                    : tracks
                      ? { trackCountry: event.target.value }
                      : { country: event.target.value },
            )
          }
        >
          <option value="">All countries</option>
          {countries.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
      </label>
      {archaeology && <>
        <label className="field">
          <span>Era</span>
          <select
            aria-label="Era"
            value={filters.archEra}
            onChange={(event) =>
              onChange({ archEra: event.target.value as Filters['archEra'] })
            }
          >
            <option value="all">All eras</option>
            {ARCH_ERAS.map((era) => (
              <option key={era} value={era}>{ARCHAEOLOGY_ERA_LABELS[era]}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Minimum tier</span>
          <select
            aria-label="Minimum tier"
            value={String(filters.archMinTier)}
            onChange={(event) =>
              onChange({ archMinTier: Number(event.target.value) as ArchaeologyTier })
            }
          >
            <option value="5">Tier 5 only</option>
            <option value="4">Tier 4–5</option>
            <option value="3">Tier 3–5 (default)</option>
            <option value="2">Tier 2–5</option>
            <option value="1">All tiers (1–5)</option>
          </select>
        </label>
        <div className="danger-field">
          <button
            type="button"
            className="danger-toggle"
            aria-pressed={filters.archMinTier <= 1}
            onClick={() =>
              onChange({
                archMinTier: filters.archMinTier <= 1 ? DEFAULT_ARCHAEOLOGY_MIN_TIER : 1,
              })
            }
          >
            <span className="swatch archaeology" />
            {filters.archMinTier <= 1 ? 'Showing tiers 1–5 (click for 3–5)' : 'Show tiers 1 and 2'}
          </button>
        </div>
      </>}
      {tracks && <>
        <label className="field">
          <span>Region</span>
          <select
            aria-label="Circuit region"
            value={filters.trackRegion}
            onChange={(event) => onChange({ trackRegion: event.target.value })}
          >
            <option value="">All regions</option>
            {regions.map((item) => (
              <option key={item} value={item}>{TRACK_REGION_LABELS[item as TrackRegion] ?? item}</option>
            ))}
          </select>
        </label>
      </>}
      {roads && <>
        <label className="field">
          <span>Region</span>
          <select
            aria-label="Region"
            value={filters.roadRegion}
            onChange={(event) => onChange({ roadRegion: event.target.value })}
          >
            <option value="">All regions</option>
            {regions.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Season</span>
          <select
            aria-label="Season"
            value={filters.roadSeason}
            onChange={(event) => onChange({ roadSeason: event.target.value as Filters['roadSeason'] })}
          >
            <option value="all">All seasons</option>
            {ROAD_SEASONS.map((season) => (
              <option key={season} value={season}>{season[0].toUpperCase() + season.slice(1)}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Evidence</span>
          <select
            aria-label="Evidence"
            value={filters.roadEvidence}
            onChange={(event) => onChange({ roadEvidence: event.target.value })}
          >
            <option value="">All evidence</option>
            <option value="checked">Source-checked</option>
            <option value="unchecked">Not source-checked</option>
            {evidenceOptions.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
        </label>
      </>}
      {garages && <>
        <label className="field">
          <span>Kind</span>
          <select
            aria-label="Garage kind"
            value={filters.garageKind}
            onChange={(event) => onChange({ garageKind: event.target.value as Filters['garageKind'] })}
          >
            <option value="all">All kinds</option>
            <option value="official">Official</option>
            <option value="specialist">Independent</option>
          </select>
        </label>
      </>}
      {gravel && (
        <label className="field">
          <span>Distance band</span>
          <select
            aria-label="Distance band"
            value={filters.gravelBand}
            onChange={(event) => onChange({ gravelBand: event.target.value })}
          >
            <option value="">All bands</option>
            {bands.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
        </label>
      )}
      {!parks && !archaeology && !roads && !garages && !gravel && !tracks && <>
      <label className="field">
        <span>Category</span>
        <select value={filters.category} onChange={(event) => onChange({ category: event.target.value })}>
          <option value="">All categories</option>
          <option value="Cultural">Cultural</option>
          <option value="Natural">Natural</option>
          <option value="Mixed">Mixed</option>
        </select>
      </label>
      <label className="field">
        <span>Inscribed from</span>
        <input
          type="number"
          min={yearMin}
          max={yearMax}
          placeholder={String(yearMin)}
          value={filters.yearFrom}
          onChange={(event) => onChange({ yearFrom: event.target.value })}
        />
      </label>
      <label className="field">
        <span>Inscribed to</span>
        <input
          type="number"
          min={yearMin}
          max={yearMax}
          placeholder={String(yearMax)}
          value={filters.yearTo}
          onChange={(event) => onChange({ yearTo: event.target.value })}
        />
      </label>
      <div className="danger-field">
        <button
          type="button"
          className="danger-toggle"
          aria-pressed={filters.danger}
          onClick={() => onChange({ danger: !filters.danger })}
        >
          <span className="swatch danger" />
          {filters.danger ? 'Showing in danger only' : 'Show in danger only'}
        </button>
      </div>
      </>}
      </div>
    </form>
  )
}
