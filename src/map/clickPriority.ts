import type { Dataset } from '../data/types.ts'

/**
 * Map click order. The active dataset wins. Outside the roads dataset the
 * remaining order is site, then park, then road, with archaeology kept between
 * sites and parks so existing heritage clicks stay stable.
 */
export function mapClickPriority(active: Dataset): Dataset[] {
  if (active === 'roads') return ['roads', 'sites', 'archaeology', 'parks', 'tracks']
  if (active === 'tracks') return ['tracks', 'sites', 'archaeology', 'parks', 'roads']
  const fallback: Dataset[] = ['sites', 'archaeology', 'parks', 'roads', 'tracks']
  return [active, ...fallback.filter((item) => item !== active)]
}
