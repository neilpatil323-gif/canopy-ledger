import { polygonArea, type XY } from './geo'

export const STOREY_M = 3.0
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function hash(n: number | string): number {
  let h = 2166136261
  const s = String(n)
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type HouseSpec = { levels?: number; heightM?: number }
export type HouseDims = {
  wallM: number
  roofRiseM: number
  ridgeM: number
  levels: number
  source: 'osm-height' | 'osm-levels' | 'assumed'
}

/**
 * Real-world proportions for a building. Footprints are exact metres from the map data; heights come from the
 * OSM `height` / `building:levels` tags when present, otherwise ONE storey is assumed (and reported as assumed).
 * Roof rise is a pitch assumption scaled to the footprint (about a 20 to 25 degree roof).
 */
export function houseDims(poly: XY[], spec: HouseSpec, variety?: string | number): HouseDims {
  const vr = variety ? rng(hash(variety + ':dims')) : null
  // Display-only variety for neighbours: pitch varies per house; unknown heights get a plausible mix of 1 and 2 storeys.
  const pitch = vr ? 0.8 + vr() * 0.65 : 1
  const rise = clamp(0.16 * pitch * Math.sqrt(polygonArea(poly)), 1.2, 3.8)
  if (spec.heightM && spec.heightM > 3) {
    const wall = Math.max(2.4, spec.heightM - rise)
    return { wallM: wall, roofRiseM: rise, ridgeM: wall + rise, levels: Math.max(1, Math.round(wall / STOREY_M)), source: 'osm-height' }
  }
  if (spec.levels) {
    const levels = Math.max(1, Math.round(spec.levels))
    return { wallM: levels * STOREY_M, roofRiseM: rise, ridgeM: levels * STOREY_M + rise, levels, source: 'osm-levels' }
  }
  const area = polygonArea(poly)
  const twoStorey = vr !== null && area >= 55 && area < 260 && vr() < (area < 120 ? 0.55 : 0.4)
  const levels = twoStorey ? 2 : 1
  const wall = area < 25 ? 2.4 : levels * STOREY_M // sheds / garages stay low
  return { wallM: wall, roofRiseM: rise, ridgeM: wall + rise, levels, source: 'assumed' }
}
