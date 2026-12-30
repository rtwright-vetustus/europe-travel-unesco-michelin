import type { Garage, GarageLoadResult } from './garageTypes.ts'

export const MISSING_GARAGES_MESSAGE =
  'Garage files are missing. Run npm run ingest:garages, then reload.'

function resolveDataUrl(relativePath: string): string {
  const rawBase = typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
    ? import.meta.env.BASE_URL
    : '/'
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`
  return `${base}${relativePath.replace(/^\/+/, '')}`
}

function isGarage(value: unknown): value is Garage {
  if (!value || typeof value !== 'object') return false
  const row = value as Partial<Garage>
  return Boolean(
    typeof row.id === 'string' &&
      row.id &&
      typeof row.name === 'string' &&
      (row.kind === 'official' || row.kind === 'specialist') &&
      typeof row.city === 'string' &&
      typeof row.country === 'string',
  )
}

export async function loadGarages(signal?: AbortSignal): Promise<GarageLoadResult> {
  const url = resolveDataUrl('data/garages.core.json')
  try {
    const response = await fetch(url, { signal })
    if (!response.ok) {
      return { garages: [], missing: true, message: MISSING_GARAGES_MESSAGE }
    }
    const text = await response.text()
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return { garages: [], missing: true, message: MISSING_GARAGES_MESSAGE }
    }
    if (!Array.isArray(parsed)) {
      return { garages: [], missing: true, message: MISSING_GARAGES_MESSAGE }
    }
    return {
      garages: parsed.filter(isGarage),
      missing: false,
      message: null,
    }
  } catch {
    return { garages: [], missing: true, message: MISSING_GARAGES_MESSAGE }
  }
}
