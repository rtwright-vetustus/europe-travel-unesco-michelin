type Props = {
  rows: { label: string; count: number }[]
}

export function CountryBars({ rows }: Props) {
  const max = Math.max(...rows.map((row) => row.count), 1)
  return (
    <div className="chart" aria-label="Sites by country">
      {rows.map((row) => (
        <div className="bar-row" key={row.label}>
          <span>{row.label}</span>
          <div className="bar" style={{ width: `${(row.count / max) * 100}%` }} />
          <span>{row.count}</span>
        </div>
      ))}
    </div>
  )
}
