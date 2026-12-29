import type { Site, SiteCore, SiteEnrichment } from './types'

async function readJson<T>(path: string): Promise<T> {
  const response = await fetch(path)
  if (!response.ok) {
    throw new Error(`Could not load ${path}. Run npm run ingest, then reload.`)
  }
  return response.json() as Promise<T>
}

export async function loadSites(): Promise<Site[]> {
  const [core, enrichment] = await Promise.all([
    readJson<SiteCore[]>('/data/sites.core.json'),
    readJson<SiteEnrichment[]>('/data/sites.enrichment.json'),
  ])
  const extra = new Map(enrichment.map((item) => [item.id, item]))
  return core.map((site) => {
    const more = extra.get(site.id)
    return {
      ...site,
      image: more?.image ?? null,
      extract: more?.extract ?? null,
      wikidataId: more?.wikidataId ?? null,
      pleiadesId: more?.pleiadesId ?? null,
      pleiades: more?.pleiades ?? null,
      eras: more?.eras ?? [],
      periods: more?.periods ?? [],
      cultures: more?.cultures ?? [],
      classes: more?.classes ?? [],
      tier: more?.tier ?? null,
      sizeScore: more?.sizeScore ?? null,
      materialityScore: more?.materialityScore ?? null,
      tierReasons: more?.tierReasons ?? [],
    }
  })
}
