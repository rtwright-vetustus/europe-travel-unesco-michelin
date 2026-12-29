import type { Track, TrackLoadResult } from './trackTypes.ts'

export const MISSING_TRACKS_MESSAGE =
  'Track files are missing. Run npm run ingest:tracks, then reload.'

function resolveDataUrl(relativePath: string): string {
  const rawBase = typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
    ? import.meta.env.BASE_URL
    : '/'
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`
  return `${base}${relativePath.replace(/^\/+/, '')}`
}

export async function loadTracks(signal?: AbortSignal): Promise<TrackLoadResult> {
  const url = resolveDataUrl('data/tracks.core.json')
  try {
    const response = await fetch(url, { signal })
    if (!response.ok) {
      return { tracks: [], missing: true, message: MISSING_TRACKS_MESSAGE }
    }
    const text = await response.text()
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return { tracks: [], missing: true, message: MISSING_TRACKS_MESSAGE }
    }
    if (!Array.isArray(parsed)) {
      return { tracks: [], missing: true, message: MISSING_TRACKS_MESSAGE }
    }
    return {
      tracks: parsed as Track[],
      missing: false,
      message: null,
    }
  } catch {
    return { tracks: [], missing: true, message: MISSING_TRACKS_MESSAGE }
  }
}
