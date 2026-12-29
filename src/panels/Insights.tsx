import { CountryBars } from '../charts/CountryBars'
import { YearHistogram } from '../charts/YearHistogram'
import { summarizeSites } from '../data/filters'
import type { Site } from '../data/types'

type Props = {
  sites: Site[]
}

export function Insights({ sites }: Props) {
  const summary = summarizeSites(sites)
  const countryCounts = new Map<string, number>()
  for (const site of sites) {
    for (const country of site.states) {
      countryCounts.set(country, (countryCounts.get(country) ?? 0) + 1)
    }
  }
  const ranked = [...countryCounts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count)
  const top = ranked.slice(0, 10)
  const other = ranked.slice(10).reduce((sum, row) => sum + row.count, 0)
  if (other) top.push({ label: 'Other', count: other })

  const yearCounts = new Map<number, number>()
  for (const site of sites) {
    if (!site.year) continue
    yearCounts.set(site.year, (yearCounts.get(site.year) ?? 0) + 1)
  }
  const years = [...yearCounts.entries()]
    .map(([year, count]) => ({ year, count }))
    .sort((a, b) => a.year - b.year)

  return (
    <section className="insights" aria-label="Insights">
      <p className="meta">
        {summary.sites.toLocaleString()} {summary.sites === 1 ? 'site' : 'sites'} · {summary.locations.toLocaleString()}{' '}
        {summary.locations === 1 ? 'location' : 'locations'}
      </p>
      <h2>Sites by country</h2>
      <CountryBars rows={top} />
      <h2>Inscription years</h2>
      {years.length ? <YearHistogram rows={years} /> : <p className="empty">No years to chart.</p>}
    </section>
  )
}
