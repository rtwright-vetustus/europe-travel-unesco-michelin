import type { Dataset } from '../data/types.ts'

/**
 * Map click order. The active dataset wins. Outside the roads dataset the
 * remaining order is site, then park, then road, with archaeology kept between
 * sites and parks so existing heritage clicks stay stable.
 */
export function mapClickPriority(active: Dataset): Dataset[] {
  if (active === 'tracks') return ['tracks', 'sites', 'archaeology', 'parks', 'roads', 'gravel', 'garages']
  if (active === 'roads') return ['roads', 'sites', 'archaeology', 'parks', 'tracks', 'gravel', 'garages']
  if (active === 'gravel') return ['gravel', 'sites', 'archaeology', 'parks', 'roads', 'tracks', 'garages']
  if (active === 'garages') return ['garages', 'sites', 'archaeology', 'parks', 'roads', 'tracks', 'gravel']
  const fallback: Dataset[] = ['sites', 'archaeology', 'parks', 'roads', 'tracks', 'gravel', 'garages']
  return [active, ...fallback.filter((item) => item !== active)]
}
