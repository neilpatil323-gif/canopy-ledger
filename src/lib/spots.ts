// Where a tree may stand on a lot and which allowed spot shades best. Plain data in, plain data out, so it can run in the background worker.
import { SPECIES, type TreeSize } from '../data/species'
import type { Area, Building, Road } from './api'
import { centroid, distToLine, pointInPolygon, type XY } from './geo'
import { treeDims } from './growth'
import { cm } from './link'
import { bestSpot, planShade, type PlacedTree, type PlanShade, type Property, type ShadeInputs, type Spot, type SpotInputs } from './simulate'

/** Everything that decides whether a tree can stand at a point. */
export type Ground = {
  property: Property; lot?: XY[]; lotEstimated?: boolean
  neighbors: Pick<Building, 'polygon'>[]; roads: Pick<Road, 'points' | 'widthM'>[]; areas: Pick<Area, 'kind' | 'polygon'>[]
  /** driveways and front paths */
  yards: XY[][]
}
/** The ground plus the trees already growing there, which the spot search keeps clear of. */
export type Site = Ground & { existing: (XY & { crownM: number })[] }

/** Usual clearance from a wall: 15 ft, or 10 ft for species that stay under about 28 ft wide in 30 years. */
export const wallFor = (speciesId: string) => { const sp = SPECIES.find(q => q.id === speciesId); return sp && treeDims(sp, 30).canopyM <= 8.6 ? 3 : 4.5 }
/** Crown width in 20 years, used to keep trees out of each other. */
export const crown20 = (speciesId: string) => { const sp = SPECIES.find(q => q.id === speciesId); return sp ? treeDims(sp, 20).canopyM : 6 }

/** Why a tree cannot stand at a point (null = it can). An estimated lot line gets 3 m of slack, since the real one is unknown. */
export function blockedAt({ property: { building: b }, lot, lotEstimated, neighbors, roads, areas, yards }: Ground, p: XY): string | null {
  if (b.length > 2 && (pointInPolygon(p, b) || distToLine(p, b, true) < 1)) return 'That is on the house. Pick a spot on open ground.'
  if (roads.some(r => distToLine(p, r.points) < r.widthM / 2)) return 'That is in the road. Pick a spot on your lot.'
  if (yards.some(y => pointInPolygon(p, y) || distToLine(p, y, true) < 0.8)) return 'That is on a driveway or path. Pick a spot on the lawn.'
  if (neighbors.some(n => pointInPolygon(p, n.polygon))) return 'That is another building. Pick a spot on your lot.'
  if (areas.some(r => r.kind !== 'park' && pointInPolygon(p, r.polygon))) return 'That is in the water. Pick a spot on open ground.'
  if (lot && lot.length > 2 && !pointInPolygon(p, lot) && distToLine(p, lot, true) > (lotEstimated ? 3 : 0)) return 'That is outside your lot line.'
  return null
}

/** The planted tree that already stands within about 1 m of a point (its place in the list, -1 = none). `not` = the tree being moved. */
export const treeAt = (trees: PlacedTree[], p: XY, not?: string) => trees.findIndex(t => t.id !== not && Math.hypot(t.x - p.x, t.y - p.y) < 1)

/** A tree ends up in the house when the outline is moved over it. No tree can be there, so neither its savings nor its cost count. */
export const insideHouse = (building: XY[], t: XY) => building.length > 2 && pointInPolygon(t, building)
/** The trees that count: the same list unless one is inside the house. */
export const treesOutside = (building: XY[], trees: PlacedTree[]) => (trees.some(t => insideHouse(building, t)) ? trees.filter(t => !insideHouse(building, t)) : trees)

/** The one search behind "Plant at the best shade spot", the species picker and the Compare tab, so they always agree. */
export function searchSpot(site: Site, sid: string, others: PlacedTree[], a: SpotInputs, size: TreeSize): Spot | null {
  const { lot, neighbors, roads, property } = site, crown = crown20(sid)
  const hc = property.building.length > 2 ? centroid(property.building) : { x: 0, y: 0 }
  const near = neighbors.filter(n => Math.hypot(n.polygon[0].x - hc.x, n.polygon[0].y - hc.y) < 80)
  const s = bestSpot(property, others, sid, a, p => (!lot || lot.length < 3 || (pointInPolygon(p, lot) && distToLine(p, lot, true) >= 1))
    && blockedAt(site, p) === null
    && !near.some(n => distToLine(p, n.polygon, true) < 2.5)
    && !roads.some(r => distToLine(p, r.points) < r.widthM / 2 + 1.5)
    && !site.existing.some(t => Math.hypot(t.x - p.x, t.y - p.y) < Math.max(4, 0.4 * (t.crownM + crown))), wallFor(sid), size)
  return s && { ...s, ...cm(s) } // as it is planted, so the figures given for the spot are the tree's own
}

/** The spot itself with the shade of the plan once planted there, or else the species that does have a useful spot. */
export type BestPlanting = { spot: Spot; shade: PlanShade } | { spot: null; alt?: string }

export function bestPlanting(site: Site, sid: string, trees: PlacedTree[], a: SpotInputs & ShadeInputs, size: TreeSize): BestPlanting {
  const spot = searchSpot(site, sid, trees, a, size)
  if (spot) return { spot, shade: planShade(site.property, [...trees, { id: 'new', speciesId: sid, x: spot.x, y: spot.y, size }], a) }
  const alt = SPECIES.filter(q => q.id !== sid).map(q => ({ q, s: searchSpot(site, q.id, trees, a, size) })).filter(x => x.s && x.s.netKWh >= 5)
    .sort((x, y) => +!!x.q.caution - +!!y.q.caution || y.s!.netKWh - x.s!.netKWh)[0] // a species with a warning comes last
  return { spot: null, alt: alt?.q.id }
}
