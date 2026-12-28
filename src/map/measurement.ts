import { distance, type Point } from '../data/area.ts'
import type { FeatureCollection } from '../data/loadParks'

export type MeasurementPoint = Point

export type MeasurementSegment = {
  index: number
  from: MeasurementPoint
  to: MeasurementPoint
  km: number
  midpoint: MeasurementPoint
  label: string
}

export type MeasurementSummary = {
  points: MeasurementPoint[]
  segments: MeasurementSegment[]
  totalKm: number
  totalLabel: string
}

export function formatDistance(km: number): string {
  if (!Number.isFinite(km) || km <= 0) return '0 m'
  if (km < 1) return `${Math.round(km * 1000)} m`
  if (km < 10) return `${Number(km.toFixed(2))} km`
  if (km < 100) return `${Number(km.toFixed(1))} km`
  return `${Math.round(km)} km`
}

export function summarizeMeasurement(points: MeasurementPoint[]): MeasurementSummary {
  const segments: MeasurementSegment[] = []
  let totalKm = 0

  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1]
    const to = points[i]
    const km = distance(from, to)
    totalKm += km
    segments.push({
      index: i - 1,
      from,
      to,
      km,
      midpoint: {
        lat: (from.lat + to.lat) / 2,
        lon: (from.lon + to.lon) / 2,
      },
      label: formatDistance(km),
    })
  }

  return {
    points,
    segments,
    totalKm,
    totalLabel: formatDistance(totalKm),
  }
}

export function measurementToGeoJSON(summary: MeasurementSummary): FeatureCollection {
  const features: FeatureCollection['features'] = []

  if (summary.points.length >= 2) {
    features.push({
      type: 'Feature',
      properties: { kind: 'line', totalLabel: summary.totalLabel },
      geometry: {
        type: 'LineString',
        coordinates: summary.points.map((point) => [point.lon, point.lat]),
      },
    })
  }

  let runningKm = 0
  summary.points.forEach((point, index) => {
    if (index > 0) runningKm += summary.segments[index - 1].km
    features.push({
      type: 'Feature',
      properties: {
        kind: 'vertex',
        index: index + 1,
        isEnd: index === summary.points.length - 1 ? 1 : 0,
        cumulativeLabel: index === 0 ? 'Start' : formatDistance(runningKm),
      },
      geometry: {
        type: 'Point',
        coordinates: [point.lon, point.lat],
      },
    })
  })

  for (const segment of summary.segments) {
    features.push({
      type: 'Feature',
      properties: {
        kind: 'segment-label',
        label: segment.label,
        index: segment.index,
      },
      geometry: {
        type: 'Point',
        coordinates: [segment.midpoint.lon, segment.midpoint.lat],
      },
    })
  }

  return { type: 'FeatureCollection', features }
}
