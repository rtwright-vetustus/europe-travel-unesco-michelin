import type { Filters } from '../data/types'

type Props = {
  filters: Filters
  countries: string[]
  onChange: (patch: Partial<Filters>) => void
}

export function ParkFilters({ filters, countries, onChange }: Props) {
  return (
    <form className="filters" onSubmit={(event) => event.preventDefault()}>
      <label className="field">
        <span>Search parks</span>
        <input
          type="search"
          value={filters.parkQ}
          onChange={(event) => onChange({ parkQ: event.target.value })}
          placeholder="Name or country"
        />
      </label>
      <label className="field">
        <span>Country</span>
        <select
          value={filters.parkCountry}
          onChange={(event) => onChange({ parkCountry: event.target.value })}
        >
          <option value="">All countries</option>
          {countries.map((country) => (
            <option key={country} value={country}>{country}</option>
          ))}
        </select>
      </label>
    </form>
  )
}
