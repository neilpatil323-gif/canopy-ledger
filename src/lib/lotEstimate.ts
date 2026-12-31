// Estimated lot (property) outline for the searched house.
//
// There is no key-free, nationwide parcel dataset, so the real legal boundary is NOT known. This estimates it from what we
// do have: every point of ground is assigned to the nearest building, so the lot is the house's share of the block,
// split halfway between neighbours (side yards, back yards) and cut off at the street (road edge plus a verge/sidewalk).
// The result is a plausible lot, usually within a few metres of the real one on ordinary suburban streets, and is always
// presented to the user as an estimate.
import { centroid, convexHull, pointInPolygon, polygonArea, type XY } from './geo'

export type LotRoad = { points: XY[]; widthM: number }
export type LotEstimate = { polygon: XY[]; areaM2: number; widthM: number; depthM: number }

const CELL = 0.5
const MAX_REACH_M = 38 // a lot never extends farther than this from the house walls (open land has no neighbours to split it)
const VERGE_M = 2.8 // sidewalk and grass strip between the road edge and the property line
const OPEN_R_M = 7.5 // ground more than NEAR_HOUSE_M from the house stays only where a disc this wide fits (no spikes into open land)
const NEAR_HOUSE_M = 12
const CLEAR_M = 3 // the lot always reaches this far past the walls: a wide road behind a house must not cut through its back yard
const SHED_M2 = 30 // smaller buildings are sheds / garages: they belong to a lot rather than split it
const OWN_OUTBUILDING_M2 = 75 // ...and so does a garage this size or smaller standing within 12 m of the house

function distToSeg(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}
/** The outer edge of a set of grid cells, as a polygon with the staircase smoothed away. Unlike a convex hull it never refills a bay that belongs to a neighbour. */
export function traceOuter(inside: Uint8Array, W: number, H: number, x0: number, y0: number): XY[] {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && inside[y * W + x] === 1
  const out = new Map<number, number[]>(), key = (x: number, y: number) => y * (W + 1) + x
  const add = (ax: number, ay: number, bx: number, by: number) => { const k = key(ax, ay); out.set(k, [...(out.get(k) ?? []), key(bx, by)]) }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!at(x, y)) continue
    if (!at(x, y - 1)) add(x, y, x + 1, y)
    if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1)
    if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1)
    if (!at(x - 1, y)) add(x, y + 1, x, y)
  }
  let best: XY[] = [], bestArea = 0
  for (const start of [...out.keys()]) {
    while (out.get(start)?.length) {
      const loop: XY[] = []
      let cur = start
      for (;;) {
        loop.push({ x: x0 + (cur % (W + 1)) * CELL, y: y0 + Math.floor(cur / (W + 1)) * CELL })
        const nexts = out.get(cur)
        if (!nexts?.length) break
        cur = nexts.pop()!
        if (cur === start) break
      }
      const a = polygonArea(loop)
      if (a > bestArea) { bestArea = a; best = loop }
    }
  }
  if (best.length < 4) return []
  const lean = best.filter((p, i) => { const a = best[(i + best.length - 1) % best.length], b = best[(i + 1) % best.length]; return Math.abs((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x)) > 1e-9 })
  return simplify(lean, 0.6)
}
function distToPoly(p: XY, poly: XY[]): number {
  if (pointInPolygon(p, poly)) return 0
  let d = Infinity
  for (let i = 0; i < poly.length; i++) d = Math.min(d, distToSeg(p, poly[i], poly[(i + 1) % poly.length]))
  return d
}

type Box = { x0: number; y0: number; x1: number; y1: number }
const boxOf = (pts: XY[]): Box => { const xs = pts.map(p => p.x), ys = pts.map(p => p.y); return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) } }
/** Surely farther than `d` from everything in the box (a quick way out before the exact distance; the margin covers rounding). */
const beyond = (p: XY, b: Box, d: number) => p.x < b.x0 - d - 1e-6 || p.x > b.x1 + d + 1e-6 || p.y < b.y0 - d - 1e-6 || p.y > b.y1 + d + 1e-6

/** Oriented bounding rectangle of a convex polygon along the given axis direction. */
function rectAlong(poly: XY[], ux: number, uy: number): { rect: XY[]; w: number; d: number } {
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity
  for (const p of poly) {
    const a = p.x * ux + p.y * uy, b = -p.x * uy + p.y * ux
    a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b)
  }
  const P = (a: number, b: number) => ({ x: a * ux - b * uy, y: a * uy + b * ux })
  return { rect: [P(a0, b0), P(a1, b0), P(a1, b1), P(a0, b1)], w: a1 - a0, d: b1 - b0 }
}

/** Douglas-Peucker simplification of a closed ring. */
function simplify(ring: XY[], tol: number): XY[] {
  if (ring.length < 5) return ring
  const keep = new Array<boolean>(ring.length).fill(false)
  keep[0] = true
  let far = 0, fd = -1
  for (let i = 1; i < ring.length; i++) { const d = Math.hypot(ring[i].x - ring[0].x, ring[i].y - ring[0].y); if (d > fd) { fd = d; far = i } }
  keep[far] = true
  const rec = (i0: number, i1: number) => {
    let idx = -1, md = tol
    for (let i = i0 + 1; i < i1; i++) { const d = distToSeg(ring[i], ring[i0], ring[i1]); if (d > md) { md = d; idx = i } }
    if (idx >= 0) { keep[idx] = true; rec(i0, idx); rec(idx, i1) }
  }
  rec(0, far)
  const wrap = [...ring.slice(far), ring[0]]
  const sub = simplify2(wrap, tol)
  return [...ring.slice(0, far).filter((_, i) => keep[i]), ...sub.slice(0, -1)]
}
function simplify2(line: XY[], tol: number): XY[] {
  const keep = new Array<boolean>(line.length).fill(false)
  keep[0] = keep[line.length - 1] = true
  const rec = (i0: number, i1: number) => {
    let idx = -1, md = tol
    for (let i = i0 + 1; i < i1; i++) { const d = distToSeg(line[i], line[i0], line[i1]); if (d > md) { md = d; idx = i } }
    if (idx >= 0) { keep[idx] = true; rec(i0, idx); rec(idx, i1) }
  }
  rec(0, line.length - 1)
  return line.filter((_, i) => keep[i])
}

/** Typical house lots are 3 to 4 times the house footprint: where nothing else bounds the ground (woods, a cul-de-sac end) the estimate is pulled in to that. */
const MAX_LOT_PER_HOUSE = 4, MIN_LOT_CAP_M2 = 900

export function estimateLot(house: XY[], others: XY[][], roads: LotRoad[]): LotEstimate | null {
  if (house.length < 3) return null
  const cap = Math.max(MIN_LOT_CAP_M2, MAX_LOT_PER_HOUSE * polygonArea(house))
  let est = estimateLotWithin(house, others, roads, MAX_REACH_M)
  for (let reach = MAX_REACH_M - 4; est && est.areaM2 > cap && reach >= 10; reach -= 4) est = estimateLotWithin(house, others, roads, reach) ?? est
  return est
}

function estimateLotWithin(house: XY[], others: XY[][], roads: LotRoad[], maxReach: number): LotEstimate | null {
  if (house.length < 3) return null
  const hc = centroid(house)
  const xs = house.map(p => p.x), ys = house.map(p => p.y)
  const x0 = Math.min(...xs) - MAX_REACH_M, x1 = Math.max(...xs) + MAX_REACH_M
  const y0 = Math.min(...ys) - MAX_REACH_M, y1 = Math.max(...ys) + MAX_REACH_M
  const ownGarage = (p: XY[]) => polygonArea(p) <= OWN_OUTBUILDING_M2 && p.some(q => distToPoly(q, house) < 12)
  const nb = others.filter(p => p.length >= 3 && polygonArea(p) >= SHED_M2 && !ownGarage(p) && Math.hypot(centroid(p).x - hc.x, centroid(p).y - hc.y) < 120)
  // On a street of houses a lot does not run 38 m out in every direction: reach about one house spacing (never under 22 m).
  const gaps = nb.map(p => Math.hypot(centroid(p).x - hc.x, centroid(p).y - hc.y)).filter(d => d > 3).sort((a, b) => a - b)
  const lotReach = gaps.length >= 3 ? Math.max(Math.min(22, maxReach), Math.min(maxReach, gaps[Math.floor(gaps.length / 3)] * 1.1)) : maxReach
  const garages = others.filter(p => p.length >= 3 && ownGarage(p)) // the house's own detached garage and sheds are part of its lot
  const nbBox = nb.map(boxOf), garageBox = garages.map(boxOf)
  const segs = roads.flatMap(r => r.points.slice(1).map((b, k) => ({ a: r.points[k], b, reach: r.widthM / 2 + VERGE_M, box: boxOf([r.points[k], b]) })))
    .filter(s => s.box.x1 >= x0 - s.reach && s.box.x0 <= x1 + s.reach && s.box.y1 >= y0 - s.reach && s.box.y0 <= y1 + s.reach)
  const W = Math.ceil((x1 - x0) / CELL), H = Math.ceil((y1 - y0) / CELL)
  const own = new Uint8Array(W * H), dhs = new Float32Array(W * H)
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const p = { x: x0 + (i + 0.5) * CELL, y: y0 + (j + 0.5) * CELL }
      const dh = distToPoly(p, house)
      dhs[j * W + i] = dh
      if (dh > lotReach) continue
      if (dh > CLEAR_M && segs.some(s => !beyond(p, s.box, s.reach) && distToSeg(p, s.a, s.b) <= s.reach)) continue
      if (garages.some((g, k) => !beyond(p, garageBox[k], 1) && distToPoly(p, g) < 1)) { own[j * W + i] = 1; continue }
      let mine = true
      for (let k = 0; k < nb.length; k++) { if (!beyond(p, nbBox[k], dh) && distToPoly(p, nb[k]) < dh) { mine = false; break } }
      if (mine) own[j * W + i] = 1
    }
  }
  // thin strips running out from the lot into open land are not yard: keep far ground only where a disc fits
  {
    const R = Math.round(OPEN_R_M / CELL), offs: [number, number][] = []
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) if (a * a + b * b <= R * R) offs.push([a, b])
    const eroded = new Uint8Array(W * H)
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      if (!own[j * W + i] || dhs[j * W + i] <= NEAR_HOUSE_M) continue
      let ok = true
      for (const [a, b] of offs) { const x = i + a, y = j + b; if (x < 0 || y < 0 || x >= W || y >= H || !own[y * W + x]) { ok = false; break } }
      if (ok) eroded[j * W + i] = 1
    }
    const keep = new Uint8Array(W * H)
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (eroded[j * W + i]) for (const [a, b] of offs) { const x = i + a, y = j + b; if (x >= 0 && y >= 0 && x < W && y < H) keep[y * W + x] = 1 }
    for (let c = 0; c < W * H; c++) if (own[c] && dhs[c] > NEAR_HOUSE_M && !keep[c]) own[c] = 0
  }
  // keep only the area connected to the house
  const seen = new Uint8Array(W * H), region: number[] = [], stack: number[] = []
  // Seed the flood fill from every owned cell inside the house walls (its centroid can fall outside an L- or U-shaped house).
  const hx0 = Math.max(0, Math.floor((Math.min(...xs) - x0) / CELL)), hx1 = Math.min(W - 1, Math.ceil((Math.max(...xs) - x0) / CELL))
  const hy0 = Math.max(0, Math.floor((Math.min(...ys) - y0) / CELL)), hy1 = Math.min(H - 1, Math.ceil((Math.max(...ys) - y0) / CELL))
  for (let j = hy0; j <= hy1; j++) for (let i = hx0; i <= hx1; i++) {
    const c = j * W + i
    if (own[c] && !seen[c] && pointInPolygon({ x: x0 + (i + 0.5) * CELL, y: y0 + (j + 0.5) * CELL }, house)) { seen[c] = 1; stack.push(c) }
  }
  if (!stack.length) return null
  while (stack.length) {
    const c = stack.pop()!, x = c % W, y = (c - x) / W
    region.push(c)
    for (const n of [x > 0 ? c - 1 : -1, x < W - 1 ? c + 1 : -1, y > 0 ? c - W : -1, y < H - 1 ? c + W : -1]) if (n >= 0 && own[n] && !seen[n]) { seen[n] = 1; stack.push(n) }
  }
  if (region.length < 40) return null
  const pts: XY[] = []
  for (const c of region) {
    const x = c % W, y = (c - x) / W
    pts.push({ x: x0 + x * CELL, y: y0 + y * CELL }, { x: x0 + (x + 1) * CELL, y: y0 + y * CELL }, { x: x0 + x * CELL, y: y0 + (y + 1) * CELL }, { x: x0 + (x + 1) * CELL, y: y0 + (y + 1) * CELL })
  }
  const hull = convexHull(pts)
  // Lots are nearly always rectangles lined up with the street / house: use one when it fits the hull well.
  const ax = (() => { // house long axis
    let best = { len: 0, ux: 1, uy: 0 }
    for (let i = 0; i < house.length; i++) {
      const a = house[i], b = house[(i + 1) % house.length], len = Math.hypot(b.x - a.x, b.y - a.y)
      if (len > best.len) best = { len, ux: (b.x - a.x) / len, uy: (b.y - a.y) / len }
    }
    return best
  })()
  const r = rectAlong(hull, ax.ux, ax.uy)
  const hullArea = polygonArea(hull), rectArea = r.w * r.d
  // a rectangle only when ground that belongs to the house really fills it (the hull can wrap around a neighbour's corner)
  const filled = region.filter(c => pointInPolygon({ x: x0 + ((c % W) + 0.5) * CELL, y: y0 + (Math.floor(c / W) + 0.5) * CELL }, r.rect)).length * CELL * CELL
  const traced = traceOuter(seen, W, H, x0, y0)
  const cutsNeighbour = nb.some(p => p.some(q => pointInPolygon(q, r.rect)))
  const polygon = hullArea / rectArea >= 0.86 && filled / rectArea >= 0.85 && !cutsNeighbour ? r.rect : traced.length >= 3 ? traced : simplify(hull, 0.8)
  const area = polygonArea(polygon)
  return { polygon, areaM2: area, widthM: Math.min(r.w, r.d), depthM: Math.max(r.w, r.d) }
}
