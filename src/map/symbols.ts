import type { Site } from '../data/types'

export type SymbolKind = 'architectural' | 'archaeological' | 'natural' | 'neutral'
export type SiteCategory = 'Cultural' | 'Natural' | 'Mixed'

export const SYMBOL_KINDS: readonly SymbolKind[] = [
  'architectural',
  'archaeological',
  'natural',
  'neutral',
] as const

export const SYMBOL_LABELS: Record<SymbolKind, string> = {
  architectural: 'Architectural heritage',
  archaeological: 'Archaeological site',
  natural: 'Natural heritage',
  neutral: 'Heritage site',
}

export const CATEGORY_COLOR: Record<SiteCategory, string> = {
  Cultural: '#c46632',
  Natural: '#268361',
  Mixed: '#7661aa',
}

export const PARK_COLOR = '#537525'
export const ARCHAEOLOGY_COLOR = '#7c4d12'
export const ROAD_COLOR = '#2a5f8a'
export const GARAGE_COLOR = '#8a3d2f'
export const GRAVEL_COLOR = '#8a5a2a'
export const TRACK_COLOR = '#9a3412'
export const CLUSTER_COLOR = '#163e5a'
export const DANGER_COLOR = '#c12d3f'
export const SELECTED_RING_COLOR = '#112e43'
export const SELECTED_ACCENT_COLOR = '#f4ce85'

const ARCHAEOLOGICAL_NAME_RE =
  /\b(archaeolog\w*|prehistoric|ruins?|ancient\s+(?:city|town|village|settlement|thebes|kourion|olympia)|neolithic|megalith\w*|dolmen\w*|tumul\w*|limes|frontiers?\s+of\s+the\s+roman|pala?eolithic|cave\w*|rock\s+(?:art|drawings?|carvings?|paintings?)|pile\s+dwellings?|necropol\w*|burial\w*|tomb\w*|graveyard\w*|amphitheatre\w*|forum|pompeii|herculaneum|acropolis|delphi|olympia|mycenae|tiryns|epidaurus|delos|stonehenge|avebury|nuragh\w*|petroglyph\w*|cairn\w*|mound\w*|pueblo|mesa\s+verde|chaco|cahokia|madara\s+rider|writing-on-stone|buffalo\s+jump|l[’']anse\s+aux\s+meadows|s\s+g\s+ang\s+gwaay|troy|ephesus|paestum|agrigento|syracuse|hadrian[’']s\s+wall|antonine\s+wall|roman\s+(?:monuments?|theatre|walls?|ruins?|remains|fort)|etruscan|minoan|mycenaean|chalcolithic|bronze\s+age|iron\s+age|viking\s+age\s+ring|runic\s+stones|jelling|skara\s+brae|br[uú]\s+na\s+b[oó]inne)\b/i

const ARCHITECTURAL_NAME_RE =
  /\b(palace\w*|castle\w*|cathedral\w*|church\w*|tserkvas?|abbey|abbeys|monaster\w*|basilica\w*|citadel\w*|fort(?:ress)?(?:es|s)?|defen[cs]e|tower\w*|bridge\w*|canal\w*|aqueduct\w*|historic\s+(?:centre|center|town|city|village|ensemble|area|district|quarter|wall|monuments?)|old\s+(?:town|city|bridge)|walled\s+(?:town|city)|architect\w*|belfr\w*|ch[aâ]teau\w*|villa\w*|residence\w*|kremlin|synagogue\w*|mosque\w*|sanctuar\w*|chapel\w*|baptister\w*|house\w*|mansion\w*|universit\w*|museum\w*|opera|theatre|theater|hall\w*|factor\w*|mill\w*|mine\w*|mining|industrial|ironworks|saltworks|railway\w*|viaduct\w*|lighthouse\w*|harbou?r\w*|port\s+of|dockyard\w*|spa\s+towns?|grand-place|column\s+in|garden\w*|royal\s+(?:domain|botanic|estate|site)|city\s+of|town\s+of|venice|florence|bruges|segovia|toledo|salamanca|siena|pisa|vatican|alhambra|escorial|versailles|fontainebleau|sch[oö]nbrunn|sanssouci|blenheim|westminster|edinburgh|bath|mont-saint-michel|chartres|reims|bourges|amiens|notre-dame|bauhaus|gaud[ií]|horta|le\s+corbusier|frank\s+lloyd\s+wright|statue\s+of\s+liberty|independence\s+hall|monticello|qu[eé]bec|lunenburg|rideau|wooden\s+churches|painted\s+churches|stave\s+church|medina|alcabaza|alc[aá]zar|hospitium|observatory|hospital\s+de)\b/i

const ARCHAEOLOGICAL_DESC_RE =
  /\b(archaeological\s+(?:site|area|ensemble|remains|park|excavations?)|prehistoric\s+(?:settlement|site|monument|art|rock)|neolithic|pala?eolithic|megalithic|roman\s+(?:empire|frontier|ruins|amphitheatre|city|town)|excavat(?:ed|ions?)|burial\s+mounds?|rock\s+art)\b/i

const ARCHITECTURAL_DESC_RE =
  /\b(palace|cathedral|castle|monastery|abbey|fortress|citadel|basilica|historic\s+centre|medieval\s+(?:town|city)|renaissance\s+(?:city|town|architecture)|baroque\s+(?:architecture|ensemble|palace)|gothic\s+(?:cathedral|architecture)|architectural\s+(?:ensemble|masterpiece|monument|work)|masterpiece\s+of\s+[\w\s]+architecture)\b/i

const NATURAL_SIGNAL_RE =
  /\b(national\s+park|nature\s+reserve|biosphere|forest\w*|glacier\w*|fjord\w*|volcan\w*|mountain\w*|canyon\w*|reef\w*|wetland\w*|delta|lagoon\w*|marine|wilderness|karst|dolomites|alps|pyrenees|carpathians|geopark|fossil\s+site|coast\w*)\b/i

export function normalizeCategory(category: string | undefined | null): SiteCategory {
  if (category === 'Natural' || category === 'Mixed' || category === 'Cultural') return category
  return 'Cultural'
}

export function classifySiteSymbol(
  site: Pick<Site, 'name' | 'category'> & Partial<Pick<Site, 'shortDescription'>>,
): SymbolKind {
  const category = site.category ?? ''
  const name = (site.name ?? '').trim()
  const desc = (site.shortDescription ?? '').trim()

  if (category === 'Natural') return 'natural'

  // Explicit signals in the property name take priority
  if (ARCHAEOLOGICAL_NAME_RE.test(name)) return 'archaeological'
  if (ARCHITECTURAL_NAME_RE.test(name)) return 'architectural'

  // Secondary check against concise UNESCO description
  if (ARCHAEOLOGICAL_DESC_RE.test(desc)) return 'archaeological'
  if (ARCHITECTURAL_DESC_RE.test(desc)) return 'architectural'

  // Mixed properties with clear natural prominence
  if (category === 'Mixed' && (NATURAL_SIGNAL_RE.test(name) || NATURAL_SIGNAL_RE.test(desc))) {
    return 'natural'
  }

  return 'neutral'
}

export function symbolIconId(
  kind: SymbolKind,
  category: string,
  danger: boolean,
  selected: boolean,
): string {
  const normalized = normalizeCategory(category).toLowerCase()
  return `site-${kind}-${normalized}-${danger ? 'danger' : 'std'}-${selected ? 'sel' : 'base'}`
}

export type ClusterBreakdown = {
  total: number
  cultural: number
  natural: number
  mixed: number
  danger: number
  dominant: SiteCategory | 'multi'
}

export function summarizeCluster(props: Record<string, unknown> | null | undefined): ClusterBreakdown {
  const total = Number(props?.point_count ?? 0)
  const cultural = Number(props?.culturalCount ?? 0)
  const natural = Number(props?.naturalCount ?? 0)
  const mixed = Number(props?.mixedCount ?? 0)
  const danger = Number(props?.dangerCount ?? 0)

  let dominant: SiteCategory | 'multi' = 'multi'
  if (total > 0) {
    if (natural === total || natural / total >= 0.75) dominant = 'Natural'
    else if (cultural === total || cultural / total >= 0.75) dominant = 'Cultural'
    else if (mixed === total || mixed / total >= 0.75) dominant = 'Mixed'
  }

  return { total, cultural, natural, mixed, danger, dominant }
}

export function formatClusterBreakdown(breakdown: ClusterBreakdown): string {
  const parts: string[] = []
  if (breakdown.cultural > 0) parts.push(`${breakdown.cultural} Cultural`)
  if (breakdown.natural > 0) parts.push(`${breakdown.natural} Natural`)
  if (breakdown.mixed > 0) parts.push(`${breakdown.mixed} Mixed`)
  if (breakdown.danger > 0) parts.push(`${breakdown.danger} in danger`)
  const head = `${breakdown.total} ${breakdown.total === 1 ? 'site' : 'sites'}`
  return parts.length ? `${head} · ${parts.join(' · ')}` : head
}
