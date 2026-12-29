export const ARCHAEOLOGY_LIST_ROW_HEIGHT = 96
export const ARCHAEOLOGY_LIST_OVERSCAN = 6
export const ARCHAEOLOGY_LIST_DEFAULT_VIEWPORT_HEIGHT = 640

export function clampArchaeologyListScrollTop(
  scrollTop: number,
  totalHeight: number,
  viewportHeight: number,
): number {
  const safeScroll = Number.isFinite(scrollTop) ? Math.max(0, scrollTop) : 0
  const maxScroll = Math.max(0, totalHeight - Math.max(0, viewportHeight))
  return Math.min(safeScroll, maxScroll)
}

export function resolveArchaeologyListScrollTop(options: {
  storedScrollTop: number
  liveScrollTop: number | null
  totalHeight: number
  viewportHeight: number
}): number {
  const source = options.liveScrollTop == null ? options.storedScrollTop : options.liveScrollTop
  return clampArchaeologyListScrollTop(source, options.totalHeight, options.viewportHeight)
}

export function computeArchaeologyListWindow(options: {
  scrollTop: number
  viewportHeight: number
  totalCount: number
  rowHeight?: number
  overscan?: number
}): { startIndex: number; endIndex: number; visibleCount: number; scrollTop: number } {
  const rowHeight = options.rowHeight ?? ARCHAEOLOGY_LIST_ROW_HEIGHT
  const overscan = options.overscan ?? ARCHAEOLOGY_LIST_OVERSCAN
  const totalHeight = options.totalCount * rowHeight
  const scrollTop = clampArchaeologyListScrollTop(
    options.scrollTop,
    totalHeight,
    options.viewportHeight,
  )
  const startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan)
  const visibleCount = Math.ceil(options.viewportHeight / rowHeight) + overscan * 2
  const endIndex = Math.min(options.totalCount, startIndex + visibleCount)
  return { startIndex, endIndex, visibleCount, scrollTop }
}
