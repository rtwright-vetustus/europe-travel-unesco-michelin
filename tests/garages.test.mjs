import assert from 'node:assert/strict'
import test from 'node:test'
import { pickGarageNominatimHit, garageHitMatchesBusiness, garageHitMatchesCity, garageHitMatchesHouseNumber, garageHitMatchesListingPlace, garageHitMatchesState, garageHitNearPoint, photonFeatureToHit, preferGarageGeocodePlace, searchGarageStreetAddress } from '../scripts/sources/garage-nominatim.mjs'
import { pickNominatimHit } from '../scripts/sources/nominatim.mjs'
import { garagesInArea } from '../src/data/area.ts'
import { applyGarageFilters, isGarageInView, uniqueGarageCountries } from '../src/data/garageFilters.ts'
import { typedSearch } from '../src/data/typedSearch.ts'
import {
  DEFAULT_FILTERS,
  activeDataset,
  countrySuggestionPatch,
  filtersFromSearch,
  garagesVisible,
  searchFromFilters,
} from '../src/data/filters.ts'
import { garagePlaceKey } from '../src/data/placeKeys.ts'
import { mapClickPriority } from '../src/map/clickPriority.ts'
import { garageChooserAfterCameraChange, uniqueGarageHitIds } from '../src/map/garageHits.ts'
import { computeGarageFraming, computeMappedGaragesFraming, garageListIsFiltered, shouldFrameMappedGaragesOnListChange, shouldReframeFilteredGaragesOnResize } from '../src/map/framing.ts'
import { geocodeSeed } from '../scripts/ingest-garages.mjs'
import { garageCollection, selectedLabelCollection } from '../src/map/overlays.ts'
import { GARAGE_COLOR } from '../src/map/symbols.ts'
import { sanitizeTravelState } from '../server/trips-handler.mjs'
import { addStopToTrip, createEmptyPersonalState, createTrip } from '../src/data/trips.ts'
import { buildExternalStopLinks } from '../src/data/routing.ts'

const brusselsBusiness = {
  display_name: 'Porsche Centre Brussels, Drogenbos, Belgium',
  name: 'Porsche Centre Brussels',
  class: 'shop',
  type: 'car',
  addresstype: 'shop',
  importance: 0.4,
  lat: '50.787',
  lon: '4.314',
  address: { country: 'Belgium', country_code: 'be', shop: 'Porsche Centre Brussels' },
}

const drogenbosTown = {
  display_name: 'Drogenbos, Belgium',
  name: 'Drogenbos',
  class: 'place',
  type: 'town',
  addresstype: 'town',
  importance: 0.55,
  lat: '50.7875',
  lon: '4.3148',
  address: { country: 'Belgium', country_code: 'be', town: 'Drogenbos' },
}

const parisHit = {
  display_name: 'Porsche Centre Brussels, Paris, France',
  name: 'Porsche Centre Brussels',
  class: 'shop',
  type: 'car',
  addresstype: 'shop',
  importance: 0.9,
  lat: '48.85',
  lon: '2.35',
  address: { country: 'France', country_code: 'fr' },
}

const sampleGarages = [
  {
    id: 'porsche-centre-brussels',
    name: 'Porsche Centre Brussels',
    kind: 'official',
    city: 'Drogenbos',
    country: 'Belgium',
    region: 'europe',
    lat: 50.787,
    lon: 4.314,
    mapped: true,
    coordinatePrecision: 'confirmed',
    note: 'Official Porsche Centre in Drogenbos.',
  },
  {
    id: 'porsche-beverly-hills',
    name: 'Porsche Beverly Hills',
    kind: 'official',
    city: 'Los Angeles',
    country: 'United States',
    region: 'north-america',
    lat: 34.07,
    lon: -118.4,
    mapped: true,
    coordinatePrecision: 'confirmed',
    note: 'Official Porsche dealer in Los Angeles.',
  },
  {
    id: 'porsche-center-minatomirai',
    name: 'Porsche Center Minatomirai',
    kind: 'official',
    city: 'Yokohama',
    country: 'Japan',
    region: 'asia-middle-east',
    lat: 35.457,
    lon: 139.632,
    mapped: true,
    coordinatePrecision: 'confirmed',
    note: 'Official Porsche Center in Yokohama.',
  },
  {
    id: 'unmapped-specialist',
    name: 'Unmapped Specialist',
    kind: 'specialist',
    city: 'Leeds',
    country: 'United Kingdom',
    region: 'europe',
    lat: null,
    lon: null,
    mapped: false,
    coordinatePrecision: 'city-only',
    note: 'Independent workshop with no map location.',
  },
]

test('garage picker prefers a business-name amenity or shop hit over the town centroid', () => {
  const expected = {
    countryCodes: ['be'],
    countryNames: ['Belgium'],
    businessName: 'Porsche Centre Brussels',
    city: 'Drogenbos',
    preferCountryCode: 'be',
  }
  const picked = pickGarageNominatimHit([drogenbosTown, brusselsBusiness], expected)
  assert.equal(picked.name, 'Porsche Centre Brussels')
  assert.equal(garageHitMatchesBusiness(picked, 'Porsche Centre Brussels', 'Drogenbos'), true)
  const roadPicker = pickNominatimHit([drogenbosTown, brusselsBusiness], expected)
  assert.equal(roadPicker.name, 'Drogenbos')
})

test('Photon features convert to picker hits and keep a shop match over a town centroid', () => {
  const shop = photonFeatureToHit({
    geometry: { coordinates: [4.3103831, 50.7911472] },
    properties: {
      name: 'Porsche Centre Brussels',
      osm_key: 'shop',
      osm_value: 'car',
      type: 'house',
      city: 'Drogenbos',
      country: 'Belgium',
      countrycode: 'BE',
    },
  })
  const town = photonFeatureToHit({
    geometry: { coordinates: [4.3148, 50.7875] },
    properties: {
      name: 'Drogenbos',
      osm_key: 'place',
      osm_value: 'town',
      type: 'city',
      city: 'Drogenbos',
      country: 'Belgium',
      countrycode: 'BE',
    },
  })
  const picked = pickGarageNominatimHit([town, shop], {
    countryCodes: ['be'],
    countryNames: ['Belgium'],
    businessName: 'Porsche Centre Brussels',
    city: 'Drogenbos',
    preferCountryCode: 'be',
  })
  assert.equal(shop.class, 'shop')
  assert.equal(picked.name, 'Porsche Centre Brussels')
  assert.equal(garageHitMatchesBusiness(picked, 'Porsche Centre Brussels', 'Drogenbos'), true)
})

test('garage picker rejects a same-name city in another state', () => {
  const ohioCleveland = {
    display_name: 'Cleveland, Cuyahoga County, Ohio, United States',
    name: 'Cleveland',
    class: 'place',
    type: 'city',
    addresstype: 'city',
    importance: 0.7,
    lat: '41.4993200',
    lon: '-81.6943605',
    address: {
      city: 'Cleveland',
      county: 'Cuyahoga County',
      state: 'Ohio',
      country: 'United States',
      country_code: 'us',
    },
  }
  const georgiaCleveland = {
    display_name: 'Cleveland, White County, Georgia, United States',
    name: 'Cleveland',
    class: 'place',
    type: 'city',
    addresstype: 'city',
    importance: 0.4,
    lat: '34.5972449',
    lon: '-83.7633058',
    address: {
      city: 'Cleveland',
      county: 'White County',
      state: 'Georgia',
      country: 'United States',
      country_code: 'us',
    },
  }
  const arkansasSherwood = {
    display_name: 'Sherwood, Pulaski County, Arkansas, United States',
    name: 'Sherwood',
    class: 'place',
    type: 'city',
    addresstype: 'city',
    importance: 0.5,
    lat: '34.8150900',
    lon: '-92.2243200',
    address: {
      city: 'Sherwood',
      county: 'Pulaski County',
      state: 'Arkansas',
      country: 'United States',
      country_code: 'us',
    },
  }
  const photonOhio = photonFeatureToHit({
    geometry: { coordinates: [-81.6943605, 41.4993200] },
    properties: {
      name: 'Cleveland',
      osm_key: 'place',
      osm_value: 'city',
      type: 'city',
      city: 'Cleveland',
      state: 'Ohio',
      country: 'United States',
      countrycode: 'US',
    },
  })
  const photonGeorgia = photonFeatureToHit({
    geometry: { coordinates: [-83.7633058, 34.5972449] },
    properties: {
      name: 'Cleveland',
      osm_key: 'place',
      osm_value: 'city',
      type: 'city',
      city: 'Cleveland',
      state: 'Georgia',
      country: 'United States',
      countrycode: 'US',
    },
  })
  const noStateBusiness = {
    display_name: 'Flat 6 Innovations, Cleveland, United States',
    name: 'Flat 6 Innovations',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    lat: '34.5972449',
    lon: '-83.7633058',
    address: { city: 'Cleveland', country: 'United States', country_code: 'us', shop: 'Flat 6 Innovations' },
  }
  const hertfordshireCounty = {
    display_name: 'Long Marston, Hertfordshire, England, United Kingdom',
    name: 'Long Marston',
    class: 'place',
    type: 'village',
    addresstype: 'village',
    importance: 0.4,
    lat: '51.8320612',
    lon: '-0.6979292',
    address: {
      village: 'Long Marston',
      county: 'Hertfordshire',
      state: 'England',
      country: 'United Kingdom',
      country_code: 'gb',
    },
  }
  const hertfordshireDisplayOnly = {
    display_name: 'Long Marston, Hertfordshire, United Kingdom',
    name: 'Long Marston',
    class: 'place',
    type: 'village',
    addresstype: 'village',
    lat: '51.8320612',
    lon: '-0.6979292',
    address: { village: 'Long Marston', country: 'United Kingdom', country_code: 'gb' },
  }
  const cityOnlyCleveland = {
    display_name: 'Cleveland, United States',
    name: 'Cleveland',
    class: 'place',
    type: 'city',
    addresstype: 'city',
    lat: '34.5972449',
    lon: '-83.7633058',
    address: { city: 'Cleveland', country: 'United States', country_code: 'us' },
  }
  const georgiaExpected = {
    city: 'Cleveland',
    state: 'Georgia',
    countryCodes: ['us'],
    countryNames: ['United States', 'USA'],
  }

  assert.equal(garageHitMatchesCity(ohioCleveland, 'Cleveland'), true)
  assert.equal(garageHitMatchesState(ohioCleveland, 'Georgia'), false)
  assert.equal(garageHitMatchesState(georgiaCleveland, 'Georgia'), true)
  assert.equal(pickGarageNominatimHit([ohioCleveland], georgiaExpected), null)
  assert.equal(pickGarageNominatimHit([ohioCleveland, georgiaCleveland], georgiaExpected).lat, '34.5972449')
  assert.equal(pickGarageNominatimHit([arkansasSherwood], {
    city: 'Sherwood',
    state: 'Oregon',
    countryCodes: ['us'],
    countryNames: ['United States', 'USA'],
  }), null)
  assert.equal(photonOhio.address.state, 'Ohio')
  assert.equal(garageHitMatchesState(photonOhio, 'Georgia'), false)
  assert.equal(pickGarageNominatimHit([photonOhio], georgiaExpected), null)
  assert.equal(photonGeorgia.address.state, 'Georgia')
  assert.equal(garageHitMatchesState(photonGeorgia, 'Georgia'), true)
  assert.equal(pickGarageNominatimHit([photonGeorgia], georgiaExpected).name, 'Cleveland')
  assert.equal(garageHitMatchesState(noStateBusiness, 'Georgia'), true)
  assert.equal(garageHitMatchesCity(noStateBusiness, 'Cleveland'), true)
  assert.equal(pickGarageNominatimHit([hertfordshireCounty], {
    city: 'Long Marston',
    state: 'Hertfordshire',
    countryCodes: ['gb'],
    countryNames: ['United Kingdom', 'UK'],
  }).name, 'Long Marston')
  assert.equal(pickGarageNominatimHit([hertfordshireDisplayOnly], {
    city: 'Long Marston',
    state: 'Hertfordshire',
    countryCodes: ['gb'],
    countryNames: ['United Kingdom', 'UK'],
  }).name, 'Long Marston')
  assert.equal(pickGarageNominatimHit([cityOnlyCleveland], georgiaExpected).name, 'Cleveland')
})

test('city-less Photon London Road hit does not match city London', () => {
  const hit = photonFeatureToHit({
    properties: {
      name: 'Porsche Centre Mayfair',
      street: 'London Road',
      state: 'England',
      country: 'United Kingdom',
      countrycode: 'GB',
      osm_key: 'shop',
      osm_value: 'car',
    },
    geometry: { coordinates: [-0.57, 51.24] },
  })
  assert.equal(hit.address.city, '')
  assert.equal(hit.display_name, 'Porsche Centre Mayfair, London Road, England, United Kingdom')
  assert.equal(garageHitMatchesCity(hit, 'London'), false)
  assert.equal(pickGarageNominatimHit([hit], {
    countryCodes: ['gb'],
    countryNames: ['United Kingdom', 'UK'],
    businessName: 'Porsche Centre Mayfair',
    city: 'London',
    preferCountryCode: 'gb',
  }), null)
  assert.equal(garageHitMatchesCity({
    display_name: 'Porsche Zentrum Berlin, Berlin, Germany',
    name: 'Porsche Zentrum Berlin',
  }, 'Berlin'), true)
  assert.equal(garageHitMatchesCity({
    display_name: 'Porsche, Lisbon, Portugal',
    name: 'Porsche',
  }, 'Lisboa'), true)
})

test('garage picker matches an Osborne Park Perth hit whose address city is Stirling', () => {
  const hit = {
    display_name: 'Porsche Centre Perth, Scarborough Beach Road, Osborne Park, Perth, Western Australia, Australia',
    name: 'Porsche Centre Perth',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.5,
    lat: '-31.905',
    lon: '115.812',
    address: {
      country: 'Australia',
      country_code: 'au',
      city: 'Stirling',
      road: 'Scarborough Beach Road',
      suburb: 'Osborne Park',
      shop: 'Porsche Centre Perth',
    },
  }
  const expected = {
    countryCodes: ['au'],
    countryNames: ['Australia'],
    businessName: 'Porsche Centre Perth',
    city: 'Perth',
    street: 'Scarborough Beach Road',
    district: 'Osborne Park',
    preferCountryCode: 'au',
  }
  assert.equal(garageHitMatchesCity(hit, 'Perth'), true)
  assert.equal(pickGarageNominatimHit([hit], expected).name, 'Porsche Centre Perth')
})

test('garage picker matches a Charlottenburg Berlin hit whose address city is Charlottenburg', () => {
  const hit = {
    display_name: 'Porsche Zentrum Berlin, Franklinstraße, Charlottenburg, Berlin, Germany',
    name: 'Porsche Zentrum Berlin',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.5,
    lat: '52.5210208',
    lon: '13.3264885',
    address: {
      country: 'Germany',
      country_code: 'de',
      city: 'Charlottenburg',
      suburb: 'Charlottenburg',
      road: 'Franklinstraße',
      shop: 'Porsche Zentrum Berlin',
    },
  }
  const expected = {
    countryCodes: ['de'],
    countryNames: ['Germany', 'Deutschland'],
    businessName: 'Porsche Zentrum Berlin',
    city: 'Berlin',
    street: 'Franklinstraße',
    district: 'Charlottenburg',
    preferCountryCode: 'de',
  }
  assert.equal(garageHitMatchesCity(hit, 'Berlin'), true)
  assert.equal(pickGarageNominatimHit([hit], expected).name, 'Porsche Zentrum Berlin')
})

test('garage city match rejects a London Road hit in Guildford', () => {
  const guildford = {
    display_name: 'Porsche Centre, London Road, Guildford, Surrey, United Kingdom',
    name: 'Porsche Centre',
    address: {
      city: 'Guildford',
      road: 'London Road',
      county: 'Surrey',
      country: 'United Kingdom',
      country_code: 'gb',
    },
  }
  assert.equal(garageHitMatchesCity(guildford, 'London'), false)
  assert.equal(garageHitMatchesCity(guildford, 'Guildford'), true)
})

test('garage city match accepts Lisboa and rejects a same-name hit in another town', () => {
  assert.equal(garageHitMatchesCity({
    display_name: 'Porsche, Lisbon, Portugal',
    address: { city: 'Lisbon' },
  }, 'Lisboa'), true)
  assert.equal(garageHitMatchesCity({
    display_name: 'Torrence Lane, Louisiana, United States',
    address: { city: 'Sulphur' },
  }, 'Torrance'), false)
  assert.equal(garageHitMatchesCity({
    display_name: 'Porsche Center Minatomirai, 横浜市, 日本',
    address: { city: '横浜市' },
  }, 'Yokohama'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Blue Sunday Bar and Grill, Race Track Road, Bowie, Maryland, United States',
    name: 'Blue Sunday Bar and Grill',
  }, 'Rothsport Road and Race', 'Sherwood'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Belfast Waterfront Conference and Exhibition Centre, Belfast, United Kingdom',
    name: 'Belfast Waterfront Conference and Exhibition Centre',
  }, 'Porsche Centre Belfast', 'Belfast'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Centre Willoughby, Willoughby Road, Sydney, New South Wales, Australia',
    name: 'Porsche Centre Willoughby',
  }, 'Porsche Centre Sydney South', 'Sydney'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: "Istituto Sant'Ambrogio, Milan, Italy",
    name: "Istituto Sant'Ambrogio",
  }, "Centro Assistenza Porsche Milano Sant'Ambrogio", 'Milan'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Gymea Technology High School, Sydney, Australia',
    name: 'Gymea Technology High School',
  }, 'PR Technology', 'Sydney'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Princes Hwy opp Gymea Technology High School, Princes Highway, Sydney, Australia',
    name: 'Princes Hwy opp Gymea Technology High School',
  }, 'PR Technology', 'Sydney'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'East Patrick Lane, Phoenix, Arizona, United States',
    name: 'East Patrick Lane',
  }, 'Patrick Motorsports', 'Phoenix'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche-Zentrum, Hamburg, Germany',
    name: 'Porsche-Zentrum',
  }, 'Porsche Zentrum Hamburg', 'Hamburg'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Centre, Dubai, United Arab Emirates',
    name: 'Porsche Centre',
  }, 'Porsche Centre Dubai', 'Dubai'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Zentrum, Berlin, Germany',
    name: 'Porsche Zentrum',
  }, 'Porsche Zentrum Berlin', 'Berlin'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Centre Porsche, Dubai, United Arab Emirates',
    name: 'Centre Porsche',
  }, 'Porsche Centre Dubai', 'Dubai'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Centre Porsche Genève, Impasse Colombelle, Le Grand-Saconnex, Switzerland',
    name: 'Centre Porsche Genève',
  }, 'Centre Porsche Genève and Porsche Classic Centre', 'Le Grand-Saconnex'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Zentrum Berlin-Adlershof, Eisenhutweg, Berlin, Germany',
    name: 'Porsche Zentrum Berlin-Adlershof',
  }, 'Porsche Zentrum Berlin', 'Berlin'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: '9FF engineering GmbH, Rüdigerstraße, Dortmund, Germany',
    name: '9FF engineering GmbH',
  }, '9FF', 'Dortmund'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'EARLY 911S e. K., Wuppertal, Germany',
    name: 'EARLY 911S e. K.',
  }, 'Early 911s', 'Wuppertal'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Manthey Racing, Gottlieb-Daimler-Straße, Meuspath, Germany',
    name: 'Manthey Racing',
  }, 'Manthey', 'Meuspath'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Ninemeister Porsche Specialists, Chesford Grange, Warrington, United Kingdom',
    name: 'Ninemeister Porsche Specialists',
  }, 'Ninemeister', 'Warrington'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Beverly Hills Pre-Owned Show Room, Santa Monica Boulevard, Los Angeles, United States',
    name: 'Porsche Beverly Hills Pre-Owned Show Room',
  }, 'Porsche Beverly Hills', 'Los Angeles'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Service Centre, Al Quoz Industrial Area 3, Dubai, United Arab Emirates',
    name: 'Porsche Service Centre',
  }, 'Porsche Centre Dubai', 'Dubai'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Zentrum Leipzig, An der Autobahn, Leipzig, Germany',
    name: 'Porsche Zentrum Leipzig',
  }, 'Porsche Leipzig', 'Leipzig'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Leipzig, Porschestraße, Leipzig, Germany',
    name: 'Porsche Leipzig',
  }, 'Porsche Leipzig', 'Leipzig'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Centre Dubai, Sheikh Zayed Road, Dubai, United Arab Emirates',
    name: 'Porsche Centre Dubai',
  }, 'Porsche Centre Dubai', 'Dubai'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche-Werk Leipzig, Porschestraße, Leipzig, Germany',
    name: 'Porsche-Werk Leipzig',
  }, 'Porsche Leipzig', 'Leipzig'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'MAHAG Porsche-Zentrum München, Schleibingerstraße, Munich, Germany',
    name: 'MAHAG Porsche-Zentrum München',
  }, 'Porsche Zentrum München', 'München'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Zentrum München Süd, Drygalski-Allee, Munich, Germany',
    name: 'Porsche Zentrum München Süd',
  }, 'Porsche Zentrum München', 'München'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Zentrum Olympiapark, Triebstraße, Munich, Germany',
    name: 'Porsche Zentrum Olympiapark',
  }, 'Porsche Zentrum München', 'München'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Centre Silverstone, A43, Towcester, United Kingdom',
    name: 'Porsche Centre Silverstone',
  }, 'Porsche Experience Centre Silverstone', 'Towcester'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Experience Centre, Hangar Straight, Silverstone Circuit, Towcester, England, United Kingdom',
    name: 'Porsche Experience Centre',
  }, 'Porsche Experience Centre Silverstone', 'Towcester'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Studio, Tokyo, Japan',
    name: 'Porsche Studio',
  }, 'Porsche Studio Ginza', 'Tokyo'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Studio Ginza, Shiodome Street, Tokyo, Japan',
    name: 'Porsche Studio Ginza',
  }, 'Porsche Studio Ginza', 'Tokyo'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Studio Nihombashi, Tokyo, Japan',
    name: 'Porsche Studio Nihombashi',
  }, 'Porsche Studio Ginza', 'Tokyo'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Centre Silverstone, A43, Towcester, United Kingdom',
    name: 'Porsche Centre Silverstone',
  }, 'Porsche Centre Silverstone', 'Towcester'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Centre, Towcester, United Kingdom',
    name: 'Porsche Centre',
  }, 'Porsche Centre Silverstone', 'Towcester'), false)
  assert.equal(garageHitMatchesListingPlace({
    display_name: 'Porsche Zentrum Berlin, Eisenhutweg, Johannisthal, Berlin, Germany',
    address: { road: 'Eisenhutweg', suburb: 'Johannisthal', city: 'Berlin' },
  }, { street: 'Franklinstraße', district: 'Charlottenburg' }), false)
  assert.equal(garageHitMatchesListingPlace({
    display_name: 'Porsche Zentrum Berlin, Franklinstraße, Charlottenburg, Berlin, Germany',
    address: { road: 'Franklinstraße', suburb: 'Charlottenburg', city: 'Berlin' },
  }, { street: 'Franklinstraße', district: 'Charlottenburg' }), true)
  assert.equal(garageHitNearPoint({ lat: 48.8566, lon: 2.3522 }, { lat: 48.8534, lon: 2.3488 }), true)
  assert.equal(garageHitNearPoint({ lat: 48.8566, lon: 2.3522 }, { lat: 45.764, lon: 4.8357 }), false)
  assert.equal(garageHitNearPoint({ lat: 51.81, lon: -0.70 }, { lat: 53.9544241, lon: -1.2365961 }), false)
})

test('dealer-centre spellings match as equivalent business names', () => {
  const hit = (name) => ({ display_name: name, name })
  assert.equal(garageHitMatchesBusiness(hit('Porsche Center Brussels'), 'Porsche Centre Brussels', 'Drogenbos'), true)
  assert.equal(garageHitMatchesBusiness(hit('Porsche Center Dubai'), 'Porsche Centre Dubai', 'Dubai'), true)
  assert.equal(garageHitMatchesBusiness(hit('Porsche Center Berlin'), 'Porsche Zentrum Berlin', 'Berlin'), true)
  assert.equal(garageHitMatchesBusiness(hit('Porsche Centre Berlin'), 'Porsche Zentrum Berlin', 'Berlin'), true)
  assert.equal(garageHitMatchesBusiness(hit('Porsche Centre Lisboa'), 'Centro Porsche Lisboa', 'Lisboa'), true)
  assert.equal(garageHitMatchesBusiness(hit('Porsche Centre Minatomirai'), 'Porsche Center Minatomirai', 'Yokohama'), true)
  assert.equal(garageHitMatchesBusiness(hit('Porsche Classic Centre Gelderland'), 'Porsche Classic Center Gelderland', ''), true)
  assert.equal(garageHitMatchesBusiness(hit('Porsche Experience Centre Atlanta'), 'Porsche Experience Center Atlanta', 'Atlanta'), true)
  assert.equal(garageHitMatchesBusiness(hit('Porsche Centre Brussels'), 'Porsche Centre Brussels', 'Drogenbos'), true)
  assert.equal(garageHitMatchesBusiness(hit('Porsche Centre Silverstone'), 'Porsche Experience Centre Silverstone', 'Towcester'), false)
  assert.equal(garageHitMatchesBusiness(hit('Porsche Studio Ginza'), 'Porsche Centre Ginza', 'Tokyo'), false)
})

test('swapped Porsche dealer-word order matches when listing place tokens remain', () => {
  const hit = (name) => ({ display_name: name, name })
  assert.equal(garageHitMatchesBusiness(hit('Porsche Centre Paris 16'), 'Centre Porsche Paris 16', 'Paris'), true)
  assert.equal(garageHitMatchesBusiness(hit('Porsche Centre Genève'), 'Centre Porsche Genève and Porsche Classic Centre', 'Genève'), true)
  assert.equal(garageHitMatchesBusiness(hit('Centre Porsche'), 'Porsche Centre Dubai', 'Dubai'), false)
})

test('garage picker prefers Franklinstraße over the Adlershof Berlin branch', () => {
  const adlershof = {
    display_name: 'Porsche Zentrum Berlin, Eisenhutweg, Johannisthal, Berlin, Germany',
    name: 'Porsche Zentrum Berlin',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.6,
    lat: '52.4278502',
    lon: '13.5188795',
    address: { country: 'Germany', country_code: 'de', city: 'Berlin', road: 'Eisenhutweg', suburb: 'Johannisthal', shop: 'Porsche Zentrum Berlin' },
  }
  const charlottenburg = {
    display_name: 'Porsche Zentrum Berlin, Franklinstraße, Charlottenburg, Berlin, Germany',
    name: 'Porsche Zentrum Berlin',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.4,
    lat: '52.5167',
    lon: '13.3230',
    address: { country: 'Germany', country_code: 'de', city: 'Berlin', road: 'Franklinstraße', suburb: 'Charlottenburg', shop: 'Porsche Zentrum Berlin' },
  }
  const berlinTown = {
    display_name: 'Berlin, Germany',
    name: 'Berlin',
    class: 'place',
    type: 'city',
    addresstype: 'city',
    importance: 0.8,
    lat: '52.517',
    lon: '13.389',
    address: { country: 'Germany', country_code: 'de', city: 'Berlin' },
  }
  const expected = {
    countryCodes: ['de'],
    countryNames: ['Germany', 'Deutschland'],
    businessName: 'Porsche Zentrum Berlin',
    city: 'Berlin',
    street: 'Franklinstraße',
    district: 'Charlottenburg',
    preferCountryCode: 'de',
  }
  assert.equal(pickGarageNominatimHit([adlershof, charlottenburg], expected).address.road, 'Franklinstraße')
  assert.equal(pickGarageNominatimHit([adlershof, berlinTown], expected).name, 'Berlin')
})

test('garage picker prefers Porsche Zentrum München over Olympiapark', () => {
  const olympiapark = {
    display_name: 'Porsche Zentrum Olympiapark, Triebstraße, Munich, Germany',
    name: 'Porsche Zentrum Olympiapark',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.7,
    lat: '48.1875439',
    lon: '11.5357867',
    address: { country: 'Germany', country_code: 'de', city: 'Munich', shop: 'Porsche Zentrum Olympiapark' },
  }
  const mahag = {
    display_name: 'MAHAG Porsche-Zentrum München, Schleibingerstraße, Munich, Germany',
    name: 'MAHAG Porsche-Zentrum München',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.4,
    lat: '48.129325',
    lon: '11.591236',
    address: { country: 'Germany', country_code: 'de', city: 'Munich', shop: 'MAHAG Porsche-Zentrum München' },
  }
  const munchenTown = {
    display_name: 'München, Germany',
    name: 'München',
    class: 'place',
    type: 'city',
    addresstype: 'city',
    importance: 0.8,
    lat: '48.137',
    lon: '11.575',
    address: { country: 'Germany', country_code: 'de', city: 'München' },
  }
  const expected = {
    countryCodes: ['de'],
    countryNames: ['Germany', 'Deutschland'],
    businessName: 'Porsche Zentrum München',
    city: 'München',
    street: 'Schleibingerstraße',
    preferCountryCode: 'de',
  }
  assert.equal(pickGarageNominatimHit([olympiapark, mahag], expected).name, 'MAHAG Porsche-Zentrum München')
  assert.equal(pickGarageNominatimHit([olympiapark, munchenTown], expected).name, 'München')
  assert.equal(garageHitMatchesListingPlace(olympiapark, expected), false)
  assert.equal(garageHitMatchesListingPlace(mahag, expected), true)
})

test('garage picker prefers the Sheikh Zayed Road Dubai centre over the Al Quoz service centre', () => {
  const service = {
    display_name: 'Porsche Service Centre, Al Quoz Industrial Area 3, Dubai, United Arab Emirates',
    name: 'Porsche Service Centre',
    class: 'shop',
    type: 'car_repair',
    addresstype: 'shop',
    importance: 0.5,
    lat: '25.1253587',
    lon: '55.2158061',
    address: { country: 'United Arab Emirates', country_code: 'ae', city: 'Dubai', shop: 'Porsche Service Centre' },
  }
  const showroom = {
    display_name: 'Porsche, Sheikh Zayed Road (North), Al Quoz 3, Dubai, United Arab Emirates',
    name: 'Porsche',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.1,
    lat: '25.1543529',
    lon: '55.2281535',
    address: {
      country: 'United Arab Emirates',
      country_code: 'ae',
      city: 'Dubai',
      road: 'Sheikh Zayed Road (North)',
      shop: 'Porsche',
    },
  }
  const expected = {
    countryCodes: ['ae'],
    countryNames: ['United Arab Emirates', 'UAE'],
    businessName: 'Porsche Centre Dubai',
    city: 'Dubai',
    street: 'Sheikh Zayed Road',
    preferCountryCode: 'ae',
  }
  assert.equal(pickGarageNominatimHit([service, showroom], expected).lat, '25.1543529')
  assert.equal(pickGarageNominatimHit([service], expected), null)
})

test('garage picker does not confirm a generic dealer-word hit without the listing street', () => {
  const genericDubai = {
    display_name: 'Porsche Centre, Dubai, United Arab Emirates',
    name: 'Porsche Centre',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.6,
    lat: '25.2000000',
    lon: '55.2700000',
    address: { country: 'United Arab Emirates', country_code: 'ae', city: 'Dubai', shop: 'Porsche Centre' },
  }
  const genericBerlin = {
    display_name: 'Porsche Zentrum, Berlin, Germany',
    name: 'Porsche Zentrum',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.6,
    lat: '52.5000000',
    lon: '13.4000000',
    address: { country: 'Germany', country_code: 'de', city: 'Berlin', shop: 'Porsche Zentrum' },
  }
  const dubaiTown = {
    display_name: 'Dubai, United Arab Emirates',
    name: 'Dubai',
    class: 'place',
    type: 'city',
    addresstype: 'city',
    importance: 0.8,
    lat: '25.265',
    lon: '55.292',
    address: { country: 'United Arab Emirates', country_code: 'ae', city: 'Dubai' },
  }
  const berlinTown = {
    display_name: 'Berlin, Germany',
    name: 'Berlin',
    class: 'place',
    type: 'city',
    addresstype: 'city',
    importance: 0.8,
    lat: '52.517',
    lon: '13.389',
    address: { country: 'Germany', country_code: 'de', city: 'Berlin' },
  }
  assert.equal(pickGarageNominatimHit([genericDubai, dubaiTown], {
    countryCodes: ['ae'],
    countryNames: ['United Arab Emirates', 'UAE'],
    businessName: 'Porsche Centre Dubai',
    city: 'Dubai',
    street: 'Sheikh Zayed Road',
    preferCountryCode: 'ae',
  }).name, 'Dubai')
  assert.equal(pickGarageNominatimHit([genericBerlin, berlinTown], {
    countryCodes: ['de'],
    countryNames: ['Germany', 'Deutschland'],
    businessName: 'Porsche Zentrum Berlin',
    city: 'Berlin',
    street: 'Franklinstraße',
    district: 'Charlottenburg',
    preferCountryCode: 'de',
  }).name, 'Berlin')
})

test('garage picker does not confirm Porsche Centre Silverstone for the Experience listing', () => {
  const centre = {
    display_name: 'Porsche Centre Silverstone, A43, Towcester, United Kingdom',
    name: 'Porsche Centre Silverstone',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.6,
    lat: '52.1402894',
    lon: '-0.994399',
    address: {
      country: 'United Kingdom',
      country_code: 'gb',
      town: 'Towcester',
      road: 'A43',
      shop: 'Porsche Centre Silverstone',
    },
  }
  const experience = {
    display_name: 'Porsche Experience Centre, Hangar Straight, Silverstone Circuit, Towcester, England, United Kingdom',
    name: 'Porsche Experience Centre',
    class: 'amenity',
    type: 'driving_school',
    addresstype: 'amenity',
    importance: 0.5,
    lat: '52.0665316',
    lon: '-1.0128787',
    address: {
      country: 'United Kingdom',
      country_code: 'gb',
      town: 'Towcester',
      road: 'Hangar Straight',
      amenity: 'Porsche Experience Centre',
    },
  }
  const towcesterTown = {
    display_name: 'Towcester, West Northamptonshire, England, United Kingdom',
    name: 'Towcester',
    class: 'place',
    type: 'town',
    addresstype: 'town',
    importance: 0.5,
    lat: '52.133',
    lon: '-0.99',
    address: { country: 'United Kingdom', country_code: 'gb', town: 'Towcester' },
  }
  const expected = {
    countryCodes: ['gb'],
    countryNames: ['United Kingdom', 'UK'],
    businessName: 'Porsche Experience Centre Silverstone',
    city: 'Towcester',
    preferCountryCode: 'gb',
  }
  assert.equal(pickGarageNominatimHit([centre, experience, towcesterTown], expected).name, 'Porsche Experience Centre')
  assert.equal(pickGarageNominatimHit([centre, towcesterTown], expected).name, 'Towcester')
})

test('garage picker prefers named Ginza over a generic Porsche Studio hit', () => {
  const generic = {
    display_name: 'Porsche Studio, Tokyo, Japan',
    name: 'Porsche Studio',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.7,
    lat: '35.6800000',
    lon: '139.7600000',
    address: { country: 'Japan', country_code: 'jp', city: 'Tokyo', shop: 'Porsche Studio' },
  }
  const ginza = {
    display_name: 'Porsche Studio Ginza, Shiodome Street, Tokyo, Japan',
    name: 'Porsche Studio Ginza',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.5,
    lat: '35.6661672',
    lon: '139.7610887',
    address: {
      country: 'Japan',
      country_code: 'jp',
      city: 'Tokyo',
      road: 'Shiodome Street',
      shop: 'Porsche Studio Ginza',
    },
  }
  const nihombashi = {
    display_name: 'Porsche Studio Nihombashi, Tokyo, Japan',
    name: 'Porsche Studio Nihombashi',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.6,
    lat: '35.6805000',
    lon: '139.7730000',
    address: { country: 'Japan', country_code: 'jp', city: 'Tokyo', shop: 'Porsche Studio Nihombashi' },
  }
  const tokyoTown = {
    display_name: 'Tokyo, Japan',
    name: 'Tokyo',
    class: 'place',
    type: 'city',
    addresstype: 'city',
    importance: 0.8,
    lat: '35.6895',
    lon: '139.6917',
    address: { country: 'Japan', country_code: 'jp', city: 'Tokyo' },
  }
  const expected = {
    countryCodes: ['jp'],
    countryNames: ['Japan', '日本'],
    businessName: 'Porsche Studio Ginza',
    city: 'Tokyo',
    preferCountryCode: 'jp',
  }
  assert.equal(pickGarageNominatimHit([generic, ginza, tokyoTown], expected).name, 'Porsche Studio Ginza')
  assert.equal(pickGarageNominatimHit([nihombashi], expected), null)
  assert.equal(pickGarageNominatimHit([nihombashi, tokyoTown], expected).name, 'Tokyo')
})

test('generic Porsche Studio in Ginza does not match Porsche Studio Ginza', () => {
  const hit = {
    display_name: 'Porsche Studio, Ginza, Tokyo, Japan',
    name: 'Porsche Studio',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.7,
    lat: '35.6710000',
    lon: '139.7650000',
    address: {
      country: 'Japan',
      country_code: 'jp',
      city: 'Tokyo',
      suburb: 'Ginza',
      shop: 'Porsche Studio',
    },
  }
  const expected = {
    countryCodes: ['jp'],
    countryNames: ['Japan', '日本'],
    businessName: 'Porsche Studio Ginza',
    city: 'Tokyo',
    preferCountryCode: 'jp',
  }
  assert.equal(garageHitMatchesBusiness(hit, 'Porsche Studio Ginza', 'Tokyo'), false)
  assert.equal(pickGarageNominatimHit([hit], expected), null)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Studio, Tokyo, Japan',
    name: 'Porsche Studio',
  }, 'Porsche Studio Ginza', 'Tokyo'), false)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Studio Ginza, Shiodome Street, Tokyo, Japan',
    name: 'Porsche Studio Ginza',
  }, 'Porsche Studio Ginza', 'Tokyo'), true)
})

test('generic Porsche Centre on Silverstone Circuit does not match Porsche Centre Silverstone', () => {
  const hit = {
    display_name: 'Porsche Centre, Silverstone Circuit, Towcester, United Kingdom',
    name: 'Porsche Centre',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.6,
    lat: '52.0700000',
    lon: '-1.0100000',
    address: {
      country: 'United Kingdom',
      country_code: 'gb',
      town: 'Towcester',
      road: 'Silverstone Circuit',
      shop: 'Porsche Centre',
    },
  }
  const expected = {
    countryCodes: ['gb'],
    countryNames: ['United Kingdom', 'UK'],
    businessName: 'Porsche Centre Silverstone',
    city: 'Towcester',
    preferCountryCode: 'gb',
  }
  assert.equal(garageHitMatchesBusiness(hit, 'Porsche Centre Silverstone', 'Towcester'), false)
  assert.equal(pickGarageNominatimHit([hit], expected), null)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Centre Silverstone, A43, Towcester, United Kingdom',
    name: 'Porsche Centre Silverstone',
  }, 'Porsche Centre Silverstone', 'Towcester'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Experience Centre, Hangar Straight, Silverstone Circuit, Towcester, England, United Kingdom',
    name: 'Porsche Experience Centre',
  }, 'Porsche Experience Centre Silverstone', 'Towcester'), true)
  assert.equal(garageHitMatchesBusiness({
    display_name: 'Porsche Centre Silverstone, A43, Towcester, United Kingdom',
    name: 'Porsche Centre Silverstone',
  }, 'Porsche Experience Centre Silverstone', 'Towcester'), false)
})

test('eszett street names match their ASCII ss forms', () => {
  assert.equal(garageHitMatchesListingPlace({
    display_name: 'Porschestrasse, Leipzig, Germany',
    address: { road: 'Porschestrasse', city: 'Leipzig' },
  }, { street: 'Porschestraße' }), true)
  assert.equal(garageHitMatchesListingPlace({
    display_name: 'Franklinstrasse, Charlottenburg, Berlin, Germany',
    address: { road: 'Franklinstrasse', city: 'Berlin' },
  }, { street: 'Franklinstraße' }), true)
  assert.equal(garageHitMatchesListingPlace({
    display_name: 'Schleibingerstrasse, Munich, Germany',
    address: { road: 'Schleibingerstrasse', city: 'Munich' },
  }, { street: 'Schleibingerstraße' }), true)
})

test('street address house numbers match as whole tokens', () => {
  assert.equal(garageHitMatchesHouseNumber({
    display_name: 'Porsche Leipzig, 1, Porschestraße, Leipzig, Germany',
    address: { house_number: '1', road: 'Porschestraße' },
  }, '1'), true)
  assert.equal(garageHitMatchesHouseNumber({
    display_name: 'Porschestraße 10, Leipzig, Germany',
    address: { house_number: '10', road: 'Porschestraße' },
  }, '1'), false)
  assert.equal(garageHitMatchesHouseNumber({
    display_name: 'Porschestraße 21, Leipzig, Germany',
    address: { house_number: '21', road: 'Porschestraße' },
  }, '1'), false)
  assert.equal(garageHitMatchesHouseNumber({
    display_name: '460 Scarborough Beach Road, Osborne Park, Perth, Australia',
    address: { house_number: '460', road: 'Scarborough Beach Road' },
  }, '460'), true)
  assert.equal(garageHitMatchesHouseNumber({
    display_name: '1460 Scarborough Beach Road, Osborne Park, Perth, Australia',
    address: { house_number: '1460', road: 'Scarborough Beach Road' },
  }, '460'), false)
})

test('garage picker does not confirm the former Nedlands Perth site', () => {
  const nedlands = {
    display_name: 'Porsche Centre Perth, 101, Stirling Highway, Nedlands, Perth, Australia',
    name: 'Porsche Centre Perth',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.5,
    lat: '-31.9790123',
    lon: '115.80173',
    address: {
      country: 'Australia',
      country_code: 'au',
      city: 'Perth',
      road: 'Stirling Highway',
      suburb: 'Nedlands',
      shop: 'Porsche Centre Perth',
    },
  }
  const perthTown = {
    display_name: 'Perth, Western Australia, Australia',
    name: 'Perth',
    class: 'place',
    type: 'city',
    addresstype: 'city',
    importance: 0.8,
    lat: '-31.9523',
    lon: '115.8613',
    address: { country: 'Australia', country_code: 'au', city: 'Perth' },
  }
  const expected = {
    countryCodes: ['au'],
    countryNames: ['Australia'],
    businessName: 'Porsche Centre Perth',
    city: 'Perth',
    street: 'Scarborough Beach Road',
    district: 'Osborne Park',
    preferCountryCode: 'au',
  }
  assert.equal(garageHitMatchesListingPlace(nedlands, expected), false)
  assert.equal(pickGarageNominatimHit([nedlands, perthTown], expected).name, 'Perth')
})

test('town fallback requires the seed city and does not return another town', () => {
  const nedlands = {
    display_name: 'Nedlands, Western Australia, Australia',
    name: 'Nedlands',
    class: 'place',
    type: 'suburb',
    addresstype: 'suburb',
    importance: 0.5,
    lat: '-31.981',
    lon: '115.807',
    address: { country: 'Australia', country_code: 'au', suburb: 'Nedlands', city: 'Perth' },
  }
  const osbornePark = {
    display_name: 'Osborne Park, Western Australia, Australia',
    name: 'Osborne Park',
    class: 'place',
    type: 'suburb',
    addresstype: 'suburb',
    importance: 0.45,
    lat: '-31.901',
    lon: '115.811',
    address: { country: 'Australia', country_code: 'au', suburb: 'Osborne Park', city: 'Perth' },
  }
  const expected = {
    countryCodes: ['au'],
    countryNames: ['Australia'],
    businessName: '',
    city: 'Osborne Park',
    preferCountryCode: 'au',
  }
  assert.equal(garageHitMatchesCity(nedlands, 'Osborne Park'), false)
  assert.equal(pickGarageNominatimHit([nedlands], expected), null)
  assert.equal(pickGarageNominatimHit([nedlands, osbornePark], expected).name, 'Osborne Park')
})

test('Nominatim business hits stay ahead of unconfirmed Photon town hits', () => {
  const nominatimBusiness = {
    ok: true,
    source: 'nominatim',
    lat: 52.5123409,
    lon: -2.0099916,
    displayName: 'Ramus Porscha, West Bromwich, United Kingdom',
    precision: 'city-only',
    businessMatch: true,
    cityMatch: false,
  }
  const photonTown = {
    ok: true,
    source: 'photon',
    lat: 52.519,
    lon: -1.995,
    displayName: 'West Bromwich, United Kingdom',
    precision: 'city-only',
    businessMatch: false,
    cityMatch: true,
  }
  const photonBusiness = {
    ok: true,
    source: 'photon',
    lat: 52.5123409,
    lon: -2.0099916,
    displayName: 'Ramus Porscha, West Bromwich, United Kingdom',
    precision: 'confirmed',
    businessMatch: true,
    cityMatch: true,
  }
  assert.equal(preferGarageGeocodePlace(nominatimBusiness, photonTown).source, 'nominatim')
  assert.equal(preferGarageGeocodePlace(nominatimBusiness, photonTown).lat, 52.5123409)
  assert.equal(preferGarageGeocodePlace(nominatimBusiness, photonBusiness).source, 'photon')
  assert.equal(preferGarageGeocodePlace(nominatimBusiness, photonBusiness).precision, 'confirmed')
  assert.equal(preferGarageGeocodePlace(nominatimBusiness, { ok: false, source: 'photon' }).source, 'nominatim')
  assert.equal(preferGarageGeocodePlace(null, photonTown).source, 'photon')
})

test('town fallback prefers the town locator over an unrelated business', () => {
  const shop = {
    display_name: 'Corner Shop, Long Marston, Hertfordshire, United Kingdom',
    name: 'Corner Shop',
    class: 'shop',
    type: 'convenience',
    addresstype: 'shop',
    importance: 0.7,
    lat: '51.830',
    lon: '-0.700',
    address: { country: 'United Kingdom', country_code: 'gb', village: 'Long Marston', shop: 'Corner Shop' },
  }
  const town = {
    display_name: 'Long Marston, Hertfordshire, United Kingdom',
    name: 'Long Marston',
    class: 'place',
    type: 'village',
    addresstype: 'village',
    importance: 0.4,
    lat: '51.8320612',
    lon: '-0.6979292',
    address: { country: 'United Kingdom', country_code: 'gb', village: 'Long Marston' },
  }
  const picked = pickGarageNominatimHit([shop, town], {
    countryCodes: ['gb'],
    countryNames: ['United Kingdom', 'UK'],
    businessName: '',
    city: 'Long Marston',
    preferCountryCode: 'gb',
  })
  assert.equal(picked.name, 'Long Marston')
})

test('garage picker does not pin Sydney South to Willoughby', () => {
  const willoughby = {
    display_name: 'Porsche Centre Willoughby, Willoughby Road, Sydney, New South Wales, Australia',
    name: 'Porsche Centre Willoughby',
    class: 'shop',
    type: 'car',
    addresstype: 'shop',
    importance: 0.5,
    lat: '-33.8100805',
    lon: '151.1997204',
    address: { country: 'Australia', country_code: 'au', city: 'Sydney', shop: 'Porsche Centre Willoughby' },
  }
  const picked = pickGarageNominatimHit([willoughby], {
    countryCodes: ['au'],
    countryNames: ['Australia'],
    businessName: 'Porsche Centre Sydney South',
    city: 'Sydney',
    preferCountryCode: 'au',
  })
  assert.equal(picked, null)
})

test('garage picker drops hits whose country does not match', () => {
  const picked = pickGarageNominatimHit([parisHit], {
    countryCodes: ['be'],
    countryNames: ['Belgium'],
    businessName: 'Porsche Centre Brussels',
    city: 'Drogenbos',
    preferCountryCode: 'be',
  })
  assert.equal(picked, null)
})

test('garage view filtering keeps North America and All sites, and All sites keeps Japan', () => {
  assert.equal(isGarageInView(sampleGarages[0], 'europe'), true)
  assert.equal(isGarageInView(sampleGarages[1], 'europe'), false)
  assert.equal(isGarageInView(sampleGarages[1], 'north-america'), true)
  assert.equal(isGarageInView(sampleGarages[2], 'all'), true)
  assert.equal(isGarageInView(sampleGarages[2], 'europe'), false)
  const europe = applyGarageFilters(sampleGarages, { ...DEFAULT_FILTERS, view: 'europe' })
  assert.deepEqual(europe.map((row) => row.id), ['porsche-centre-brussels', 'unmapped-specialist'])
  const northAmerica = applyGarageFilters(sampleGarages, { ...DEFAULT_FILTERS, view: 'north-america' })
  assert.deepEqual(northAmerica.map((row) => row.id), ['porsche-beverly-hills'])
  const specialists = applyGarageFilters(sampleGarages, {
    ...DEFAULT_FILTERS,
    view: 'all',
    garageKind: 'specialist',
  })
  assert.deepEqual(specialists.map((row) => row.id), ['unmapped-specialist'])
  const europeCountries = uniqueGarageCountries(sampleGarages.filter((garage) => isGarageInView(garage, 'europe')))
  assert.equal(europeCountries.includes('United States'), false)
  const staleCountry = applyGarageFilters(sampleGarages, {
    ...DEFAULT_FILTERS,
    view: 'europe',
    garageCountry: 'United States',
  })
  assert.equal(staleCountry.length, 0)
})

test('garage search folds accents so Munchen finds Porsche Zentrum München', () => {
  const muenchen = {
    id: 'porsche-zentrum-muenchen',
    name: 'Porsche Zentrum München',
    kind: 'official',
    city: 'München',
    country: 'Germany',
    region: 'europe',
    lat: 48.129325,
    lon: 11.591236,
    mapped: true,
    coordinatePrecision: 'confirmed',
    note: 'Official Porsche Zentrum in München.',
  }
  const found = applyGarageFilters([muenchen], {
    ...DEFAULT_FILTERS,
    view: 'europe',
    garageQ: 'Munchen',
  })
  assert.deepEqual(found.map((row) => row.id), ['porsche-zentrum-muenchen'])
})

test('United Kingdom garage country suggestion writes garageCountry United Kingdom', () => {
  const ukGarage = {
    id: 'porsche-centre-mayfair',
    name: 'Porsche Centre Mayfair',
    kind: 'official',
    city: 'London',
    country: 'United Kingdom',
    region: 'europe',
    lat: 51.5,
    lon: -0.15,
    mapped: true,
    coordinatePrecision: 'confirmed',
    note: 'Official Porsche Centre in London.',
  }
  const ukSite = {
    id: 'uk-site',
    name: 'Sample UK site',
    states: ['United Kingdom of Great Britain and Northern Ireland'],
    components: [],
  }
  const garageCountries = uniqueGarageCountries([ukGarage])
  const hits = typedSearch('United Kingdom', [ukSite], [], [], [ukGarage], 12, garageCountries)
  const countryHit = hits.find((hit) => hit.type === 'country')
  assert.ok(countryHit)
  assert.equal(countryHit.id, 'United Kingdom')
  assert.equal(countryHit.label, 'United Kingdom')
  const next = {
    ...DEFAULT_FILTERS,
    dataset: 'garages',
    garageQ: 'United Kingdom',
    ...countrySuggestionPatch('garages', countryHit.id),
  }
  assert.equal(next.garageCountry, 'United Kingdom')
  assert.equal(next.garageQ, '')
  assert.equal(next.country, '')
  const params = new URLSearchParams(searchFromFilters(next))
  assert.equal(params.get('garageCountry'), 'United Kingdom')
  assert.notEqual(params.get('garageCountry'), 'United Kingdom of Great Britain and Northern Ireland')
  const matched = applyGarageFilters([ukGarage], next, 'europe')
  assert.deepEqual(matched.map((row) => row.id), ['porsche-centre-mayfair'])

  const unescoHits = typedSearch('United Kingdom', [ukSite], [], [], [])
  const unescoCountry = unescoHits.find((hit) => hit.type === 'country')
  assert.equal(unescoCountry?.id, 'United Kingdom of Great Britain and Northern Ireland')
})

test('country search suggestions set the active dataset country filter', () => {
  const cases = [
    ['sites', { country: 'Germany', q: '' }, 'country=Germany', 'q='],
    ['parks', { parkCountry: 'Germany', parkQ: '' }, 'parkCountry=Germany', 'parkQ='],
    ['archaeology', { archCountry: 'Germany', archQ: '' }, 'archCountry=Germany', 'archQ='],
    ['roads', { roadCountry: 'Germany', roadQ: '' }, 'roadCountry=Germany', 'roadQ='],
    ['garages', { garageCountry: 'Germany', garageQ: '' }, 'garageCountry=Germany', 'garageQ='],
  ]
  for (const [dataset, expected, countryParam, queryParam] of cases) {
    const start = {
      ...DEFAULT_FILTERS,
      dataset,
      q: dataset === 'sites' ? 'Germany' : '',
      parkQ: dataset === 'parks' ? 'Germany' : '',
      archQ: dataset === 'archaeology' ? 'Germany' : '',
      roadQ: dataset === 'roads' ? 'Germany' : '',
      garageQ: dataset === 'garages' ? 'Germany' : '',
    }
    const next = { ...start, ...countrySuggestionPatch(dataset, 'Germany') }
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(next[key], value)
    }
    if (dataset !== 'sites') assert.equal(next.country, '')
    const params = new URLSearchParams(searchFromFilters(next))
    assert.equal(params.get(countryParam.split('=')[0]), 'Germany')
    assert.equal(params.get(queryParam.slice(0, -1)), null)
    if (dataset !== 'sites') assert.equal(params.get('country'), null)
  }
})

test('garage URL round-trip keeps Garages available in North America', () => {
  const parsed = filtersFromSearch(
    '?view=north-america&dataset=garages&garage=porsche-beverly-hills&garageQ=beverly&garageCountry=United%20States&garageKind=official',
  )
  assert.equal(parsed.dataset, 'garages')
  assert.equal(activeDataset(parsed), 'garages')
  assert.equal(parsed.garage, 'porsche-beverly-hills')
  assert.equal(parsed.garageQ, 'beverly')
  assert.equal(parsed.garageCountry, 'United States')
  assert.equal(parsed.garageKind, 'official')
  assert.equal(parsed.garageLayer, true)
  assert.equal(garagesVisible(parsed), true)
  assert.deepEqual(filtersFromSearch(searchFromFilters(parsed)), parsed)

  const hidden = filtersFromSearch('?dataset=garages&garageLayer=0')
  assert.equal(hidden.garageLayer, false)
  assert.equal(garagesVisible(hidden), false)

  const naParks = filtersFromSearch('?view=north-america&dataset=parks')
  assert.equal(naParks.dataset, 'sites')
  assert.equal(activeDataset({ ...DEFAULT_FILTERS, view: 'north-america', dataset: 'garages' }), 'garages')
})

test('single garage framing uses a non-zero locator box', () => {
  const framing = computeGarageFraming({
    lat: 51.5324732,
    lon: 7.623885,
    coordinatePrecision: 'confirmed',
  })
  assert.ok(framing)
  assert.equal(framing.bounds.west < framing.bounds.east, true)
  assert.equal(framing.bounds.south < framing.bounds.north, true)
  assert.equal(framing.maxZoom, 14.5)
})

test('co-located mapped garages use the city-only locator box', () => {
  const adelaide = computeMappedGaragesFraming([
    {
      mapped: true,
      lat: -34.9281805,
      lon: 138.5999312,
      coordinatePrecision: 'city-only',
    },
    {
      mapped: true,
      lat: -34.9281805,
      lon: 138.5999312,
      coordinatePrecision: 'city-only',
    },
  ])
  const johannesburg = computeMappedGaragesFraming([
    {
      mapped: true,
      lat: -26.205,
      lon: 28.049722,
      coordinatePrecision: 'city-only',
    },
    {
      mapped: true,
      lat: -26.205,
      lon: 28.049722,
      coordinatePrecision: 'city-only',
    },
  ])
  const singleCityOnly = computeGarageFraming({
    lat: -34.9281805,
    lon: 138.5999312,
    coordinatePrecision: 'city-only',
  })
  assert.ok(adelaide)
  assert.ok(johannesburg)
  assert.ok(singleCityOnly)
  assert.deepEqual(adelaide.bounds, singleCityOnly.bounds)
  assert.equal(adelaide.maxZoom, 12)
  assert.equal(johannesburg.maxZoom, 12)
  assert.equal(adelaide.bounds.west < adelaide.bounds.east, true)
  assert.equal(johannesburg.bounds.south < johannesburg.bounds.north, true)

  const mixed = computeMappedGaragesFraming([
    {
      mapped: true,
      lat: -34.9281805,
      lon: 138.5999312,
      coordinatePrecision: 'confirmed',
    },
    {
      mapped: true,
      lat: -34.9281805,
      lon: 138.5999312,
      coordinatePrecision: 'city-only',
    },
  ])
  assert.ok(mixed)
  assert.equal(mixed.maxZoom, 12)
  assert.deepEqual(mixed.bounds, singleCityOnly.bounds)

  const sydney = computeMappedGaragesFraming([
    {
      mapped: true,
      lat: -33.8698439,
      lon: 151.2082848,
      coordinatePrecision: 'city-only',
    },
    {
      mapped: true,
      lat: -33.8698439,
      lon: 151.2082848,
      coordinatePrecision: 'city-only',
    },
    {
      mapped: true,
      lat: -33.8698439,
      lon: 151.2082848,
      coordinatePrecision: 'city-only',
    },
    {
      mapped: true,
      lat: -33.8100805,
      lon: 151.1997204,
      coordinatePrecision: 'confirmed',
    },
  ])
  assert.ok(sydney)
  assert.equal(sydney.maxZoom, undefined)
  assert.equal(sydney.bounds.south, -33.8698439)
  assert.equal(sydney.bounds.north, -33.8100805)
  assert.equal(sydney.bounds.west, 151.1997204)
  assert.equal(sydney.bounds.east, 151.2082848)
})

test('garage click priority wins in the Garages dataset and stays last otherwise', () => {
  assert.deepEqual(mapClickPriority('garages'), ['garages', 'sites', 'archaeology', 'parks', 'roads', 'tracks', 'gravel'])
  assert.equal(mapClickPriority('sites').at(-1), 'garages')
})

test('filtered garage resize reframes remaining mapped garages', () => {
  assert.equal(garageListIsFiltered({ garageQ: '9FF', garageCountry: '', garageKind: 'all' }), true)
  assert.equal(garageListIsFiltered({ garageQ: '', garageCountry: 'Germany', garageKind: 'all' }), true)
  assert.equal(garageListIsFiltered({ garageQ: '', garageCountry: '', garageKind: 'specialist' }), true)
  assert.equal(garageListIsFiltered({ garageQ: '', garageCountry: '', garageKind: 'all' }), false)
  assert.equal(garageListIsFiltered({ garageQ: '   ', garageCountry: '', garageKind: 'all' }), false)
  assert.equal(garageListIsFiltered({ garageQ: 'United Kingdom', garageCountry: '', garageKind: 'all' }), true)
  assert.equal(
    shouldReframeFilteredGaragesOnResize({
      activeDataset: 'garages',
      selectedGarageId: '',
      garageListFiltered: garageListIsFiltered({ garageQ: '   ', garageCountry: '', garageKind: 'all' }),
    }),
    false,
  )
  assert.equal(
    shouldReframeFilteredGaragesOnResize({
      activeDataset: 'garages',
      selectedGarageId: '',
      garageListFiltered: true,
    }),
    true,
  )
  assert.equal(
    shouldReframeFilteredGaragesOnResize({
      activeDataset: 'garages',
      selectedGarageId: '',
      garageListFiltered: false,
    }),
    false,
  )
  assert.equal(
    shouldReframeFilteredGaragesOnResize({
      activeDataset: 'garages',
      selectedGarageId: '9ff',
      garageListFiltered: true,
    }),
    false,
  )
  assert.equal(
    shouldFrameMappedGaragesOnListChange({
      garageListChanged: true,
      viewChanged: false,
      regionFitRequested: false,
      garageListFiltered: false,
      hasRegionBounds: true,
    }),
    false,
  )
  assert.equal(
    shouldFrameMappedGaragesOnListChange({
      garageListChanged: true,
      viewChanged: false,
      regionFitRequested: false,
      garageListFiltered: true,
      hasRegionBounds: true,
    }),
    true,
  )
  assert.equal(
    shouldFrameMappedGaragesOnListChange({
      garageListChanged: true,
      viewChanged: false,
      regionFitRequested: false,
      garageListFiltered: false,
      hasRegionBounds: false,
    }),
    true,
  )
  assert.equal(
    shouldFrameMappedGaragesOnListChange({
      garageListChanged: true,
      viewChanged: true,
      regionFitRequested: false,
      garageListFiltered: true,
      hasRegionBounds: true,
    }),
    false,
  )
})

test('failed business match still confirms a house-number street lookup', async () => {
  const seed = {
    id: 'porsche-leipzig',
    name: 'Porsche Leipzig',
    city: 'Leipzig',
    street: 'Porschestraße',
    housenumber: '1',
    country: 'Germany',
    countryCode: 'de',
    countryNames: ['Germany'],
  }
  const result = await geocodeSeed(seed, false, {
    searchGaragePlace: async () => ({ ok: false, reason: 'no business hit' }),
    searchGarageStreetAddress: async () => ({
      ok: true,
      streetAddress: true,
      lat: 51.4098794,
      lon: 12.2953368,
      displayName: 'Porschestraße, Leipzig, Germany',
      house_number: '1',
    }),
    searchGarageTown: async () => ({
      ok: true,
      cityMatch: true,
      lat: 51.34,
      lon: 12.37,
      displayName: 'Leipzig, Germany',
    }),
  })
  assert.equal(result.geo.precision, 'confirmed')
  assert.equal(result.geo.lat, 51.4098794)
  assert.equal(result.geo.lon, 12.2953368)
})

test('street lookup recheck keeps a house_number when the display name omits it', async () => {
  const seed = {
    id: 'porsche-leipzig',
    name: 'Porsche Leipzig',
    city: 'Leipzig',
    street: 'Porschestraße',
    housenumber: '1',
    country: 'Germany',
    countryCode: 'de',
    countryNames: ['Germany'],
  }
  const result = await geocodeSeed(seed, false, {
    searchGaragePlace: async () => ({ ok: false, reason: 'no business hit' }),
    searchGarageStreetAddress: async () => ({
      ok: true,
      streetAddress: true,
      lat: 51.4098794,
      lon: 12.2953368,
      displayName: 'Porschestraße, Leipzig, Germany',
      house_number: '1',
    }),
    searchGarageTown: async () => ({
      ok: true,
      cityMatch: true,
      lat: 51.34,
      lon: 12.37,
      displayName: 'Leipzig, Germany',
    }),
  })
  assert.equal(result.geo.precision, 'confirmed')
  assert.equal(result.geo.lat, 51.4098794)
  assert.equal(result.geo.lon, 12.2953368)
})

test('street lookup does not confirm a street segment without the seed house number', async () => {
  const seed = {
    id: 'porsche-centre-perth',
    name: 'Porsche Centre Perth',
    city: 'Perth',
    street: 'Scarborough Beach Road',
    housenumber: '460',
    district: 'Osborne Park',
    country: 'Australia',
    countryCode: 'au',
    countryNames: ['Australia'],
  }
  const result = await geocodeSeed(seed, false, {
    searchGaragePlace: async () => ({ ok: false, reason: 'no business hit' }),
    searchGarageStreetAddress: async () => ({
      ok: true,
      streetAddress: true,
      lat: -31.9135446,
      lon: 115.8187931,
      displayName: 'Scarborough Beach Road, Osborne Park, Perth, Australia',
      house_number: '',
    }),
    searchGarageTown: async () => ({
      ok: true,
      cityMatch: true,
      lat: -31.9558967,
      lon: 115.8605784,
      displayName: 'Perth, Western Australia, Australia',
    }),
  })
  assert.equal(result.geo.precision, 'city-only')
  assert.equal(result.geo.lat, -31.9558967)
  assert.equal(result.geo.lon, 115.8605784)
})

test('street lookup accepts an Osborne Park house-number hit that omits Perth', async () => {
  const osborneParkHit = {
    display_name: '460, Scarborough Beach Road, Osborne Park, Stirling, Western Australia, 6017, Australia',
    name: 'Scarborough Beach Road',
    lat: '-31.905',
    lon: '115.812',
    address: {
      house_number: '460',
      road: 'Scarborough Beach Road',
      suburb: 'Osborne Park',
      city: 'Stirling',
      state: 'Western Australia',
      postcode: '6017',
      country: 'Australia',
      country_code: 'au',
    },
  }
  assert.equal(garageHitMatchesCity(osborneParkHit, 'Perth'), false)
  const accepted = await searchGarageStreetAddress({
    street: 'Scarborough Beach Road',
    housenumber: '460',
    city: 'Perth',
    district: 'Osborne Park',
    country: 'Australia',
    countryCodes: ['au'],
    countryNames: ['Australia'],
    lookups: {
      nominatimSearch: async () => ({ source: 'nominatim', hits: [osborneParkHit] }),
      photonSearch: async () => ({ source: 'photon', hits: [] }),
    },
  })
  assert.equal(accepted.ok, true)
  assert.equal(accepted.house_number, '460')
  assert.equal(accepted.lat, -31.905)
  assert.equal(accepted.lon, 115.812)

  const streetSegment = await searchGarageStreetAddress({
    street: 'Scarborough Beach Road',
    housenumber: '460',
    city: 'Perth',
    district: 'Osborne Park',
    country: 'Australia',
    countryCodes: ['au'],
    countryNames: ['Australia'],
    lookups: {
      nominatimSearch: async () => ({
        source: 'nominatim',
        hits: [{
          display_name: 'Scarborough Beach Road, Osborne Park, Stirling, Western Australia, Australia',
          name: 'Scarborough Beach Road',
          lat: '-31.9135446',
          lon: '115.8187931',
          address: {
            road: 'Scarborough Beach Road',
            suburb: 'Osborne Park',
            city: 'Stirling',
            country: 'Australia',
            country_code: 'au',
          },
        }],
      }),
      photonSearch: async () => ({ source: 'photon', hits: [] }),
    },
  })
  assert.equal(streetSegment.ok, false)

  const nedlands = await searchGarageStreetAddress({
    street: 'Scarborough Beach Road',
    housenumber: '460',
    city: 'Perth',
    district: 'Osborne Park',
    country: 'Australia',
    countryCodes: ['au'],
    countryNames: ['Australia'],
    lookups: {
      nominatimSearch: async () => ({
        source: 'nominatim',
        hits: [{
          display_name: 'Porsche Centre Perth, 101, Stirling Highway, Nedlands, Perth, Australia',
          name: 'Porsche Centre Perth',
          lat: '-31.9790123',
          lon: '115.80173',
          address: {
            house_number: '101',
            road: 'Stirling Highway',
            suburb: 'Nedlands',
            city: 'Perth',
            country: 'Australia',
            country_code: 'au',
          },
        }],
      }),
      photonSearch: async () => ({ source: 'photon', hits: [] }),
    },
  })
  assert.equal(nedlands.ok, false)
})

test('street lookup falls back to Photon when Nominatim has no house-number hit', async () => {
  const result = await searchGarageStreetAddress({
    street: 'Porschestraße',
    housenumber: '1',
    city: 'Leipzig',
    country: 'Germany',
    countryCodes: ['de'],
    countryNames: ['Germany'],
    lookups: {
      nominatimSearch: async () => ({ source: 'nominatim', hits: [] }),
      photonSearch: async () => ({
        source: 'photon',
        hits: [{
          display_name: 'Porschestraße, Leipzig, Germany',
          name: 'Porschestraße',
          lat: '51.4098794',
          lon: '12.2953368',
          address: {
            country: 'Germany',
            country_code: 'de',
            city: 'Leipzig',
            road: 'Porschestraße',
            house_number: '1',
          },
        }],
      }),
    },
  })
  assert.equal(result.ok, true)
  assert.equal(result.source, 'photon')
  assert.equal(result.house_number, '1')
  assert.equal(result.lat, 51.4098794)
  assert.equal(result.lon, 12.2953368)
})

test('nearby city-mismatched business stays the town city-only pin', async () => {
  const seed = {
    id: 'porsche-centre-mayfair',
    name: 'Porsche Centre Mayfair',
    city: 'London',
    country: 'United Kingdom',
    countryCode: 'gb',
    countryNames: ['United Kingdom'],
  }
  const result = await geocodeSeed(seed, false, {
    searchGaragePlace: async () => ({
      ok: true,
      cityMatch: false,
      businessMatch: true,
      listingMatch: true,
      lat: 51.52,
      lon: -0.16,
      displayName: 'Porsche Centre, Guildford, United Kingdom',
      precision: 'city-only',
    }),
    searchGarageStreetAddress: async () => ({ ok: false, reason: 'no street address hit' }),
    searchGarageTown: async () => ({
      ok: true,
      cityMatch: true,
      lat: 51.5074,
      lon: -0.1278,
      displayName: 'London, United Kingdom',
    }),
  })
  assert.equal(result.geo.ok, true)
  assert.equal(result.geo.precision, 'city-only')
  assert.equal(result.geo.lat, 51.5074)
  assert.equal(result.geo.lon, -0.1278)
  assert.notEqual(result.geo.lat, 51.52)
})

test('nearby named business keeps its coordinates when the street text is missing', async () => {
  const seed = {
    id: 'porsche-zentrum-berlin',
    name: 'Porsche Zentrum Berlin',
    city: 'Berlin',
    street: 'Franklinstraße',
    district: 'Charlottenburg',
    country: 'Germany',
    countryCode: 'de',
    countryNames: ['Germany'],
  }
  const result = await geocodeSeed(seed, false, {
    searchGaragePlace: async () => ({
      ok: true,
      precision: 'city-only',
      cityMatch: true,
      businessMatch: true,
      listingMatch: false,
      countryMismatch: false,
      lat: 52.5210208,
      lon: 13.3264885,
      displayName: 'Porsche Zentrum Berlin, Berlin, Germany',
    }),
    searchGarageStreetAddress: async () => ({ ok: false, reason: 'no street address hit' }),
    searchGarageTown: async () => ({
      ok: true,
      cityMatch: true,
      lat: 52.52,
      lon: 13.405,
      displayName: 'Berlin, Germany',
    }),
  })
  assert.equal(result.geo.ok, true)
  assert.equal(result.geo.precision, 'city-only')
  assert.equal(result.geo.lat, 52.5210208)
  assert.equal(result.geo.lon, 13.3264885)
  assert.notEqual(result.geo.lat, 52.52)
})

test('unmatched street listing stays city-only at the business coordinates', async () => {
  const seed = {
    id: 'porsche-zentrum-berlin',
    name: 'Porsche Zentrum Berlin',
    city: 'Berlin',
    street: 'Franklinstraße',
    district: 'Charlottenburg',
    country: 'Germany',
    countryCode: 'de',
    countryNames: ['Germany'],
  }
  const result = await geocodeSeed(seed, false, {
    searchGaragePlace: async () => ({
      ok: true,
      precision: 'city-only',
      cityMatch: true,
      businessMatch: true,
      listingMatch: false,
      countryMismatch: false,
      lat: 52.457,
      lon: 13.523,
      displayName: 'Porsche Zentrum Berlin, Other Street, Berlin, Germany',
    }),
    searchGarageStreetAddress: async () => ({ ok: false, reason: 'no street address hit' }),
    searchGarageTown: async () => ({
      ok: true,
      cityMatch: true,
      lat: 52.52,
      lon: 13.405,
      displayName: 'Berlin, Germany',
    }),
  })
  assert.equal(result.geo.ok, true)
  assert.equal(result.geo.precision, 'city-only')
  assert.equal(result.geo.lat, 52.457)
  assert.equal(result.geo.lon, 13.523)
  assert.notEqual(result.geo.precision, 'confirmed')
})

test('city-matched business geocode survives a country-mismatched town fallback', async () => {
  const seed = {
    id: 'porsche-zentrum-berlin',
    name: 'Porsche Zentrum Berlin',
    city: 'Berlin',
    street: 'Franklinstraße',
    district: 'Charlottenburg',
    country: 'Germany',
    countryCode: 'de',
    countryNames: ['Germany'],
  }
  const result = await geocodeSeed(seed, false, {
    searchGaragePlace: async () => ({
      ok: true,
      precision: 'city-only',
      cityMatch: true,
      businessMatch: true,
      listingMatch: true,
      countryMismatch: false,
      lat: 52.5210208,
      lon: 13.3264885,
    }),
    searchGarageStreetAddress: async () => ({ ok: false, reason: 'no street address hit' }),
    searchGarageTown: async () => ({
      ok: false,
      countryMismatch: true,
      cityMatch: false,
      reason: 'no hit matched the expected country',
    }),
  })
  assert.equal(result.mismatch, false)
  assert.equal(result.geo.ok, true)
  assert.equal(result.geo.precision, 'city-only')
  assert.equal(result.geo.lat, 52.5210208)
  assert.equal(result.geo.lon, 13.3264885)
})

test('business geocode without a seed city match is not kept', async () => {
  const seed = {
    id: 'porsche-zentrum-berlin',
    name: 'Porsche Zentrum Berlin',
    city: 'Berlin',
    country: 'Germany',
    countryCode: 'de',
    countryNames: ['Germany'],
  }
  const result = await geocodeSeed(seed, false, {
    searchGaragePlace: async () => ({
      ok: true,
      precision: 'city-only',
      cityMatch: false,
      businessMatch: true,
      listingMatch: true,
      countryMismatch: false,
      lat: 52.4,
      lon: 13.1,
    }),
    searchGarageStreetAddress: async () => ({ ok: false, reason: 'no street address hit' }),
    searchGarageTown: async () => ({
      ok: false,
      countryMismatch: false,
      cityMatch: false,
      reason: 'no town hit',
    }),
  })
  assert.equal(result.mismatch, false)
  assert.equal(result.geo.ok, false)
})

test('failed business country mismatch still unmaps when town fallback fails', async () => {
  const seed = {
    id: 'porsche-zentrum-berlin',
    name: 'Porsche Zentrum Berlin',
    city: 'Berlin',
    country: 'Germany',
    countryCode: 'de',
    countryNames: ['Germany'],
  }
  const result = await geocodeSeed(seed, false, {
    searchGaragePlace: async () => ({
      ok: false,
      countryMismatch: true,
      cityMatch: false,
      reason: 'no hit matched the expected country',
    }),
    searchGarageStreetAddress: async () => ({ ok: false, reason: 'no street address hit' }),
    searchGarageTown: async () => ({
      ok: false,
      countryMismatch: true,
      cityMatch: false,
      reason: 'no hit matched the expected country',
    }),
  })
  assert.equal(result.mismatch, true)
  assert.equal(result.geo.ok, false)
})

test('failed street-address lookup stays city-only', async () => {
  const seed = {
    id: 'porsche-centre-perth',
    name: 'Porsche Centre Perth',
    city: 'Perth',
    street: 'Scarborough Beach Road',
    housenumber: '460',
    district: 'Osborne Park',
    country: 'Australia',
    countryCode: 'au',
    countryNames: ['Australia'],
  }
  const result = await geocodeSeed(seed, false, {
    searchGaragePlace: async () => ({ ok: false, reason: 'no business hit' }),
    searchGarageStreetAddress: async () => ({ ok: false, streetAddress: true, reason: 'no street address hit' }),
    searchGarageTown: async () => ({
      ok: true,
      cityMatch: true,
      lat: -31.9558967,
      lon: 115.8605784,
      displayName: 'Perth, Western Australia, Australia',
    }),
  })
  assert.equal(result.geo.precision, 'city-only')
  assert.equal(result.geo.lat, -31.9558967)
  assert.equal(result.geo.lon, 115.8605784)
})

test('stacked garage map hits keep every unique listing id', () => {
  assert.deepEqual(
    uniqueGarageHitIds([
      { properties: { id: 'pr-technology' } },
      { properties: { id: 'porsche-centre-sydney-south' } },
      { properties: { id: 'autohaus-hamilton' } },
      { properties: { id: 'pr-technology' } },
    ]),
    ['pr-technology', 'porsche-centre-sydney-south', 'autohaus-hamilton'],
  )
  assert.deepEqual(uniqueGarageHitIds([{ properties: { id: 'porsche-centre-willoughby' } }]), [
    'porsche-centre-willoughby',
  ])
})

test('stacked garage chooser clears when the map moves', () => {
  const chooser = {
    ids: ['pr-technology', 'porsche-centre-sydney-south', 'autohaus-hamilton'],
    x: 492,
    y: 728,
  }
  const camera = { zoom: 12.4, lng: 151.2082848, lat: -33.8698439 }
  assert.deepEqual(garageChooserAfterCameraChange(chooser, camera, camera), chooser)
  assert.equal(garageChooserAfterCameraChange(chooser, camera, { ...camera, zoom: 11.2 }), null)
  assert.equal(garageChooserAfterCameraChange(chooser, camera, { ...camera, lng: 151.21 }), null)
  assert.equal(garageChooserAfterCameraChange(null, camera, { ...camera, zoom: 11.2 }), null)
})

test('garagesInArea uses mapped points only and orders by distance', () => {
  const area = { lat: 50.787, lon: 4.314, name: 'Brussels', km: 20 }
  const result = garagesInArea(sampleGarages, area)
  assert.deepEqual(result.map((row) => row.id), ['porsche-centre-brussels'])
  const overlay = garageCollection(sampleGarages, 'porsche-centre-brussels')
  assert.equal(overlay.features.length, 3)
  assert.equal(overlay.features.some((feature) => feature.properties.id === 'unmapped-specialist'), false)
  assert.equal(GARAGE_COLOR, '#8a3d2f')
})

test('trip keys and server sanitizer keep Garage stops', () => {
  assert.equal(garagePlaceKey('porsche-centre-brussels'), 'garage:porsche-centre-brussels')
  const cleaned = sanitizeTravelState({
    trips: [
      {
        id: 'trip-1',
        name: 'Garage run',
        stops: [
          {
            key: 'garage:porsche-centre-brussels',
            name: 'Porsche Centre Brussels',
            kind: 'Garage',
            url: '',
          },
        ],
      },
    ],
  })
  assert.equal(cleaned.trips[0].stops[0].kind, 'Garage')
  const cityOnly = sanitizeTravelState({
    trips: [
      {
        id: 'trip-2',
        name: 'City garage',
        stops: [
          {
            key: 'garage:centre-porsche-paris-16',
            name: 'Centre Porsche Paris 16',
            kind: 'Garage',
            url: '',
            point: { lat: 48.86, lon: 2.27 },
            locationPrecision: 'city-only',
          },
        ],
      },
    ],
  })
  assert.equal(cityOnly.trips[0].stops[0].locationPrecision, 'city-only')
})

test('garage trip-search add keeps city, city-only precision, and town maps query', () => {
  let state = createEmptyPersonalState()
  const created = createTrip(state, 'Perth run')
  state = addStopToTrip(created.state, created.trip.id, {
    key: garagePlaceKey('porsche-centre-perth'),
    name: 'Porsche Centre Perth',
    kind: 'Garage',
    city: 'Perth',
    point: { lat: -31.9558967, lon: 115.8605784 },
    url: '',
    locationPrecision: 'city-only',
  })
  const stop = state.trips[0].stops[0]
  assert.equal(stop.city, 'Perth')
  assert.equal(stop.locationPrecision, 'city-only')
  assert.equal(state.savedPlaces[0].city, 'Perth')
  const links = buildExternalStopLinks(stop)
  assert.match(links.googleMaps, /Porsche%20Centre%20Perth%2C%20Perth/)
  assert.match(links.appleMaps, /Porsche%20Centre%20Perth%2C%20Perth/)
  assert.match(links.openStreetMap, /Porsche%20Centre%20Perth%2C%20Perth/)
})

test('selected road labels skip non-finite coordinates', () => {
  const road = {
    id: 'null-pass',
    name: 'Null Pass',
    representative: { lat: null, lon: null },
    start: { name: 'A', lat: null, lon: 8.1 },
    end: { name: 'B', lat: 46.2, lon: null },
  }
  const empty = selectedLabelCollection([], '', null, [], '', [], '', [road], 'null-pass')
  assert.equal(empty.features.length, 0)

  const fallback = selectedLabelCollection(
    [],
    '',
    null,
    [],
    '',
    [],
    '',
    [{
      ...road,
      start: { name: 'A', lat: 46.1, lon: 8.1 },
    }],
    'null-pass',
  )
  assert.equal(fallback.features.length, 1)
  assert.deepEqual(fallback.features[0].geometry.coordinates, [8.1, 46.1])
})
