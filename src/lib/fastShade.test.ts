// Proof that the fast shade engine (one cached mask per tree, combined per plan) gives the numbers of the plain method it replaced.
import { describe, expect, it } from 'vitest'
import { getSpecies, SPECIES, type TreeSize } from '../data/species'
import { type Assumptions, CROWN_OPACITY_LEAF_OFF, CROWN_OPACITY_LEAF_ON, DEFAULT_ASSUMPTIONS as A } from './assumptions'
import { buildFinance } from './finance'
import { distToLine, pointInPolygon, samplePolygon, type LatLng, type XY } from './geo'
import { ageAt, treeDims } from './growth'
import { shadedFraction, treeShadow } from './shade'
import { bestSpot, GAL_PER_M3, lifespanFor, planShade, simulate, withoutTree, type PlacedTree, type Property, type Simulation, type Spot, type YearResult } from './simulate'
import { shadowVector, sunPosition } from './solar'

// ---- the plain method, copied unchanged ----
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

function oldSimulate(property: Property, trees: PlacedTree[], a: Assumptions): Simulation {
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

const SPOT_AGE = 20 // trees are compared at this age: large enough to shade, inside the usual 30-year window
const SPOT_WALL_M = 4.5 // usual clearance from the wall (about 15 ft)
const SPOT_TREE_M = 6 // least spacing from other trees the user has planted (more for wide crowns, so they only just touch)

/**
 * Best place for one more tree of a species: tries a 1.5 m grid around the house and keeps the point that adds the most
 * net energy saving (summer shade not already given by the planted trees, minus extra winter heating), using the same
 * sun samples, shadows and energy assumptions as the simulation. Returns null when no allowed point adds any saving.
 */
function oldBestSpot(property: Property, trees: PlacedTree[], speciesId: string, a: Assumptions, allowed: (p: XY) => boolean = () => true, wallM = SPOT_WALL_M, size: TreeSize = 'medium'): Spot | null {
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

// ---- comparison ----
let seed = 7
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
const HOUSES: Property[] = [
  { origin: { lat: 33.03, lng: -96.7 }, building: [{ x: -8, y: -6 }, { x: 8, y: -6 }, { x: 8, y: 6 }, { x: -8, y: 6 }] },
  { origin: { lat: 37.37, lng: -122.09 }, building: [{ x: -9.3, y: -5.1 }, { x: 6.2, y: -8.4 }, { x: 8.1, y: 0.3 }, { x: 1.7, y: 1.6 }, { x: 2.9, y: 7.2 }, { x: -6.6, y: 9.1 }] },
]
const SIZE_LIST: (TreeSize | undefined)[] = ['small', 'medium', 'large', undefined]
const plan = (n: number): PlacedTree[] => Array.from({ length: n }, (_, i) => {
  const th = rnd() * Math.PI * 2, r = 9 + rnd() * 14
  return { id: `t${i}`, speciesId: SPECIES[Math.floor(rnd() * SPECIES.length)].id, x: Math.cos(th) * r, y: Math.sin(th) * r, size: SIZE_LIST[Math.floor(rnd() * 4)] }
})
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-9)
function same(a: Simulation, b: Simulation) {
  expect(a.years.length).toBe(b.years.length)
  a.years.forEach((y, i) => {
    const o = b.years[i]
    near(y.coolingShadeIndex, o.coolingShadeIndex); near(y.heatingShadeIndex, o.heatingShadeIndex)
    expect({ ...y, coolingShadeIndex: 0, heatingShadeIndex: 0 }).toEqual({ ...o, coolingShadeIndex: 0, heatingShadeIndex: 0 })
  })
  expect(a.warnings).toEqual(b.warnings); expect(a.validTrees).toEqual(b.validTrees)
}

describe('fast shade engine', () => {
  const cases: [number, Partial<Assumptions>][] = [[1, {}], [3, { lifespanOverride: 12 }], [6, { growthMultiplier: 1.6, analysisYears: 20 }], [14, { analysisYears: 12 }], [0, {}]]
  for (const [k, house] of HOUSES.entries()) for (const [n, change] of cases) {
    it(`house ${k + 1}, ${n} trees ${JSON.stringify(change)}: the plan and the "without it" plans are unchanged`, () => {
      const a = { ...A, ...change }, trees = plan(n), shade = planShade(house, trees, a), now = simulate(house, trees, a, shade)
      same(now, oldSimulate(house, trees, a))
      same(simulate(house, trees, a), now)
      trees.slice(0, 5).forEach((t, i) => {
        const others = trees.filter(q => q !== t), was = oldSimulate(house, others, a)
        same(simulate(house, others, a, shade.without[i]), was)
        const quick = buildFinance(withoutTree(now, shade, i), a), full = buildFinance(was, a)
        quick.rows.forEach((r, j) => { near(r.net, full.rows[j].net); near(r.coolingSavings, full.rows[j].coolingSavings) })
      })
    }, 60000)
  }
  it('gives the same best spots', () => {
    for (const house of HOUSES) for (const sp of SPECIES) for (const trees of [[], plan(4)]) {
      const allowed = (p: XY) => p.x < 14, a = { ...A, baseHeatingKWh: 2600 }
      expect(bestSpot(house, trees, sp.id, a, allowed, 3, 'large')).toEqual(oldBestSpot(house, trees, sp.id, a, allowed, 3, 'large'))
    }
  }, 60000)
  it('skips unknown species and copes with no outline', () => {
    const mixed = [{ id: 'x', speciesId: 'nope', x: 0, y: -12 }, ...plan(2)], bare = { ...HOUSES[0], building: [] }
    same(simulate(HOUSES[0], mixed, A), oldSimulate(HOUSES[0], mixed, A))
    expect(planShade(HOUSES[0], mixed, A).without.length).toBe(2)
    same(simulate(bare, mixed, A), oldSimulate(bare, mixed, A))
  }, 60000)
})
