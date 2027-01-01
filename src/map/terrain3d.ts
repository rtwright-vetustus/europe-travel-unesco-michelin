import type { Map as MapLibreMap } from 'maplibre-gl'
import { MAPTERHORN_ATTRIBUTION, MAPTERHORN_TILE_URL } from './styles.ts'

export const MAPTERHORN_TERRAIN_SOURCE_ID = 'mapterhorn-terrain'

export type Capability3D = {
  supported: boolean
  webgl: boolean
  reducedMotion: boolean
  constrainedDevice: boolean
  reason: string | null
}

export type Capability3DEnvironment = {
  prefersReducedMotion?: boolean
  hasWebGL?: boolean
  deviceMemoryGb?: number | null
  hardwareConcurrency?: number | null
  saveData?: boolean
  effectiveConnectionType?: string | null
}

export type Requested3DState = {
  terrain: boolean
  buildings: boolean
}

export type Effective3DState = {
  terrain: boolean
  buildings: boolean
  fallbackActive: boolean
  reason: string | null
}

export function probeBrowserWebGL(): boolean {
  if (typeof document === 'undefined') return false
  try {
    const canvas = document.createElement('canvas')
    return Boolean(
      canvas.getContext('webgl2') ||
        canvas.getContext('webgl') ||
        canvas.getContext('experimental-webgl'),
    )
  } catch {
    return false
  }
}

/** Prepared visitor copy when MapLibre cannot start because WebGL is missing. */
export const WEBGL_MAP_FALLBACK_MESSAGE =
  '2D fallback active: the map needs WebGL, which is unavailable on this browser.'

export function readBrowser3DEnvironment(): Capability3DEnvironment {
  if (typeof window === 'undefined') {
    return { prefersReducedMotion: false, hasWebGL: false }
  }
  const nav = navigator as Navigator & {
    deviceMemory?: number
    connection?: { saveData?: boolean; effectiveType?: string }
  }
  return {
    prefersReducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    hasWebGL: probeBrowserWebGL(),
    deviceMemoryGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    saveData: Boolean(nav.connection?.saveData),
    effectiveConnectionType: nav.connection?.effectiveType ?? null,
  }
}

/**
 * Determines whether optional 3D terrain and 3D buildings should be enabled,
 * falling back reliably to 2D on slower phones, reduced motion, data-saver
 * connections, or missing WebGL support.
 */
export function detect3DCapability(env: Capability3DEnvironment = readBrowser3DEnvironment()): Capability3D {
  const reducedMotion = Boolean(env.prefersReducedMotion)
  const webgl = env.hasWebGL !== false
  const lowMemory = env.deviceMemoryGb != null && env.deviceMemoryGb <= 2
  const lowCpu = env.hardwareConcurrency != null && env.hardwareConcurrency <= 2
  const slowNetwork =
    Boolean(env.saveData) ||
    env.effectiveConnectionType === 'slow-2g' ||
    env.effectiveConnectionType === '2g'
  const constrainedDevice = lowMemory || lowCpu || slowNetwork

  if (!webgl) {
    return {
      supported: false,
      webgl: false,
      reducedMotion,
      constrainedDevice,
      reason: WEBGL_MAP_FALLBACK_MESSAGE,
    }
  }
  if (reducedMotion) {
    return {
      supported: false,
      webgl: true,
      reducedMotion: true,
      constrainedDevice,
      reason: '2D fallback active: reduced motion is enabled.',
    }
  }
  if (constrainedDevice) {
    return {
      supported: false,
      webgl: true,
      reducedMotion: false,
      constrainedDevice: true,
      reason: '2D fallback active on lower-power devices or data-saver connections.',
    }
  }
  return {
    supported: true,
    webgl: true,
    reducedMotion: false,
    constrainedDevice: false,
    reason: null,
  }
}

export function resolveEffective3DState(
  requested: Requested3DState,
  capability: Capability3D,
  runtimeFailed = false,
): Effective3DState {
  if (runtimeFailed) {
    return {
      terrain: false,
      buildings: false,
      // Keep the reason visible after the requested 3D flags are turned off.
      fallbackActive: true,
      reason: '2D fallback active: elevation or 3D rendering encountered a runtime error.',
    }
  }
  if (!capability.supported) {
    return {
      terrain: false,
      buildings: false,
      fallbackActive: true,
      reason: capability.reason,
    }
  }
  return {
    terrain: Boolean(requested.terrain),
    buildings: Boolean(requested.buildings),
    fallbackActive: false,
    reason: null,
  }
}

export function apply3DViewState(
  map: MapLibreMap,
  state: Effective3DState,
  options: { reducedMotion?: boolean; onError?: (reason: string) => void } = {},
): void {
  // isStyleLoaded() is false while tiles load, but the style itself is ready.
  if (!map.isStyleLoaded() && !map.getStyle()) return
  const any3D = state.terrain || state.buildings

  try {
    if (state.terrain) {
      if (!map.getSource(MAPTERHORN_TERRAIN_SOURCE_ID)) {
        map.addSource(MAPTERHORN_TERRAIN_SOURCE_ID, {
          type: 'raster-dem',
          tiles: [MAPTERHORN_TILE_URL],
          encoding: 'terrarium',
          tileSize: 512,
          maxzoom: 15,
          attribution: MAPTERHORN_ATTRIBUTION,
        })
      }
      map.setTerrain({ source: MAPTERHORN_TERRAIN_SOURCE_ID, exaggeration: 1.25 })
    } else if (map.getTerrain()) {
      map.setTerrain(null)
    }

    if (map.getLayer('building-3d')) {
      map.setLayoutProperty('building-3d', 'visibility', state.buildings ? 'visible' : 'none')
    }

    map.setMaxPitch(any3D ? 60 : 0)
    const targetPitch = any3D ? Math.max(map.getPitch(), 42) : 0
    if (Math.abs(map.getPitch() - targetPitch) > 0.5) {
      map.easeTo({
        pitch: targetPitch,
        bearing: any3D ? map.getBearing() : 0,
        duration: options.reducedMotion ? 0 : 280,
      })
    }
  } catch (error) {
    try {
      if (map.getTerrain()) map.setTerrain(null)
      if (map.getLayer('building-3d')) {
        map.setLayoutProperty('building-3d', 'visibility', 'none')
      }
      map.setMaxPitch(0)
      map.jumpTo({ pitch: 0, bearing: 0 })
    } catch {
      // Ignore secondary cleanup error during teardown
    }
    options.onError?.(
      error instanceof Error ? error.message : '3D rendering failed; fell back to 2D.',
    )
  }
}
