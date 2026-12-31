import { getSpecies } from '../data/species'
import { safeAssumptions, type Assumptions } from './assumptions'
import type { Simulation } from './simulate'
import { plantingPrice } from './pricing'
import { lifespanFor } from './simulate'

// Sign convention: costs negative, benefits positive. flows[0] is year 0 (planting, undiscounted).

/** NPV = CF0 + Σ_{t≥1} CF_t / (1+r)^t */
export function npv(rate: number, flows: number[]): number {
  if (rate <= -1) throw new Error('Discount rate must be greater than -100%')
  return flows.reduce((s, cf, t) => s + cf / (1 + rate) ** t, 0)
}

/** First (fractional) year in which cumulative undiscounted cash flow reaches ≥ 0 after an initial outlay. null = never. */
export function paybackYear(flows: number[]): number | null {
  let cum = 0
  for (let t = 0; t < flows.length; t++) {
    const prev = cum
    cum += flows[t]
    if (t > 0 && prev < 0 && cum >= 0) return t - 1 + -prev / flows[t]
  }
  return flows.length && flows[0] >= 0 && cum >= 0 ? 0 : null
}

export type FinanceRow = {
  year: number
  investment: number
  maintenance: number
  replacement: number
  coolingSavings: number
  heatingPenalty: number
  net: number
  cumulative: number
  discountedNet: number
  cumulativeDiscounted: number
  coolingKWh: number
  heatingKWh: number
}

export type FinanceSummary = {
  rows: FinanceRow[]
  initialInvestment: number
  npv: number
  paybackYear: number | null
  roi: number | null
  totalBenefits: number
  totalCosts: number
  totalKWhSaved: number
  totalCO2Kg: number
  totalStormwaterGal: number
  carbonSocietalValue: number
}

export function buildFinance(sim: Simulation, assumptions: Assumptions): FinanceSummary {
  const a = safeAssumptions(assumptions)
  const trees = sim.validTrees.flatMap(t => { const sp = getSpecies(t.speciesId); return sp ? [{ sp, price: plantingPrice(sp, t.size, a).total }] : [] })
  const plantCost = trees.reduce((s, t) => s + t.price, 0)
  const maintBase = trees.reduce((s, { sp }) => s + a.maintenancePerTreeYear * sp.maintenanceFactor, 0)

  let cum = 0, cumD = 0
  const rows: FinanceRow[] = sim.years.map(y => {
    const t = y.year
    const priceT = a.electricityPrice * (1 + a.electricityEscalation) ** Math.max(t - 1, 0)
    const infl = (1 + a.costInflation) ** Math.max(t - 1, 0)
    const coolingKWh = t > 0 ? a.baseCoolingKWh * a.maxCoolingReduction * y.coolingShadeIndex : 0
    const heatingKWh = t > 0 ? a.baseHeatingKWh * a.maxHeatingPenalty * y.heatingShadeIndex : 0
    // Replacement in year t: cost of re-planting every tree whose lifespan ends that year.
    const replacement = t > 0
      ? trees.reduce((s, { sp, price }) => s + (t % lifespanFor(sp, a) === 0 ? price * infl : 0), 0)
      : 0
    const row = {
      year: t,
      investment: t === 0 ? -plantCost : 0,
      maintenance: t > 0 ? -maintBase * infl : 0,
      replacement: replacement ? -replacement : 0,
      coolingSavings: coolingKWh * priceT,
      heatingPenalty: -heatingKWh * priceT,
      coolingKWh, heatingKWh,
      net: 0, cumulative: 0, discountedNet: 0, cumulativeDiscounted: 0,
    }
    row.net = row.investment + row.maintenance + row.replacement + row.coolingSavings + row.heatingPenalty
    cum += row.net
    row.cumulative = cum
    row.discountedNet = row.net / (1 + a.discountRate) ** t
    cumD += row.discountedNet
    row.cumulativeDiscounted = cumD
    return row
  })

  const flows = rows.map(r => r.net)
  const totalBenefits = rows.reduce((s, r) => s + r.coolingSavings, 0)
  const totalCosts = -rows.reduce((s, r) => s + r.investment + r.maintenance + r.replacement + r.heatingPenalty, 0)
  const totalCO2Kg = sim.years.reduce((s, y) => s + y.co2Kg, 0)
  return {
    rows,
    initialInvestment: plantCost,
    npv: npv(a.discountRate, flows),
    paybackYear: trees.length ? paybackYear(flows) : null,
    roi: plantCost > 0 ? cum / plantCost : null,
    totalBenefits,
    totalCosts,
    totalKWhSaved: rows.reduce((s, r) => s + r.coolingKWh - r.heatingKWh, 0),
    totalCO2Kg,
    totalStormwaterGal: sim.years.reduce((s, y) => s + y.stormwaterGal, 0),
    carbonSocietalValue: (totalCO2Kg / 1000) * a.carbonPricePerTonne,
  }
}

/**
 * Break-even values: NPV is linear in electricity price and in annual maintenance (for a fixed simulation),
 * so two evaluations give the exact value at which NPV = 0. null = no meaningful break-even.
 */
export function breakEven(sim: Simulation, a: Assumptions): { electricityPrice: number | null; maintenancePerTreeYear: number | null } {
  const solve = (key: 'electricityPrice' | 'maintenancePerTreeYear', x1: number, x2: number) => {
    const n1 = buildFinance(sim, { ...a, [key]: x1 }).npv
    const n2 = buildFinance(sim, { ...a, [key]: x2 }).npv
    if (Math.abs(n2 - n1) < 1e-9) return null
    const x = x1 - (n1 * (x2 - x1)) / (n2 - n1)
    return Number.isFinite(x) && x >= 0 ? x : null
  }
  if (!sim.validTrees.length) return { electricityPrice: null, maintenancePerTreeYear: null }
  return { electricityPrice: solve('electricityPrice', 0, 1), maintenancePerTreeYear: solve('maintenancePerTreeYear', 0, 100) }
}
