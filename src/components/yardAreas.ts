import { frontDirection } from '../lib/front'
import { centroid, pointInPolygon, polygonArea, type XY } from '../lib/geo'
import { buildHouse, disposeObject, houseDims, type HouseOpts } from './models3d'
import { fieldAt, ROAD_Y, roadField } from './roads3d'
import { hubOf, type View } from './scene3d'
import { buildYards, type Yard } from './yard3d'

export type YardView = Pick<View, 'building' | 'houseSpec' | 'roof' | 'front' | 'neighbors' | 'roads' | 'detected'>

/** The garage and front door of each house, by its outline: the slow part, and a tree or another house does not change it. */
const known = new WeakMap<XY[], { with: unknown[]; yard?: Yard }>()
const pause = () => new Promise(next => setTimeout(next))

/**
 * Outlines of the driveways and front paths, for the 2D map while no 3D view has drawn this house. They depend on where the
 * modelled garages and doors are, so this builds the houses as `furnish` in scene3d.ts does (keep the two alike) and throws
 * them away. One house at a time, so the page stays usable. Import this file only when needed: it brings three.js along.
 * null = stopped by `off`.
 */
export async function yardAreas(v: YardView, off: () => boolean): Promise<XY[][] | null> {
  if (!v.roads.length) return []
  const yards: Yard[] = [], hub = hubOf(v.building)
  const add = (poly: XY[], dims: ReturnType<typeof houseDims>, o: HouseOpts, made: unknown[]) => {
    let k = known.get(poly)
    if (!k || k.with.some((w, i) => w !== made[i])) {
      const h = buildHouse(poly, dims, o)
      known.set(poly, k = { with: made, yard: h.userData.yard as Yard | undefined })
      disposeObject(h)
    }
    if (k.yard) yards.push(k.yard)
  }
  add(v.building, houseDims(v.building, v.houseSpec), { detail: true, seed: 'main', main: true, roof: v.roof, front: v.front, look: 'map' }, [v.houseSpec, v.roof, v.front])
  for (const b of v.neighbors) {
    if (b.polygon.length < 3) continue
    const a = polygonArea(b.polygon), q = centroid(b.polygon), away = Math.hypot(q.x - hub.x, q.y - hub.y)
    if (a < 6 || a > 4000 || away > 130) continue // not drawn, or too far away to have a garage
    await pause()
    if (off()) return null
    add(b.polygon, houseDims(b.polygon, { levels: b.levels, heightM: b.heightM }, b.id), { detail: away < 70 && a >= 60 && !b.outbuilding, seed: b.id, roof: b.roof, front: frontDirection(b.polygon, b.address, v.roads), look: 'map' }, [b, v.roads, v.building])
  }
  await pause()
  if (off()) return null
  const f = roadField(v.roads, v.detected)
  await pause()
  if (off()) return null
  const solid = [v.building, ...v.neighbors.map(b => b.polygon)].filter(b => b.length > 2).map(b => ({ b, x0: Math.min(...b.map(q => q.x)), x1: Math.max(...b.map(q => q.x)), y0: Math.min(...b.map(q => q.y)), y1: Math.max(...b.map(q => q.y)) }))
  const blocked = (q: XY) => v.detected.some(t => Math.abs(t.x - q.x) < 0.7 && Math.abs(t.y - q.y) < 0.7)
    || solid.some(s => q.x > s.x0 && q.x < s.x1 && q.y > s.y0 && q.y < s.y1 && pointInPolygon(q, s.b))
  const { mesh, areas } = buildYards(yards, q => fieldAt(f, q.x, q.y), ROAD_Y, blocked)
  if (mesh) disposeObject(mesh)
  return areas
}
