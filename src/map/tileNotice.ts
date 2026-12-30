import type { BaseStyleId } from './styles'

export const TILE_NOTICE_FAILURE_THRESHOLD = 3
export const TILE_RETRY_LIMIT = 3

const SATELLITE_SOURCE_ID = 'satellite-imagery'
const MAPTERHORN_HILLSHADE_SOURCE_ID = 'mapterhorn-hillshade'

export function tileErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error ?? '')
}

export function isAbortedTileError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return /abort|cancel/i.test(String(error ?? ''))
  }
  const name = 'name' in error ? String((error as { name?: unknown }).name ?? '') : ''
  return name === 'AbortError' || /abort|cancel/i.test(tileErrorMessage(error))
}

export function isBasemapTileSource(sourceId: string, styleId: BaseStyleId): boolean {
  if (sourceId === 'openmaptiles' || sourceId === 'ne2_shaded') return true
  if (styleId === 'satellite' && sourceId === SATELLITE_SOURCE_ID) return true
  if (
    styleId === 'terrain' &&
    (sourceId === MAPTERHORN_HILLSHADE_SOURCE_ID || sourceId === 'mapterhorn-hillshade-underlay')
  ) {
    return true
  }
  return false
}

export function isProviderMetadataFailure(sourceId: string, error: unknown): boolean {
  if (sourceId.trim() || isAbortedTileError(error)) return false
  return /styles\/|\/planet|tilejson|failed to fetch|ajaxerror|network/i.test(tileErrorMessage(error))
}

export function isMapterhornDemSource(sourceId: string): boolean {
  return (
    sourceId === MAPTERHORN_HILLSHADE_SOURCE_ID ||
    sourceId === 'mapterhorn-hillshade-underlay' ||
    sourceId === 'mapterhorn-terrain'
  )
}

export function isExpectedEmptyDemTile(sourceId: string, error: unknown): boolean {
  if (!isMapterhornDemSource(sourceId.trim())) return false
  return /\b404\b|tile not found|not found/i.test(tileErrorMessage(error))
}

export function shouldCountTileFailure(input: {
  sourceId: string
  error: unknown
  styleId: BaseStyleId
}): boolean {
  if (isAbortedTileError(input.error)) return false
  if (isExpectedEmptyDemTile(input.sourceId, input.error)) return false
  const sourceId = input.sourceId.trim()
  if (sourceId) return isBasemapTileSource(sourceId, input.styleId)
  return isProviderMetadataFailure(sourceId, input.error)
}

export function tileUnavailableNotice(styleLabel: string): string {
  return `${styleLabel} map tiles are temporarily unavailable. Heritage markers and boundaries remain active — switch styles or retry later.`
}

export function shouldShowTileNotice(failureCount: number, metadataFailure = false): boolean {
  return metadataFailure || failureCount >= TILE_NOTICE_FAILURE_THRESHOLD
}
