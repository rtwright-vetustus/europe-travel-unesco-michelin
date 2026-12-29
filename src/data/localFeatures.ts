import { anchorComponent, distance, type Point } from './area.ts'
import type { FeatureCollection } from './loadParks'
import type { Site } from './types'

export type LocalFeatureKind =
  | 'entrance'
  | 'accessible-path'
  | 'parking'
  | 'viewpoint'
  | 'attraction'

export type CoordinatePrecision = 'confirmed' | 'city-only'

export type LocalFeature = {
  id: string
  siteId?: string | null
  kind: LocalFeatureKind
  name: string
  coordinatePrecision: CoordinatePrecision
  point: Point
  distanceKm?: number
  isPrimaryEntrance?: boolean
  wheelchair?: string | null
  access?: string | null
  fee?: string | null
  source: string
  license: string
  lastVerified?: string
  osmUrl?: string
  geometry?: {
    type: 'Point' | 'LineString'
    coordinates: unknown
  }
}

export type LocalFeaturesDataset = {
  schemaVersion: number
  generatedAt: string
  source: string
  attribution: string
  license: string
  licenseUrl?: string
  features: LocalFeature[]
}

/**
 * Stage 3 routing contract:
 * Routing prefers confirmed verified entrances when available,
 * falls back to real site component coordinates, and explicitly marks
 * unconfirmed/city-only suggestions as requiring user confirmation.
 */
export type PreferredRoutingTarget = {
  point: Point | null
  precision: 'verified-entrance' | 'site-component' | 'unconfirmed'
  label: string
  entranceId?: string
  wheelchair?: string | null
  source: string
}

export const LOCAL_FEATURE_LABEL: Record<LocalFeatureKind, string> = {
  entrance: 'Entrance',
  'accessible-path': 'Accessible path',
  parking: 'Parking',
  viewpoint: 'Viewpoint',
  attraction: 'Nearby landmark',
}

const EMPTY_LOCAL_DATASET: LocalFeaturesDataset = {
  schemaVersion: 1,
  generatedAt: '',
  source: 'OpenStreetMap',
  attribution: '© OpenStreetMap contributors (ODbL 1.0)',
  license: 'ODbL 1.0',
  features: [],
}

export async function loadLocalFeatures(signal?: AbortSignal): Promise<LocalFeaturesDataset> {
  try {
    const response = await fetch('/data/local-features.json', { signal })
    if (!response.ok) return EMPTY_LOCAL_DATASET
    const body = (await response.json()) as Partial<LocalFeaturesDataset>
    const valid = Array.isArray(body.features)
      ? body.features.filter(
          (item): item is LocalFeature =>
            Boolean(
              item &&
                item.id &&
                item.name &&
                item.kind &&
                item.point &&
                Number.isFinite(item.point.lat) &&
                Number.isFinite(item.point.lon),
            ),
        )
      : []
    return {
      schemaVersion: Number(body.schemaVersion ?? 1),
      generatedAt: String(body.generatedAt ?? ''),
      source: String(body.source ?? 'OpenStreetMap'),
      attribution: String(body.attribution ?? EMPTY_LOCAL_DATASET.attribution),
      license: String(body.license ?? 'ODbL 1.0'),
      licenseUrl: body.licenseUrl,
      features: valid,
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    return EMPTY_LOCAL_DATASET
  }
}

export function getConfirmedEntrances(
  siteId: string,
  features: readonly LocalFeature[],
): LocalFeature[] {
  return features
    .filter(
      (item) =>
        item.siteId === siteId &&
        item.kind === 'entrance' &&
        item.coordinatePrecision === 'confirmed' &&
        Number.isFinite(item.point.lat) &&
        Number.isFinite(item.point.lon),
    )
    .sort((a, b) => {
      if (Boolean(a.isPrimaryEntrance) !== Boolean(b.isPrimaryEntrance)) {
        return a.isPrimaryEntrance ? -1 : 1
      }
      return (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity)
    })
}

export function getPreferredRoutingPoint(
  site: Pick<Site, 'id' | 'name' | 'components' | 'representative'>,
  features: readonly LocalFeature[],
): PreferredRoutingTarget {
  const entrances = getConfirmedEntrances(site.id, features)
  if (entrances.length) {
    const primary = entrances[0]
    return {
      point: primary.point,
      precision: 'verified-entrance',
      label: primary.name,
      entranceId: primary.id,
      wheelchair: primary.wheelchair ?? null,
      source: primary.source,
    }
  }

  const component = anchorComponent(site.components) ?? site.representative
  if (component) {
    return {
      point: { lat: component.lat, lon: component.lon },
      precision: 'site-component',
      label: site.name,
      source: 'UNESCO locator coordinate',
    }
  }

  return {
    point: null,
    precision: 'unconfirmed',
    label: site.name,
    source: 'Unavailable',
  }
}

export function localFeaturesForSite(
  siteId: string,
  features: readonly LocalFeature[],
): LocalFeature[] {
  return features.filter((item) => item.siteId === siteId)
}

export function localFeaturesNearPoint(
  center: Point,
  features: readonly LocalFeature[],
  maxKm = 2.5,
): LocalFeature[] {
  return features
    .map((item) => ({ ...item, distanceKm: distance(center, item.point) }))
    .filter((item) => item.distanceKm <= maxKm)
    .sort((a, b) => a.distanceKm - b.distanceKm)
}

export function localFeaturesToGeoJSON(features: readonly LocalFeature[]): FeatureCollection {
  if (!features.length) return { type: 'FeatureCollection', features: [] }
  return {
    type: 'FeatureCollection',
    features: features
      .filter((item) => item.coordinatePrecision === 'confirmed')
      .map((item) => ({
        type: 'Feature',
        properties: {
          id: item.id,
          siteId: item.siteId ?? '',
          kind: item.kind,
          name: item.name,
          isPrimaryEntrance: item.isPrimaryEntrance ? 1 : 0,
          wheelchair: item.wheelchair ?? '',
          source: item.source,
        },
        geometry:
          item.geometry ?? {
            type: 'Point',
            coordinates: [item.point.lon, item.point.lat],
          },
      })),
  }
}
