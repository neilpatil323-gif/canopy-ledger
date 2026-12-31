import { describe, expect, it } from 'vitest'
import { ASSUMPTION_LIMITS, cleanAssumptions, DEFAULT_ASSUMPTIONS as A, safeAssumptions, type Assumptions } from './assumptions'
import { breakEven, buildFinance } from './finance'
import { ageAt } from './growth'
import { localAssumptions } from './pricing'
import { simulate, type Property } from './simulate'

describe('cleanAssumptions', () => {
  it('leaves valid values exactly as they are, for every state default', () => {
    for (const s of ['Texas', 'California', 'Hawaii', 'North Dakota', 'Mississippi', null]) expect(cleanAssumptions(localAssumptions(s))).toEqual(localAssumptions(s))
    expect(cleanAssumptions({})).toEqual({})
  })
  it('whole years only, inside the limits', () => {
    expect(cleanAssumptions({ analysisYears: 12.5 })).toEqual({ analysisYears: 13 })
    expect(cleanAssumptions({ analysisYears: -5 })).toEqual({ analysisYears: 5 })
    expect(cleanAssumptions({ analysisYears: 3000 })).toEqual({ analysisYears: 50 })
    expect(cleanAssumptions({ lifespanOverride: 20.5 })).toEqual({ lifespanOverride: 21 })
  })
  it('limits scaled fields in stored units', () => {
    expect(cleanAssumptions({ discountRate: -1, electricityPrice: -5 })).toEqual({ discountRate: 0, electricityPrice: 0.05 })
    expect(cleanAssumptions({ discountRate: 5 })).toEqual({ discountRate: 0.15 })
    expect(cleanAssumptions({ annualRainfallMM: 99999 }).annualRainfallMM).toBeCloseTo(80 * 25.4)
  })
  it('drops non-finite and unknown values', () => {
    expect(cleanAssumptions({ analysisYears: NaN, discountRate: Infinity, electricityPrice: undefined, toString: 1 } as unknown as Partial<Assumptions>)).toEqual({})
  })
})

describe('the maths with unclean values', () => {
  const prop: Property = { origin: { lat: 30.27, lng: -97.74 }, building: [{ x: -6, y: -5 }, { x: 6, y: -5 }, { x: 6, y: 5 }, { x: -6, y: 5 }] }
  const trees = [{ id: 'a', speciesId: 'live-oak', x: -11, y: 0 }]
  const run = (p: Partial<Assumptions>) => { const a = { ...A, ...p }, sim = simulate(prop, trees, a); return { f: buildFinance(sim, a), be: breakEven(sim, a) } }

  it('never throws or gives NaN, whichever field is bad', () => {
    for (const k of Object.keys(ASSUMPTION_LIMITS) as (keyof Assumptions)[]) for (const x of [-5, -1, 12.5, NaN]) {
      if (k === 'analysisYears' && Number.isNaN(x)) continue // the number of years comes from the simulation
      const { f, be } = run({ [k]: x })
      expect(Number.isFinite(f.npv), `${k} ${x}`).toBe(true)
      for (const v of Object.values(be)) expect(v === null || Number.isFinite(v), `${k} ${x}`).toBe(true)
    }
  })
  it('a negative electricity price never shows a saving', () => {
    expect(run({ electricityPrice: -5 }).f.totalBenefits).toBe(0)
  })
  it('a decimal lifespan still charges for the replacement trees, in the year the tree restarts', () => {
    const { f } = run({ lifespanOverride: 20.5 })
    expect(f.rows[21].replacement).toBeLessThan(0)
    expect(ageAt(20, 20.5)).toBe(20); expect(ageAt(21, 20.5)).toBe(0)
    expect(f.npv).toBe(run({ lifespanOverride: 21 }).f.npv)
  })
  it('does not touch valid values, or the prices outside the panel that the break-even search tries', () => {
    expect(safeAssumptions(A)).toEqual(A)
    expect(safeAssumptions({ ...A, electricityPrice: 1 }).electricityPrice).toBe(1)
  })
})
