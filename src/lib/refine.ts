// Fit every footprint to its real roof in the aerial photo, guess its roof form, and find swimming pools. Runs once per
// building / area list (results are stored on the cached objects), and is skipped silently if the photo can't be loaded.
import type { Area, Building, Road } from './api'
import { fitRoads } from './roadFit'
import { fitFootprint, fitGlobalShift, roofForm } from './fitFootprint'
import { loadMosaic } from './imagery'
import { shareInside } from './api'
import { centroid, distToLine, polygonArea, type LatLng, type XY } from './geo'
import { detectPools } from './pools'

const done = new WeakSet<Building>()
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
/** Closest approach of two outlines (corners to edges, both ways). */
export const gapBetween = (a: XY[], b: XY[]) => Math.min(...a.map(p => distToLine(p, b, true)), ...b.map(p => distToLine(p, a, true)))
const overlapping = (a: XY[], b: XY[]) => shareInside(a, b) > 0.02 || shareInside(b, a) > 0.02
const poolsDone = new WeakSet<Area[]>()

export type RefineStats = { houses: number; moved: number; gables: number; shift: { x: number; y: number } | null; pools: number; roadsFitted: number }

export async function refineBuildings(origin: LatLng, buildings: Building[], areas?: Area[], roads?: Road[]): Promise<RefineStats> {
  const m = await loadMosaic(origin)
  const stats: RefineStats = { houses: 0, moved: 0, gables: 0, shift: null, pools: 0, roadsFitted: 0 }
  if (roads?.length) stats.roadsFitted = fitRoads(m, roads).fitted // lines onto the real asphalt, widths measured
  // Per-house fitting everywhere the photo reaches (~±300 m); buildings beyond it just take the area-wide shift.
  const near = (b: Building) => b.polygon.every(p => Math.abs(p.x) < 290 && Math.abs(p.y) < 290)
  const todo = buildings.filter(b => !done.has(b) && polygonArea(b.polygon) >= 25 && near(b))
  const far = buildings.filter(b => !done.has(b) && !near(b))

  // 1. Whole-area registration measured from the photo itself (does not depend on OpenStreetMap being reachable):
  //    the national footprints share one offset of a few metres, which is bigger than a per-house search can fix.
  const national = todo.filter(b => b.source === 'ornl')
  const shift = fitGlobalShift(m, national.map(b => b.polygon))
  if (shift) {
    for (const b of [...national, ...far.filter(f => f.source === 'ornl')]) b.polygon = b.polygon.map(p => ({ x: p.x + shift.x, y: p.y + shift.y }))
    stats.shift = { x: shift.x, y: shift.y }
  }
  for (const b of far) done.add(b)

  // 2. Per-house refinement and roof form.
  const fits = todo.map(b => ({ b, f: fitFootprint(m, b.polygon), c: centroid(b.polygon) }))
  // A house whose move disagrees with the moves of the houses around it is following something else (a fence, a shadow,
  // the next roof): the houses on one street share the same photo error, so they move alike.
  const moved = fits.filter(x => x.f.improved)
  for (const x of fits) {
    if (!x.f.improved) continue
    const near = moved.filter(y => y !== x && Math.hypot(y.c.x - x.c.x, y.c.y - x.c.y) < 40)
    if (near.length >= 3 && Math.hypot(x.f.dx - median(near.map(y => y.f.dx)), x.f.dy - median(near.map(y => y.f.dy))) > 1.5) x.f.improved = false
  }
  const others = (b: Building, c: XY) => buildings.filter(o => o !== b && Math.hypot(centroid(o.polygon).x - c.x, centroid(o.polygon).y - c.y) < 45)
  for (const { b, f, c } of fits) {
    done.add(b)
    if (f.improved) {
      // never let a move push two houses into each other or squeeze the space between them
      const bad = others(b, c).some(o => {
        const was = gapBetween(b.polygon, o.polygon), now = gapBetween(f.polygon, o.polygon)
        return (now < 1.5 && now < was - 0.1) || (overlapping(f.polygon, o.polygon) && !overlapping(b.polygon, o.polygon))
      })
      if (!bad) { b.polygon = f.polygon; stats.moved++ }
    }
    b.roof = roofForm(m, b.polygon)
    stats.houses++
    if (b.roof.kind === 'gable') stats.gables++
  }

  // 3. Swimming pools seen in the photo (added once to the shared area list; mapped OSM pools are kept as they are).
  if (areas && !poolsDone.has(areas)) {
    poolsDone.add(areas)
    const found = detectPools(m, buildings).filter(p => !areas.some(a => a.kind === 'pool' && Math.hypot(a.polygon[0].x - p.polygon[0].x, a.polygon[0].y - p.polygon[0].y) < 6))
    areas.push(...found)
  }
  stats.pools = areas ? areas.filter(a => a.kind === 'pool').length : 0
  return stats
}
