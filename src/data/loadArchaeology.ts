import type { ArchaeologyLoadResult, ArchaeologySite } from './archaeologyTypes.ts'

export const MISSING_ARCHAEOLOGY_MESSAGE =
  'Archaeology files are missing. Run npm run ingest:archaeology, then reload.'

function resolveDataUrl(relativePath: string): string {
  const rawBase = typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
    ? import.meta.env.BASE_URL
    : '/'
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`
  return `${base}${relativePath.replace(/^\/+/, '')}`
}

export async function loadArchaeology(signal?: AbortSignal): Promise<ArchaeologyLoadResult> {
  const url = resolveDataUrl('data/archaeology.core.json')
  try {
    const response = await fetch(url, { signal })
    if (!response.ok) {
      return {
        sites: [],
        missing: true,
        message: MISSING_ARCHAEOLOGY_MESSAGE,
      }
    }
    const text = await response.text()
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return {
        sites: [],
        missing: true,
        message: MISSING_ARCHAEOLOGY_MESSAGE,
      }
    }
    if (!Array.isArray(parsed)) {
      return {
        sites: [],
        missing: true,
        message: MISSING_ARCHAEOLOGY_MESSAGE,
      }
    }
    return {
      sites: parsed as ArchaeologySite[],
      missing: false,
      message: null,
    }
  } catch {
    return {
      sites: [],
      missing: true,
      message: MISSING_ARCHAEOLOGY_MESSAGE,
    }
  }
}
