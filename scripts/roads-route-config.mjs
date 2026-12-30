/**
 * Required via points for loops, multi-stop rows, and named passes.
 * Spreadsheet start/end alone is not trusted as the named road.
 */
export const ROAD_ROUTE_CONFIG = Object.freeze({
  'furka-grimsel': {
    startName: 'Realp',
    viaNames: ['Gletsch'],
    endName: 'Innertkirchen',
  },
  'sella-ronda': {
    loop: true,
    startName: 'Canazei',
    viaNames: ['Passo Sella', 'Passo Gardena', 'Corvara', 'Passo Campolongo', 'Passo Pordoi'],
    endName: 'Canazei',
  },
  'rossfeld-panorama-road': {
    loop: true,
    startName: 'Rossfeld',
    viaNames: ['Oberau'],
    endName: 'Rossfeld',
  },
  'ss65-futa-raticosa': {
    viaNames: ['Passo della Raticosa', 'Passo della Futa'],
  },
  'n-625-ponton-los-beyos': {
    viaNames: ['Puerto del Pontón', 'Los Beyos'],
  },
  'd918-aubisque-soulor': {
    viaNames: ['Col d\'Aubisque', 'Col du Soulor'],
  },
  'n-260-eje-pirenaico-central': {
    viaNames: ['Campo', 'Aínsa', 'Broto'],
  },
  'dn7c-transfagarasan': {
    viaNames: ['Vidraru', 'Bâlea Cascadă', 'Bâlea Lac'],
  },
  'gaularfjellet-scenic-route': {
    viaNames: ['Gaularfjellet'],
  },
  'a93-a939-snow-roads': {
    viaNames: ['Glenshee', 'Braemar', 'Cock Bridge', 'Lecht', 'Tomintoul'],
  },
  'l188-silvretta-high-alpine-road': {
    viaNames: ['Bielerhöhe'],
  },
  'sp92-mount-etna': {
    viaNames: ['Rifugio Sapienza'],
  },
  'a-397-ronda-road': {
    viaNames: ['Puerto del Madroño'],
  },
  'ss17bis-campo-imperatore': {
    viaNames: ['Campo Imperatore'],
  },
  'col-du-marchairuz': {
    viaNames: ['Col du Marchairuz', 'Saint-George'],
  },
  'ss45-val-trebbia': {
    viaNames: ['Ottone'],
  },
  'road-203-predel-pass': {
    viaNames: ['Passo del Predil'],
  },
  'ss125-orientale-sarda': {
    viaNames: ['Genna Silana'],
  },
  'susten-pass': {
    viaNames: ['Susten Pass'],
  },
  'stelvio-pass': {
    startName: 'Prato allo Stelvio',
    startPoint: { name: 'Prato allo Stelvio', lat: 46.6194, lon: 10.5917 },
    viaNames: ['Trafoi', 'Passo dello Stelvio'],
    viaPoints: [
      { name: 'Trafoi hairpins', lat: 46.5564, lon: 10.5128 },
      { name: 'Franzenshöhe', lat: 46.532981, lon: 10.481241 },
      { name: 'Passo dello Stelvio', lat: 46.5286, lon: 10.4527 },
    ],
    endName: 'Bormio',
    endPoint: { name: 'Bormio', lat: 46.4681, lon: 10.3722 },
  },
  'trollstigen': {
    viaNames: ['Trollstigen'],
    viaPoints: [
      { name: 'Trollstigen visitor centre', lat: 62.4567, lon: 7.6672 },
    ],
  },
  'black-forest-high-road': {
    viaNames: ['Bühlerhöhe', 'Mummelsee', 'Ruhestein'],
  },
  'evo-triangle': {
    loop: true,
    startName: 'Cerrigydrudion',
    startPoint: { name: 'Cerrigydrudion', lat: 53.025836, lon: -3.561769 },
    viaNames: ['Pentrefoelas', 'Llyn Brenig'],
    viaPoints: [
      { name: 'Pentrefoelas', lat: 53.048776, lon: -3.677097 },
      { name: 'A543 towards Llyn Brenig', lat: 53.0863, lon: -3.6237 },
      { name: 'B4501 by Llyn Brenig', lat: 53.0743, lon: -3.5481 },
    ],
    endName: 'Cerrigydrudion',
    endPoint: { name: 'Cerrigydrudion', lat: 53.025836, lon: -3.561769 },
  },
  'black-mountain-pass': {
    viaNames: ['Llangadog', 'Tro Gwcw'],
    viaPoints: [
      { name: 'Llangadog', lat: 51.93783, lon: -3.88032 },
      { name: 'Tro Gwcw', lat: 51.8578726, lon: -3.8544694 },
    ],
  },
  'north-coast-500': {
    loop: true,
    startName: 'Inverness',
    viaNames: ['Applecross', 'Ullapool', 'Durness', "John o' Groats", 'Wick'],
    endName: 'Inverness',
  },
  'targa-florio-circuit': {
    loop: true,
    startName: 'Cerda',
    viaNames: ['Caltavuturo', 'Collesano', 'Campofelice di Roccella'],
    endName: 'Cerda',
  },
  'atlantic-ocean-road': {
    startName: 'Vevang',
    viaNames: ['Storseisundet Bridge'],
    viaPoints: [
      { name: 'Storseisundet Bridge', lat: 63.0166, lon: 7.3544 },
    ],
    endName: 'Kårvåg',
  },
  'stuttgart-porsche-loop': {
    loop: true,
    startName: 'Porscheplatz',
    startPoint: { name: 'Porscheplatz', lat: 48.8342, lon: 9.1522 },
    viaNames: ['Schloss Solitude', 'Weissach'],
    viaPoints: [
      { name: 'North of Zuffenhausen', lat: 48.8920, lon: 9.1920 },
      { name: 'Schloss Solitude', lat: 48.7872, lon: 9.0847 },
      { name: 'Weissach', lat: 48.8467, lon: 8.9283 },
      { name: 'South of Weissach', lat: 48.7780, lon: 8.9350 },
    ],
    endName: 'Porscheplatz',
    endPoint: { name: 'Porscheplatz', lat: 48.8342, lon: 9.1522 },
  },
  'sa-calobra': {
    startName: 'Coll dels Reis',
    startPoint: { name: 'Coll dels Reis', lat: 39.81609, lon: 2.82417 },
    viaNames: ['Nus de sa Corbata'],
    viaPoints: [
      { name: 'Nus de sa Corbata', lat: 39.83227, lon: 2.81572 },
      { name: 'MA-2141 descent', lat: 39.83922, lon: 2.80559 },
    ],
    endName: 'Sa Calobra',
    endPoint: { name: 'Sa Calobra', lat: 39.84807, lon: 2.79868 },
  },
  'route-napoleon': {
    startName: 'Grasse',
    viaNames: ['Castellane', 'Digne-les-Bains', 'Gap', 'Corps'],
    viaPoints: [
      { name: 'Castellane', lat: 43.8465, lon: 6.5134 },
      { name: 'Digne-les-Bains', lat: 44.0918, lon: 6.2346 },
      { name: 'Gap', lat: 44.5612, lon: 6.0821 },
      { name: 'Corps', lat: 44.8186, lon: 5.9483 },
    ],
    endName: 'Grenoble',
  },
  'furka-grimsel-susten-loop': {
    loop: true,
    startName: 'Andermatt',
    viaNames: ['Realp', 'Furka Pass', 'Gletsch', 'Grimsel Pass', 'Innertkirchen', 'Susten Pass', 'Wassen'],
    endName: 'Andermatt',
  },
  'route-des-grandes-alpes': {
    startName: 'Thonon-les-Bains',
    viaNames: ["Col de l'Iseran", 'Col du Galibier', "Col d'Izoard", 'Col de la Cayolle'],
    endName: 'Nice',
  },
  'great-dolomites-road': {
    startName: 'Bolzano',
    startPoint: { name: 'Bolzano', lat: 46.4983, lon: 11.3548 },
    viaNames: ['Passo Costalunga', 'Passo Pordoi', 'Passo Falzarego'],
    endName: "Cortina d'Ampezzo",
    endPoint: { name: "Cortina d'Ampezzo", lat: 46.5405, lon: 12.1357 },
  },
  'isle-of-man-tt-mountain-course': {
    loop: true,
    startName: 'Douglas',
    viaNames: ['Ballacraine', 'Kirk Michael', 'Ramsey', 'Snaefell'],
    viaPoints: [
      { name: 'Ballacraine', lat: 54.20319, lon: -4.6295092 },
      { name: 'Kirk Michael', lat: 54.2847452, lon: -4.5881535 },
      { name: 'Ramsey', lat: 54.3216912, lon: -4.38252 },
      { name: 'Bungalow, Snaefell', lat: 54.251441, lon: -4.463107 },
    ],
    endName: 'Douglas',
  },
  'nurburgring-nordschleife': {
    loop: true,
    startName: 'Nürburgring Nordschleife',
    startPoint: { name: 'Nürburgring Nordschleife', lat: 50.3356, lon: 6.9475 },
    viaNames: ['Hatzenbach', 'Karussell', 'Pflanzgarten'],
    viaPoints: [
      { name: 'Hatzenbach', lat: 50.3379, lon: 6.9390 },
      { name: 'Flugplatz', lat: 50.3786, lon: 6.9486 },
      { name: 'Karussell', lat: 50.3717, lon: 6.9858 },
      { name: 'Pflanzgarten', lat: 50.3638, lon: 7.0005 },
      { name: 'Döttinger Höhe', lat: 50.3487, lon: 6.9728 },
    ],
    endName: 'Nürburgring Nordschleife',
    endPoint: { name: 'Nürburgring Nordschleife', lat: 50.3356, lon: 6.9475 },
  },
})

export const PLACE_QUERY_OVERRIDES = Object.freeze({
  'Beaufort|France': 'Beaufort, Savoie, France',
  'Castel del Monte|Italy': "Castel del Monte, Abruzzo, Italy",
  'San Marcello|Italy': 'San Marcello Pistoiese, Italy',
  'Caprile|Italy': 'Caprile, Alleghe, Italy',
  'Susa|Italy': 'Susa, Piemonte, Italy',
  'Susa|France': 'Susa, Piemonte, Italy',
  'Aosta|Italy': 'Aosta, Italy',
  'Aosta|Switzerland': 'Aosta, Italy',
  'Prats-de-Mollo|France': 'Prats-de-Mollo-la-Preste, France',
  'Prats-de-Mollo|Spain': 'Prats-de-Mollo-la-Preste, France',
  'San Pedro de Alcántara|Spain': 'San Pedro de Alcántara, Marbella, Spain',
  'Senj|Croatia': 'Senj, Ličko-senjska, Croatia',
  'Bière|Switzerland': 'Bière, Vaud, Switzerland',
  'Santa Maria|Switzerland': 'Santa Maria Val Müstair, Switzerland',
  'Puerto Ventana|Spain': 'Puerto de Ventana, Asturias, Spain',
  'Garli|Norway': 'Garli, Innlandet, Norway',
  'Gex|France': 'Gex, Ain, France',
  'Iselle|Switzerland': 'Iselle, Italy',
  'Iselle|Italy': 'Iselle, Italy',
  'Passo Rollo|Italy': 'Passo Rolle, Italy',
  'Julier Pass|Switzerland': 'Julierpass, Switzerland',
  'Gotthard Pass|Switzerland': 'Passo del San Gottardo, Switzerland',
  'Predel Pass|Slovenia': 'Passo del Predil, Italy',
  'Predel Pass|Italy': 'Passo del Predil, Italy',
  'Road 203 Predel Pass|Slovenia': 'Passo del Predil, Italy',
  'Road 203 Predel Pass|Italy': 'Passo del Predil, Italy',
  'Rossfeld|Germany': 'Rossfeld, Berchtesgaden, Germany',
  'Passo Brocon|Italy': 'Passo Brocon, Canal San Bovo, Italy',
  'Campeã|Portugal': 'Campeã, Vila Real, Portugal',
  'Florac|France': 'Florac, Lozère, France',
  'Saint-Jean-du-Gard|France': 'Saint-Jean-du-Gard, Gard, France',
  'Bobbio|Italy': 'Bobbio, Piacenza, Italy',
  'Campo Imperatore|Italy': 'Campo Imperatore, Abruzzo, Italy',
  'Oberau|Germany': 'Oberau, Berchtesgaden, Germany',
  'Cock Bridge|United Kingdom': 'Cock Bridge, Aberdeenshire, United Kingdom',
  'Lecht|United Kingdom': 'Lecht, Aberdeenshire, United Kingdom',
  'Lukovo Šugarje|Croatia': 'Lukovo Šugarje, Croatia',
  'Saint-George|Switzerland': 'Saint-George, Vaud, Switzerland',
  'Prato allo Stelvio|Italy': 'Prato allo Stelvio, Italy',
  'Trafoi|Italy': 'Trafoi, Stelvio, Italy',
  'Passo dello Stelvio|Italy': 'Passo dello Stelvio, Italy',
  'Bormio|Italy': 'Bormio, Italy',
  'Trollstigen|Norway': 'Trollstigen, Rauma, Norway',
  'Åndalsnes|Norway': 'Åndalsnes, Norway',
  'Valldal|Norway': 'Valldal, Norway',
  'Bühlerhöhe|Germany': 'Bühlerhöhe, Bühl, Germany',
  'Mummelsee|Germany': 'Mummelsee, Seebach, Germany',
  'Ruhestein|Germany': 'Ruhestein, Baiersbronn, Germany',
  'Cerrigydrudion|United Kingdom': 'Cerrigydrudion, Conwy, United Kingdom',
  'Pentrefoelas|United Kingdom': 'Pentrefoelas, Conwy, United Kingdom',
  'Llyn Brenig|United Kingdom': 'Llyn Brenig, Conwy, United Kingdom',
  'Llandovery|United Kingdom': 'Llandovery, Carmarthenshire, United Kingdom',
  'Llangadog|United Kingdom': 'Llangadog, Carmarthenshire, United Kingdom',
  'Black Mountain|United Kingdom': 'Black Mountain, Carmarthenshire, United Kingdom',
  'Brynamman|United Kingdom': 'Brynamman, Carmarthenshire, United Kingdom',
  'Applecross|United Kingdom': 'Applecross, Highland, United Kingdom',
  'Ullapool|United Kingdom': 'Ullapool, Highland, United Kingdom',
  'Durness|United Kingdom': 'Durness, Highland, United Kingdom',
  "John o' Groats|United Kingdom": "John o' Groats, Highland, United Kingdom",
  'Wick|United Kingdom': 'Wick, Highland, United Kingdom',
  'Inverness|United Kingdom': 'Inverness, Highland, United Kingdom',
  'Cerda|Italy': 'Cerda, Palermo, Italy',
  'Caltavuturo|Italy': 'Caltavuturo, Palermo, Italy',
  'Collesano|Italy': 'Collesano, Palermo, Italy',
  'Campofelice di Roccella|Italy': 'Campofelice di Roccella, Palermo, Italy',
  'Vevang|Norway': 'Vevang, Hustadvika, Norway',
  'Kårvåg|Norway': 'Kårvåg, Norway',
  'Storseisundet Bridge|Norway': 'Storseisundbrua, Norway',
  'Porscheplatz|Germany': 'Porscheplatz, Stuttgart, Germany',
  'Schloss Solitude|Germany': 'Schloss Solitude, Stuttgart, Germany',
  'Weissach|Germany': 'Weissach, Böblingen, Germany',
  'Coll dels Reis|Spain': 'Coll dels Reis, Escorca, Spain',
  'Nus de sa Corbata|Spain': 'Nus de sa Corbata, Mallorca, Spain',
  'Sa Calobra|Spain': 'Sa Calobra, Escorca, Spain',
  'Digne-les-Bains|France': 'Digne-les-Bains, France',
  'Castellane|France': 'Castellane, Alpes-de-Haute-Provence, France',
  'Gap|France': 'Gap, Hautes-Alpes, France',
  'Grenoble|France': 'Grenoble, Isère, France',
  'Andermatt|Switzerland': 'Andermatt, Switzerland',
  'Furka Pass|Switzerland': 'Furkapass, Switzerland',
  'Grimsel Pass|Switzerland': 'Grimselpass, Switzerland',
  'Thonon-les-Bains|France': "Thonon-les-Bains, France",
  "Col de l'Iseran|France": "Col de l'Iseran, France",
  'Col du Galibier|France': 'Col du Galibier, France',
  "Col d'Izoard|France": "Col d'Izoard, France",
  'Col de la Cayolle|France': 'Col de la Cayolle, France',
  'Passo Costalunga|Italy': 'Passo Costalunga, Italy',
  'Passo Pordoi|Italy': 'Passo Pordoi, Italy',
  'Passo Falzarego|Italy': 'Passo Falzarego, Italy',
  "Cortina d'Ampezzo|Italy": "Cortina d'Ampezzo, Italy",
  'Douglas|Isle of Man': 'Douglas, Isle of Man',
  'Douglas|United Kingdom': 'Douglas, Isle of Man',
  'Ballacraine|Isle of Man': 'Ballacraine, Isle of Man',
  'Ballacraine|United Kingdom': 'Ballacraine, Isle of Man',
  'Kirk Michael|Isle of Man': 'Kirk Michael, Isle of Man',
  'Kirk Michael|United Kingdom': 'Kirk Michael, Isle of Man',
  'Ramsey|Isle of Man': 'Ramsey, Isle of Man',
  'Ramsey|United Kingdom': 'Ramsey, Isle of Man',
  'Snaefell|Isle of Man': 'Snaefell, Isle of Man',
  'Snaefell|United Kingdom': 'Snaefell, Isle of Man',
  'Nürburgring Nordschleife|Germany': 'Nürburgring Nordschleife, Nürburg, Germany',
  'Hatzenbach|Germany': 'Hatzenbach, Nürburgring, Germany',
  'Karussell|Germany': 'Karussell, Nürburgring, Germany',
  'Pflanzgarten|Germany': 'Pflanzgarten, Nürburgring, Germany',
})

export function placeQueryOverride(place, countryName) {
  return PLACE_QUERY_OVERRIDES[`${place}|${countryName}`] || ''
}

export function namedPassVia(roadName) {
  const name = String(roadName || '').trim()
  const stripped = name
    .replace(/^(?:road\s+\d+\s+)?(?:[A-Z]{1,5}[-/]?[0-9][A-Z0-9./-]*\s+)+/i, '')
    .replace(/\s*\(.*\)\s*$/, '')
    .trim()
  if (/\b(pass|passo|col|colle|collada|puerto|alto|port|joch)\b/i.test(stripped) || /joch$/i.test(stripped)) {
    return stripped
  }
  return ''
}

export function routePlanForRoad(road) {
  const override = ROAD_ROUTE_CONFIG[road.id] || {}
  const startName = override.startName || road.startName
  const endName = override.endName || road.endName
  const viaNames = []
  const seen = new Set()
  const addVia = (name) => {
    const trimmed = String(name || '').trim()
    if (!trimmed) return
    const key = trimmed.toLowerCase()
    if (seen.has(key)) return
    if (key === String(startName || '').toLowerCase() || key === String(endName || '').toLowerCase()) return
    seen.add(key)
    viaNames.push(trimmed)
  }
  for (const name of road.viaNames || []) addVia(name)
  for (const name of override.viaNames || []) addVia(name)
  if (!override.viaNames && !road.loop) addVia(namedPassVia(road.name))
  const viaPoints = Array.isArray(override.viaPoints)
    ? override.viaPoints.map(finiteNamedPoint).filter(Boolean)
    : []
  return {
    loop: Boolean(override.loop || road.loop),
    startName,
    endName,
    viaNames,
    viaPoints,
    startPoint: finiteNamedPoint(override.startPoint),
    endPoint: finiteNamedPoint(override.endPoint),
  }
}

function finiteNamedPoint(point) {
  const lat = Number(point?.lat)
  const lon = Number(point?.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return {
    name: String(point?.name || '').trim() || 'Via',
    lat,
    lon,
  }
}
