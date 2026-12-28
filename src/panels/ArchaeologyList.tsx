import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '../Icon'
import { sortArchaeologySites } from '../data/archaeologyFilters'
import {
  ARCHAEOLOGY_ERA_LABELS,
  type ArchaeologyEra,
  type ArchaeologySite,
  type ArchaeologyTier,
} from '../data/archaeologyTypes'
import { MISSING_ARCHAEOLOGY_MESSAGE } from '../data/loadArchaeology'
import './archaeology.css'

const ROW_HEIGHT = 96
const OVERSCAN = 6
const DEFAULT_VIEWPORT_HEIGHT = 640

export type ArchaeologyListProps = {
  sites: ArchaeologySite[]
  selectedId: string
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

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    const updateHeight = () => {
      if (viewport.clientHeight > 0) {
        setViewportHeight(viewport.clientHeight)
      }
    }

    updateHeight()

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateHeight)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [missing, totalCount])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const maxScroll = Math.max(0, totalHeight - (viewport.clientHeight || viewportHeight))
    if (viewport.scrollTop > maxScroll) {
      viewport.scrollTop = maxScroll
    }
  }, [totalHeight, viewportHeight])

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
  }, [selectedId, selectedIndex, viewportHeight])

  const maxScrollTop = Math.max(0, totalHeight - viewportHeight)
  const effectiveScrollTop = Math.min(scrollTop, maxScrollTop)

  const startIndex = Math.max(0, Math.floor(effectiveScrollTop / ROW_HEIGHT) - OVERSCAN)
  const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN * 2
  const endIndex = Math.min(totalCount, startIndex + visibleCount)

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
