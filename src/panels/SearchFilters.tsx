import type { Filters } from '../data/types'

type Props = {
  filters: Filters
  countries: string[]
  yearMin: number
  yearMax: number
  onChange: (patch: Partial<Filters>) => void
}

export function SearchFilters({ filters, countries, yearMin, yearMax, onChange }: Props) {
  return (
    <form className="filters" onSubmit={(event) => event.preventDefault()}>
      <label className="field">
        <span>Search sites</span>
        <input
          type="search"
          value={filters.q}
          onChange={(event) => onChange({ q: event.target.value })}
          placeholder="Name or country"
        />
      </label>
      <label className="field">
        <span>Country</span>
        <select value={filters.country} onChange={(event) => onChange({ country: event.target.value })}>
          <option value="">All countries</option>
          {countries.map((country) => (
            <option key={country} value={country}>{country}</option>
          ))}
        </select>
      </label>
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
          value={filters.yearTo}
          onChange={(event) => onChange({ yearTo: event.target.value })}
        />
      </label>
      <label className="field">
        <span>Danger list</span>
        <button
          type="button"
          className="btn"
          aria-pressed={filters.danger}
          onClick={() => onChange({ danger: !filters.danger })}
        >
          {filters.danger ? 'Showing in danger only' : 'Show in danger only'}
        </button>
      </label>
    </form>
  )
}
