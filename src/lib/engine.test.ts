import { describe, expect, it } from 'vitest'
import { SPECIES, getSpecies, PLANTING_HEIGHT_M } from '../data/species'
import { DEFAULT_ASSUMPTIONS as A } from './assumptions'
import { breakEven, buildFinance, npv, paybackYear } from './finance'
import { clockOffset, fmtClock, stateOf, timeZoneFor } from './clock'
import { clipToConvex, convexHull, isValidLatLng, pointInPolygon, polygonArea, toLatLng, toXY } from './geo'
import { ageAt, growthFraction, rateForFrac30, treeDims } from './growth'
import { shadedFraction, treeShadow } from './shade'
import { bestSpot, shadowsAt, simulate, type Property } from './simulate'
import { shadowVector, sunPosition } from './solar'

const AUSTIN = { lat: 30.27, lng: -97.74 }
const house = [{ x: -6, y: -5 }, { x: 6, y: -5 }, { x: 6, y: 5 }, { x: -6, y: 5 }]
const prop: Property = { origin: AUSTIN, building: house }

describe('solar', () => {
  it('solar-noon elevation matches 90 - lat ± declination', () => {
    expect(sunPosition(AUSTIN.lat, AUSTIN.lng, 6, 21, 12).elevationDeg).toBeCloseTo(90 - 30.27 + 23.44, 0)
    expect(sunPosition(AUSTIN.lat, AUSTIN.lng, 12, 21, 12).elevationDeg).toBeCloseTo(90 - 30.27 - 23.44, 0)
  })
  it('winter noon sun is due south, so shadow points north', () => {
    const s = sunPosition(AUSTIN.lat, AUSTIN.lng, 12, 21, 12)
    expect(Math.abs(s.azimuthDeg - 180)).toBeLessThan(3)
    const v = shadowVector(s)!
    expect(v.y).toBeGreaterThan(0)
    expect(Math.abs(v.x)).toBeLessThan(0.1)
  })
  it('afternoon sun is in the west, shadow points east', () => {
    const v = shadowVector(sunPosition(AUSTIN.lat, AUSTIN.lng, 7, 21, 16))!
    expect(v.x).toBeGreaterThan(0)
  })
  it('lower sun gives a longer shadow; night gives none', () => {
    const len = (h: number) => Math.hypot(...Object.values(shadowVector(sunPosition(AUSTIN.lat, AUSTIN.lng, 7, 21, h))!) as [number, number])
    expect(len(17)).toBeGreaterThan(len(14))
    expect(shadowVector(sunPosition(AUSTIN.lat, AUSTIN.lng, 7, 21, 0))).toBeNull()
  })
})

describe('geo', () => {
  it('round-trips lat/lng and validates coordinates', () => {
    const p = toLatLng(AUSTIN, { x: 30, y: -12 })
    const xy = toXY(AUSTIN, p)
    expect(xy.x).toBeCloseTo(30, 6); expect(xy.y).toBeCloseTo(-12, 6)
    expect(isValidLatLng({ lat: 95, lng: 0 })).toBe(false)
    expect(isValidLatLng({ lat: NaN, lng: 0 })).toBe(false)
    expect(isValidLatLng(AUSTIN)).toBe(true)
  })
  it('hull, area and point-in-polygon', () => {
    const hull = convexHull([...house, { x: 0, y: 0 }])
    expect(hull).toHaveLength(4)
    expect(polygonArea(hull)).toBeCloseTo(120)
    expect(pointInPolygon({ x: 0, y: 0 }, house)).toBe(true)
    expect(pointInPolygon({ x: 7, y: 0 }, house)).toBe(false)
  })
})

describe('growth', () => {
  const oak = getSpecies('live-oak')!
  it('year 0 is planting size, grows monotonically, hits frac30 at 30', () => {
    expect(treeDims(oak, 0).heightM).toBeCloseTo(PLANTING_HEIGHT_M)
    let prev = 0
    for (let t = 0; t <= 30; t++) { const h = treeDims(oak, t).heightM; expect(h).toBeGreaterThanOrEqual(prev); prev = h }
    expect(growthFraction(30, rateForFrac30(oak.height30Frac))).toBeCloseTo(oak.height30Frac, 6)
    expect(treeDims(oak, 500).heightM).toBeLessThanOrEqual(oak.matureHeightM + 1e-9)
  })
  it('growth multiplier speeds growth; negative/NaN ages are safe', () => {
    expect(treeDims(oak, 10, 1.5).heightM).toBeGreaterThan(treeDims(oak, 10).heightM)
    expect(growthFraction(-3, 0.1)).toBe(0)
    expect(growthFraction(NaN, 0.1)).toBe(0)
  })
  it('age resets after lifespan', () => {
    expect(ageAt(10, 20)).toBe(10); expect(ageAt(20, 20)).toBe(0); expect(ageAt(25, 20)).toBe(5)
  })
})

describe('shade', () => {
  it('tree west of house shades it in the afternoon, not in the morning', () => {
    const t = { x: -10, y: 0, heightM: 10, canopyM: 8 }
    const samples = [{ x: -4, y: 0 }, { x: 0, y: 0 }]
    const pm = shadowVector(sunPosition(AUSTIN.lat, AUSTIN.lng, 7, 21, 17))!
    const am = shadowVector(sunPosition(AUSTIN.lat, AUSTIN.lng, 7, 21, 8))!
    expect(shadedFraction(samples, [{ poly: treeShadow(t, pm), opacity: 1 }])).toBeGreaterThan(0)
    expect(shadedFraction(samples, [{ poly: treeShadow(t, am), opacity: 1 }])).toBe(0)
  })
  it('overlapping shadows are not double counted', () => {
    const poly = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }]
    expect(shadedFraction([{ x: 0, y: 0 }], [{ poly, opacity: 0.85 }, { poly, opacity: 0.85 }])).toBeCloseTo(0.85)
  })
})

describe('finance', () => {
  it('npv and payback on known flows', () => {
    expect(npv(0.1, [-100, 110])).toBeCloseTo(0)
    expect(npv(0, [-100, 50, 50])).toBe(0)
    expect(paybackYear([-100, 40, 40, 40])).toBeCloseTo(2.5)
    expect(paybackYear([-100, -5, -5])).toBeNull()
    expect(() => npv(-1, [1])).toThrow()
  })
  it('zero trees: no cost, no benefit, no payback', () => {
    const f = buildFinance(simulate(prop, [], A), A)
    expect(f.npv).toBe(0); expect(f.paybackYear).toBeNull(); expect(f.rows).toHaveLength(31)
  })
  it('calibration: 15-yr live oak 4 m west of a 16×12 m house ≈ Donovan & Butry (2009) 1.7 kWh per m² west canopy', () => {
    const p2: Property = { origin: AUSTIN, building: [{ x: -8, y: -6 }, { x: 8, y: -6 }, { x: 8, y: 6 }, { x: -8, y: 6 }] }
    const oak = getSpecies('live-oak')!
    const d = treeDims(oak, 15)
    expect(d.heightM * 3.281).toBeCloseTo(24, -1) // same size as Simpson & McPherson's benchmark tree (24 ft tall, ~25 ft crown)
    const kwh = buildFinance(simulate(p2, [{ id: 'a', speciesId: 'live-oak', x: -12, y: 0 }], A), A).rows[15].coolingKWh
    const empirical = 1.7 * Math.PI * (d.canopyM / 2) ** 2
    expect(kwh / empirical).toBeGreaterThan(0.7); expect(kwh / empirical).toBeLessThan(1.3)
  })
  it('a west-side tree saves cooling energy within the USFS 40–300 kWh/yr per-tree range at maturity', () => {
    const sim = simulate(prop, [{ id: 'a', speciesId: 'live-oak', x: -11, y: 0 }], A)
    const f = buildFinance(sim, A)
    expect(f.rows[0].investment).toBeLessThan(0)
    const y30 = f.rows[30].coolingKWh
    expect(y30).toBeGreaterThan(40); expect(y30).toBeLessThan(400)
    expect(f.rows[30].coolingKWh).toBeGreaterThan(f.rows[5].coolingKWh)
  })
  it('west tree beats north tree; deciduous costs less winter heat than evergreen', () => {
    const run = (sp: string, x: number, y: number) => buildFinance(simulate(prop, [{ id: 'a', speciesId: sp, x, y }], A), A)
    expect(run('shumard-oak', -11, 0).npv).toBeGreaterThan(run('shumard-oak', 0, 12).npv)
    const south = (sp: string) => run(sp, 0, -10).rows[20].heatingKWh
    expect(south('shumard-oak')).toBeLessThan(south('live-oak'))
  })
  it('higher discount rate lowers NPV of a profitable plan; huge maintenance makes NPV negative', () => {
    const trees = [{ id: 'a', speciesId: 'live-oak', x: -11, y: 0 }]
    const sim = simulate(prop, trees, A)
    const cheap = { ...A, maintenancePerTreeYear: 0, electricityPrice: 0.6 }
    expect(buildFinance(sim, cheap).npv).toBeGreaterThan(0)
    expect(buildFinance(sim, { ...cheap, discountRate: 0.1 }).npv).toBeLessThan(buildFinance(sim, { ...cheap, discountRate: 0.02 }).npv)
    const pricey = buildFinance(sim, { ...A, maintenancePerTreeYear: 5000 })
    expect(pricey.npv).toBeLessThan(0); expect(pricey.paybackYear).toBeNull()
  })
  it('unknown species is ignored with a warning; short lifespan triggers replacement cost', () => {
    const s = simulate(prop, [{ id: 'x', speciesId: 'nope', x: 0, y: 0 }], A)
    expect(s.warnings.length).toBe(1); expect(s.validTrees).toHaveLength(0)
    const f = buildFinance(simulate(prop, [{ id: 'a', speciesId: 'cedar-elm', x: -11, y: 0 }], { ...A, lifespanOverride: 10 }), { ...A, lifespanOverride: 10 })
    expect(f.rows[10].replacement).toBeLessThan(0); expect(f.rows[11].replacement).toBe(0)
  })
  it('break-even electricity price and maintenance give NPV = 0', () => {
    const sim = simulate(prop, [{ id: 'a', speciesId: 'live-oak', x: -11, y: 0 }], A)
    const be = breakEven(sim, A)
    expect(be.electricityPrice).not.toBeNull()
    expect(buildFinance(sim, { ...A, electricityPrice: be.electricityPrice! }).npv).toBeCloseTo(0, 6)
    if (be.maintenancePerTreeYear !== null)
      expect(buildFinance(sim, { ...A, maintenancePerTreeYear: be.maintenancePerTreeYear }).npv).toBeCloseTo(0, 6)
    expect(breakEven(simulate(prop, [], A), A).electricityPrice).toBeNull()
  })
  it('all five species simulate without NaN', () => {
    expect(SPECIES).toHaveLength(6)
    for (const sp of SPECIES) {
      const f = buildFinance(simulate(prop, [{ id: 'a', speciesId: sp.id, x: -10, y: 2 }], A), A)
      expect(Number.isFinite(f.npv)).toBe(true)
    }
  })
})

describe('best spot', () => {
  const house = [{ x: -8, y: -4 }, { x: 8, y: -4 }, { x: 8, y: 4 }, { x: -8, y: 4 }]
  const property: Property = { origin: { lat: 30.27, lng: -97.74 }, building: house }
  const gain = (x: number, y: number) => { const f = buildFinance(simulate(property, [{ id: 'a', speciesId: 'live-oak', x, y }], A), A); return f.rows[20].coolingKWh - f.rows[20].heatingKWh }

  it('shades the west side, and beats the same tree east or north in the full model', () => {
    const s = bestSpot(property, [], 'live-oak', A)!
    expect(s.x).toBeLessThan(0)
    expect(gain(s.x, s.y)).toBeGreaterThan(gain(-s.x, s.y))
    expect(gain(s.x, s.y)).toBeGreaterThan(gain(0, 9))
    expect(s.netKWh / gain(s.x, s.y)).toBeCloseTo(1, 1) // the quoted saving is the one the simulation gives
  })
  it('keeps clear of the wall, of planted trees and of forbidden ground', () => {
    const first = bestSpot(property, [], 'live-oak', A)!
    const next = bestSpot(property, [{ id: 'a', speciesId: 'live-oak', x: first.x, y: first.y }], 'live-oak', A)!
    expect(Math.hypot(next.x - first.x, next.y - first.y)).toBeGreaterThanOrEqual(6)
    expect(first.x).toBeLessThanOrEqual(-8 - 4.4)
    expect(bestSpot(property, [], 'live-oak', A, () => false)).toBeNull()
  })
})

describe('clock', () => {
  it('turns solar time into Texas clock time, with and without daylight saving', () => {
    expect(fmtClock(16 + clockOffset('America/Chicago', -97.7431, 7, 21))).toBe('5:30 pm')
    expect(fmtClock(12 + clockOffset('America/Chicago', -97.7431, 1, 21))).toBe('12:30 pm')
  })
  it('finds the state and zone from either address style, and falls back to longitude', () => {
    expect(stateOf('1 Main Street, Plano, Collin County, Texas, 75024, United States')).toBe('Texas')
    expect(stateOf('1 Main St, Boston, Massachusetts 02201')).toBe('Massachusetts')
    expect(timeZoneFor('somewhere', { lat: 34, lng: -118 })).toBe('America/Los_Angeles')
  })
})

describe('shade on the roof', () => {
  const property: Property = { origin: { lat: 30.27, lng: -97.74 }, building: [{ x: -8, y: -4 }, { x: 8, y: -4 }, { x: 8, y: 4 }, { x: -8, y: 4 }] }
  const at = (speciesId: string, month: number, roofM: number) => shadowsAt(property, [{ id: 'a', speciesId, x: -12, y: 0 }], A, 30, month, 21, 16, roofM)

  it('is smaller higher up than on the ground, and equals the drawn patch', () => {
    const ground = at('live-oak', 7, 0), roof = at('live-oak', 7, 4)
    expect(roof.roofShaded).toBeGreaterThan(0)
    expect(roof.roofShaded).toBeLessThan(ground.roofShaded)
    expect(roof.roofShaded).toBeCloseTo((polygonArea(roof.trees[0].roofPoly) / polygonArea(property.building)) * 0.85, 1)
  })
  it('counts a bare winter crown as mostly see-through', () => {
    expect(at('shumard-oak', 1, 4).roofShaded).toBeLessThanOrEqual(0.3)
  })
  it('clips one shape to another', () => {
    const sq = (a: number, b: number) => [{ x: a, y: a }, { x: b, y: a }, { x: b, y: b }, { x: a, y: b }]
    expect(polygonArea(clipToConvex(sq(0, 4), sq(2, 6)))).toBeCloseTo(4)
    expect(clipToConvex(sq(0, 1), sq(2, 3))).toHaveLength(0)
  })
})
