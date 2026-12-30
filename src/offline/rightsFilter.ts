import type { FeatureCollection, Park } from '../data/loadParks.ts'
import type { SavedRoute } from '../data/routing.ts'
import type { Site } from '../data/types.ts'
import { resolveSatelliteConfig } from '../map/styles.ts'

export type PackAttributionRecord = {
  id: string
  source: string
  license: string
  licenseUrl: string
  attribution: string
  notice?: string
}

export type CommonsImageAttribution = {
  siteId: string
  siteName: string
  author: string
  license: string
  licenseUrl: string | null
  fileUrl: string
}

export type PackAttributions = {
  required: PackAttributionRecord[]
  wikimediaImages: CommonsImageAttribution[]
  routeProviders: PackAttributionRecord[]
}

const DISALLOWED_COMMONS_PATTERNS = [
  /non-?commercial/i,
  /\bnc\b/i,
  /\bby-nc\b/i,
  /no-?deriv/i,
  /\bnd\b/i,
  /\bby-nd\b/i,
  /all rights reserved/i,
  /copyrighted/i,
  /fair use/i,
  /see commons file page/i,
]

const ALLOWED_COMMONS_PATTERNS = [
  /public domain/i,
  /\bpd\b/i,
  /\bcc0\b/i,
  /\bcc[\s-]*by(?:-sa)?(?:\s*\d(?:\.\d)?)?(?:\s+[a-z]{2,3})?\b/i,
  /\bfal\b/i,
  /free art/i,
  /\bgfdl\b/i,
  /\battribution\b/i,
]

const RESTRICTED_URL_PATTERNS = [
  /(^|\/)api(\/|$)/i,
  /protectedplanet\.net/i,
  /\b(wdpa|wdpca)\b/i,
  /guide\.michelin\.com/i,
  /api\.anakin\.io/i,
  /michelin/i,
  /whc\.unesco\.org\/uploads\/sites\//i,
  /arcgisonline\.com/i,
  /arcgis\.com/i,
  /api\.maptiler\.com/i,
  /maptiler\.com/i,
  /virtualearth\.net/i,
  /data\/(private|raw)/i,
  /roads(\.[^/]+)?\.(json|geojson)$/i,
  /roads-report\.json$/i,
  /\/roads\//i,
  /gravel(\.[^/]+)?\.(json|geojson)$/i,
  /gravel-report\.json$/i,
  /\/gravel\//i,
  /(^|\/)img\.js$/i,
  /\.gpx$/i,
  /\.zip$/i,
]

/**
 * Verifies a Wikimedia Commons image licence is open and cleared for public/offline reuse.
 * Mirrors `isPermittedCommonsLicense` in `scripts/sources/commons.mjs`.
 */
export function isClearedCommonsLicense(license: string | null | undefined, licenseUrl?: string | null): boolean {
  const combined = `${license || ''} ${licenseUrl || ''}`.trim()
  if (!combined) return false
  if (DISALLOWED_COMMONS_PATTERNS.some((pattern) => pattern.test(combined))) return false
  return ALLOWED_COMMONS_PATTERNS.some((pattern) => pattern.test(combined))
}

/**
 * Strictly checks whether a URL is cleared for inclusion in an offline region pack.
 * Rejects `/api/*` private routes, Protected Planet, MICHELIN, UNESCO WHC site photos,
 * proprietary online-only satellite tiles (Esri / MapTiler / custom VITE_SATELLITE_TILE_URL),
 * and private/raw directories.
 */
export function isClearedPublicAssetUrl(
  rawUrl: string | null | undefined,
  env?: Record<string, string | undefined>,
): boolean {
  const value = String(rawUrl || '').trim()
  if (!value) return false

  if (RESTRICTED_URL_PATTERNS.some((pattern) => pattern.test(value))) {
    return false
  }

  const sat = resolveSatelliteConfig(env)
  if (sat.onlineOnly && sat.tileUrl) {
    try {
      const satHost = new URL(
        sat.tileUrl.replace('{z}', '0').replace('{x}', '0').replace('{y}', '0'),
      ).hostname
      const parsed = new URL(value, 'https://guide.example')
      if (satHost && parsed.hostname === satHost) {
        return false
      }
    } catch {
      // If custom satellite URL is unparseable, check direct prefix match
      const prefix = sat.tileUrl.split('{z}')[0]
      if (prefix && value.startsWith(prefix)) return false
    }
  }

  return true
}

/**
 * Sanitizes a Site record before storing it in a public offline pack:
 * - Strips any legacy `unescoImageUrl` (UNESCO WHC mixed-rights photos are excluded).
 * - Drops any Wikimedia Commons image that lacks a cleared open licence or uses a blocked URL.
 * - Preserves UNESCO Open Data Hub `whc001` CC BY-SA 4.0 facts and Wikipedia CC BY-SA 4.0 extract.
 */
export function sanitizeSiteForOfflinePack(site: Site & { unescoImageUrl?: unknown }): Site {
  const clone: Record<string, unknown> = { ...site }
  delete clone.unescoImageUrl

  let cleanImage = site.image
  if (cleanImage?.value) {
    const permitted =
      isClearedCommonsLicense(cleanImage.value.license, cleanImage.value.licenseUrl) &&
      isClearedPublicAssetUrl(cleanImage.value.thumbUrl) &&
      isClearedPublicAssetUrl(cleanImage.value.fileUrl)
    if (!permitted) {
      cleanImage = null
    }
  }

  return {
    ...(clone as Site),
    image: cleanImage,
  }
}

/**
 * Checks whether a National Park record is rights-cleared open OSM data (ODbL 1.0)
 * rather than restricted Protected Planet / WDPCA data.
 */
export function isClearedOpenPark(park: Park): boolean {
  const sourceText = `${park.geometrySource || ''} ${park.license || ''}`.toLowerCase()
  if (/protected\s*planet|wdpa|wdpca|unep-wcmc/i.test(sourceText)) {
    return false
  }
  const hasOpenOsmId = Boolean(park.osmId || park.id.startsWith('osm-'))
  const hasOpenLicense = Boolean(park.license && /odbl|cc\s*by|ogl|public\s*domain/i.test(park.license))
  return hasOpenOsmId && hasOpenLicense
}

/**
 * Filters parks and their GeoJSON polygons for inclusion in an offline pack.
 * Protected Planet (WDPCA) records are strictly excluded.
 */
export function filterClearedParksForOfflinePack(
  parks: readonly Park[],
  polygons: FeatureCollection,
): { parks: Park[]; polygons: FeatureCollection; excludedCount: number } {
  const clearedParks: Park[] = []
  let excludedCount = 0

  for (const park of parks) {
    if (isClearedOpenPark(park)) {
      clearedParks.push({
        ...park,
        // Never carry Protected Planet API references in offline open-park packs
        protectedPlanetUrl: park.osmUrl || park.protectedPlanetUrl,
      })
    } else {
      excludedCount += 1
    }
  }

  const allowedIds = new Set(clearedParks.map((park) => park.id))
  const clearedPolygons: FeatureCollection = {
    type: 'FeatureCollection',
    features: polygons.features.filter((feature) =>
      allowedIds.has(String(feature.properties?.id ?? '')),
    ),
  }

  return {
    parks: clearedParks,
    polygons: clearedPolygons,
    excludedCount,
  }
}

/**
 * Filters user saved routes for inclusion in a user-scoped offline snapshot.
 * Only routes with explicit `attribution.savePermitted === true` (e.g. OpenRouteService
 * CC BY 4.0 or self-hosted Valhalla ODbL 1.0) are permitted offline.
 */
export function filterClearedSavedRoutes(routes: readonly SavedRoute[]): SavedRoute[] {
  return routes.filter(
    (route) =>
      Boolean(route?.attribution?.savePermitted) &&
      Boolean(route.attribution.license) &&
      Boolean(route.attribution.text),
  )
}

/**
 * Builds the complete attribution manifest required by the data-licences audit
 * for every downloaded regional pack.
 */
export function buildRequiredAttributions(input: {
  sites: readonly Site[]
  hasPmtilesArchive: boolean
  hasOpenParks: boolean
  hasBoundariesOrFeatures: boolean
  savedRoutes?: readonly SavedRoute[]
}): PackAttributions {
  const required: PackAttributionRecord[] = [
    {
      id: 'unesco-whc001',
      source: 'UNESCO Open Data Hub (whc001)',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
      attribution:
        'World Heritage List facts and coordinates from UNESCO Open Data Hub (whc001), licensed under CC BY-SA 4.0.',
      notice: 'Derived World Heritage site datasets in this offline pack are shared under CC BY-SA 4.0.',
    },
    {
      id: 'openstreetmap',
      source: 'OpenStreetMap',
      license: 'ODbL 1.0',
      licenseUrl: 'https://www.openstreetmap.org/copyright',
      attribution: 'Map data, boundaries, entrances, and open national parks © OpenStreetMap contributors (ODbL 1.0).',
    },
    {
      id: 'protomaps',
      source: 'Protomaps Basemaps v4',
      license: 'ODbL 1.0 Produced Work',
      licenseUrl: 'https://docs.protomaps.com/basemaps/downloads',
      attribution: input.hasPmtilesArchive
        ? 'Regional vector basemap extract powered by Protomaps Basemaps v4 (ODbL 1.0 Produced Work).'
        : 'Offline vector style conforms to Protomaps Basemaps v4 schema (ODbL 1.0 Produced Work).',
    },
  ]

  if (input.hasOpenParks || input.hasBoundariesOrFeatures) {
    required.push({
      id: 'wikipedia',
      source: 'Wikipedia',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
      attribution: 'Site extracts from Wikipedia contributors (CC BY-SA 4.0).',
    })
  }

  const wikimediaImages: CommonsImageAttribution[] = []
  for (const site of input.sites) {
    const img = site.image?.value
    if (!img) continue
    if (!isClearedCommonsLicense(img.license, img.licenseUrl)) continue
    wikimediaImages.push({
      siteId: site.id,
      siteName: site.name,
      author: img.author || 'Wikimedia Commons contributor',
      license: img.license,
      licenseUrl: img.licenseUrl ?? null,
      fileUrl: img.fileUrl,
    })
  }

  const routeProvidersMap = new Map<string, PackAttributionRecord>()
  for (const route of filterClearedSavedRoutes(input.savedRoutes ?? [])) {
    const providerName = route.attribution.provider || 'routing'
    const key = `${providerName}:${route.attribution.license}`
    if (!routeProvidersMap.has(key)) {
      routeProvidersMap.set(key, {
        id: `route-${providerName}`,
        source: providerName === 'openrouteservice' ? 'OpenRouteService' : providerName,
        license: route.attribution.license,
        licenseUrl: route.attribution.licenseUrl,
        attribution: route.attribution.text,
      })
    }
  }

  return {
    required,
    wikimediaImages,
    routeProviders: [...routeProvidersMap.values()],
  }
}
