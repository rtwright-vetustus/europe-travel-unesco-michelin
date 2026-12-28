import type { Map as MapLibreMap } from 'maplibre-gl'
import {
  CATEGORY_COLOR,
  DANGER_COLOR,
  PARK_COLOR,
  SELECTED_ACCENT_COLOR,
  SELECTED_RING_COLOR,
  SYMBOL_KINDS,
  symbolIconId,
  type SiteCategory,
  type SymbolKind,
} from './symbols.ts'

const PIXEL_RATIO = 2
const LOGICAL_SIZE = 32
const CANVAS_SIZE = LOGICAL_SIZE * PIXEL_RATIO

const CATEGORIES: readonly SiteCategory[] = ['Cultural', 'Natural', 'Mixed'] as const

function drawGlyph(ctx: CanvasRenderingContext2D, kind: SymbolKind, cx: number, cy: number, scale: number) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(scale, scale)
  ctx.strokeStyle = '#fffefa'
  ctx.fillStyle = '#fffefa'
  ctx.lineWidth = 1.75
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (kind === 'architectural') {
    // Classical pediment + columns + stylobate
    ctx.beginPath()
    ctx.moveTo(-6.5, -2)
    ctx.lineTo(0, -6.5)
    ctx.lineTo(6.5, -2)
    ctx.closePath()
    ctx.fill()

    ctx.beginPath()
    ctx.moveTo(-4.4, -0.4)
    ctx.lineTo(-4.4, 4.4)
    ctx.moveTo(0, -0.4)
    ctx.lineTo(0, 4.4)
    ctx.moveTo(4.4, -0.4)
    ctx.lineTo(4.4, 4.4)
    ctx.moveTo(-6.4, 5.4)
    ctx.lineTo(6.4, 5.4)
    ctx.stroke()
  } else if (kind === 'archaeological') {
    // Ancient ruin: stepped megalithic arch / broken column stones
    ctx.beginPath()
    ctx.moveTo(-6.2, 5.4)
    ctx.lineTo(6.2, 5.4)
    ctx.stroke()

    // Left standing pillar + partial lintel
    ctx.fillRect(-5.2, -3.5, 2.5, 8.2)
    ctx.fillRect(2.7, -1.2, 2.5, 5.9)
    ctx.fillRect(-5.8, -5.6, 8.2, 2.2)

    // Fallen/weathered stone accent on right
    ctx.beginPath()
    ctx.arc(4.2, -3.6, 1.35, 0, Math.PI * 2)
    ctx.fill()
  } else if (kind === 'natural') {
    // Layered mountain peaks with snowline / valley cut
    ctx.beginPath()
    ctx.moveTo(-7, 5)
    ctx.lineTo(-1.8, -5.4)
    ctx.lineTo(1.6, 0.8)
    ctx.lineTo(3.8, -2.5)
    ctx.lineTo(7, 5)
    ctx.closePath()
    ctx.fill()

    // Crisp ridgeline accent
    ctx.strokeStyle = 'rgba(17, 46, 67, 0.28)'
    ctx.lineWidth = 1.1
    ctx.beginPath()
    ctx.moveTo(-1.8, -5.4)
    ctx.lineTo(-0.2, 1.6)
    ctx.stroke()
  } else {
    // Neutral heritage medallion: refined four-point compass diamond
    ctx.beginPath()
    ctx.moveTo(0, -6.2)
    ctx.lineTo(2.1, -2.1)
    ctx.lineTo(6.2, 0)
    ctx.lineTo(2.1, 2.1)
    ctx.lineTo(0, 6.2)
    ctx.lineTo(-2.1, 2.1)
    ctx.lineTo(-6.2, 0)
    ctx.lineTo(-2.1, -2.1)
    ctx.closePath()
    ctx.fill()
  }

  ctx.restore()
}

function renderSiteIcon(
  kind: SymbolKind,
  category: SiteCategory,
  danger: boolean,
  selected: boolean,
): ImageData {
  const canvas = document.createElement('canvas')
  canvas.width = CANVAS_SIZE
  canvas.height = CANVAS_SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) return new ImageData(CANVAS_SIZE, CANVAS_SIZE)

  ctx.scale(PIXEL_RATIO, PIXEL_RATIO)
  const cx = LOGICAL_SIZE / 2
  const cy = LOGICAL_SIZE / 2
  const radius = selected ? 12.2 : 10.2

  // Soft cartographic drop shadow
  ctx.save()
  ctx.shadowColor = 'rgba(17, 46, 67, 0.28)'
  ctx.shadowBlur = selected ? 4 : 2.5
  ctx.shadowOffsetY = 1.2

  // Selected outer emphasis ring
  if (selected) {
    ctx.beginPath()
    ctx.arc(cx, cy, radius + 2.6, 0, Math.PI * 2)
    ctx.fillStyle = SELECTED_ACCENT_COLOR
    ctx.fill()
  }

  // Badge body
  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.fillStyle = CATEGORY_COLOR[category]
  ctx.fill()
  ctx.restore()

  // Border ring (danger crimson, selected navy, or clean parchment halo)
  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  if (danger) {
    ctx.lineWidth = selected ? 2.6 : 2.3
    ctx.strokeStyle = DANGER_COLOR
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(cx, cy, radius - 1.7, 0, Math.PI * 2)
    ctx.lineWidth = 1.1
    ctx.strokeStyle = '#fffefa'
    ctx.stroke()
  } else if (selected) {
    ctx.lineWidth = 2.2
    ctx.strokeStyle = SELECTED_RING_COLOR
    ctx.stroke()
  } else {
    ctx.lineWidth = 1.8
    ctx.strokeStyle = '#fffefa'
    ctx.stroke()
  }

  drawGlyph(ctx, kind, cx, cy, selected ? 0.94 : 0.8)
  return ctx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE)
}

function renderParkIcon(selected: boolean): ImageData {
  const canvas = document.createElement('canvas')
  canvas.width = CANVAS_SIZE
  canvas.height = CANVAS_SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) return new ImageData(CANVAS_SIZE, CANVAS_SIZE)

  ctx.scale(PIXEL_RATIO, PIXEL_RATIO)
  const cx = LOGICAL_SIZE / 2
  const cy = LOGICAL_SIZE / 2
  const radius = selected ? 11.4 : 9.4

  ctx.save()
  ctx.shadowColor = 'rgba(17, 46, 67, 0.25)'
  ctx.shadowBlur = 2.5
  ctx.shadowOffsetY = 1
  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.fillStyle = PARK_COLOR
  ctx.fill()
  ctx.restore()

  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.lineWidth = selected ? 2.4 : 1.7
  ctx.strokeStyle = selected ? SELECTED_ACCENT_COLOR : '#fffefa'
  ctx.stroke()

  // Conifer tree glyph
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(selected ? 0.9 : 0.76, selected ? 0.9 : 0.76)
  ctx.fillStyle = '#fffefa'
  ctx.beginPath()
  ctx.moveTo(0, -6.4)
  ctx.lineTo(4.6, -0.4)
  ctx.lineTo(2.1, -0.4)
  ctx.lineTo(5.6, 4.2)
  ctx.lineTo(-5.6, 4.2)
  ctx.lineTo(-2.1, -0.4)
  ctx.lineTo(-4.6, -0.4)
  ctx.closePath()
  ctx.fill()
  ctx.fillRect(-1.1, 4.1, 2.2, 2.4)
  ctx.restore()

  return ctx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE)
}

export const PARK_ICON_BASE = 'atlas-park-base'
export const PARK_ICON_SELECTED = 'atlas-park-selected'

/**
 * Registers all crisp high-DPI symbol badges on a MapLibre map instance.
 * Safe to invoke on initial load and after every Stage 2 base style switch.
 */
export function registerMapSymbols(map: MapLibreMap): void {
  for (const kind of SYMBOL_KINDS) {
    for (const category of CATEGORIES) {
      for (const danger of [false, true]) {
        for (const selected of [false, true]) {
          const id = symbolIconId(kind, category, danger, selected)
          if (!map.hasImage(id)) {
            map.addImage(id, renderSiteIcon(kind, category, danger, selected), {
              pixelRatio: PIXEL_RATIO,
            })
          }
        }
      }
    }
  }

  if (!map.hasImage(PARK_ICON_BASE)) {
    map.addImage(PARK_ICON_BASE, renderParkIcon(false), { pixelRatio: PIXEL_RATIO })
  }
  if (!map.hasImage(PARK_ICON_SELECTED)) {
    map.addImage(PARK_ICON_SELECTED, renderParkIcon(true), { pixelRatio: PIXEL_RATIO })
  }
}
