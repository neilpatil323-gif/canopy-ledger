// What a tree costs, by where the house is and by the tree itself (species and nursery size).
import { SIZES, type Species, type TreeSize } from '../data/species'
import { DEFAULT_ASSUMPTIONS, type Assumptions } from './assumptions'

/**
 * State: [price level of goods, price level of services other than housing and utilities, home electricity in cents per kWh].
 * Price levels: US Bureau of Economic Analysis, Regional Price Parities 2025 (US = 100).
 * Electricity: EIA Electric Power Monthly table 5.6.B, January to September 2026 average (as reprinted by solar.com).
 */
const STATE_PRICES: Record<string, [goods: number, services: number, cents: number]> = {
  'Alabama': [95.991, 99.173, 16.53],
  'Alaska': [111.862, 102.655, 27.38],
  'Arizona': [95.672, 104.328, 15.30],
  'Arkansas': [91.77, 94.739, 13.85],
  'California': [104.619, 104.445, 32.35],
  'Colorado': [100.787, 99.368, 16.92],
  'Connecticut': [100.401, 101.382, 27.44],
  'Delaware': [96.617, 97.898, 18.08],
  'District of Columbia': [106.909, 100.631, 24.96],
  'Florida': [97.736, 98.804, 15.25],
  'Georgia': [96.478, 97.35, 15.58],
  'Hawaii': [113.685, 102.359, 46.64],
  'Idaho': [99.405, 101.562, 13.14],
  'Illinois': [104.672, 99.454, 19.22],
  'Indiana': [96.241, 96.894, 17.04],
  'Iowa': [93.345, 96.856, 14.60],
  'Kansas': [93.635, 97.383, 15.33],
  'Kentucky': [96.02, 98.364, 14.12],
  'Louisiana': [92.326, 95.01, 13.28],
  'Maine': [98.863, 101.673, 30.33],
  'Maryland': [102.624, 99.51, 21.34],
  'Massachusetts': [101.684, 103.025, 30.27],
  'Michigan': [96.367, 98.513, 21.88],
  'Minnesota': [103.618, 100.496, 16.54],
  'Mississippi': [95.954, 98.891, 14.98],
  'Missouri': [96.783, 95.839, 14.49],
  'Montana': [98.587, 101.677, 14.28],
  'Nebraska': [94.041, 97.213, 13.03],
  'Nevada': [98.202, 101.459, 13.35],
  'New Hampshire': [100.665, 102.92, 27.12],
  'New Jersey': [108.463, 104.578, 24.14],
  'New Mexico': [97.486, 100.818, 15.53],
  'New York': [108.142, 105.306, 29.17],
  'North Carolina': [94.84, 94.914, 15.00],
  'North Dakota': [95.146, 96.349, 12.62],
  'Ohio': [95.108, 96.684, 18.84],
  'Oklahoma': [91.807, 94.855, 14.01],
  'Oregon': [105.966, 103.869, 15.49],
  'Pennsylvania': [100.656, 99.3, 21.24],
  'Rhode Island': [100.16, 100.777, 29.14],
  'South Carolina': [94.403, 95.346, 15.97],
  'South Dakota': [94.067, 97.676, 14.75],
  'Tennessee': [95.742, 98.075, 13.73],
  'Texas': [96.197, 97.539, 16.01],
  'Utah': [101.335, 101.929, 13.21],
  'Vermont': [98.659, 100.391, 24.02],
  'Virginia': [99.319, 97.256, 17.03],
  'Washington': [106.279, 105.323, 14.47],
  'West Virginia': [94.786, 95.712, 15.64],
  'Wisconsin': [96.003, 97.057, 19.09],
  'Wyoming': [97.109, 102.845, 14.09],
}
const US: [number, number, number] = [100, 100, 18.19]
const TX = STATE_PRICES.Texas
const cents = (x: number) => Math.round(x * 100) / 100

/** Default assumptions with this state's prices (US averages when the state is unknown). Texas is the base the tree prices were collected in. */
export function localAssumptions(state: string | null): Assumptions {
  const [goods, services, kwh] = (state && STATE_PRICES[state]) || US
  return {
    ...DEFAULT_ASSUMPTIONS,
    electricityPrice: cents(kwh / 100),
    treePriceMultiplier: cents(goods / TX[0]),
    installCostPerTree: Math.round(DEFAULT_ASSUMPTIONS.installCostPerTree * (services / TX[1])),
    maintenancePerTreeYear: cents(DEFAULT_ASSUMPTIONS.maintenancePerTreeYear * (services / TX[1])),
  }
}

/** Price of one tree today: buying it, and having it planted. */
export function plantingPrice(sp: Species, size: TreeSize | undefined, a: Assumptions): { tree: number; labor: number; total: number } {
  const s = SIZES[size ?? 'medium']
  const tree = sp.purchaseUSD * s.price * a.treePriceMultiplier, labor = a.installCostPerTree * s.labor
  return { tree, labor, total: tree + labor }
}
