import { getSpecies, type Species, type TreeSize } from '../data/species'
import { type Assumptions, CROWN_OPACITY_LEAF_OFF, CROWN_OPACITY_LEAF_ON } from './assumptions'
import { clipToConvex, distToLine, pointInPolygon, samplePolygon, type LatLng, type XY } from './geo'
import { ageAt, treeDims, type TreeDims } from './growth'
import { shadedFraction, shadowMayReach, treeShadow } from './shade'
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

/** The inputs that set how big the trees get; all the shadows depend on. */
export type GrowthInputs = Pick<Assumptions, 'growthMultiplier' | 'lifespanOverride'>
export type ShadeInputs = GrowthInputs & Pick<Assumptions, 'analysisYears'>

export function lifespanFor(sp: Species, a: Pick<Assumptions, 'lifespanOverride'>): number {
  return a.lifespanOverride > 0 ? a.lifespanOverride : sp.lifespanYears
}

/** Weighted fraction of the footprint shaded in each analysis year (0–1): summer afternoons and winter days. */
export type ShadeIndex = { cool: number[]; heat: number[] }
/** The whole plan, and the plan without each of its (known-species) trees in turn. */
export type PlanShade = ShadeIndex & { without: ShadeIndex[] }

/** The house as the shade sums see it, plus the roof points each tree shades at each age: a bit per point, so plans are cheap to combine. */
type Shaded = { key: string; samples: XY[]; suns: SunSample[]; words: number; trees: Map<string, Map<number, Uint32Array>> }
let shaded: Shaded | null = null // the last house only
const KEEP_TREES = 200

function shadedHouse(property: Property): Shaded {
  const key = JSON.stringify([property.origin, property.building])
  if (shaded?.key !== key) {
    const samples = samplePolygon(property.building, 160)
    shaded = { key, samples, suns: samples.length ? sunSamples(property.origin) : [], words: Math.ceil(samples.length / 32), trees: new Map() }
  }
  return shaded
}

function agesOf(h: Shaded, t: PlacedTree, growth: number): Map<number, Uint32Array> {
  const key = `${t.speciesId} ${t.size ?? 'medium'} ${t.x} ${t.y} ${growth}`, ages = h.trees.get(key) ?? new Map<number, Uint32Array>()
  h.trees.delete(key); h.trees.set(key, ages) // most recently used last
  if (h.trees.size > KEEP_TREES) h.trees.delete(h.trees.keys().next().value!)
  return ages
}

/** One tree at one size: bit i of word k of each sun = that sun's shadow covers sample i. */
function shadeMask({ samples, suns, words }: Shaded, t: XY, d: TreeDims): Uint32Array {
  const mask = new Uint32Array(suns.length * words)
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const p of samples) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) }
  suns.forEach(({ vec }, s) => {
    if (!shadowMayReach({ x: t.x, y: t.y, ...d }, vec, x0, x1, y0, y1)) return
    const poly = treeShadow({ x: t.x, y: t.y, ...d }, vec)
    let left = Infinity, right = -Infinity
    for (const p of poly) { left = Math.min(left, p.x); right = Math.max(right, p.x) }
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i]
      if (p.x >= left && p.x <= right && pointInPolygon(p, poly)) mask[s * words + (i >> 5)] |= 1 << (i & 31)
    }
  })
  return mask
}

const bits = (v: number) => { // how many bits are set
  v -= (v >>> 1) & 0x55555555
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333)
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24
}

/** The shade part of the simulation. Overlapping crowns are not double counted: a point takes the denser one (leaves on before leaves off). */
export function planShade(property: Property, trees: PlacedTree[], a: ShadeInputs): PlanShade {
  const h = shadedHouse(property), { suns, words } = h, n = h.samples.length || 1
  const valid = trees.flatMap(t => { const sp = getSpecies(t.speciesId); return sp ? [{ t, bare: sp.leaf === 'deciduous', sp, life: lifespanFor(sp, a), ages: agesOf(h, t, a.growthMultiplier) }] : [] })
  const sumW = (winter: boolean) => suns.filter(s => s.winter === winter).reduce((s, x) => s + x.w, 0) || 1
  const wSummer = sumW(false), wWinter = sumW(true), horizon = Math.max(0, Math.round(a.analysisYears)), T = valid.length
  const out: PlanShade = { cool: [0], heat: [0], without: valid.map(() => ({ cool: [0], heat: [0] })) }
  const thin = valid.map(v => v.bare), dOn = new Int32Array(T), dOff = new Int32Array(T) // change in points under leaves / bare branches when a tree is left out
  for (let year = 1; year <= horizon; year++) {
    const masks = valid.map(({ t, sp, life, ages }) => {
      const age = ageAt(year, life)
      let m = ages.get(age)
      if (!m) { m = shadeMask(h, t, treeDims(sp, age, a.growthMultiplier, t.size)); ages.set(age, m) }
      return m
    })
    const cool = new Float64Array(T + 1), heat = new Float64Array(T + 1) // last = the whole plan
    for (let s = 0; s < suns.length; s++) {
      const { w, winter } = suns[s], sum = winter ? heat : cool
      let on = 0, off = 0
      dOn.fill(0); dOff.fill(0)
      for (let k = s * words; k < (s + 1) * words; k++) {
        let on1 = 0, on2 = 0, off1 = 0, off2 = 0 // points under at least one / two trees
        for (let i = 0; i < T; i++) {
          const m = masks[i][k]
          if (winter && thin[i]) { off2 |= off1 & m; off1 |= m } else { on2 |= on1 & m; on1 |= m }
        }
        if (!(on1 | off1)) continue
        const nOn = bits(on1), nOff = bits(off1 & ~on1)
        on += nOn; off += nOff
        for (let i = 0; i < T; i++) {
          const m = masks[i][k]
          if (!m) continue
          if (winter && thin[i]) dOff[i] += bits((off2 | (off1 & ~m)) & ~on1) - nOff
          else { const rest = on2 | (on1 & ~m); dOn[i] += bits(rest) - nOn; dOff[i] += bits(off1 & ~rest) - nOff }
        }
      }
      const f = (nOn: number, nOff: number) => ((nOn * CROWN_OPACITY_LEAF_ON + nOff * CROWN_OPACITY_LEAF_OFF) / n) * w
      for (let i = 0; i < T; i++) sum[i] += f(on + dOn[i], off + dOff[i])
      sum[T] += f(on, off)
    }
    out.cool.push(cool[T] / wSummer); out.heat.push(heat[T] / wWinter)
    out.without.forEach((o, i) => { o.cool.push(cool[i] / wSummer); o.heat.push(heat[i] / wWinter) })
  }
  return out
}

export type Simulation = { years: YearResult[]; warnings: string[]; validTrees: PlacedTree[] }

/** `shade` = what planShade gave for the same plan, when it is already known. */
export function simulate(property: Property, trees: PlacedTree[], a: Assumptions, shade: ShadeIndex = planShade(property, trees, a)): Simulation {
  const warnings: string[] = []
  const valid = trees.filter(t => {
    if (!getSpecies(t.speciesId)) { warnings.push(`Unknown species "${t.speciesId}" — tree ignored.`); return false }
    return true
  })
  if (property.building.length >= 3 && !samplePolygon(property.building, 160).length) warnings.push('Building outline is too small or invalid — shade savings set to zero.')
  if (property.building.length < 3) warnings.push('No building outline — shade savings cannot be estimated.')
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
    const canopyAreaM2 = dims.reduce((s, d) => s + Math.PI * (d.canopyM / 2) ** 2, 0)
    const rainM = a.annualRainfallMM / 1000
    years.push({
      year,
      trees: dims.map(d => ({ id: d.t.id, age: d.age, heightM: d.heightM, canopyM: d.canopyM })),
      coolingShadeIndex: shade.cool[year],
      heatingShadeIndex: shade.heat[year],
      canopyAreaM2,
      co2Kg: year > 0 ? canopyAreaM2 * a.co2PerM2CanopyKg : 0,
      stormwaterGal: year > 0 ? dims.reduce((s, d) => s + Math.PI * (d.canopyM / 2) ** 2 * rainM * d.sp.interceptionFrac, 0) * GAL_PER_M3 : 0,
      replacements,
    })
  }
  return { years, warnings, validTrees: valid }
}

/** The plan with its i-th valid tree left out, for its bills and costs only (yearly tree sizes, canopy and CO₂ stay those of the whole plan). */
export function withoutTree(sim: Simulation, shade: PlanShade, i: number): Simulation {
  const { cool, heat } = shade.without[i]
  return { ...sim, years: sim.years.map((y, t) => ({ ...y, coolingShadeIndex: cool[t], heatingShadeIndex: heat[t] })), validTrees: sim.validTrees.filter((_, j) => j !== i) }
}

/**
 * Shadows for a single display moment (map rendering). `poly` is the shadow on the ground, `roofPoly` the part that falls on
 * the roof (taken `roofM` above the ground, clipped to the outline); `roofShaded` is the share of direct sun blocked there.
 */
export function shadowsAt(property: Property, trees: PlacedTree[], a: GrowthInputs, year: number, month: number, day: number, hour: number, roofM = 0) {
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
/** The inputs the spot search depends on (no prices). */
export type SpotInputs = GrowthInputs & Pick<Assumptions, 'baseCoolingKWh' | 'maxCoolingReduction' | 'baseHeatingKWh' | 'maxHeatingPenalty'>
const SPOT_AGE = 20 // trees are compared at this age: large enough to shade, inside the usual 30-year window
const SPOT_WALL_M = 4.5 // usual clearance from the wall (about 15 ft)
const SPOT_TREE_M = 6 // least spacing from other trees the user has planted (more for wide crowns, so they only just touch)

/**
 * Best place for one more tree of a species: tries a 1.5 m grid around the house and keeps the point that adds the most
 * net energy saving (summer shade not already given by the planted trees, minus extra winter heating), using the same
 * sun samples, shadows and energy assumptions as the simulation. Returns null when no allowed point adds any saving.
 */
export function bestSpot(property: Property, trees: PlacedTree[], speciesId: string, a: SpotInputs, allowed: (p: XY) => boolean = () => true, wallM = SPOT_WALL_M, size: TreeSize = 'medium'): Spot | null {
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
  const bx0 = Math.min(...xs), bx1 = Math.max(...xs), by0 = Math.min(...ys), by1 = Math.max(...ys)
  let best: Spot | null = null
  for (let x = Math.min(...xs) - R; x <= Math.max(...xs) + R; x += 1.5) {
    for (let y = Math.min(...ys) - R; y <= Math.max(...ys) + R; y += 1.5) {
      const c = { x, y }
      if (pointInPolygon(c, b) || distToLine(c, b, true) < wallM) continue
      if (others.some(o => Math.hypot(o.t.x - x, o.t.y - y) < Math.max(SPOT_TREE_M, 0.48 * (o.d.canopyM + dims.canopyM))) || !allowed(c)) continue
      let v = 0
      for (const s of cases) {
        if (kHeat >= 0 && s.k <= 0 && v <= (best?.netKWh ?? 1)) break // the winter suns come last and only take away
        if (bx1 - x < s.x0 || bx0 - x > s.x1 || by1 - y < s.y0 || by0 - y > s.y1) continue // misses the whole house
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
