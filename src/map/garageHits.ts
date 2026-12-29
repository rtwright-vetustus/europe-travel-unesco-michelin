type GarageHitFeature = {
  properties?: { id?: unknown } | null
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
