import type { BaseStyleId } from './styles'

export const TILE_NOTICE_FAILURE_THRESHOLD = 3
export const TILE_RETRY_DELAYS_MS = [400, 1200, 3000]
const MAX_TRACKED_TILES = 500

const SATELLITE_SOURCE_ID = 'satellite-imagery'
const MAPTERHORN_HILLSHADE_SOURCE_ID = 'mapterhorn-hillshade'
export const STYLE_RETRY_ID = '@style'
const STYLE_KEY = STYLE_RETRY_ID
export const SPRITE_RETRY_ID = '@sprite'
export const TILE_RECOVERY_PROBE_MS = 3000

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

/** HTTP status of a MapLibre request error. 0 means the request got no response. */
export function tileErrorStatus(error: unknown): number | null {
  if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number') {
    return error.status
  }
  const match = /^AJAXError: .*?\((\d{1,3})\): /.exec(tileErrorMessage(error))
  return match ? Number(match[1]) : null
}

export function isTransientTileError(error: unknown): boolean {
  if (isAbortedTileError(error)) return false
  const status = tileErrorStatus(error)
  if (status === null) return /failed to fetch|networkerror|load failed|network error/i.test(tileErrorMessage(error))
  return status === 0 || status === 408 || status === 425 || status === 429 || status >= 500
}

export function isBasemapTileSource(sourceId: string, styleId: BaseStyleId): boolean {
  if (sourceId === 'openmaptiles' || sourceId === 'ne2_shaded') return true
  if (styleId === 'satellite' && sourceId === SATELLITE_SOURCE_ID) return true
  if (styleId === 'terrain' && sourceId === MAPTERHORN_HILLSHADE_SOURCE_ID) return true
  return false
}

function tileErrorUrl(error: unknown): string {
  if (error && typeof error === 'object' && 'url' in error && typeof error.url === 'string') return error.url
  return /^AJAXError: .*?\(\d{1,3}\): (\S+)$/.exec(tileErrorMessage(error))?.[1] ?? ''
}

export function isStyleLoadFailure(sourceId: string, error: unknown, styleUrl: string): boolean {
  if (sourceId.trim() || isAbortedTileError(error)) return false
  return tileErrorUrl(error) === styleUrl
}

export function isSpriteLoadFailure(sourceId: string, error: unknown): boolean {
  if (sourceId.trim() || !isTransientTileError(error)) return false
  return /\/sprites\//.test(tileErrorUrl(error))
}

export function shouldCountTileFailure(input: {
  sourceId: string
  error: unknown
  styleId: BaseStyleId
}): boolean {
  if (isAbortedTileError(input.error) || tileErrorStatus(input.error) === 404) return false
  return isBasemapTileSource(input.sourceId.trim(), input.styleId)
}

export function tileUnavailableNotice(styleLabel: string): string {
  return `${styleLabel} street map is temporarily unavailable.`
}

export type TileCoord = { z: number; x: number; y: number }

type Entry = {
  sourceId: string
  tile: TileCoord | null
  attempts: number
  due: number | null
  failed: boolean
}

export type TileRecoveryOptions = {
  /** Reload the given tiles, or the source's metadata when `tiles` is null. Return false if it cannot be retried. */
  retry: (sourceId: string, tiles: TileCoord[] | null) => boolean
  retryStyle: () => void
  /** Called when retries for a source are used up. Return true if handled without the shared notice. */
  onGiveUp?: (sourceId: string) => boolean
  onNotice: (visible: boolean) => void
  now?: () => number
  setTimer?: (run: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

const entryKey = (sourceId: string, tile: TileCoord | null) =>
  tile ? `${sourceId}|${tile.z}/${tile.x}/${tile.y}` : sourceId

/**
 * Retries each failed tile on its own schedule. A tile that loads does not
 * cancel retries for other tiles or sources. The notice shows only after
 * retries are used up.
 */
export function createTileRecovery(options: TileRecoveryOptions) {
  const now = options.now ?? Date.now
  const setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms))
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  const entries = new Map<string, Entry>()
  const permanent = new Set<string>()
  let timer: unknown = null
  let noticeVisible = false

  const syncNotice = () => {
    const visible = [...entries.values()].some((entry) => entry.failed)
    if (visible === noticeVisible) return
    noticeVisible = visible
    options.onNotice(visible)
  }

  const giveUp = (key: string, entry: Entry) => {
    if (options.onGiveUp?.(entry.sourceId)) {
      for (const [other, value] of entries) if (value.sourceId === entry.sourceId) entries.delete(other)
      entries.delete(key)
      entry.due = null
    } else {
      entry.failed = true
      // Keep probing so the banner can clear when tiles recover without a zoom.
      entry.due = now() + TILE_RECOVERY_PROBE_MS
    }
    syncNotice()
    schedule()
  }

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }

  const schedule = () => {
    stopTimer()
    let next = Infinity
    for (const entry of entries.values()) if (entry.due !== null) next = Math.min(next, entry.due)
    if (next !== Infinity) timer = setTimer(run, Math.max(0, next - now()))
  }

  function run() {
    timer = null
    const batches = new Map<string, [string, Entry][]>()
    for (const [key, entry] of entries) {
      // Batch tiles that are due soon with the current one.
      if (entry.due === null || entry.due > now() + 100) continue
      if (entry.failed) {
        entry.due = now() + TILE_RECOVERY_PROBE_MS
        const batch = batches.get(entry.sourceId) ?? []
        batch.push([key, entry])
        batches.set(entry.sourceId, batch)
        continue
      }
      entry.due = null
      entry.attempts += 1
      const batch = batches.get(entry.sourceId) ?? []
      batch.push([key, entry])
      batches.set(entry.sourceId, batch)
    }
    for (const [sourceId, batch] of batches) {
      if (sourceId === STYLE_KEY) {
        options.retryStyle()
        continue
      }
      const probing = batch.every(([, entry]) => entry.failed)
      const tiles = batch.flatMap(([, entry]) => (entry.tile ? [entry.tile] : []))
      if (tiles.length > 0 && !options.retry(sourceId, tiles)) {
        if (!probing) for (const [key] of batch) entries.delete(key)
        continue
      }
      for (const [key, entry] of batch) {
        if (!entry.tile && !options.retry(sourceId, null) && !entry.failed) giveUp(key, entry)
      }
    }
    schedule()
  }

  const fail = (sourceId: string, tile: TileCoord | null, error: unknown) => {
    const key = entryKey(sourceId, tile)
    let entry = entries.get(key)
    if (entry && (entry.due !== null || entry.failed)) return
    if (!entry) {
      if (entries.size >= MAX_TRACKED_TILES) {
        const oldest = [...entries].find(([, value]) => value.due === null && !value.failed)
        if (oldest) entries.delete(oldest[0])
      }
      entry = { sourceId, tile: tile && { z: tile.z, x: tile.x, y: tile.y }, attempts: 0, due: null, failed: false }
      entries.set(key, entry)
    }
    if (!isTransientTileError(error) && tile) {
      // A single permanent tile error is not an outage.
      permanent.add(key)
      if (permanent.size < TILE_NOTICE_FAILURE_THRESHOLD) {
        entries.delete(key)
        return
      }
    }
    if (!isTransientTileError(error) || entry.attempts >= TILE_RETRY_DELAYS_MS.length) {
      giveUp(key, entry)
      return
    }
    entry.due = now() + TILE_RETRY_DELAYS_MS[entry.attempts]
    schedule()
  }

  return {
    fail,
    failStyle: (error: unknown) => fail(STYLE_KEY, null, error),
    /** A tile, or the source's metadata when `tile` is null, has loaded. */
    succeed(sourceId: string, tile: TileCoord | null) {
      if (permanent.size > 0) permanent.clear()
      if (entries.size === 0) return
      entries.delete(entryKey(sourceId, tile))
      // The source works again. Forget tiles it gave up on earlier, even if
      // the notice has not been shown yet.
      for (const [key, entry] of entries) {
        if (entry.sourceId === sourceId && entry.failed) entries.delete(key)
      }
      syncNotice()
      schedule()
    },
    succeedStyle() {
      if (entries.delete(STYLE_KEY)) {
        syncNotice()
        schedule()
      }
    },
    reset() {
      stopTimer()
      entries.clear()
      permanent.clear()
      noticeVisible = false
    },
  }
}
