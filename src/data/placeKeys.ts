import type { PersonalTravelState, StopKind } from './trips.ts'

export function sitePlaceKey(id: string): string {
  return `site:${id}`
}

export function parkPlaceKey(id: string): string {
  return `park:${id}`
}

export function archaeologyPlaceKey(id: string): string {
  return `arch:${id}`
}

export function garagePlaceKey(id: string): string {
  return `garage:${id}`
}

export function trackPlaceKey(id: string): string {
  return `track:${id}`
}

export function componentPlaceKey(siteId: string, originalIndex: number): string {
  return `site:${siteId}:c${originalIndex}`
}

export function guidePlaceKey(kind: 'restaurant' | 'hotel' | 'tourism', id: string): string {
  return `guide:${kind}:${id}`
}

export type PlaceStatus = {
  saved: boolean
  visited: boolean
}

export function placeStatus(state: PersonalTravelState, key: string): PlaceStatus {
  return {
    saved: state.savedPlaces.some((place) => place.key === key),
    visited: Boolean(state.visitedPlaces[key]),
  }
}

export function siteFamilyMarked(keys: ReadonlySet<string>, siteId: string): boolean {
  if (keys.has(`site:${siteId}`)) return true
  const prefix = `site:${siteId}:c`
  for (const key of keys) {
    if (key.startsWith(prefix)) return true
  }
  return false
}

export function savedKeySet(state: PersonalTravelState): Set<string> {
  return new Set(state.savedPlaces.map((place) => place.key))
}

export function visitedKeySet(state: PersonalTravelState): Set<string> {
  return new Set(Object.keys(state.visitedPlaces))
}

export function originalComponentIndex(
  fullComponents: readonly { lat: number; lon: number }[],
  point: { lat: number; lon: number },
): number {
  const match = fullComponents.findIndex(
    (component) => component.lat === point.lat && component.lon === point.lon,
  )
  return match
}

export type PlaceActionInput = {
  key: string
  name: string
  kind: StopKind
  url?: string
  city?: string
  point?: { lat: number; lon: number }
  locationPrecision?: 'confirmed' | 'city-only'
}
