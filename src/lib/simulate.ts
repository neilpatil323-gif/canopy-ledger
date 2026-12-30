import { getSpecies, type Species, type TreeSize } from '../data/species'
import { type Assumptions, CROWN_OPACITY_LEAF_OFF, CROWN_OPACITY_LEAF_ON } from './assumptions'
import { clipToConvex, distToLine, pointInPolygon, samplePolygon, type LatLng, type XY } from './geo'
import { ageAt, treeDims, type TreeDims } from './growth'
import { shadedFraction, treeShadow } from './shade'
import { shadowVector, sunPosition } from './solar'

export type PlacedTree = { id: string; speciesId: string; x: number; y: number; /** nursery size; medium when not set */ size?: TreeSize }
export type Property = { origin: LatLng; building: XY[] }

export type YearResult = {
  year: number
  trees: (TreeDims & { id: string; age: number })[]
  /** weighted fraction of the building footprint shaded on summer afternoons (0–1) */
  coolingShadeIndex: number
  /** weighted fraction of the building footprint shaded on winter days (0–1) */
  heatingShadeIndex: number
  canopyAreaM2: number
  co2Kg: number
  stormwaterGal: number
  replacements: number
}

// Representative days: 21st of each summer / winter month.
const SUMMER: [number, number][] = [[6, 21], [7, 21], [8, 21]]
const WINTER: [number, number][] = [[12, 21], [1, 21], [2, 21]]
// Solar hours with weights: cooling load peaks in the afternoon (assumption, see ASSUMPTIONS.md).
const COOL_HOURS: [number, number][] = [[10, 0.3], [11, 0.5], [12, 0.7], [13, 1], [14, 1.2], [15, 1.3], [16, 1.2], [17, 1], [18, 0.7]]
const HEAT_HOURS: [number, number][] = [[9, 1], [10, 1], [11, 1], [12, 1], [13, 1], [14, 1], [15, 1], [16, 1]]

type SunSample = { vec: XY; w: number; winter: boolean }

function sunSamples(origin: LatLng): SunSample[] {
  const out: SunSample[] = []
  for (const [m, d] of SUMMER) for (const [h, w] of COOL_HOURS) {
    const vec = shadowVector(sunPosition(origin.lat, origin.lng, m, d, h))
    if (vec) out.push({ vec, w, winter: false })
  }
  for (const [m, d] of WINTER) for (const [h, w] of HEAT_HOURS) {
    const vec = shadowVector(sunPosition(origin.lat, origin.lng, m, d, h))
    if (vec) out.push({ vec, w, winter: true })
  }
  return out
}

export const GAL_PER_M3 = 264.172

export function lifespanFor(sp: Species, a: Assumptions): number {
  return a.lifespanOverride > 0 ? a.lifespanOverride : sp.lifespanYears
}

export type Simulation = { years: YearResult[]; warnings: string[]; validTrees: PlacedTree[] }

export function simulate(property: Property, trees: PlacedTree[], a: Assumptions): Simulation {
  const warnings: string[] = []
  const valid = trees.filter(t => {
    if (!getSpecies(t.speciesId)) { warnings.push(`Unknown species "${t.speciesId}" — tree ignored.`); return false }
    return true
  })
  const samples = samplePolygon(property.building, 160)
  if (property.building.length >= 3 && !samples.length) warnings.push('Building outline is too small or invalid — shade savings set to zero.')
  if (property.building.length < 3) warnings.push('No building outline — shade savings cannot be estimated.')
  const suns = samples.length ? sunSamples(property.origin) : []
  const sumW = (winter: boolean) => suns.filter(s => s.winter === winter).reduce((s, x) => s + x.w, 0) || 1
  const wSummer = sumW(false), wWinter = sumW(true)
  const years: YearResult[] = []
  const horizon = Math.max(0, Math.round(a.analysisYears))

  for (let year = 0; year <= horizon; year++) {
    let replacements = 0
    const dims = valid.map(t => {
      const sp = getSpecies(t.speciesId)!
      const life = lifespanFor(sp, a)
      if (year > 0 && year % life === 0) replacements++
      const age = ageAt(year, life)
      return { sp, t, age, ...treeDims(sp, age, a.growthMultiplier, t.size) }
    })
    let cool = 0, heat = 0
    if (year > 0 && dims.length) {
      for (const s of suns) {
        const shadows = dims.map(d => ({
          poly: treeShadow({ x: d.t.x, y: d.t.y, heightM: d.heightM, canopyM: d.canopyM }, s.vec),
          opacity: s.winter && d.sp.leaf === 'deciduous' ? CROWN_OPACITY_LEAF_OFF : CROWN_OPACITY_LEAF_ON,
        }))
        const f = shadedFraction(samples, shadows)
        if (s.winter) heat += f * s.w; else cool += f * s.w
      }
    }
    const canopyAreaM2 = dims.reduce((s, d) => s + Math.PI * (d.canopyM / 2) ** 2, 0)
    const rainM = a.annualRainfallMM / 1000
    years.push({
      year,
      trees: dims.map(d => ({ id: d.t.id, age: d.age, heightM: d.heightM, canopyM: d.canopyM })),
      coolingShadeIndex: cool / wSummer,
      heatingShadeIndex: heat / wWinter,
      canopyAreaM2,
      co2Kg: year > 0 ? canopyAreaM2 * a.co2PerM2CanopyKg : 0,
      stormwaterGal: year > 0 ? dims.reduce((s, d) => s + Math.PI * (d.canopyM / 2) ** 2 * rainM * d.sp.interceptionFrac, 0) * GAL_PER_M3 : 0,
      replacements,
    })
  }
  return { years, warnings, validTrees: valid }
}

/**
 * Shadows for a single display moment (map rendering). `poly` is the shadow on the ground, `roofPoly` the part that falls on
 * the roof (taken `roofM` above the ground, clipped to the outline); `roofShaded` is the share of direct sun blocked there.
 */
export function shadowsAt(property: Property, trees: PlacedTree[], a: Assumptions, year: number, month: number, day: number, hour: number, roofM = 0) {
  const sun = sunPosition(property.origin.lat, property.origin.lng, month, day, hour)
  const vec = shadowVector(sun)
  const leafOff = month === 12 || month <= 2
  const onRoof: { poly: XY[]; opacity: number }[] = []
  const out = trees.flatMap(t => {
    const sp = getSpecies(t.speciesId)
    if (!sp) return []
    const d = treeDims(sp, ageAt(year, lifespanFor(sp, a)), a.growthMultiplier, t.size)
    const opacity = leafOff && sp.leaf === 'deciduous' ? CROWN_OPACITY_LEAF_OFF : CROWN_OPACITY_LEAF_ON
    const roof = vec ? treeShadow({ x: t.x, y: t.y, ...d }, vec, roofM) : []
    if (roof.length > 2) onRoof.push({ poly: roof, opacity })
    return [{
      id: t.id, ...d, opacity,
      poly: vec ? treeShadow({ x: t.x, y: t.y, ...d }, vec) : [],
      roofPoly: roof.length > 2 && property.building.length > 2 ? clipToConvex(property.building, roof) : [],
    }]
  })
  const roofShaded = shadedFraction(samplePolygon(property.building, 300), onRoof)
  return { sun, trees: out, roofShaded, sunUp: !!vec }
}

export type Spot = XY & { /** modelled net energy saved per year at the sizing age, after winter shading (kWh) */ netKWh: number }
const SPOT_AGE = 20 // trees are compared at this age: large enough to shade, inside the usual 30-year window
const SPOT_WALL_M = 4.5 // usual clearance from the wall (about 15 ft)
const SPOT_TREE_M = 6 // least spacing from other trees the user has planted (more for wide crowns, so they only just touch)

/**
 * Best place for one more tree of a species: tries a 1.5 m grid around the house and keeps the point that adds the most
 * net energy saving (summer shade not already given by the planted trees, minus extra winter heating), using the same
 * sun samples, shadows and energy assumptions as the simulation. Returns null when no allowed point adds any saving.
 */
export function bestSpot(property: Property, trees: PlacedTree[], speciesId: string, a: Assumptions, allowed: (p: XY) => boolean = () => true, wallM = SPOT_WALL_M, size: TreeSize = 'medium'): Spot | null {
  const sp = getSpecies(speciesId), b = property.building
  if (!sp || b.length < 3) return null
  const samples = samplePolygon(b, 80), suns = sunSamples(property.origin)
  if (!samples.length || !suns.length) return null
  const wSum = (winter: boolean) => suns.filter(s => s.winter === winter).reduce((s, x) => s + x.w, 0) || 1
  const kCool = (a.baseCoolingKWh * a.maxCoolingReduction) / wSum(false) / samples.length
  const kHeat = (a.baseHeatingKWh * a.maxHeatingPenalty) / wSum(true) / samples.length
  const opacityOf = (leaf: string, winter: boolean) => (winter && leaf === 'deciduous' ? CROWN_OPACITY_LEAF_OFF : CROWN_OPACITY_LEAF_ON)
  const dims = treeDims(sp, ageAt(SPOT_AGE, lifespanFor(sp, a)), a.growthMultiplier, size)
  const others = trees.flatMap(t => {
    const s = getSpecies(t.speciesId)
    return s ? [{ t, s, d: treeDims(s, ageAt(SPOT_AGE, lifespanFor(s, a)), a.growthMultiplier, t.size) }] : []
  })
  // a shadow only depends on the sun and the tree size, so it is computed once at the origin and moved to each candidate
  const cases = suns.map(sun => {
    const poly = treeShadow({ x: 0, y: 0, ...dims }, sun.vec)
    const op = opacityOf(sp.leaf, sun.winter)
    const shades = others.map(o => ({ poly: treeShadow({ x: o.t.x, y: o.t.y, ...o.d }, sun.vec), op: opacityOf(o.s.leaf, sun.winter) }))
    const gain = samples.map(q => Math.max(0, op - shades.reduce((m, s) => (s.op > m && pointInPolygon(q, s.poly) ? s.op : m), 0)))
    const xs = poly.map(q => q.x), ys = poly.map(q => q.y)
    return { poly, gain, k: sun.winter ? -kHeat * sun.w : kCool * sun.w, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
  })
  const xs = b.map(p => p.x), ys = b.map(p => p.y), R = 15
  let best: Spot | null = null
  for (let x = Math.min(...xs) - R; x <= Math.max(...xs) + R; x += 1.5) {
    for (let y = Math.min(...ys) - R; y <= Math.max(...ys) + R; y += 1.5) {
      const c = { x, y }
      if (pointInPolygon(c, b) || distToLine(c, b, true) < wallM) continue
      if (others.some(o => Math.hypot(o.t.x - x, o.t.y - y) < Math.max(SPOT_TREE_M, 0.48 * (o.d.canopyM + dims.canopyM))) || !allowed(c)) continue
      let v = 0
      for (const s of cases) {
        for (let i = 0; i < samples.length; i++) {
          if (!s.gain[i]) continue
          const qx = samples[i].x - x, qy = samples[i].y - y
          if (qx < s.x0 || qx > s.x1 || qy < s.y0 || qy > s.y1) continue
          if (pointInPolygon({ x: qx, y: qy }, s.poly)) v += s.gain[i] * s.k
        }
      }
      if (v > (best?.netKWh ?? 1)) best = { x, y, netKWh: v }
    }
  }
  return best
}
