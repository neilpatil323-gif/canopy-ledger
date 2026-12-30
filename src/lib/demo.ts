import type { Building, Road } from './api'
import type { XY } from './geo'
import type { DetectedTree } from './trees'
import type { PlacedTree } from './simulate'

const rect = (x0: number, y0: number, x1: number, y1: number): XY[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]

// Illustrative neighbourhood context for the demo (NOT real buildings): same lot pitch as the demo lot.
export const DEMO_NEIGHBORS: Building[] = [
  { id: 9001, polygon: rect(-46, -6, -31, 6), source: 'osm' },
  { id: 9002, polygon: rect(31, -8, 46, 5), levels: 2, source: 'osm' },
  { id: 9003, polygon: rect(-84, -5, -69, 5), source: 'osm' },
  { id: 9004, polygon: rect(70, -6, 85, 6), levels: 2, source: 'osm' },
  { id: 9005, polygon: rect(-12, -47, 6, -36), source: 'osm' },
  { id: 9006, polygon: rect(30, -46, 45, -35), source: 'osm' },
  { id: 9007, polygon: rect(-8, 34, 9, 46), levels: 2, source: 'osm' },
  { id: 9008, polygon: rect(-50, 32, -34, 44), source: 'osm' },
  { id: 9009, polygon: rect(29, 33, 46, 44), source: 'osm' },
  { id: 9010, polygon: rect(-88, 33, -72, 45), levels: 2, source: 'osm' },
  { id: 9011, polygon: rect(68, 34, 84, 46), source: 'osm' },
  { id: 9012, polygon: rect(-51, -48, -35, -36), levels: 2, source: 'osm' },
  { id: 9013, polygon: rect(-88, -47, -72, -36), source: 'osm' },
  { id: 9014, polygon: rect(69, -48, 86, -36), levels: 2, source: 'osm' },
  { id: 9015, polygon: rect(-10, 88, 6, 100), source: 'osm' },
  { id: 9016, polygon: rect(-49, 87, -33, 99), levels: 2, source: 'osm' },
  { id: 9017, polygon: rect(30, 88, 47, 99), source: 'osm' },
  { id: 9018, polygon: rect(69, 87, 85, 99), levels: 2, source: 'osm' },
  { id: 9019, polygon: rect(-88, 88, -71, 100), source: 'osm' },
]
export const DEMO_ROADS: Road[] = [
  { id: 9101, points: [{ x: -260, y: -24 }, { x: 260, y: -24 }], widthM: 7 },
  { id: 9102, points: [{ x: -260, y: 66 }, { x: 260, y: 66 }], widthM: 7 },
  { id: 9103, points: [{ x: 108, y: -220 }, { x: 108, y: 260 }], widthM: 7 },
]

// Illustrative demo lot — NOT a real address. Located in Central Texas so solar geometry is realistic.
export const DEMO_ORIGIN = { lat: 30.2672, lng: -97.7431 }
export const DEMO_LABEL = 'Demo lot · Central Texas (illustrative, not a real property)'

// 16 m × 12 m L-shaped single-storey house, ~170 m²
export const DEMO_BUILDING: XY[] = [
  { x: -8, y: -4 }, { x: 8, y: -4 }, { x: 8, y: 8 }, { x: 0, y: 8 }, { x: 0, y: 4 }, { x: -8, y: 4 },
]
// 38 m × 38 m parcel, drawn for context only
export const DEMO_LOT: XY[] = [{ x: -19, y: -16 }, { x: 19, y: -16 }, { x: 19, y: 22 }, { x: -19, y: 22 }]

// Illustrative street and garden trees on the neighbouring lots (display only, like the detected trees of a real address).
export const DEMO_EXISTING: DetectedTree[] = ([
  [-27, -15, 7, 8], [-52, -13, 9, 10], [-66, -15, 6, 7], [-90, -14, 8, 9], [27, -15, 6.5, 8], [52, -14, 8.5, 10], [64, -15, 6, 7], [92, -13, 9, 11],
  [-40, 17, 8, 9], [-27, 26, 10, 11], [-60, 24, 7, 8], [-76, 18, 9, 10], [40, 18, 9, 10], [56, 25, 7, 8], [76, 20, 8, 9], [-14, 28, 6, 7], [22, 30, 8, 9],
  [-22, 50, 7, 8], [13, 54, 8, 9], [-60, 52, 9, 10], [52, 54, 6.5, 8], [92, 52, 8, 9], [-94, 54, 7, 8], [28, 55, 6, 7],
  [-20, -33, 7, 8], [12, -34, 8, 9], [-4, -54, 9, 10], [24, -52, 7, 8], [-28, -52, 8, 10], [52, -33, 7, 8], [60, -52, 9, 10], [-62, -34, 6.5, 8], [-66, -54, 8, 9], [94, -34, 7, 8],
  [-22, 78, 7, 8], [16, 79, 8, 9], [-60, 78, 8, 9], [56, 78, 7, 8], [-2, 108, 9, 11], [24, 104, 8, 9], [-28, 106, 7, 8], [58, 106, 9, 10], [-64, 104, 8, 9], [94, 80, 7, 8],
] as const).map(([x, y, crownM, heightM], i) => ({ id: `demo-ex${i}`, x, y, crownM, heightM }))

// Both on the west side, where shade saves the most; each one adds a similar amount.
export const DEMO_TREES: PlacedTree[] = [
  { id: 'd1', speciesId: 'live-oak', x: -12.6, y: -3 },
  { id: 'd2', speciesId: 'cedar-elm', x: -11.2, y: 5 },
]

