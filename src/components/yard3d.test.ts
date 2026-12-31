import { describe, expect, it } from 'vitest'
import { buildYards } from './yard3d'

// a garage at the origin facing south, a road whose edge is 10 m away
const garage = { x: 0, y: 0, nx: 0, ny: -1, w: 5 }, road = (p: { y: number }) => p.y + 10

describe('driveways', () => {
  it('runs from the garage onto the street and lowers the curb only there', () => {
    const y = buildYards([{ garage }], road, -0.18, () => false)
    const pos = y.mesh!.geometry.getAttribute('position'), zs = Array.from({ length: pos.count }, (_, i) => pos.getZ(i))
    expect(Math.min(...zs)).toBeCloseTo(0, 5) // starts at the wall
    expect(Math.max(...zs)).toBeGreaterThan(10.3) // ends on the road
    expect(y.dip({ x: 0, y: -10 })).toBe(1)
    expect(y.dip({ x: 6, y: -10 })).toBe(0)
    // the outline covers the slab: the middle of the drive is inside, the lawn beside it is not
    const inside = (p: { x: number; y: number }) => y.areas.some(a => { let c = false; for (let i = 0, j = a.length - 1; i < a.length; j = i++) if ((a[i].y > p.y) !== (a[j].y > p.y) && p.x < ((a[j].x - a[i].x) * (p.y - a[i].y)) / (a[j].y - a[i].y) + a[i].x) c = !c; return c })
    expect(inside({ x: 0, y: -5 })).toBe(true); expect(inside({ x: 5, y: -5 })).toBe(false)
  })

  it('is left out when something stands in the way or there is no street nearby', () => {
    expect(buildYards([{ garage }], road, -0.18, p => p.y < -4 && p.y > -5).mesh).toBeNull()
    expect(buildYards([{ garage }], () => 50, -0.18, () => false).mesh).toBeNull()
  })

  it('goes past a tree as a narrower drive instead of leaving the garage without one', () => {
    for (const at of [-2.3, 0, 2.3]) {
      const tree = (p: { x: number; y: number }) => Math.abs(p.x - at) < 0.7 && Math.abs(p.y + 6) < 0.7
      const y = buildYards([{ garage, door: { x: 7, y: 0, nx: 0, ny: -1, w: 1 } }], road, -0.18, tree)
      expect(y.mesh).not.toBeNull()
      const pos = y.mesh!.geometry.getAttribute('position'), pts = Array.from({ length: pos.count }, (_, k) => ({ x: pos.getX(k), y: -pos.getZ(k) }))
      const low = pts.filter(p => p.y < -5.3 && p.y > -6.7)
      expect(low.length).toBeGreaterThan(0)
      expect(Math.max(...low.map(p => p.x)) < at - 0.65 || Math.min(...low.map(p => p.x)) > at + 0.65).toBe(true) // clear of the trunk
      expect(Math.max(...low.map(p => p.x)) - Math.min(...low.map(p => p.x))).toBeGreaterThan(2.4)
      expect(y.dip({ x: (low[0].x + low[1].x) / 2, y: -10 })).toBe(1)
    }
  })
})
