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

// Leaf and crown light-blocking assumptions (fraction of direct sun blocked).
export const CROWN_OPACITY_LEAF_ON = 0.85
export const CROWN_OPACITY_LEAF_OFF = 0.3
