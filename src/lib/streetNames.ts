// Where to write the street names on the 2D map: one per named road, on its longest straight part in view, close to the house.
import type { XY } from './geo'

export type NamePlace = { name: string; x: number; y: number; /** clockwise degrees on screen, never upside down */ angle: number }
type Box = { left: number; top: number; right: number; bottom: number }

/** The part of segment a-b inside the box, or null. */
function clip(a: XY, b: XY, box: Box): [XY, XY] | null {
  let t0 = 0, t1 = 1
  const dx = b.x - a.x, dy = b.y - a.y
  for (const [d, q] of [[-dx, a.x - box.left], [dx, box.right - a.x], [-dy, a.y - box.top], [dy, box.bottom - a.y]]) {
    if (d === 0) { if (q < 0) return null; continue }
    if (d < 0) t0 = Math.max(t0, q / d); else t1 = Math.min(t1, q / d)
  }
  return t0 < t1 ? [{ x: a.x + dx * t0, y: a.y + dy * t0 }, { x: a.x + dx * t1, y: a.y + dy * t1 }] : null
}

/** Pieces of one road that meet end to end (maps split a road at every crossing) become one line. */
function join(lines: XY[][]): XY[][] {
  const out = lines.filter(l => l.length > 1).map(l => [...l]), same = (p: XY, q: XY) => Math.hypot(p.x - q.x, p.y - q.y) < 1
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    const a = out[i], b = out[j]
    if (same(a[a.length - 1], b[b.length - 1]) || same(a[0], b[0])) b.reverse()
    if (same(a[a.length - 1], b[0])) out[i] = [...a, ...b.slice(1)]
    else if (same(b[b.length - 1], a[0])) out[i] = [...b, ...a.slice(1)]
    else continue
    out.splice(j, 1); j = i // look again: the longer line may now touch an earlier one
  }
  return out
}

/** All in screen pixels. `avoid`: parts of the box under buttons. `tol`: how far a road may bend away from a straight name. A name that fits nowhere is left out. */
export function placeStreetNames(roads: { name?: string; points: XY[] }[], box: Box, house: XY, widthOf: (name: string) => number, avoid: Box[] = [], tol = 5): NamePlace[] {
  const byName = new Map<string, XY[][]>()
  for (const r of roads) if (r.name) byName.set(r.name, [...(byName.get(r.name) ?? []), r.points])
  const all = [...byName].map(([name, lines]) => {
    const runs: { a: XY; b: XY; len: number; at: number; dist: number }[] = []
    for (const l of join(lines)) for (let i = 0; i < l.length - 1;) {
      let j = i + 1
      const straight = (k: number) => { // every point between i and k lies near the chord, in order
        const dx = l[k].x - l[i].x, dy = l[k].y - l[i].y, n = Math.hypot(dx, dy) || 1
        let last = 0
        for (let m = i + 1; m <= k; m++) {
          const u = ((l[m].x - l[i].x) * dx + (l[m].y - l[i].y) * dy) / n
          if (u < last || Math.abs((l[m].x - l[i].x) * dy - (l[m].y - l[i].y) * dx) / n > tol) return false
          last = u
        }
        return true
      }
      while (j + 1 < l.length && straight(j + 1)) j++
      const s = clip(l[i], l[j], box)
      i = j
      if (!s) continue
      const [a, b] = s, len = Math.hypot(b.x - a.x, b.y - a.y)
      if (len < 1) continue
      const at = Math.max(0, Math.min(len, ((house.x - a.x) * (b.x - a.x) + (house.y - a.y) * (b.y - a.y)) / len))
      runs.push({ a, b, len, at, dist: Math.hypot(a.x + (b.x - a.x) * at / len - house.x, a.y + (b.y - a.y) * at / len - house.y) })
    }
    return { name, w: widthOf(name), runs: runs.sort((p, q) => q.len - p.len), dist: Math.min(...runs.map(r => r.dist)) }
  }).sort((p, q) => p.dist - q.dist)

  const out: NamePlace[] = [], taken: XY[] = []
  for (const { name, w, runs } of all) {
    place: for (const { a, b, len, at } of runs) {
      if (len < w) break
      const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, mid = Math.max(w / 2, Math.min(len - w / 2, at))
      for (let off = 0; off <= len; off += 12) for (const s of off ? [mid + off, mid - off] : [mid]) { // nearest the house first, then along the road
        if (s < w / 2 || s > len - w / 2) continue
        const dots: XY[] = []
        for (let d = -w / 2; d <= w / 2; d += 8) dots.push({ x: a.x + ux * (s + d), y: a.y + uy * (s + d) })
        if (dots.some(p => taken.some(q => Math.hypot(p.x - q.x, p.y - q.y) < 22) || avoid.some(r => p.x > r.left - 9 && p.x < r.right + 9 && p.y > r.top - 9 && p.y < r.bottom + 9))) continue
        let angle = Math.atan2(uy, ux) * 180 / Math.PI
        if (angle > 90) angle -= 180
        if (angle <= -90) angle += 180
        if (angle > 89) angle -= 180 // a north-south street reads upwards
        taken.push(...dots)
        out.push({ name, x: a.x + ux * s, y: a.y + uy * s, angle })
        break place
      }
    }
  }
  return out
}
