// Species parameters for Central/North Texas residential planting.
// `verified` lists the fields backed by a source we actually read (see RESEARCH_SOURCES.md).
// Every other value is a documented planning ASSUMPTION and is labelled as such in the UI.

export type Species = {
  id: string
  name: string
  latin: string
  leaf: 'evergreen' | 'deciduous'
  native: boolean
  /** typical mature height, metres */
  matureHeightM: number
  /** typical mature canopy diameter, metres */
  matureCanopyM: number
  /** fraction of (mature - planting) size reached at age 30, height and canopy */
  height30Frac: number
  canopy30Frac: number
  lifespanYears: number
  water: 'low' | 'moderate' | 'high'
  growthLabel: string
  /** Texas price of a tree in a 15-gallon pot, USD (see RESEARCH_SOURCES.md; other pot sizes and states are worked out from it) */
  purchaseUSD: number
  /** multiplier on the global annual maintenance cost */
  maintenanceFactor: number
  /** fraction of rainfall intercepted by canopy (assumption) */
  interceptionFrac: number
  notes: string
  /** shown wherever the species is offered: a reason to think twice */
  caution?: string
  verified: string[]
  sources: string[]
}

const TFS_LIVE_OAK = 'https://tfsweb.tamu.edu/?p=24265'
const TFS_DB_LIVE_OAK = 'https://texastreeplanting.tamu.edu/Display_Onetree.aspx?tid=88'
const AUSTIN_LACEY_OAK = 'https://www.austintexas.gov/watershed-protection/plant-guide/oak-lacey'
const TFS_INVASIVE = 'https://tfsweb.tamu.edu/?p=9718'
const UF_LIVE_OAK = 'https://edis.ifas.ufl.edu/publication/ST564'

export const SPECIES: Species[] = [
  {
    id: 'live-oak', name: 'Live oak', latin: 'Quercus virginiana', leaf: 'evergreen', native: true,
    matureHeightM: 15.2, matureCanopyM: 24, height30Frac: 0.7, canopy30Frac: 0.6,
    lifespanYears: 200, water: 'moderate', growthLabel: 'Rapid (up to 2.5 ft a year)',
    purchaseUSD: 165, maintenanceFactor: 1.2, interceptionFrac: 0.22,
    notes: 'Wide shade that stays green all year. Needs lots of room; can develop surface roots. Oak wilt risk: avoid pruning Feb–June.',
    verified: ['full height (50 ft, Texas A&M Forest Service)', 'green all year', 'rapid growth', 'moderate water', 'oak wilt risk and need for room', 'price (one San Antonio nursery)'],
    sources: [TFS_LIVE_OAK, TFS_DB_LIVE_OAK, UF_LIVE_OAK],
  },
  {
    id: 'cedar-elm', name: 'Cedar elm', latin: 'Ulmus crassifolia', leaf: 'deciduous', native: true,
    matureHeightM: 15, matureCanopyM: 12, height30Frac: 0.7, canopy30Frac: 0.65,
    lifespanYears: 100, water: 'low', growthLabel: 'Moderate (assumption)',
    purchaseUSD: 170, maintenanceFactor: 1.0, interceptionFrac: 0.15,
    notes: 'Drought-tolerant Texas native, upright oval crown. Bare in winter, which lets the sun through.',
    verified: [], sources: [],
  },
  {
    id: 'shumard-oak', name: 'Shumard oak', latin: 'Quercus shumardii', leaf: 'deciduous', native: true,
    matureHeightM: 18, matureCanopyM: 14, height30Frac: 0.65, canopy30Frac: 0.6,
    lifespanYears: 120, water: 'moderate', growthLabel: 'Moderate–fast (assumption)',
    purchaseUSD: 170, maintenanceFactor: 1.1, interceptionFrac: 0.15,
    notes: 'Large native red oak with fall color. Oak wilt susceptible (red oak group).',
    verified: [], sources: [],
  },
  {
    id: 'bur-oak', name: 'Bur oak', latin: 'Quercus macrocarpa', leaf: 'deciduous', native: true,
    matureHeightM: 18, matureCanopyM: 18, height30Frac: 0.5, canopy30Frac: 0.45,
    lifespanYears: 200, water: 'low', growthLabel: 'Moderate (assumption)',
    purchaseUSD: 175, maintenanceFactor: 1.0, interceptionFrac: 0.15,
    notes: 'Very drought-hardy, wide crown, long-lived. Large acorns.',
    verified: [], sources: [],
  },
  {
    id: 'lacey-oak', name: 'Lacey oak', latin: 'Quercus laceyi', leaf: 'deciduous', native: true,
    matureHeightM: 10.7, matureCanopyM: 7.6, height30Frac: 0.6, canopy30Frac: 0.65,
    lifespanYears: 100, water: 'low', growthLabel: 'Slow',
    purchaseUSD: 185, maintenanceFactor: 0.9, interceptionFrac: 0.14,
    notes: 'Small native oak for tight city yards. Very low water, resistant to oak wilt, and slow to reach shade size.',
    verified: ['full size (30 to 50 ft tall, 25 ft wide, City of Austin)', 'bare in winter', 'slow growth', 'low water', 'oak wilt resistance'],
    sources: [AUSTIN_LACEY_OAK],
  },
  {
    id: 'chinese-pistache', name: 'Chinese pistache', latin: 'Pistacia chinensis', leaf: 'deciduous', native: false,
    matureHeightM: 10, matureCanopyM: 10, height30Frac: 0.8, canopy30Frac: 0.8,
    lifespanYears: 60, water: 'low', growthLabel: 'Moderate–fast (assumption)',
    purchaseUSD: 160, maintenanceFactor: 0.9, interceptionFrac: 0.14,
    notes: 'Smaller yard tree with strong fall color; fits tighter lots. Its seeds spread into natural areas, so a native tree is the safer choice.',
    caution: 'Listed as invasive in Central Texas',
    verified: ['invasive listing (Texas A&M Forest Service)'], sources: [TFS_INVASIVE],
  },
]

export const PLANTING_HEIGHT_M = 3.0 // ~10 ft nursery tree (assumption)
export const PLANTING_CANOPY_M = 1.2

export type TreeSize = 'small' | 'medium' | 'large'
/**
 * Nursery sizes. `price` scales the 15-gallon price: ratios from live oak at one San Antonio nursery ($69.99, $164.99, $349.99).
 * `labor` scales the planting cost and the starting sizes are planning assumptions.
 */
export const SIZES: Record<TreeSize, { label: string; pot: string; price: number; labor: number; heightM: number; canopyM: number }> = {
  small: { label: 'Small', pot: '5 gal', price: 0.42, labor: 0.5, heightM: 1.5, canopyM: 0.6 },
  medium: { label: 'Medium', pot: '15 gal', price: 1, labor: 1, heightM: PLANTING_HEIGHT_M, canopyM: PLANTING_CANOPY_M },
  large: { label: 'Large', pot: '30 gal', price: 2.12, labor: 3, heightM: 4, canopyM: 1.8 },
}

export function getSpecies(id: string): Species | undefined {
  return SPECIES.find(s => s.id === id)
}
