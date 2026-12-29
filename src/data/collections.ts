export type HeritageCollection = {
  id: string
  title: string
  siteIds: string[]
}

export type CollectionsFile = {
  schemaVersion: number
  collections: HeritageCollection[]
}

export async function loadCollections(signal?: AbortSignal): Promise<HeritageCollection[]> {
  const response = await fetch('/data/collections.json', { signal })
  if (!response.ok) return []
  const body = (await response.json()) as CollectionsFile
  return Array.isArray(body.collections) ? body.collections : []
}

export function resolveCollectionSites<T extends { id: string }>(
  collection: HeritageCollection,
  sites: readonly T[],
): T[] {
  const byId = new Map(sites.map((site) => [site.id, site]))
  return collection.siteIds.map((id) => byId.get(id)).filter((site): site is T => Boolean(site))
}
