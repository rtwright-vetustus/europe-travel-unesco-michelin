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
  return {
    loop: Boolean(override.loop || road.loop),
    startName,
    endName,
    viaNames,
  }
}
