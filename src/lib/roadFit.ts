// Fit mapped road lines to the real asphalt in the aerial photo: slide each street sideways onto the middle of the paved
// strip and measure the paved width. Road data (OpenStreetMap / Census) is often a metre or two off and its widths are
// class defaults; the photo shows where the road really is. Roads are changed in place, once, and untouched on failure.
//
// Safeguards: the shift is small (a bigger one means the fit locked onto something else, like a parking lot or a roof),
// connected ways with the same name move together (so a street never breaks into pieces that slide apart), and a street
// whose pieces disagree is left where it was mapped.
import type { Road } from './api'
import { inGap, touchesGap, type Mosaic } from './imagery'
import type { XY } from './geo'

/** Grey, un-green pixel in a plausible asphalt brightness range (shadowed asphalt included). */
export function isAsphalt(r: number, g: number, b: number): boolean {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), lum = (r + g + b) / 3
  return mx - mn <= 32 && lum >= 45 && lum <= 190 && g <= Math.max(r, b) + 4
}

export const fittedRoads = new WeakSet<Road>()
const STEP = 4 // metres between profile samples along a road
const HALF = 24 // profile reaches this far either side of the line
const DS = 0.5 // profile resolution, metres
export const SHIFT_MAX = 4 // furthest a street may be moved
const SEARCH_MAX = 4.5 // how far either side the pavement is looked for (a hit at this limit is not trusted)
const MIN_SAMPLES = 5 // a street needs this many good profile samples before its fit is believed
const SPREAD_MAX = 2 // a street whose own samples scatter more than this (middle half, metres) is left alone
const JOIN_M = 2 // ways whose ends are this close are one street
const DISAGREE_M = 1.5 // pieces of one street that vote further apart than this cancel the shift

type Fit = { c: number; w: number; n: number; spread: number }

/** Weighted median of values (weights are sample counts). */
export function weightedMedian(v: { x: number; n: number }[]): number {
  const s = [...v].sort((a, b) => a.x - b.x), total = s.reduce((t, e) => t + e.n, 0)
  let acc = 0
  for (const e of s) { acc += e.n; if (acc >= total / 2) return e.x }
  return 0
}

/** How far to move a street and how wide to draw it, from what its pieces voted. `shift` is 0 when the votes are not to be trusted. */
export function decide(votes: { c: number; w: number; n: number; spread?: number }[], w0: number): { shift: number; width: number; trusted: boolean } | null {
  if (!votes.length) return null
  const c = weightedMedian(votes.map(v => ({ x: v.c, n: v.n }))), wMed = weightedMedian(votes.map(v => ({ x: v.w, n: v.n })))
  const trusted = Math.abs(c) <= SHIFT_MAX && votes.every(v => Math.abs(v.c - c) <= DISAGREE_M && (v.spread ?? 0) <= SPREAD_MAX)
  const enough = votes.reduce((t, v) => t + v.n, 0) >= MIN_SAMPLES
  const shift = trusted && enough && Math.abs(c) >= 0.5 ? c : 0
  // arterials can only be drawn narrower than the class default; ordinary streets are measured both ways within a sane range
  const width = w0 >= 14 ? Math.max(w0 * 0.6, Math.min(w0, wMed)) : Math.max(7, Math.min(13, Math.max(w0 * 0.75, Math.min(w0 * 1.35, wMed))))
  // an untrusted fit (a street with no contrast against its surroundings, scattered samples) changes nothing: neither line nor width
  return { shift, width: trusted && enough ? width : w0, trusted: trusted && enough }
}

export function fitRoads(m: Mosaic, roads: Road[]): { fitted: number; roads: number } {
  const W = m.canvas.width, H = m.canvas.height
  const px = m.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, W, H).data
  const at = (p: XY): number => { // 1 asphalt, 0 not, -1 outside the photo or where it did not load
    const q = m.toPx(p), x = Math.round(q.x), y = Math.round(q.y)
    if (x < 0 || y < 0 || x >= W || y >= H || inGap(m.gaps, x, y)) return -1
    const i = (y * W + x) * 4
    return isAsphalt(px[i], px[i + 1], px[i + 2]) ? 1 : 0
  }
  const K = Math.round((2 * HALF) / DS) + 1 // profile length
  const todo = roads.filter(r => !fittedRoads.has(r) && r.widthM >= 7 && r.points.length >= 2)
  for (const r of todo) fittedRoads.add(r)

  const fits = new Map<Road, Fit>()
  for (const road of todo) {
    const pts = road.points
    // sample positions every STEP metres along the line, with the local unit direction
    const samples: { p: XY; nx: number; ny: number }[] = []
    let acc = 0, next = 0 // arc length at the start of this segment / at the next sample
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], len = Math.hypot(b.x - a.x, b.y - a.y)
      if (len < 1e-6) continue
      const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len
      for (; next < acc + len; next += STEP) {
        const s = next - acc
        samples.push({ p: { x: a.x + ux * s, y: a.y + uy * s }, nx: -uy, ny: ux })
      }
      acc += len
    }
    if (samples.length < 4) continue

    const w0 = road.widthM, wLo = w0 >= 14 ? Math.max(3.5, w0 * 0.5) : Math.max(5, w0 * 0.7), wHi = w0 >= 14 ? Math.min(26, w0 * 1.5) : Math.min(14.5, w0 * 1.4)
    const results: ({ c: number; w: number } | null)[] = []
    for (const s of samples) {
      const prof = new Int8Array(K), pre = new Int32Array(K + 1)
      let unknown = 0
      for (let k = 0; k < K; k++) {
        const o = -HALF + k * DS
        const v = at({ x: s.p.x + s.nx * o, y: s.p.y + s.ny * o })
        if (v < 0) unknown++
        prof[k] = v < 0 ? 0 : v
        pre[k + 1] = pre[k] + prof[k]
      }
      if (unknown > 0) { results.push(null); continue }
      const mean = (a: number, b: number) => { // mean of prof over [a, b) metres
        const i0 = Math.max(0, Math.round((a + HALF) / DS)), i1 = Math.min(K, Math.round((b + HALF) / DS))
        return i1 > i0 ? (pre[i1] - pre[i0]) / (i1 - i0) : 0
      }
      let best = -1, bc = 0, bw = w0
      for (let w = wLo; w <= wHi; w += DS) {
        for (let c = -SEARCH_MAX; c <= SEARCH_MAX; c += DS) {
          const lo = c - w / 2, hi = c + w / 2
          const inside = mean(lo, hi), outside = (mean(lo - 2, lo) + mean(hi, hi + 2)) / 2
          const score = inside - outside
          if (score > best + 1e-9) { best = score; bc = c; bw = w }
        }
      }
      results.push(best >= 0.45 ? { c: bc, w: bw } : null)
    }
    const good = results.filter((r): r is { c: number; w: number } => r !== null)
    if (good.length < 3 || good.length < samples.length * 0.25) continue
    // the median of every good sample, so a few bad ones (tree shadow, a grey roof, a junction) cannot make the line wobble
    const med = (k: 'c' | 'w') => { const s = good.map(g => g[k]).sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
    const cs = good.map(g => g.c).sort((a, b) => a - b)
    fits.set(road, { c: med('c'), w: med('w'), n: good.length, spread: cs[Math.floor(cs.length * 0.75)] - cs[Math.floor(cs.length * 0.25)] })
  }

  // streets: ways that share a name and touch end to end
  const parent = todo.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const ends = (r: Road) => [r.points[0], r.points[r.points.length - 1]]
  const key = (r: Road) => r.name?.trim().toLowerCase()
  for (let i = 0; i < todo.length; i++) for (let j = i + 1; j < todo.length; j++) {
    const k = key(todo[i])
    if (!k || k !== key(todo[j])) continue
    if (ends(todo[i]).some(a => ends(todo[j]).some(b => Math.hypot(a.x - b.x, a.y - b.y) <= JOIN_M))) parent[find(i)] = find(j)
  }
  const groups = new Map<number, Road[]>()
  todo.forEach((r, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), r]))

  let fitted = 0
  for (const members of groups.values()) {
    const votes = members.flatMap(r => { const f = fits.get(r); return f ? [{ c: f.c, w: f.w, n: f.n, spread: f.spread }] : [] })
    const d = decide(votes, Math.max(...members.map(r => r.widthM)))
    // a street that could not be read because part of the photo is missing gets another try, all its pieces together
    if (!d?.trusted && members.some(r => touchesGap(m, r.points, HALF))) { for (const r of members) fittedRoads.delete(r); continue }
    if (!d) continue
    for (const road of members) {
      const pts = road.points, w0 = road.widthM
      if (d.shift) {
        road.points = pts.map((p, i) => {
          const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.y - a.y) || 1
          return { x: p.x - ((b.y - a.y) / l) * d.shift, y: p.y + ((b.x - a.x) / l) * d.shift }
        })
      }
      road.widthM = w0 >= 14 ? Math.max(w0 * 0.6, Math.min(w0, d.width)) : d.width
      if (d.trusted && (d.shift || Math.abs(road.widthM - w0) >= 0.5)) fitted++
    }
  }
  return { fitted, roads: todo.length }
}
