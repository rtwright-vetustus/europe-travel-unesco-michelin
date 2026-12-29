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
}

export type NearbyMichelin = {
  siteId: string
  place: { city: string; country: string; countryCode: string } | null
  restaurants: MichelinRestaurant[]
  hotels: MichelinHotel[]
  retrievedAt: string
  source: string
  license?: string
  note?: string
}

export async function loadNearbyMichelin(siteId: string, signal?: AbortSignal): Promise<NearbyMichelin> {
  const response = await fetch(`/api/michelin/nearby?id=${encodeURIComponent(siteId)}`, {
    signal,
    credentials: 'same-origin',
  })
  const body = await response.json().catch(() => ({})) as Partial<NearbyMichelin> & { error?: string }
  if (response.status === 401 || response.status === 403 || response.status === 503) {
    throw new Error(body.error || 'MICHELIN Guide lookups require private access and are unavailable on the public atlas.')
  }
  if (!response.ok) {
    throw new Error(body.error || 'Could not load MICHELIN Guide listings.')
  }
  return body as NearbyMichelin
}
