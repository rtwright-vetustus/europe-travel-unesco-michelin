export type ArchaeologyHitAction = 'preview' | 'select'

export function resolveExpandedArchaeologyHit(options: {
  isExpanded: boolean
  siteFound: boolean
  hasPointGeometry: boolean
}): ArchaeologyHitAction {
  if (options.isExpanded && options.siteFound && options.hasPointGeometry) {
    return 'preview'
  }
  return 'select'
}
