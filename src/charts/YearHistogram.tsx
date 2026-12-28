import { useState } from 'react'

type Props = {
  rows: { year: number; count: number }[]
}

export function YearHistogram({ rows }: Props) {
  const [year, setYear] = useState('')
  const active = rows.some((row) => String(row.year) === year) ? year : ''
  const max = Math.max(...rows.map((row) => row.count), 1)
  return (
    <div>
      <div className="year-chart" aria-hidden="true">
        {rows.map((row) => (
          <span
            key={row.year}
            className={String(row.year) === active ? 'active' : undefined}
            title={`${row.year}: ${row.count}`}
            style={{ height: `${(row.count / max) * 100}%` }}
          />
        ))}
      </div>
      <div className="year-labels">
        <span className="meta">{rows[0]?.year} to {rows[rows.length - 1]?.year}</span>
        <select aria-label="Sites by inscription year" value={active} onChange={(event) => setYear(event.target.value)}>
          <option value="">Year totals</option>
          {rows.map((row) => (
            <option key={row.year} value={row.year}>{row.year}: {row.count} {row.count === 1 ? 'site' : 'sites'}</option>
          ))}
        </select>
      </div>
    </div>
  )
}
