type GarageHitFeature = {
  properties?: { id?: unknown } | null
}

export type GarageChooser = {
  ids: string[]
  x: number
  y: number
}

export type GarageChooserCamera = {
  zoom: number
  lng: number
  lat: number
}

/** A chooser anchored to a click point is stale after pan or zoom. Resize-only camera events keep it. */
export function garageChooserAfterCameraChange(
  chooser: GarageChooser | null,
  previous: GarageChooserCamera,
  next: GarageChooserCamera,
): GarageChooser | null {
  if (!chooser) return null
  if (previous.zoom !== next.zoom || previous.lng !== next.lng || previous.lat !== next.lat) return null
  return chooser
}

/** Unique garage ids from rendered map features, in hit order. */
export function uniqueGarageHitIds(features: readonly GarageHitFeature[]): string[] {
  const ids: string[] = []
  const seen = new Set<string>()
  for (const feature of features) {
    const id = feature.properties?.id
    if (id == null || id === '') continue
    const value = String(id)
    if (seen.has(value)) continue
    seen.add(value)
    ids.push(value)
  }
  return ids
}
