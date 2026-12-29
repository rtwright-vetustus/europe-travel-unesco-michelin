import { useState } from 'react'
import { Icon } from '../Icon'
import type { Dataset, Filters } from '../data/types'

type Props = {
  dataset: Dataset
  filters: Filters
  countries: string[]
  yearMin: number
  yearMax: number
  onChange: (patch: Partial<Filters>) => void
}

export function SearchFilters({ dataset, filters, countries, yearMin, yearMax, onChange }: Props) {
  const [expanded, setExpanded] = useState(false)
  const parks = dataset === 'parks'
  const country = parks ? filters.parkCountry : filters.country
  const query = parks ? filters.parkQ : filters.q
  const count = parks ? Number(Boolean(country)) :
    [country, filters.category, filters.yearFrom, filters.yearTo, filters.danger].filter(Boolean).length

  return (
    <form className="filters" onSubmit={(event) => event.preventDefault()}>
      <div className="search-row">
        <label className="search">
          <Icon name="search" />
          <input
            type="search"
            aria-label={parks ? 'Search parks' : 'Search sites'}
            placeholder="Name or country"
            value={query}
            onChange={(event) => onChange(parks ? { parkQ: event.target.value } : { q: event.target.value })}
          />
        </label>
        <button type="button" className="filter-toggle" aria-expanded={expanded} aria-controls="filter-fields"
          onClick={() => setExpanded(!expanded)}>
          <Icon name="filters" size={18} /> Filters{count > 0 && ` (${count})`}
        </button>
      </div>
      <div className="filter-fields" id="filter-fields" hidden={!expanded}>
      <label className="field">
        <span>Country</span>
        <select value={country} onChange={(event) => onChange(parks ? { parkCountry: event.target.value } : { country: event.target.value })}>
          <option value="">All countries</option>
          {countries.map((country) => (
            <option key={country} value={country}>{country}</option>
          ))}
        </select>
      </label>
      {!parks && <>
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
