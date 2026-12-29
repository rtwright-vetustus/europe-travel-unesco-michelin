import { classifyCoordinate } from './geography.ts'
import type { MapView } from './types.ts'
import type { Track, TrackRegion } from './trackTypes.ts'

export function isTrackMapped(track: Pick<Track, 'mapped' | 'lat' | 'lon'>): boolean {
  return Boolean(track.mapped && Number.isFinite(track.lat) && Number.isFinite(track.lon))
}

export function isTrackInView(track: Track, view: MapView): boolean {
  if (view === 'all') return true
  if (!isTrackMapped(track)) return track.region === view
  return classifyCoordinate({ lat: track.lat as number, lon: track.lon as number }) === view
}

export function tracksForView(tracks: readonly Track[], view: MapView): Track[] {
  return tracks.filter((track) => isTrackInView(track, view))
}

export function applyTrackFilters(
  tracks: readonly Track[],
  filters: { trackQ: string; trackCountry: string; trackRegion: string },
  view: MapView,
): Track[] {
  const query = filters.trackQ.trim().toLowerCase()
  return tracksForView(tracks, view).filter((track) => {
    if (query) {
      const haystack = `${track.name} ${track.locality} ${track.country} ${track.region}`.toLowerCase()
      if (!haystack.includes(query)) return false
    }
    if (filters.trackCountry && track.country !== filters.trackCountry) return false
    if (filters.trackRegion && track.region !== filters.trackRegion) return false
    return true
  })
}

export function uniqueTrackCountries(tracks: readonly Track[]): string[] {
  return [...new Set(tracks.map((track) => track.country))].sort((a, b) => a.localeCompare(b))
}

export function uniqueTrackRegions(tracks: readonly Track[]): TrackRegion[] {
  const order: TrackRegion[] = ['europe', 'north-america', 'asia-middle-east', 'oceania', 'africa']
  const present = new Set(tracks.map((track) => track.region))
  return order.filter((region) => present.has(region))
}
