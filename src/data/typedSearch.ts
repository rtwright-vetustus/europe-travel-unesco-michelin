import type { ArchaeologySite } from './archaeologyTypes'
import type { GravelRoute } from './gravelTypes'
import type { Park } from './loadParks'
import type { Site } from './types'

export type SearchHit = {
  type: 'UNESCO site' | 'component' | 'park' | 'archaeology' | 'Gravel' | 'country'
  id: string
  label: string
  detail: string
}

function normal(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

export function typedSearch(
  query: string,
  sites: readonly Site[],
  parks: readonly Park[],
  archaeology: readonly ArchaeologySite[],
  gravel: readonly GravelRoute[] = [],
  limit = 12,
): SearchHit[] {
  const q = normal(query.trim())
  if (q.length < 1) return []
  const buckets: Record<SearchHit['type'], SearchHit[]> = {
    'UNESCO site': [],
    component: [],
    park: [],
    archaeology: [],
    Gravel: [],
    country: [],
  }
  const countries = new Set<string>()
  const perType = Math.max(2, Math.ceil(limit / 3))

  for (const site of sites) {
    if (buckets['UNESCO site'].length < perType && normal(site.name).includes(q)) {
      buckets['UNESCO site'].push({ type: 'UNESCO site', id: site.id, label: site.name, detail: site.states.join(', ') })
    }
    site.components.forEach((component, index) => {
      if (buckets.component.length < perType && component.name && normal(component.name).includes(q)) {
        buckets.component.push({
          type: 'component',
          id: `${site.id}:c${index}`,
          label: component.name,
          detail: site.name,
        })
      }
    })
    for (const state of site.states) {
      if (normal(state).includes(q)) countries.add(state)
    }
  }

  for (const park of parks) {
    const name = park.nameEnglish || park.name
    if (buckets.park.length < perType && normal(`${name} ${park.countries.join(' ')}`).includes(q)) {
      buckets.park.push({ type: 'park', id: park.id, label: name, detail: park.countries.join(', ') })
    }
  }

  for (const site of archaeology) {
    if (buckets.archaeology.length < perType && normal(`${site.name} ${site.country}`).includes(q)) {
      buckets.archaeology.push({ type: 'archaeology', id: site.id, label: site.name, detail: site.country })
    }
  }

  for (const route of gravel) {
    if (buckets.Gravel.length < perType && normal(`${route.name} ${route.country} ${route.region}`).includes(q)) {
      buckets.Gravel.push({ type: 'Gravel', id: route.id, label: route.name, detail: route.country })
    }
  }

  for (const country of countries) {
    if (buckets.country.length < perType) {
      buckets.country.push({ type: 'country', id: country, label: country, detail: 'Filter by country' })
    }
  }

  const order: SearchHit['type'][] = ['UNESCO site', 'component', 'park', 'archaeology', 'Gravel', 'country']
  const hits: SearchHit[] = []
  let added = true
  while (hits.length < limit && added) {
    added = false
    for (const type of order) {
      const next = buckets[type].shift()
      if (!next) continue
      hits.push(next)
      added = true
      if (hits.length >= limit) break
    }
  }
  return hits
}
