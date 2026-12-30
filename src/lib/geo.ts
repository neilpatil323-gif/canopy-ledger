// Planar geometry in a local metric frame (x = east, y = north, metres).
// Valid for property-scale distances (< a few km) using an equirectangular approximation.

export type XY = { x: number; y: number }
export type LatLng = { lat: number; lng: number }

export const M_PER_DEG_LAT = 110_574
export const mPerDegLng = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180)

export function isValidLatLng(p: LatLng | null | undefined): p is LatLng {
  return !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 85 && Math.abs(p.lng) <= 180
}

export function toXY(origin: LatLng, p: LatLng): XY {
  return { x: (p.lng - origin.lng) * mPerDegLng(origin.lat), y: (p.lat - origin.lat) * M_PER_DEG_LAT }
}

export function toLatLng(origin: LatLng, p: XY): LatLng {
  return { lat: origin.lat + p.y / M_PER_DEG_LAT, lng: origin.lng + p.x / mPerDegLng(origin.lat) }
}

export function pointInPolygon(p: XY, poly: XY[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** Andrew's monotone chain. Returns counter-clockwise hull. */
export function convexHull(points: XY[]): XY[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  if (pts.length < 3) return pts
  const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: XY[] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: XY[] = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  upper.pop(); lower.pop()
  return lower.concat(upper)
}

export function polygonArea(poly: XY[]): number {
  let s = 0
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y)
  return Math.abs(s) / 2
}

export function centroid(poly: XY[]): XY {
  const n = poly.length || 1
  return { x: poly.reduce((s, p) => s + p.x, 0) / n, y: poly.reduce((s, p) => s + p.y, 0) / n }
}

/** Distance from a point to a polyline; `closed` also counts the edge from the last point back to the first. */
export function distToLine(p: XY, pts: XY[], closed = false): number {
  let d = Infinity
  for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], dx = b.x - a.x, dy = b.y - a.y
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
    d = Math.min(d, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy))
  }
  return d
}

/** Regular grid of sample points inside a polygon, spacing chosen to give roughly `target` points. */
export function samplePolygon(poly: XY[], target = 200): XY[] {
  if (poly.length < 3) return []
  const xs = poly.map(p => p.x), ys = poly.map(p => p.y)
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  const area = polygonArea(poly)
  if (area <= 0) return []
  const step = Math.max(0.25, Math.sqrt(area / target))
  const out: XY[] = []
  for (let x = minX + step / 2; x < maxX; x += step)
    for (let y = minY + step / 2; y < maxY; y += step)
      if (pointInPolygon({ x, y }, poly)) out.push({ x, y })
  return out
}

/** Part of `subject` inside the convex, counter-clockwise polygon `clip` (Sutherland-Hodgman). */
export function clipToConvex(subject: XY[], clip: XY[]): XY[] {
  let out = subject
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length]
    const side = (p: XY) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
    const next: XY[] = []
    for (let k = 0; k < out.length; k++) {
      const p = out[k], q = out[(k + 1) % out.length], sp = side(p), sq = side(q)
      if (sp >= 0) next.push(p)
      if (sp * sq < 0) { const t = sp / (sp - sq); next.push({ x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) }) }
    }
    out = next
  }
  return out
}
