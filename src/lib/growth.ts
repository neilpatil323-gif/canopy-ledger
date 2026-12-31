import { SIZES, type Species, type TreeSize } from '../data/species'

/**
 * Growth curve f(t) = (1 - e^{-k t})^2 : slow establishment, fast juvenile growth, asymptote at maturity
 * (a Chapman–Richards form with shape 2). k is solved so that f(30) = frac30.
 */
export function rateForFrac30(frac30: number): number {
  const f = Math.min(Math.max(frac30, 0.01), 0.99)
  return -Math.log(1 - Math.sqrt(f)) / 30
}

export function growthFraction(age: number, k: number): number {
  if (!(age > 0) || !(k > 0)) return 0
  return (1 - Math.exp(-k * age)) ** 2
}

export type TreeDims = { heightM: number; canopyM: number }

/** Tree size at a given age. growthMultiplier scales the rate constant (1 = species default). */
export function treeDims(sp: Species, age: number, growthMultiplier = 1, size: TreeSize = 'medium'): TreeDims {
  const start = SIZES[size]
  const g = Math.max(growthMultiplier, 0)
  const fh = growthFraction(age, rateForFrac30(sp.height30Frac) * g)
  const fc = growthFraction(age, rateForFrac30(sp.canopy30Frac) * g)
  return {
    heightM: start.heightM + (sp.matureHeightM - start.heightM) * fh,
    canopyM: start.canopyM + (sp.matureCanopyM - start.canopyM) * fc,
  }
}

/** Age of the tree in a slot at analysis year t, given replacement at end of lifespan (whole years, as the replacement cost is counted). */
export function ageAt(year: number, lifespan: number): number {
  const life = Math.round(lifespan)
  if (!(life > 0) || year < life) return year
  return year % life
}
