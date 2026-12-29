import { useState } from 'react'
import { Icon } from '../Icon'
import { ARCHAEOLOGY_ERA_LABELS, type ArchaeologySite } from '../data/archaeologyTypes'
import type { Site } from '../data/types'
import { SYMBOL_LABELS, classifySiteSymbol, type ClusterBreakdown, formatClusterBreakdown } from './symbols'

export type SitePreviewTarget = {
  kind?: 'site'
  site: Site
  componentName?: string | null
  x: number
  y: number
  trigger: 'hover' | 'focus' | 'tap'
}

export type ArchaeologyPreviewTarget = {
  kind: 'archaeology'
  archaeology: ArchaeologySite
  x: number
  y: number
  trigger: 'hover' | 'focus' | 'tap'
}

export type PreviewTarget = SitePreviewTarget | ArchaeologyPreviewTarget

export type ClusterTooltip = {
  breakdown: ClusterBreakdown
  x: number
  y: number
}

type PreviewCardProps = {
  target: PreviewTarget
  containerWidth: number
  containerHeight: number
  onOpen: (id: string) => void
  onDismiss: () => void
}

function clampPosition(x: number, y: number, containerWidth: number, containerHeight: number) {
  const cardWidth = Math.min(286, Math.max(220, containerWidth - 24))
  const cardHeight = 205
  const margin = 12
  const left = Math.max(margin, Math.min(containerWidth - cardWidth - margin, x - cardWidth / 2))
  const preferAbove = y > cardHeight + 28
  const top = preferAbove
    ? Math.max(margin, y - cardHeight - 18)
    : Math.min(containerHeight - cardHeight - margin, y + 20)
  return { left, top, width: cardWidth }
}

function isArchaeologyPreview(target: PreviewTarget): target is ArchaeologyPreviewTarget {
  return target.kind === 'archaeology'
}

function formatArchaeologyEras(site: ArchaeologySite): string {
  if (!site.eras.length) return ARCHAEOLOGY_ERA_LABELS.other
  return site.eras.map((era) => ARCHAEOLOGY_ERA_LABELS[era] ?? era).join(' · ')
}

export function MapPreviewCard({
  target,
  containerWidth,
  containerHeight,
  onOpen,
  onDismiss,
}: PreviewCardProps) {
  const [failedUrl, setFailedUrl] = useState('')
  const { x, y, trigger } = target
  const interactive = trigger !== 'hover'
  const pos = clampPosition(x, y, containerWidth, containerHeight)

  if (isArchaeologyPreview(target)) {
    const site = target.archaeology
    const erasLabel = formatArchaeologyEras(site)
    return (
      <div
        className={`map-preview-card ${interactive ? 'is-interactive' : ''}`}
        role={interactive ? 'region' : 'tooltip'}
        aria-label={`Preview of ${site.name}`}
        style={{ left: `${pos.left}px`, top: `${pos.top}px`, width: `${pos.width}px` }}
      >
        <div className="map-preview-media category-archaeology">
          <div className="map-preview-fallback" aria-hidden="true">
            <Icon name="archaeology" size={28} />
            <span>Archaeological site</span>
          </div>
          {interactive && (
            <button
              type="button"
              className="map-preview-close"
              aria-label="Dismiss preview"
              onClick={onDismiss}
            >
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
        <div className="map-preview-body">
          <h3>{site.name}</h3>
          <p className="map-preview-meta">
            <i className="swatch archaeology" />
            <span>Tier {site.tier}</span>
            <span>·</span>
            <span>{erasLabel}</span>
          </p>
          {site.country && <p className="map-preview-states">{site.country}</p>}
          {interactive && (
            <button
              type="button"
              className="map-preview-action"
              onClick={() => onOpen(site.id)}
            >
              Open site details
            </button>
          )}
        </div>
      </div>
    )
  }

  const { site, componentName } = target
  const symbolKind = classifySiteSymbol(site)
  const imageUrl = site.image?.value.thumbUrl ?? ''
  const showImage = Boolean(imageUrl) && failedUrl !== imageUrl

  return (
    <div
      className={`map-preview-card ${interactive ? 'is-interactive' : ''}`}
      role={interactive ? 'region' : 'tooltip'}
      aria-label={`Preview of ${site.name}`}
      style={{ left: `${pos.left}px`, top: `${pos.top}px`, width: `${pos.width}px` }}
    >
      <div className={`map-preview-media category-${site.category.toLowerCase()}`}>
        {showImage ? (
          <img
            src={imageUrl}
            alt={site.name}
            width={286}
            height={112}
            loading="eager"
            onError={() => setFailedUrl(imageUrl)}
          />
        ) : (
          <div className="map-preview-fallback" aria-hidden="true">
            <Icon name={symbolKind === 'natural' ? 'park' : 'heritage'} size={28} />
            <span>{SYMBOL_LABELS[symbolKind]}</span>
          </div>
        )}
        {site.danger && <span className="map-preview-danger">In danger</span>}
        {interactive && (
          <button
            type="button"
            className="map-preview-close"
            aria-label="Dismiss preview"
            onClick={onDismiss}
          >
            <Icon name="close" size={16} />
          </button>
        )}
      </div>
      <div className="map-preview-body">
        <h3>{site.name}</h3>
        {componentName && componentName !== site.name && (
          <p className="map-preview-component">{componentName}</p>
        )}
        <p className="map-preview-meta">
          <i className={`swatch ${site.category.toLowerCase()}`} />
          <span>{site.category}</span>
          <span>·</span>
          <span>{SYMBOL_LABELS[symbolKind]}</span>
          {site.year ? <><span>·</span><span>{site.year}</span></> : null}
        </p>
        {site.states.length > 0 && (
          <p className="map-preview-states">{site.states.slice(0, 3).join(', ')}{site.states.length > 3 ? ` +${site.states.length - 3}` : ''}</p>
        )}
        {showImage && site.image && (
          <p className="map-preview-credit">
            Photo: {site.image.value.author} ({site.image.value.license})
          </p>
        )}
        {interactive && (
          <button
            type="button"
            className="map-preview-action"
            onClick={() => onOpen(site.id)}
          >
            Open site details
          </button>
        )}
      </div>
    </div>
  )
}

export function ClusterTooltipPill({
  tooltip,
  containerWidth,
}: {
  tooltip: ClusterTooltip
  containerWidth: number
}) {
  const left = Math.max(12, Math.min(containerWidth - 220, tooltip.x))
  const top = Math.max(12, tooltip.y - 44)
  return (
    <div
      className="map-cluster-tooltip"
      role="tooltip"
      style={{ left: `${left}px`, top: `${top}px` }}
    >
      {formatClusterBreakdown(tooltip.breakdown)}
    </div>
  )
}
