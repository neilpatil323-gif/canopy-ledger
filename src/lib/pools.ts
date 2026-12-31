// Swimming pools found in the aerial photo: pool water is a saturated turquoise that almost nothing else in a yard is
// (lawns are green, roofs and pavement are grey or brown). Used because pools are rarely mapped in OpenStreetMap.
import type { Area } from './api'
import { pointInPolygon, type XY } from './geo'
import type { Mosaic } from './imagery'

/** Turquoise / cyan water: hue 165-205 deg, clearly saturated, not dark. */
export function isPoolWater(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  if (max < 110) return false
  const s = (max - min) / max
  if (s < 0.3) return false
  if (b < r + 35 || g < r + 25) return false // needs both blue and green well above red
  let h: number
  const d = max - min
  if (max === b) h = 60 * (4 + (r - g) / d)
  else if (max === g) h = 60 * (2 + (b - r) / d)
  else h = 60 * (((g - b) / d) % 6)
  if (h < 0) h += 360
  return h >= 165 && h <= 205
}

function hull(points: XY[]): XY[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  if (p.length < 3) return p
  const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: XY[] = [], upper: XY[] = []
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q) }
  for (const q of [...p].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q) }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

/**
 * Connected patches of pool-coloured pixels outside every building, between about 7 and 250 m², compact (not a long
 * thin streak), returned as pool outlines in local metres.
 */
export function detectPools(m: Mosaic, buildings: { polygon: XY[] }[], radiusM = 150): Area[] {
  const W = m.canvas.width, H = m.canvas.height
  const px = m.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, W, H).data
  const mask = new Uint8Array(W * H)
  for (let i = 0; i < W * H; i++) if (isPoolWater(px[i * 4], px[i * 4 + 1], px[i * 4 + 2])) mask[i] = 1
  // drop pixels under a roof (some roofs have a teal tint)
  for (const b of buildings) {
    const xs = b.polygon.map(p => p.x), ys = b.polygon.map(p => p.y)
    const a = m.toPx({ x: Math.min(...xs) - 0.5, y: Math.max(...ys) + 0.5 }), z = m.toPx({ x: Math.max(...xs) + 0.5, y: Math.min(...ys) - 0.5 })
    for (let y = Math.max(0, Math.floor(a.y)); y <= Math.min(H - 1, Math.ceil(z.y)); y++) {
      for (let x = Math.max(0, Math.floor(a.x)); x <= Math.min(W - 1, Math.ceil(z.x)); x++) {
        if (mask[y * W + x] && pointInPolygon(m.toXY(x, y), b.polygon)) mask[y * W + x] = 0
      }
    }
  }
  const pxArea = m.mpp * m.mpp
  const seen = new Uint8Array(W * H), out: Area[] = []
  const stack: number[] = []
  for (let start = 0; start < W * H; start++) {
    if (!mask[start] || seen[start]) continue
    const comp: number[] = []
    stack.push(start); seen[start] = 1
    while (stack.length) {
      const i = stack.pop()!
      comp.push(i)
      const x = i % W, y = (i - x) / W
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const j = ny * W + nx
        if (mask[j] && !seen[j]) { seen[j] = 1; stack.push(j) }
      }
    }
    const area = comp.length * pxArea
    if (area < 7 || area > 250) continue
    let x0 = W, y0 = H, x1 = 0, y1 = 0
    for (const i of comp) { const x = i % W, y = (i - x) / W; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
    if (m.gaps.some(g => x1 + 1 >= g.x0 && x0 - 1 < g.x1 && y1 + 1 >= g.y0 && y0 - 1 < g.y1)) continue // cut off where the photo did not load
    const bbox = (x1 - x0 + 1) * (y1 - y0 + 1) * pxArea
    if (area / bbox < 0.3) continue // streaks and fragments, not a pool
    const w = (x1 - x0 + 1) * m.mpp, h = (y1 - y0 + 1) * m.mpp
    if (Math.max(w, h) / Math.min(w, h) > 5) continue
    const c = m.toXY((x0 + x1) / 2, (y0 + y1) / 2)
    if (Math.hypot(c.x, c.y) > radiusM) continue
    const pts = comp.filter((_, k) => k % 3 === 0).map(i => m.toXY(i % W, (i - (i % W)) / W))
    const poly = hull(pts)
    if (poly.length >= 3) out.push({ id: -(100000 + out.length), kind: 'pool', polygon: poly })
  }
  return out
}
