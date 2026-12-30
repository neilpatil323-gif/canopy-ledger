import { describe, expect, it } from 'vitest'
import { SPECIES, getSpecies } from '../data/species'
import { DEFAULT_ASSUMPTIONS as A } from './assumptions'
import { buildFinance } from './finance'
import { treeDims } from './growth'
import { localAssumptions, plantingPrice } from './pricing'
import { simulate } from './simulate'

const oak = getSpecies('live-oak')!
describe('tree prices', () => {
  it('Texas is the base; other states differ; unknown states use the US average', () => {
    expect(localAssumptions('Texas')).toEqual(A)
    const ca = localAssumptions('California'), ar = localAssumptions('Arkansas')
    expect(plantingPrice(oak, 'medium', ca).total).toBeGreaterThan(plantingPrice(oak, 'medium', A).total)
    expect(plantingPrice(oak, 'medium', ar).total).toBeLessThan(plantingPrice(oak, 'medium', A).total)
    expect(ca.electricityPrice).toBeCloseTo(0.32)
    expect(localAssumptions(null).electricityPrice).toBeCloseTo(0.18)
  })
  it('matches the live oak prices seen at a San Antonio nursery for each pot size', () => {
    expect(plantingPrice(oak, 'small', A).tree).toBeCloseTo(70, -1)
    expect(plantingPrice(oak, undefined, A).tree).toBeCloseTo(165, -1)
    expect(plantingPrice(oak, 'large', A).tree).toBeCloseTo(350, -1)
  })
  it('a bigger tree costs more and starts bigger, for every species, and the lead shrinks with time', () => {
    for (const sp of SPECIES) {
      const p = (['small', 'medium', 'large'] as const).map(z => plantingPrice(sp, z, A).total)
      expect(p[0]).toBeLessThan(p[1]); expect(p[1]).toBeLessThan(p[2])
      const lead = (age: number) => treeDims(sp, age, 1, 'large').heightM - treeDims(sp, age, 1, 'small').heightM
      expect(lead(0)).toBeGreaterThan(1); expect(lead(30)).toBeLessThan(lead(0)); expect(lead(30)).toBeGreaterThan(0)
    }
  })
  it('the money results use each tree\'s own size', () => {
    const prop = { origin: { lat: 30.27, lng: -97.74 }, building: [{ x: -6, y: -5 }, { x: 6, y: -5 }, { x: 6, y: 5 }, { x: -6, y: 5 }] }
    const run = (size?: 'small' | 'medium' | 'large') => buildFinance(simulate(prop, [{ id: 'a', speciesId: 'live-oak', x: -11, y: 0, size }], A), A)
    expect(run('small').initialInvestment).toBeCloseTo(plantingPrice(oak, 'small', A).total)
    expect(run().initialInvestment).toBe(run('medium').initialInvestment)
    expect(run('large').totalKWhSaved).toBeGreaterThan(run('small').totalKWhSaved)
  })
})
