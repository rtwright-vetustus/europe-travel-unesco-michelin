import type { Site } from '../data/types'
import { siteFamilyMarked, visitedKeySet } from '../data/placeKeys'
import type { PersonalTravelState } from '../data/trips'

type Props = {
  sites: Site[]
  travelState: PersonalTravelState
  onClose?: () => void
}

export function PassportPanel({ sites, travelState, onClose }: Props) {
  const visited = Object.values(travelState.visitedPlaces)
  const visitedKeys = visitedKeySet(travelState)
  const unescoVisited = visited.filter((item) => item.placeKey.startsWith('site:'))
  const byCountry = new Map<string, { total: number; visited: number }>()
  const byCategory = new Map<string, { total: number; visited: number }>()
  const byDecade = new Map<string, { total: number; visited: number }>()

  for (const site of sites) {
    const visitedSite = siteFamilyMarked(visitedKeys, site.id)
    for (const country of site.states) {
      const current = byCountry.get(country) ?? { total: 0, visited: 0 }
      current.total += 1
      if (visitedSite) current.visited += 1
      byCountry.set(country, current)
    }
    const category = byCategory.get(site.category) ?? { total: 0, visited: 0 }
    category.total += 1
    if (visitedSite) category.visited += 1
    byCategory.set(site.category, category)
    const decade = site.year ? `${Math.floor(site.year / 10) * 10}s` : 'Undated'
    const decadeRow = byDecade.get(decade) ?? { total: 0, visited: 0 }
    decadeRow.total += 1
    if (visitedSite) decadeRow.visited += 1
    byDecade.set(decade, decadeRow)
  }

  return (
    <div className="planner-body">
      {onClose ? (
        <button type="button" onClick={onClose}>
          Close passport
        </button>
      ) : null}
      <h2>Heritage passport</h2>
      <p>
        Visited {visited.length} · Want to visit {travelState.savedPlaces.length} · UNESCO visited {unescoVisited.length}
      </p>
      <h3>By country</h3>
      <ul className="place-list">
        {[...byCountry.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .slice(0, 24)
          .map(([country, row]) => (
            <li key={country}>
              {country}: {row.visited} / {row.total}
            </li>
          ))}
      </ul>
      <h3>By category</h3>
      <ul className="place-list">
        {[...byCategory.entries()].map(([category, row]) => (
          <li key={category}>
            {category}: {row.visited} / {row.total}
          </li>
        ))}
      </ul>
      <h3>By inscription decade</h3>
      <ul className="place-list">
        {[...byDecade.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([decade, row]) => (
            <li key={decade}>
              {decade}: {row.visited} / {row.total}
            </li>
          ))}
      </ul>
      <h3>Visited dates</h3>
      {visited.length ? (
        <ul className="place-list">
          {visited
            .slice()
            .sort((a, b) => (b.visitedDate || '').localeCompare(a.visitedDate || ''))
            .map((item) => (
              <li key={item.placeKey}>
                {item.name} · {item.visitedDate || 'Undated'}
              </li>
            ))}
        </ul>
      ) : (
        <p className="empty">Mark a place visited to start the passport timeline.</p>
      )}
    </div>
  )
}
