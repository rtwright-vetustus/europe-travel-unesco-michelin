export type MichelinRestaurant = {
  id: string
  name: string
  distinction: string
  cuisine: string
  price: string
  city: string
  country: string
  url: string
  lat: number | null
  lon: number | null
  distanceKm: number | null
}

export type MichelinHotel = {
  id: string
  name: string
  city: string
  country: string
  distinction: string
  url: string
  lat?: number | null
  lon?: number | null
  distanceKm?: number | null
}

export type MichelinTourism = {
  id: string
  name: string
  category: string
  excerpt: string
  city: string
  country: string
  url: string
  distanceKm?: number | null
}

export type NearbyMichelin = {
  siteId: string
  place: { city: string; country: string; countryCode: string } | null
  restaurants: MichelinRestaurant[]
  hotels: MichelinHotel[]
  tourism?: MichelinTourism[]
  lookupVersion?: number
  totals?: { restaurants: number; hotels: number }
  radiusKm?: number
  retrievedAt: string
  source: string
  license?: string
  note?: string
}

export async function loadNearbyMichelin(
  siteId: string,
  signal?: AbortSignal,
  componentIndex?: number | null,
): Promise<NearbyMichelin> {
  const params = new URLSearchParams({ id: siteId })
  if (componentIndex != null) params.set('c', String(componentIndex))
  const response = await fetch(`/api/michelin/nearby?${params}`, {
    signal,
    credentials: 'same-origin',
  })
  const body = await response.json().catch(() => ({})) as Partial<NearbyMichelin> & { error?: string }
  if (response.status === 503) {
    throw new Error(body.error || 'MICHELIN Guide lookups are unavailable on this deployment.')
  }
  if (!response.ok) {
    throw new Error(body.error || 'Could not load MICHELIN Guide listings.')
  }
  return body as NearbyMichelin
}
