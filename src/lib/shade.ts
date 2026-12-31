import { convexHull, pointInPolygon, type XY } from './geo'

export type TreeShape = { x: number; y: number; heightM: number; canopyM: number }

/**
 * Geometric shadow of a tree modelled as a trunk plus an ellipsoidal crown
 * (crown centre at 65% of height, vertical semi-axis 35% of height, horizontal semi-axis canopy/2).
 * Projects sample points of the crown surface onto the ground along the sun direction and
 * takes the convex hull. `baseZ` > 0 gives the shadow on a plane that high above the ground (a roof). This is a geometric approximation, not a botanical light-transmission model.
 */
export function treeShadow(t: TreeShape, vec: XY, baseZ = 0): XY[] {
  const r = t.canopyM / 2
  const zc = 0.65 * t.heightM
  const v = 0.35 * t.heightM
  const pts: XY[] = baseZ > 0 ? [] : [{ x: t.x, y: t.y }]
  for (let i = -3; i <= 3; i++) {
    const phi = (i / 3) * (Math.PI / 2)
    const ring = r * Math.cos(phi)
    const z = zc + v * Math.sin(phi) - baseZ
    if (z < 0) continue // this part of the crown is below the plane
    const n = ring < 1e-6 ? 1 : 16
    for (let j = 0; j < n; j++) {
      const th = (j / n) * Math.PI * 2
      pts.push({ x: t.x + ring * Math.cos(th) + z * vec.x, y: t.y + ring * Math.sin(th) + z * vec.y })
    }
  }
  return convexHull(pts)
}

/** Quick test before the full outline: false when the ground shadow's bounding box misses the given box. */
export function shadowMayReach(t: TreeShape, vec: XY, x0: number, x1: number, y0: number, y1: number): boolean {
  let l = t.x, r = t.x, b = t.y, u = t.y
  for (let i = -3; i <= 3; i++) {
    const phi = (i / 3) * (Math.PI / 2), ring = (t.canopyM / 2) * Math.cos(phi), z = 0.65 * t.heightM + 0.35 * t.heightM * Math.sin(phi)
    const x = t.x + z * vec.x, y = t.y + z * vec.y
    l = Math.min(l, x - ring); r = Math.max(r, x + ring); b = Math.min(b, y - ring); u = Math.max(u, y + ring)
  }
  return l <= x1 + 1e-6 && r >= x0 - 1e-6 && b <= y1 + 1e-6 && u >= y0 - 1e-6
}

/**
 * Fraction (0–1) of sample points shaded by at least one tree.
 * opacity scales each tree's shading (e.g. leaf-off deciduous trees pass most light).
 * Overlapping shadows are not double counted: a point takes the max opacity of trees covering it.
 */
export function shadedFraction(samples: XY[], shadows: { poly: XY[]; opacity: number }[]): number {
  if (!samples.length || !shadows.length) return 0
  let sum = 0
  for (const p of samples) {
    let best = 0
    for (const s of shadows) if (s.opacity > best && pointInPolygon(p, s.poly)) best = s.opacity
    sum += best
  }
  return sum / samples.length
}
