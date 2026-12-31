// Default model assumptions, with Texas prices; pricing.ts swaps in the prices of other states. Every value is user-adjustable in the UI.
// Provenance for each default is documented in ASSUMPTIONS.md.

export type Assumptions = {
  electricityPrice: number        // USD per kWh
  electricityEscalation: number   // fraction per year
  costInflation: number           // fraction per year, applied to maintenance & replacement
  baseCoolingKWh: number          // household annual electricity used for cooling
  baseHeatingKWh: number          // household annual heating, electric-equivalent kWh
  maxCoolingReduction: number     // fraction of cooling avoided if the roof were 100% shaded all summer afternoon
  maxHeatingPenalty: number       // fraction of heating added if the roof were 100% shaded all winter day
  discountRate: number            // fraction per year
  treePriceMultiplier: number     // local price level of trees, 1 = Texas
  installCostPerTree: number      // USD, for a 15-gallon tree
  maintenancePerTreeYear: number  // USD per tree per year (before species factor)
  growthMultiplier: number        // 1 = species default growth rate
  lifespanOverride: number        // years; 0 = use species lifespan
  analysisYears: number
  annualRainfallMM: number
  co2PerM2CanopyKg: number        // gross CO2 sequestration per m² of canopy per year
  carbonPricePerTonne: number     // societal value only, never added to homeowner NPV
}

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  electricityPrice: 0.16,
  electricityEscalation: 0.02,
  costInflation: 0.025,
  baseCoolingKWh: 4000,
  baseHeatingKWh: 1500,
  maxCoolingReduction: 0.15,
  maxHeatingPenalty: 0.1,
  discountRate: 0.05,
  treePriceMultiplier: 1,
  installCostPerTree: 150,
  maintenancePerTreeYear: 25,
  growthMultiplier: 1,
  lifespanOverride: 0,
  analysisYears: 30,
  annualRainfallMM: 860,
  co2PerM2CanopyKg: 1.0,
  carbonPricePerTonne: 0,
}

/** Limits as the panel shows them: shown value = stored value × scale (1 when not set). `whole` = whole numbers only. */
export type Limit = { min: number; max: number; step: number; scale?: number; whole?: boolean }

export const ASSUMPTION_LIMITS: Record<keyof Assumptions, Limit> = {
  electricityPrice: { min: 0.05, max: 0.6, step: 0.01 },
  electricityEscalation: { min: 0, max: 8, step: 0.5, scale: 100 },
  costInflation: { min: 0, max: 8, step: 0.5, scale: 100 },
  baseCoolingKWh: { min: 500, max: 12000, step: 100 },
  baseHeatingKWh: { min: 0, max: 10000, step: 100 },
  maxCoolingReduction: { min: 0, max: 40, step: 1, scale: 100 },
  maxHeatingPenalty: { min: 0, max: 30, step: 1, scale: 100 },
  discountRate: { min: 0, max: 15, step: 0.5, scale: 100 },
  treePriceMultiplier: { min: 0.25, max: 4, step: 0.05 },
  installCostPerTree: { min: 0, max: 1000, step: 10 },
  maintenancePerTreeYear: { min: 0, max: 300, step: 5 },
  growthMultiplier: { min: 0.3, max: 2, step: 0.05 },
  lifespanOverride: { min: 0, max: 200, step: 5, whole: true }, // the model runs in whole years
  analysisYears: { min: 5, max: 50, step: 1, whole: true },
  annualRainfallMM: { min: 4, max: 80, step: 1, scale: 1 / 25.4 },
  co2PerM2CanopyKg: { min: 0, max: 0.6, step: 0.01, scale: 0.204816 },
  carbonPricePerTonne: { min: 0, max: 300, step: 5 },
}
const KEYS = Object.keys(ASSUMPTION_LIMITS) as (keyof Assumptions)[]

/** Values typed by a user or read from a link: drops unknown and non-finite ones, keeps the rest inside the limits, whole years where needed. */
export function cleanAssumptions(partial: Partial<Assumptions>): Partial<Assumptions> {
  const out: Partial<Assumptions> = {}
  for (const k of KEYS) {
    const x = partial[k], { min, max, scale = 1, whole } = ASSUMPTION_LIMITS[k]
    if (x === undefined || !Number.isFinite(x)) continue
    const y = Math.min(Math.max(x, min / scale), max / scale)
    out[k] = whole ? Math.round(y) : y
  }
  return out
}

/**
 * Last guard inside the maths: finite, not negative, whole years. No upper limits here, because the break-even search
 * tries prices outside the panel's range.
 */
export function safeAssumptions(a: Assumptions): Assumptions {
  const out = { ...a }
  for (const k of KEYS) {
    const x = Number.isFinite(a[k]) ? Math.max(a[k], 0) : DEFAULT_ASSUMPTIONS[k]
    out[k] = ASSUMPTION_LIMITS[k].whole ? Math.round(x) : x
  }
  return out
}

// Leaf and crown light-blocking assumptions (fraction of direct sun blocked).
export const CROWN_OPACITY_LEAF_ON = 0.85
export const CROWN_OPACITY_LEAF_OFF = 0.3
