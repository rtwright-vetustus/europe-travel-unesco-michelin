import type { ArchaeologySite } from './archaeologyTypes'
import type { Garage } from './garageTypes'
import type { GravelRoute } from './gravelTypes'
import type { Park } from './loadParks'
import type { Track } from './trackTypes'
import type { Road } from './roadTypes'
import type { Dataset, Site } from './types'

export type SearchHit = {
  type: 'UNESCO site' | 'component' | 'park' | 'archaeology' | 'garage' | 'road' | 'Gravel' | 'track' | 'country'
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
  garages: readonly Garage[] = [],
  limit = 12,
  countryNames?: readonly string[],
  roads: readonly Pick<Road, 'id' | 'name' | 'country' | 'region'>[] = [],
  dataset?: Dataset,
  gravel: readonly GravelRoute[] = [],
  tracks: readonly Track[] = [],
): SearchHit[] {
  const q = normal(query.trim())
  if (q.length < 1) return []
  const buckets: Record<SearchHit['type'], SearchHit[]> = {
    'UNESCO site': [],
    component: [],
    park: [],
    archaeology: [],
    garage: [],
    road: [],
    Gravel: [],
    track: [],
    country: [],
  }
  const countries = new Set<string>()
  const perType = Math.max(2, Math.ceil(limit / 3))
  const roadsOnly = dataset === 'roads'

  if (!roadsOnly) {
    for (const site of sites) {
      if (buckets['UNESCO site'].length < perType && normal(site.name).includes(q)) {
        buckets['UNESCO site'].push({ type: 'UNESCO site', id: site.id, label: site.name, detail: site.states.join(', ') })
      }
      site.components.forEach((component, index) => {
        if (
          buckets.component.length < perType
          && component.name
          && normal(component.name).includes(q)
          && normal(component.name) !== normal(site.name)
        ) {
          buckets.component.push({
            type: 'component',
            id: `${site.id}:c${index}`,
            label: component.name,
            detail: site.name,
          })
        }
      })
      if (!countryNames) {
        for (const state of site.states) {
          if (normal(state).includes(q)) countries.add(state)
        }
      }
    }
  }

  if (countryNames) {
    for (const country of countryNames) {
      if (normal(country).includes(q)) countries.add(country)
    }
  }

  if (!roadsOnly) {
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

    for (const garage of garages) {
      if (buckets.garage.length < perType && normal(`${garage.name} ${garage.city} ${garage.country}`).includes(q)) {
        buckets.garage.push({
          type: 'garage',
          id: garage.id,
          label: garage.name,
          detail: `${garage.city}, ${garage.country}`,
        })
      }
    }
  }

  if (roadsOnly) {
    for (const road of roads) {
      if (buckets.road.length < perType && normal(`${road.name} ${road.country} ${road.region}`).includes(q)) {
        buckets.road.push({
          type: 'road',
          id: road.id,
          label: road.name,
          detail: [road.country, road.region].filter(Boolean).join(', '),
        })
      }
    }
  }

  for (const route of gravel) {
    if (buckets.Gravel.length < perType && normal(`${route.name} ${route.country} ${route.region}`).includes(q)) {
      buckets.Gravel.push({ type: 'Gravel', id: route.id, label: route.name, detail: route.country })
    }
  }

  for (const track of tracks) {
    if (buckets.track.length < perType && normal(`${track.name} ${track.locality} ${track.country}`).includes(q)) {
      buckets.track.push({ type: 'track', id: track.id, label: track.name, detail: track.country })
    }
  }

  for (const country of countries) {
    if (buckets.country.length < perType) {
      buckets.country.push({ type: 'country', id: country, label: country, detail: 'Filter by country' })
    }
  }

  const order = suggestionOrder(dataset)
  const hits: SearchHit[] = []
  const seenSiteRows = new Set<string>()
  let added = true
  while (hits.length < limit && added) {
    added = false
    for (const type of order) {
      const next = buckets[type].shift()
      if (!next) continue
      if (isDuplicateSiteRow(next, seenSiteRows)) {
        added = true
        continue
      }
      hits.push(next)
      added = true
      if (hits.length >= limit) break
    }
  }
  return hits
}

function suggestionOrder(dataset?: Dataset): SearchHit['type'][] {
  if (dataset === 'roads') return ['road', 'country']
  const fallback: SearchHit['type'][] = [
    'UNESCO site',
    'component',
    'park',
    'archaeology',
    'garage',
    'Gravel',
    'track',
    'country',
  ]
  const primary: Partial<Record<Dataset, SearchHit['type'][]>> = {
    sites: ['UNESCO site', 'component'],
    parks: ['park'],
    archaeology: ['archaeology'],
    garages: ['garage'],
    gravel: ['Gravel'],
    tracks: ['track'],
  }
  const first = dataset ? primary[dataset] ?? [] : []
  if (!first.length) return fallback
  return [...first, ...fallback.filter((type) => !first.includes(type))]
}

function isDuplicateSiteRow(hit: SearchHit, seenSiteRows: Set<string>) {
  if (hit.type !== 'UNESCO site' && hit.type !== 'component') return false
  const siteId = hit.type === 'component' ? hit.id.split(':c')[0] : hit.id
  const key = `${siteId}:${normal(hit.label)}`
  if (seenSiteRows.has(key)) return true
  seenSiteRows.add(key)
  return false
}
