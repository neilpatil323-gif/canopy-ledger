// Per-house refinement from the aerial photo (no street-level imagery is used or available key-free):
//  1. fitFootprint: nudge/rotate a footprint a little so its edges sit on the strongest photo edges, i.e. the real roof outline.
//  2. roofForm: read the roof's shading to guess the ridge direction and whether it is a gable or a hip roof.
import { centroid, pointInPolygon, type XY } from './geo'
import type { Mosaic } from './imagery'

export type RoofForm = {
  kind: 'hip' | 'gable'
  /** which footprint axis the ridge runs along (principal axes, long = the longer side) */
  ridge: 'long' | 'short'
}

/** Principal axes of a polygon: centre, unit vectors (u = long axis), and half extents. */
export function principal(poly: XY[]) {
  // smallest rectangle around the outline that is parallel to one of its walls (corner statistics would tilt an L-shaped house)
  let best = { area: Infinity, c: centroid(poly), u: { x: 1, y: 0 }, w: { x: 0, y: 1 }, halfU: 0, halfV: 0 }
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], len = Math.hypot(b.x - a.x, b.y - a.y)
    if (len < 0.5) continue
    const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len }, w = { x: -u.y, y: u.x }
    let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity
    for (const p of poly) { const pu = p.x * u.x + p.y * u.y, pw = p.x * w.x + p.y * w.y; u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); w0 = Math.min(w0, pw); w1 = Math.max(w1, pw) }
    const area = (u1 - u0) * (w1 - w0)
    if (area < best.area - 1e-6) best = { area, c: { x: (u.x * (u0 + u1) + w.x * (w0 + w1)) / 2, y: (u.y * (u0 + u1) + w.y * (w0 + w1)) / 2 }, u, w, halfU: (u1 - u0) / 2, halfV: (w1 - w0) / 2 }
  }
  const { c } = best
  let { u, w, halfU, halfV } = best
  if (halfV > halfU) { const t = u; u = w; w = t; const h = halfU; halfU = halfV; halfV = h }
  return { c, u, v: w, halfU, halfV }
}

/** edge = gradient magnitude; edgeMax = the strongest gradient within one pixel (precomputed so scoring stays fast) */
type Gray = { w: number; h: number; lum: Float32Array; edge: Float32Array; edgeMax: Float32Array }
const cache = new WeakMap<Mosaic, Gray>()

function gray(m: Mosaic): Gray {
  let g = cache.get(m)
  if (g) return g
  const w = m.canvas.width, h = m.canvas.height
  const px = m.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data
  const raw = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) raw[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]
  const lum = new Float32Array(w * h) // 3x3 box blur, so single-pixel noise doesn't count as an edge
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let s = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += raw[(y + dy) * w + x + dx]
    lum[y * w + x] = s / 9
  }
  const edge = new Float32Array(w * h)
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x
    const gx = lum[i + 1] - lum[i - 1], gy = lum[i + w] - lum[i - w]
    edge[i] = Math.hypot(gx, gy)
  }
  const edgeMax = new Float32Array(w * h)
  for (let y = 3; y < h - 3; y++) for (let x = 3; x < w - 3; x++) {
    let best = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) best = Math.max(best, edge[(y + dy) * w + x + dx])
    edgeMax[y * w + x] = best
  }
  g = { w, h, lum, edge, edgeMax }
  cache.set(m, g)
  return g
}

function edgeScore(m: Mosaic, g: Gray, poly: XY[]): number {
  let sum = 0, n = 0
  const step = Math.max(0.3, m.mpp)
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], len = Math.hypot(b.x - a.x, b.y - a.y)
    const k = Math.max(1, Math.floor(len / step))
    for (let s = 0; s < k; s++) {
      const t = (s + 0.5) / k, p = m.toPx({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
      const ix = Math.round(p.x), iy = Math.round(p.y)
      if (ix < 3 || iy < 3 || ix >= g.w - 3 || iy >= g.h - 3) return 0
      sum += g.edgeMax[iy * g.w + ix]; n++ // strongest edge within a pixel: tolerant of the outline being a pixel off
    }
  }
  return n ? sum / n : 0
}

const transform = (poly: XY[], c: XY, dx: number, dy: number, th: number): XY[] => {
  const cs = Math.cos(th), sn = Math.sin(th)
  return poly.map(p => {
    const x = p.x - c.x, y = p.y - c.y
    return { x: c.x + x * cs - y * sn + dx, y: c.y + x * sn + y * cs + dy }
  })
}

/**
 * One shift for a whole set of outlines (e.g. every USA Structures footprint, which share a registration error of a few
 * metres): the translation up to ±7 m that puts the most outlines on strong photo edges. Needs several houses to be
 * trustworthy; returns null if the gain is small or there are too few outlines.
 */
export function fitGlobalShift(m: Mosaic, polys: XY[][], range = 7, step = 0.4): { x: number; y: number; gain: number } | null {
  if (polys.length < 5) return null
  const g = gray(m)
  const total = (dx: number, dy: number) => {
    let s = 0
    for (const p of polys) s += edgeScore(m, g, p.map(q => ({ x: q.x + dx, y: q.y + dy })))
    return s / polys.length
  }
  const base = total(0, 0)
  let best = { s: base, x: 0, y: 0 }
  for (let dx = -range; dx <= range + 1e-6; dx += step) {
    for (let dy = -range; dy <= range + 1e-6; dy += step) {
      const s = total(dx, dy) * (1 - 0.004 * Math.hypot(dx, dy)) // mild preference for the smaller move
      if (s > best.s) best = { s, x: dx, y: dy }
    }
  }
  const gain = base > 0 ? best.s / base : 0
  if (gain < 1.05 || Math.hypot(best.x, best.y) < 0.5) return null
  return { x: best.x, y: best.y, gain }
}

export type Fit = { polygon: XY[]; dx: number; dy: number; rotDeg: number; improved: boolean; before: number; after: number }

/**
 * Search small shifts (±2.4 m) and rotations (±9°) for the placement whose outline lies on the strongest photo edges.
 * A change is accepted only if it clearly beats the original, and larger moves are penalised, so a house whose edges
 * are unclear stays where the data put it. A best fit at the edge of the search is rejected: it means the true roof was
 * out of reach and the edges found belong to a fence, a shadow or the next roof.
 */
export function fitFootprint(m: Mosaic, poly: XY[]): Fit {
  const g = gray(m), c = centroid(poly)
  const before = edgeScore(m, g, poly)
  let best = { s: before, dx: 0, dy: 0, th: 0 }
  for (const deg of [-9, -6, -3, -1.5, 0, 1.5, 3, 6, 9]) {
    const th = (deg * Math.PI) / 180
    for (let dx = -2.4; dx <= 2.401; dx += 0.4) {
      for (let dy = -2.4; dy <= 2.401; dy += 0.4) {
        const cand = transform(poly, c, dx, dy, th)
        const raw = edgeScore(m, g, cand)
        const s = raw * (1 - 0.035 * Math.hypot(dx, dy) - 0.01 * Math.abs(deg))
        if (s > best.s) best = { s, dx, dy, th }
      }
    }
  }
  const atEdge = Math.abs(best.dx) > 2.35 || Math.abs(best.dy) > 2.35
  const improved = !atEdge && best.s > before * 1.1 && (best.dx !== 0 || best.dy !== 0 || best.th !== 0)
  if (!improved) return { polygon: poly, dx: 0, dy: 0, rotDeg: 0, improved: false, before, after: before }
  const out = transform(poly, c, best.dx, best.dy, best.th)
  return { polygon: out, dx: best.dx, dy: best.dy, rotDeg: (best.th * 180) / Math.PI, improved: true, before, after: edgeScore(m, g, out) }
}

/**
 * Guess the roof form from how the photo's brightness splits across the roof. Roof planes that face different ways
 * catch the sun differently: a gable has two planes split along the ridge (strong contrast across the ridge, none along
 * it); a hip roof has contrast both ways. Only a clear gable signal is acted on; anything else is drawn as a hip roof.
 */
export function roofForm(m: Mosaic, poly: XY[]): RoofForm {
  const fallback: RoofForm = { kind: 'hip', ridge: 'long' }
  if (poly.length !== 4) return fallback
  const g = gray(m), { c, u, v, halfU, halfV } = principal(poly)
  if (halfV < 3) return fallback
  const sums = { uPos: 0, uNeg: 0, vPos: 0, vNeg: 0 }, cnt = { uPos: 0, uNeg: 0, vPos: 0, vNeg: 0 }
  const step = Math.max(0.4, m.mpp * 2)
  for (let a = -halfU * 0.85; a <= halfU * 0.85; a += step) {
    for (let b = -halfV * 0.85; b <= halfV * 0.85; b += step) {
      const p = { x: c.x + u.x * a + v.x * b, y: c.y + u.y * a + v.y * b }
      if (!pointInPolygon(p, poly)) continue
      const px = m.toPx(p), ix = Math.round(px.x), iy = Math.round(px.y)
      if (ix < 0 || iy < 0 || ix >= g.w || iy >= g.h) continue
      const l = g.lum[iy * g.w + ix]
      if (Math.abs(a) > halfU * 0.12) { const k = a > 0 ? 'uPos' : 'uNeg'; sums[k] += l; cnt[k]++ }
      if (Math.abs(b) > halfV * 0.12) { const k = b > 0 ? 'vPos' : 'vNeg'; sums[k] += l; cnt[k]++ }
    }
  }
  if (Object.values(cnt).some(n => n < 20)) return fallback
  const mean = (k: keyof typeof sums) => sums[k] / cnt[k]
  const avg = (mean('uPos') + mean('uNeg') + mean('vPos') + mean('vNeg')) / 4
  if (avg < 40) return fallback
  const alongLong = Math.abs(mean('uPos') - mean('uNeg')) / avg // contrast between the two ENDS
  const acrossLong = Math.abs(mean('vPos') - mean('vNeg')) / avg // contrast between the two LONG SIDES
  const hi = Math.max(alongLong, acrossLong), lo = Math.min(alongLong, acrossLong)
  if (hi > 0.16 && lo < 0.3 * hi) return { kind: 'gable', ridge: acrossLong > alongLong ? 'long' : 'short' }
  return fallback
}
