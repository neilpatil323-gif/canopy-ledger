// Everything read from the aerial photo's pixels in one place, so it can run in the photo worker (photo.worker.ts) or, where
// there is none, on the page. No browser objects are used here.
import type { Area, Building, Road } from './api'
import { fitRoads, fittedRoads } from './roadFit'
import { fitFootprint, fitGlobalShift, roofForm } from './fitFootprint'
import { touchesGap, type Mosaic } from './imagery'
import { shareInside } from './api'
import { centroid, distToLine, polygonArea, type XY } from './geo'
import { detectPools } from './pools'

export type RefineStats = {
  houses: number; moved: number; gables: number; shift: { x: number; y: number } | null; pools: number; roadsFitted: number
  /** photo tiles that did not load: outlines, roads and pools there were left as published */
  missing: number
}

const done = new WeakSet<Building>()
const shifted = new WeakSet<Building>() // already moved by the area-wide shift (a house under a missing tile gets that, and its own fit later)
const poolsDone = new WeakSet<Area[]>()
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
/** Closest approach of two outlines (corners to edges, both ways). */
export const gapBetween = (a: XY[], b: XY[]) => Math.min(...a.map(p => distToLine(p, b, true)), ...b.map(p => distToLine(p, a, true)))
const overlapping = (a: XY[], b: XY[]) => shareInside(a, b) > 0.02 || shareInside(b, a) > 0.02

/** The fitting itself, changing its arguments in place. A generator, so a page without the worker can pause between houses. */
export function* refineSteps(m: Mosaic, buildings: Building[], areas?: Area[], roads?: Road[]): Generator<void, RefineStats> {
  const stats: RefineStats = { houses: 0, moved: 0, gables: 0, shift: null, pools: 0, roadsFitted: 0, missing: m.missing }
  if (roads?.length) { stats.roadsFitted = fitRoads(m, roads).fitted; yield } // lines onto the real asphalt, widths measured
  // Per-house fitting everywhere the photo reaches (~±300 m); buildings beyond it just take the area-wide shift.
  const near = (b: Building) => b.polygon.every(p => Math.abs(p.x) < 290 && Math.abs(p.y) < 290)
  const inReach = buildings.filter(b => !done.has(b) && polygonArea(b.polygon) >= 25 && near(b))
  const far = buildings.filter(b => !done.has(b) && !near(b))
  // Under a missing tile there is nothing to fit to: like the far ones, but tried again with the next photo.
  const unseen = inReach.filter(b => touchesGap(m, b.polygon, 8)), todo = inReach.filter(b => !unseen.includes(b))

  // 1. Whole-area registration measured from the photo itself (does not depend on OpenStreetMap being reachable):
  //    the national footprints share one offset of a few metres, which is bigger than a per-house search can fix.
  const national = (l: Building[]) => l.filter(b => b.source === 'ornl' && !shifted.has(b))
  const shift = fitGlobalShift(m, national(todo).map(b => b.polygon))
  if (shift) {
    for (const b of [...national(todo), ...national(far), ...national(unseen)]) { b.polygon = b.polygon.map(p => ({ x: p.x + shift.x, y: p.y + shift.y })); shifted.add(b) }
    stats.shift = { x: shift.x, y: shift.y }
  }
  for (const b of far) done.add(b)
  yield

  // 2. Per-house refinement and roof form.
  const fits: { b: Building; f: ReturnType<typeof fitFootprint>; c: XY }[] = []
  for (const b of todo) { fits.push({ b, f: fitFootprint(m, b.polygon), c: centroid(b.polygon) }); yield }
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
    yield
  }

  // 3. Swimming pools seen in the photo (added once to the shared area list; mapped OSM pools are kept as they are).
  if (areas && !poolsDone.has(areas)) {
    if (!m.missing) poolsDone.add(areas)
    const found = detectPools(m, buildings).filter(p => !areas.some(a => a.kind === 'pool' && Math.hypot(a.polygon[0].x - p.polygon[0].x, a.polygon[0].y - p.polygon[0].y) < 6))
    const ids = new Set(areas.map(a => a.id))
    for (const p of found) while (ids.has(p.id)) p.id -= 1000 // a second look, after an incomplete photo, numbers from the start again
    areas.push(...found)
  }
  stats.pools = areas ? areas.filter(a => a.kind === 'pool').length : 0
  return stats
}

// --- the same work on copies: the worker cannot reach the page's objects, so it gets the lists and answers with the changes ---

export type RefineJob = { buildings: Building[]; /** which are fitted already, and which had the area-wide shift */ done: boolean[]; shifted: boolean[]; areas?: Area[]; poolsDone: boolean; roads: Road[]; roadsDone: boolean[] }
export type RefineAnswer = {
  stats: RefineStats
  /** one entry per building: what was finished, and only the fields that changed */
  buildings: { done: boolean; shifted: boolean; polygon?: XY[]; roof?: Building['roof'] }[]
  pools: Area[]
  roads: { points?: XY[]; widthM: number; done: boolean }[]
}

export function refineJob(buildings: Building[], areas: Area[] | undefined, roads: Road[] = []): RefineJob {
  return { buildings, done: buildings.map(b => done.has(b)), shifted: buildings.map(b => shifted.has(b)), areas, poolsDone: !!areas && poolsDone.has(areas), roads, roadsDone: roads.map(r => fittedRoads.has(r)) }
}

export function runRefineJob(m: Mosaic, j: RefineJob): RefineAnswer {
  const { buildings, areas, roads } = j
  buildings.forEach((b, i) => { if (j.done[i]) done.add(b); if (j.shifted[i]) shifted.add(b) })
  if (areas && j.poolsDone) poolsDone.add(areas)
  roads.forEach((r, i) => { if (j.roadsDone[i]) fittedRoads.add(r) })
  const polygons = buildings.map(b => b.polygon), points = roads.map(r => r.points), mapped = areas?.length ?? 0
  const steps = refineSteps(m, buildings, areas, roads)
  let s = steps.next()
  while (!s.done) s = steps.next()
  return {
    stats: s.value,
    buildings: buildings.map((b, i) => ({ done: done.has(b), shifted: shifted.has(b), polygon: b.polygon === polygons[i] ? undefined : b.polygon, roof: done.has(b) && !j.done[i] ? b.roof : undefined })),
    pools: areas?.slice(mapped) ?? [],
    roads: roads.map((r, i) => ({ points: r.points === points[i] ? undefined : r.points, widthM: r.widthM, done: fittedRoads.has(r) })),
  }
}

/** Put the worker's answer onto the page's own objects. */
export function applyRefine(a: RefineAnswer, buildings: Building[], areas?: Area[], roads: Road[] = []) {
  a.buildings.forEach((r, i) => {
    const b = buildings[i]
    if (r.done) done.add(b)
    if (r.shifted) shifted.add(b)
    if (r.polygon) b.polygon = r.polygon
    if (r.roof) b.roof = r.roof
  })
  a.roads.forEach((r, i) => {
    if (r.done) fittedRoads.add(roads[i])
    if (r.points) roads[i].points = r.points
    roads[i].widthM = r.widthM
  })
  if (areas) { areas.push(...a.pools); if (!a.stats.missing) poolsDone.add(areas) }
}
