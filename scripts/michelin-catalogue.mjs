export const CATALOGUE_KEY = 'michelin/catalogue.json'
export const CATALOGUE_VERSION = 1
export const GUIDE_BASE = 'https://guide.michelin.com/en/'
export const HOTEL_BASE = 'https://www.tablethotels.com/en/'
const LICENSE = 'MICHELIN Guide material is for personal, non-commercial use. Link to the official Guide page.'

const RANKS = [
  [/3 star|three star|three michelin key/i, 0],
  [/2 star|two star|two michelin key/i, 1],
  [/1 star|one star|one michelin key/i, 2],
  [/bib/i, 3],
]
export function distinctionRank(label) {
  return RANKS.find(([pattern]) => pattern.test(label || ''))?.[1] ?? 4
}

function km(aLat, aLon, bLat, bLon) {
  const rad = Math.PI / 180
  const h = Math.sin(((bLat - aLat) * rad) / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLon - aLon) * rad) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
}

export function isCatalogue(value) {
  return Boolean(value && value.version === CATALOGUE_VERSION && Array.isArray(value.places))
}

/**
 * Catalogue layout: one entry per town, holding that town's listings as compact rows.
 * place: [city, country, countryCode, lat, lon, guidePath, restaurants[], hotels[]]
 * restaurant: [id, name, distinction, cuisine, price, slug]
 * hotel: [id, name, distinction, path]
 */
export function queryCatalogue(catalogue, { lat, lon, km: radius }, { restaurants = 150, hotels = 60, tourism = 12, siteId = 'area' } = {}) {
  const span = radius / 111
  const near = []
  for (const place of catalogue.places) {
    if (Math.abs(place[3] - lat) > span) continue
    const distance = km(lat, lon, place[3], place[4])
    if (distance <= radius) near.push({ place, distance: Number(distance.toFixed(1)) })
  }
  near.sort((a, b) => a.distance - b.distance)

  const food = []
  const stays = []
  for (const { place: [city, country, , , , path, rows, lodging], distance } of near) {
    for (const [id, name, distinction, cuisine, price, slug] of rows) {
      food.push({
        id, name, distinction, cuisine, price, city, country,
        url: `${GUIDE_BASE}${path}/restaurant/${slug}`,
        lat: null, lon: null, distanceKm: distance,
      })
    }
    for (const [id, name, distinction, link] of lodging) {
      stays.push({ id, name, city, country, distinction, url: `${HOTEL_BASE}${link}`, distanceKm: distance })
    }
  }
  const order = (a, b) => distinctionRank(a.distinction) - distinctionRank(b.distinction) ||
    a.distanceKm - b.distanceKm || a.name.localeCompare(b.name)
  food.sort(order)
  stays.sort(order)

  const guides = near
    .filter(({ place }) => place[5] && place[6].length)
    .sort((a, b) => b.place[6].length - a.place[6].length || a.distance - b.distance)
    .slice(0, tourism)
    .map(({ place: [city, country, code, , , path, rows], distance }) => ({
      id: `destination:${path}`,
      name: `${city} restaurants`,
      category: 'Destination',
      excerpt: `${rows.length} MICHELIN Guide ${rows.length === 1 ? 'restaurant' : 'restaurants'}`,
      city, country,
      url: `${GUIDE_BASE}${code}/${path}/restaurants`,
      distanceKm: distance,
    }))

  const first = near[0]?.place
  return {
    siteId,
    place: first ? { city: first[0], country: first[1], countryCode: first[2] } : null,
    restaurants: food.slice(0, restaurants),
    hotels: stays.slice(0, hotels),
    tourism: guides,
    totals: { restaurants: food.length, hotels: stays.length },
    radiusKm: radius,
    lookupVersion: 2,
    retrievedAt: catalogue.retrievedAt,
    source: 'anakin-michelin-catalogue',
    license: LICENSE,
  }
}
