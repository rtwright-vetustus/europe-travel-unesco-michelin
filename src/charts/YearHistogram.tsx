type Props = {
  rows: { year: number; count: number }[]
}

export function YearHistogram({ rows }: Props) {
  const max = Math.max(...rows.map((row) => row.count), 1)
  return (
    <div>
      <div className="year-chart" aria-label="Sites by inscription year">
        {rows.map((row) => (
          <span
            key={row.year}
            title={`${row.year}: ${row.count}`}
            style={{ height: `${(row.count / max) * 100}%` }}
          />
        ))}
      </div>
      <p className="meta">
        {rows[0]?.year} to {rows[rows.length - 1]?.year}
      </p>
    </div>
  )
}
