import type { Dataset } from '../data/types.ts'

/**
 * Map click order. The active dataset wins. Outside the roads dataset the
 * remaining order is site, then park, then road, with archaeology kept between
 * sites and parks so existing heritage clicks stay stable.
 */
export function mapClickPriority(active: Dataset): Dataset[] {
  if (active === 'roads') return ['roads', 'sites', 'archaeology', 'parks', 'gravel', 'garages']
  if (active === 'gravel') return ['gravel', 'sites', 'archaeology', 'parks', 'roads', 'garages']
  if (active === 'garages') return ['garages', 'sites', 'archaeology', 'parks', 'roads', 'gravel']
  const fallback: Dataset[] = ['sites', 'archaeology', 'parks', 'roads', 'gravel', 'garages']
  return [active, ...fallback.filter((item) => item !== active)]
}
