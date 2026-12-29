import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '../Icon'
import { archaeologyPlaceKey } from '../data/placeKeys'
import { sortArchaeologySites } from '../data/archaeologyFilters'
import { PlaceStatusLabel } from './PlaceActions'
import {
  ARCHAEOLOGY_ERA_LABELS,
  type ArchaeologyEra,
  type ArchaeologySite,
  type ArchaeologyTier,
} from '../data/archaeologyTypes'
import { MISSING_ARCHAEOLOGY_MESSAGE } from '../data/loadArchaeology'
import {
  ARCHAEOLOGY_LIST_DEFAULT_VIEWPORT_HEIGHT,
  ARCHAEOLOGY_LIST_OVERSCAN,
  ARCHAEOLOGY_LIST_ROW_HEIGHT,
  clampArchaeologyListScrollTop,
  computeArchaeologyListWindow,
  resolveArchaeologyListScrollTop,
} from './archaeologyListWindow'
import './archaeology.css'

const ROW_HEIGHT = ARCHAEOLOGY_LIST_ROW_HEIGHT
const OVERSCAN = ARCHAEOLOGY_LIST_OVERSCAN
const DEFAULT_VIEWPORT_HEIGHT = ARCHAEOLOGY_LIST_DEFAULT_VIEWPORT_HEIGHT

export type ArchaeologyListProps = {
  sites: ArchaeologySite[]
  selectedId: string
  savedKeys?: ReadonlySet<string>
  visitedKeys?: ReadonlySet<string>
  distances?: ReadonlyMap<string, number>
  onSelect: (id: string) => void
  missing?: boolean
  missingMessage?: string | null
  minTier?: ArchaeologyTier
  hiddenLowerTierCount?: number
  onShowAllTiers?: () => void
  onResetFilters?: () => void
}

function formatEras(eras: ArchaeologyEra[]): string {
  if (!eras.length) return ARCHAEOLOGY_ERA_LABELS.other
  return eras.map((era) => ARCHAEOLOGY_ERA_LABELS[era] ?? era).join(' · ')
}

export function ArchaeologyList({
  sites,
  selectedId,
  savedKeys,
  visitedKeys,
  distances,
  onSelect,
  missing = false,
  missingMessage = null,
  minTier = 3,
  hiddenLowerTierCount,
  onShowAllTiers,
  onResetFilters,
}: ArchaeologyListProps) {
  const sortedSites = useMemo(() => sortArchaeologySites(sites), [sites])
  const viewportRef = useRef<HTMLDivElement>(null)
  const rowButtonRefs = useRef<Map<number, HTMLButtonElement>>(new Map())
  const pendingFocusIndexRef = useRef<number | null>(null)
  const lastSelectedIdRef = useRef(selectedId)

  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT)
  const [focusedSelection, setFocusedSelection] = useState<{ selectedId: string; index: number } | null>(null)

  const totalCount = sortedSites.length
  const totalHeight = totalCount * ROW_HEIGHT
  const selectedIndex = useMemo(
    () => (selectedId ? sortedSites.findIndex((site) => site.id === selectedId) : -1),
    [sortedSites, selectedId],
  )

  const syncScrollFromViewport = useCallback((viewport: HTMLDivElement) => {
    if (viewport.clientHeight <= 0) return
    const nextHeight = viewport.clientHeight
    const nextScroll = resolveArchaeologyListScrollTop({
      storedScrollTop: viewport.scrollTop,
      liveScrollTop: viewport.scrollTop,
      totalHeight,
      viewportHeight: nextHeight,
    })
    if (viewport.scrollTop !== nextScroll) {
      viewport.scrollTop = nextScroll
    }
    setViewportHeight(nextHeight)
    setScrollTop(nextScroll)
  }, [totalHeight])

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    syncScrollFromViewport(viewport)
  }, [missing, totalCount, syncScrollFromViewport])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    const updateFromViewport = () => {
      syncScrollFromViewport(viewport)
    }

    updateFromViewport()

    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateFromViewport)
    resizeObserver?.observe(viewport)

    const intersectionObserver =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio > 0)) {
              updateFromViewport()
            }
          })
    intersectionObserver?.observe(viewport)

    return () => {
      resizeObserver?.disconnect()
      intersectionObserver?.disconnect()
    }
  }, [missing, totalCount, syncScrollFromViewport])

  useEffect(() => {
    if (selectedId === lastSelectedIdRef.current) return
    lastSelectedIdRef.current = selectedId
    if (selectedIndex < 0) return

    const viewport = viewportRef.current
    if (!viewport) return
    const rowTop = selectedIndex * ROW_HEIGHT
    const rowBottom = rowTop + ROW_HEIGHT
    const currentTop = viewport.scrollTop
    const currentHeight = viewport.clientHeight || viewportHeight
    if (rowTop < currentTop) {
      viewport.scrollTop = rowTop
    } else if (rowBottom > currentTop + currentHeight) {
      viewport.scrollTop = rowBottom - currentHeight
    }
    setScrollTop(
      clampArchaeologyListScrollTop(viewport.scrollTop, totalHeight, currentHeight),
    )
  }, [selectedId, selectedIndex, viewportHeight, totalHeight])

  const maxScrollTop = Math.max(0, totalHeight - viewportHeight)
  const effectiveScrollTop = Math.min(scrollTop, maxScrollTop)

  const { startIndex, endIndex } = computeArchaeologyListWindow({
    scrollTop: effectiveScrollTop,
    viewportHeight,
    totalCount,
    rowHeight: ROW_HEIGHT,
    overscan: OVERSCAN,
  })

  const rawFocusedIndex =
    focusedSelection && focusedSelection.selectedId === selectedId
      ? focusedSelection.index
      : selectedIndex >= 0
        ? selectedIndex
        : 0
  const safeActiveIndex = totalCount > 0 ? Math.min(rawFocusedIndex, totalCount - 1) : 0
  const tabbableIndex =
    safeActiveIndex >= startIndex && safeActiveIndex < endIndex ? safeActiveIndex : startIndex

  useEffect(() => {
    const target = pendingFocusIndexRef.current
    if (target === null) return
    const button = rowButtonRefs.current.get(target)
    if (button) {
      pendingFocusIndexRef.current = null
      button.focus({ preventScroll: true })
    }
  }, [safeActiveIndex, startIndex, endIndex, totalCount])

  function focusRowAt(nextIndex: number) {
    if (totalCount === 0) return
    const clamped = Math.max(0, Math.min(totalCount - 1, nextIndex))
    setFocusedSelection({ selectedId, index: clamped })
    pendingFocusIndexRef.current = clamped

    const viewport = viewportRef.current
    if (viewport) {
      const rowTop = clamped * ROW_HEIGHT
      const rowBottom = rowTop + ROW_HEIGHT
      const currentTop = viewport.scrollTop
      const currentHeight = viewport.clientHeight || viewportHeight
      let targetTop = currentTop
      if (rowTop < currentTop) {
        targetTop = rowTop
      } else if (rowBottom > currentTop + currentHeight) {
        targetTop = rowBottom - currentHeight
      }
      if (targetTop !== currentTop) {
        viewport.scrollTop = targetTop
        setScrollTop(targetTop)
      }
    }
  }

  function handleRowKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number, siteId: string) {
    const pageStep = Math.max(1, Math.floor(viewportHeight / ROW_HEIGHT))
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        focusRowAt(index + 1)
        break
      case 'ArrowUp':
        event.preventDefault()
        focusRowAt(index - 1)
        break
      case 'Home':
        event.preventDefault()
        focusRowAt(0)
        break
      case 'End':
        event.preventDefault()
        focusRowAt(totalCount - 1)
        break
      case 'PageDown':
        event.preventDefault()
        focusRowAt(index + pageStep)
        break
      case 'PageUp':
        event.preventDefault()
        focusRowAt(index - pageStep)
        break
      case 'Enter':
        event.preventDefault()
        onSelect(siteId)
        break
      default:
        break
    }
  }

  if (missing) {
    return (
      <div className="notice arch-missing" role="status">
        <Icon name="warning" />
        <div>
          <p>{missingMessage || MISSING_ARCHAEOLOGY_MESSAGE}</p>
          <p className="meta">
            Run <code>npm run ingest:archaeology</code> locally to generate the dataset. World Heritage sites and national parks remain available.
          </p>
        </div>
      </div>
    )
  }

  const canRevealLowerTiers =
    minTier > 1 && Boolean(onShowAllTiers) && (hiddenLowerTierCount === undefined || hiddenLowerTierCount > 0)
  const revealLabel = minTier <= 3 ? 'Show tiers 1–2' : 'Show all tiers'

  if (!totalCount) {
    return (
      <div className="notice arch-empty">
        <Icon name="search" />
        <div>
          <p>No archaeological sites match these filters.</p>
          {(canRevealLowerTiers || onResetFilters) && (
            <div className="arch-empty-actions">
              {canRevealLowerTiers && onShowAllTiers && (
                <button type="button" onClick={onShowAllTiers}>
                  {revealLabel}
                  {hiddenLowerTierCount ? ` (+${hiddenLowerTierCount.toLocaleString()})` : ''}
                </button>
              )}
              {onResetFilters && (
                <button type="button" onClick={onResetFilters}>
                  Clear filters
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    )
  }

  const windowSlice = sortedSites.slice(startIndex, endIndex)

  return (
    <div className="arch-list-wrap">
      {canRevealLowerTiers && onShowAllTiers && (
        <div className="arch-tier-banner" role="region" aria-label="Tier filter">
          <span>
            Showing Tier {minTier}–5
            {hiddenLowerTierCount ? ` · ${hiddenLowerTierCount.toLocaleString()} lower-tier hidden` : ''}
          </span>
          <button type="button" onClick={onShowAllTiers}>
            {revealLabel}
          </button>
        </div>
      )}
      <div
        className="arch-list-viewport"
        ref={viewportRef}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        <ul
          className="site-list arch-list"
          aria-label="Archaeological sites"
          style={{ height: totalHeight }}
        >
          {windowSlice.map((site, offset) => {
            const index = startIndex + offset
            const isSelected = site.id === selectedId
            const erasLabel = formatEras(site.eras)
            return (
              <li
                key={site.id}
                className="arch-list-item"
                aria-setsize={totalCount}
                aria-posinset={index + 1}
                style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT }}
              >
                <button
                  type="button"
                  ref={(node) => {
                    if (node) rowButtonRefs.current.set(index, node)
                    else rowButtonRefs.current.delete(index)
                  }}
                  tabIndex={index === tabbableIndex ? 0 : -1}
                  aria-current={isSelected ? 'true' : undefined}
                  onFocus={() => setFocusedSelection({ selectedId, index })}
                  onClick={() => onSelect(site.id)}
                  onKeyDown={(event) => handleRowKeyDown(event, index, site.id)}
                >
                  <span className={`arch-tier-badge arch-tier-${site.tier}`}>Tier {site.tier}</span>
                  <span className="result-text arch-result-text">
                    <span className="site-name" title={site.name}>{site.name}</span>
                    <span className="location" title={site.country}>
                      <Icon name="pin" size={15} />
                      <span className="arch-truncate">{site.country}</span>
                    </span>
                    <span className="classification" title={erasLabel}>
                      <span className="swatch arch-swatch" />
                      <span className="arch-truncate">
                        {erasLabel}
                        {site.unescoId ? ' · World Heritage' : ''}
                      </span>
                      {distances?.get(site.id) != null && <span className="year">{distances.get(site.id)!.toFixed(1)} km</span>}
                      <PlaceStatusLabel
                        saved={Boolean(savedKeys?.has(archaeologyPlaceKey(site.id)))}
                        visited={Boolean(visitedKeys?.has(archaeologyPlaceKey(site.id)))}
                      />
                    </span>
                  </span>
                  <Icon name="next" size={17} />
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
