// Existing-tree detection from aerial imagery.
//
// Method (a heuristic, not a trained model): classify dark-green pixels (excess-green index plus a luminance cap that
// separates tree canopy from lighter lawn and from neutral shadows/pavement), remove building footprints, clean the mask,
// then split touching crowns with a distance transform (one tree per local maximum of the canopy "thickness").
// Crown width is measured from the image; HEIGHT IS NOT MEASURED, it is estimated from crown width.
import { pointInPolygon, type XY } from './geo'
import type { Mosaic, PxBox } from './imagery'

export type Raster = { data: Uint8ClampedArray; width: number; height: number }
export type DetectedTree = { id: string; x: number; y: number; crownM: number; heightM: number }

export type DetectOptions = {
  /** metres per pixel (imagery resolution) */
  mpp: number
  /** pixel (centre) -> local metres */
  toXY: (px: number, py: number) => XY
  /** local metres -> pixel */
  toPx: (p: XY) => { x: number; y: number }
  /** polygons (local metres) whose pixels are never trees, e.g. building footprints */
  exclude?: XY[][]
  /** parts of the picture that did not load: no tree is looked for there, nor one that is cut off by the edge */
  gaps?: PxBox[]
  /** keep only trees within this many metres of the local origin */
  radiusM?: number
  /** the radiusM circle is centred here (the chosen house); the local origin when absent */
  center?: XY
  minCrownM?: number
  /** streets: a crown whose centre is on the asphalt is a shadow or a bare branch unless it is green, and a trunk is never in the lane */
  roads?: { points: XY[]; widthM: number }[]
}

/** Crown width -> height. Typical broadleaf shade trees are roughly as tall as ~0.9x their crown width plus a base. */
export function estimateHeightM(crownM: number): number {
  return Math.min(22, Math.max(3, 0.9 * crownM + 1.5))
}

/** Green-tinted and not too bright: lit or partly lit foliage (lawn is lighter, pavement is neutral). */
export function isGreenCanopy(r: number, g: number, b: number): boolean {
  const lum = 0.299 * r + 0.587 * g + 0.114 * b
  const exg = (2 * g - r - b) / (r + g + b + 1)
  return exg > 0.05 && lum < 120 && g >= r && g > b
}

/** Very dark pixel: candidate for shaded foliage OR a plain cast shadow; texture decides (see canopyMask). */
export function isDark(r: number, g: number, b: number): boolean {
  return 0.299 * r + 0.587 * g + 0.114 * b < 88
}

/** Local standard deviation of luminance in a (2k+1)² window via integral images. */
function localStd(lum: Float32Array, w: number, h: number, k: number): Float32Array {
  const W = w + 1
  const s = new Float64Array(W * (h + 1)), s2 = new Float64Array(W * (h + 1))
  for (let y = 0; y < h; y++) {
    let r = 0, r2 = 0
    for (let x = 0; x < w; x++) {
      const v = lum[y * w + x]
      r += v; r2 += v * v
      s[(y + 1) * W + x + 1] = s[y * W + x + 1] + r
      s2[(y + 1) * W + x + 1] = s2[y * W + x + 1] + r2
    }
  }
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - k), x1 = Math.min(w, x + k + 1), y0 = Math.max(0, y - k), y1 = Math.min(h, y + k + 1)
      const n = (x1 - x0) * (y1 - y0)
      const sum = s[y1 * W + x1] - s[y0 * W + x1] - s[y1 * W + x0] + s[y0 * W + x0]
      const sum2 = s2[y1 * W + x1] - s2[y0 * W + x1] - s2[y1 * W + x0] + s2[y0 * W + x0]
      const m = sum / n
      out[y * w + x] = Math.sqrt(Math.max(0, sum2 / n - m * m))
    }
  }
  return out
}
function morph(mask: Uint8Array, w: number, h: number, erode: boolean): Uint8Array {
  const out = new Uint8Array(mask.length)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      let all = 1, any = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = mask[i + dy * w + dx]; all &= v; any |= v }
      out[i] = erode ? all : any
    }
  }
  return out
}

/** Chamfer (3-4) distance transform: distance in pixels from each canopy pixel to the nearest non-canopy pixel. */
function distanceTransform(mask: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e9, d = new Float32Array(mask.length)
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? INF : 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!d[i]) continue
      let v = d[i]
      if (x > 0) v = Math.min(v, d[i - 1] + 3)
      if (y > 0) {
        v = Math.min(v, d[i - w] + 3)
        if (x > 0) v = Math.min(v, d[i - w - 1] + 4)
        if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4)
      }
      d[i] = v
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      if (!d[i]) continue
      let v = d[i]
      if (x < w - 1) v = Math.min(v, d[i + 1] + 3)
      if (y < h - 1) {
        v = Math.min(v, d[i + w] + 3)
        if (x < w - 1) v = Math.min(v, d[i + w + 1] + 4)
        if (x > 0) v = Math.min(v, d[i + w - 1] + 4)
      }
      d[i] = v
    }
  }
  for (let i = 0; i < d.length; i++) d[i] = d[i] / 3 // chamfer units -> pixels
  return d
}

export function canopyMask(img: Raster, o: DetectOptions): Uint8Array {
  const { width: w, height: h, data } = img
  const lum = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) lum[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
  // texture window ~ 1.7 m across: foliage clumps (high local contrast); shadows on pavement/lawn are smooth
  const std = localStd(lum, w, h, Math.max(1, Math.round(0.85 / o.mpp)))
  const mask = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2]
    mask[i] = isGreenCanopy(r, g, b) || (isDark(r, g, b) && std[i] > TEXTURE_MIN) ? 1 : 0
  }
  for (const poly of o.exclude ?? []) {
    if (poly.length < 3) continue
    const px = poly.map(p => o.toPx(p))
    const x0 = Math.max(0, Math.floor(Math.min(...px.map(p => p.x)))), x1 = Math.min(w - 1, Math.ceil(Math.max(...px.map(p => p.x))))
    const y0 = Math.max(0, Math.floor(Math.min(...px.map(p => p.y)))), y1 = Math.min(h - 1, Math.ceil(Math.max(...px.map(p => p.y))))
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (pointInPolygon({ x: x + 0.5, y: y + 0.5 }, px)) mask[y * w + x] = 0
  }
  for (const g of o.gaps ?? []) for (let y = g.y0; y < g.y1; y++) mask.fill(0, y * w + g.x0, y * w + g.x1)
  // Crowns are solid areas; fences, curbs and car edges are thin. Keep a pixel only if most of its ~2 m neighbourhood is canopy.
  const dense = densityFilter(mask, w, h, Math.max(2, Math.round(1.0 / o.mpp)), 0.55)
  return morph(morph(dense, w, h, true), w, h, false) // open: drops remaining specks
}

function densityFilter(mask: Uint8Array, w: number, h: number, k: number, thr: number): Uint8Array {
  const W = w + 1
  const s = new Int32Array(W * (h + 1))
  for (let y = 0; y < h; y++) {
    let r = 0
    for (let x = 0; x < w; x++) { r += mask[y * w + x]; s[(y + 1) * W + x + 1] = s[y * W + x + 1] + r }
  }
  const out = new Uint8Array(mask.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - k), x1 = Math.min(w, x + k + 1), y0 = Math.max(0, y - k), y1 = Math.min(h, y + k + 1)
      const sum = s[y1 * W + x1] - s[y0 * W + x1] - s[y1 * W + x0] + s[y0 * W + x0]
      out[y * w + x] = sum / ((x1 - x0) * (y1 - y0)) > thr ? 1 : 0
    }
  }
  return out
}

/** Whether a point is on a street (more than half a metre inside its edge): how far from the line, the half width, and the nearest point on the line. */
export function onAsphalt(p: XY, roads?: { points: XY[]; widthM: number }[]): { dist: number; half: number; near: XY } | null {
  let hit: { dist: number; half: number; near: XY } | null = null
  for (const r of roads ?? []) for (let i = 0; i + 1 < r.points.length; i++) {
    const a = r.points[i], b = r.points[i + 1], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0
    const near = { x: a.x + t * dx, y: a.y + t * dy }, dist = Math.hypot(p.x - near.x, p.y - near.y), half = r.widthM / 2
    if (dist < half - 0.5 && (!hit || half - dist > hit.half - hit.dist)) hit = { dist, half, near }
  }
  return hit
}

/** What to look for in a photo, as plain data (it is sent to the photo worker). */
export type TreeJob = Pick<DetectOptions, 'exclude' | 'radiusM' | 'roads' | 'center'>
export function findTrees(m: Mosaic, j: TreeJob): DetectedTree[] {
  const { width, height } = m.canvas
  const { data } = m.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, width, height)
  return detectTrees({ data, width, height }, { ...j, mpp: m.mpp, toXY: m.toXY, toPx: m.toPx, gaps: m.gaps })
}

const TEXTURE_MIN = 7
const TREE_TEXTURE = 5 // mean local luminance deviation inside a crown (0-255 scale)
export function detectTrees(img: Raster, o: DetectOptions): DetectedTree[] {
  const { width: w, height: h } = img
  const mask = canopyMask(img, o)
  const dt = distanceTransform(mask, w, h)
  // light smoothing so a crown has one clear peak
  const sm = new Float32Array(dt.length)
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let s = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += dt[(y + dy) * w + x + dx]
    sm[y * w + x] = s / 9
  }
  const minR = ((o.minCrownM ?? 3.6) / 2) / o.mpp
  const cands: { x: number; y: number; r: number }[] = []
  const W = 3
  for (let y = W; y < h - W; y++) {
    for (let x = W; x < w - W; x++) {
      const v = sm[y * w + x]
      if (v < minR * 0.8) continue
      let peak = true
      for (let dy = -W; dy <= W && peak; dy++) for (let dx = -W; dx <= W; dx++) if (sm[(y + dy) * w + x + dx] > v) { peak = false; break }
      if (peak) cands.push({ x, y, r: v })
    }
  }
  cands.sort((a, b) => b.r - a.r)
  const kept: { x: number; y: number; r: number }[] = []
  for (const c of cands) {
    if (kept.some(k => Math.hypot(k.x - c.x, k.y - c.y) < 1.0 * Math.max(k.r, c.r))) continue // a ring inside another crown is the same tree
    kept.push(c)
  }
  const maxR = o.radiusM ?? 80
  const out: DetectedTree[] = []
  // Foliage is lumpy (light and shade between leaves); asphalt, courts and mown lawn are smooth even when dark or green.
  const lum = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) lum[i] = 0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2]
  const std = localStd(lum, w, h, Math.max(1, Math.round(0.6 / o.mpp)))
  for (const k of kept) {
    // solidity: a real crown fills (almost) the whole disc around its centre; shaded strips and hedges do not
    const rr = Math.max(2, k.r * 1.15)
    if (o.gaps?.some(g => k.x + rr >= g.x0 - 1 && k.x - rr <= g.x1 && k.y + rr >= g.y0 - 1 && k.y - rr <= g.y1)) continue
    let inside = 0, filled = 0, green = 0, tex = 0, lumSum = 0
    for (let y = Math.max(0, Math.floor(k.y - rr)); y <= Math.min(h - 1, Math.ceil(k.y + rr)); y++) {
      for (let x = Math.max(0, Math.floor(k.x - rr)); x <= Math.min(w - 1, Math.ceil(k.x + rr)); x++) {
        if (Math.hypot(x - k.x, y - k.y) <= rr) {
          inside++; filled += mask[y * w + x]; tex += std[y * w + x]; lumSum += lum[y * w + x]
          const i = (y * w + x) * 4
          if (isGreenCanopy(img.data[i], img.data[i + 1], img.data[i + 2])) green++
        }
      }
    }
    if (inside === 0 || filled / inside < 0.8) continue
    if (tex / inside < TREE_TEXTURE) continue
    // Crowns are dark (about 40-75 on a 0-255 scale). Asphalt (~105+), mown lawn and courts (~80+) are brighter, and a big
    // "tree" on such a smooth bright surface is a false detection.
    const meanLum = lumSum / inside
    if (meanLum >= 100 || (meanLum >= 82 && 2 * k.r * 1.12 * o.mpp >= 8)) continue
    // small dark blobs in dry grass or on bare ground pass the texture test: a real tree shows some green foliage
    if (2 * k.r * 1.12 * o.mpp < 5 && green / inside < 0.08) continue
    const p = o.toXY(k.x + 0.5, k.y + 0.5)
    if (Math.hypot(p.x - (o.center?.x ?? 0), p.y - (o.center?.y ?? 0)) > maxR) continue
    const crownM = Math.min(20, 2 * k.r * 1.12 * o.mpp) // inscribed radius slightly under-reads a round crown
    if (crownM < (o.minCrownM ?? 3.6)) continue
    const onRoad = onAsphalt(p, o.roads)
    if (onRoad) {
      if (green / inside < 0.3 || onRoad.dist < 1) continue // a dark smudge, or a "trunk" in the middle of the lane
      // a real crown overhanging the street: the trunk stands on the verge, so move the centre out to it
      const k2 = (onRoad.half + 1) / Math.max(onRoad.dist, 0.01)
      out.push({ id: `e${out.length + 1}`, x: onRoad.near.x + (p.x - onRoad.near.x) * k2, y: onRoad.near.y + (p.y - onRoad.near.y) * k2, crownM, heightM: estimateHeightM(crownM) })
      continue
    }
    out.push({ id: `e${out.length + 1}`, x: p.x, y: p.y, crownM, heightM: estimateHeightM(crownM) })
  }
  return out
}



