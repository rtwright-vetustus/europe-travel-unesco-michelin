import type { RoadSeasonFlag } from './roadTypes.ts'

const ROUTE_SPLIT = /\s*(?:→|->|—>)\s*/

export function splitRoadCountries(country: string): string[] {
  return country
    .split(/\s*\/\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
}

export function parseSeasonFlag(raw: string | null | undefined): RoadSeasonFlag | null {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase()
  if (!value) return null
  if (value === 'best' || value === 'b' || value === '✓' || value === '✔' || value === 'yes') return 'best'
  if (value === 'care' || value === 'c' || value === 'caution' || value === '~') return 'care'
  if (value === 'avoid' || value === 'a' || value === 'no' || value === 'x' || value === '✗') return 'avoid'
  return null
}

export type ParsedRoadRoute = {
  startName: string
  endName: string
  viaNames: string[]
  loop: boolean
  names: string[]
}

export function parseStartEndRoute(raw: string): ParsedRoadRoute {
  const names = String(raw ?? '')
    .split(ROUTE_SPLIT)
    .map((part) => part.trim())
    .filter(Boolean)
  if (!names.length) {
    return { startName: '', endName: '', viaNames: [], loop: false, names: [] }
  }
  const startName = names[0]
  const endName = names[names.length - 1]
  const viaNames = names.slice(1, -1)
  const loop = names.length > 1 && startName.toLowerCase() === endName.toLowerCase()
  return { startName, endName, viaNames, loop, names }
}
