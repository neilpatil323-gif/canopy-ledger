import { describe, expect, it } from 'vitest'
import { estimateLot } from './lotEstimate'
import { polygonArea, type XY } from './geo'

const rect = (x0: number, y0: number, x1: number, y1: number): XY[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]

// A street along y = -30 (10 m wide). Houses 12 x 10 m on 20 m wide lots, set back, in a row along x.
const street = [{ points: [{ x: -100, y: -30 }, { x: 100, y: -30 }], widthM: 10 }]
const row = (n: number) => Array.from({ length: n }, (_, i) => rect(-10 + (i - 1) * 20 + 4, -12, -10 + (i - 1) * 20 + 16, -2))

describe('estimateLot', () => {
  it('splits a row of houses halfway between neighbours and stops at the street', () => {
    const [left, mid, right] = row(3)
    const lot = estimateLot(mid, [left, right], street)!
    expect(lot).not.toBeNull()
    // width ≈ the 20 m pitch, and the lot reaches the street edge plus verge (y ≈ -30 + 5 + 2.8 = -22.2)
    expect(lot.widthM).toBeGreaterThan(17)
    expect(lot.widthM).toBeLessThan(23)
    const ys = lot.polygon.map(p => p.y)
    expect(Math.min(...ys)).toBeGreaterThan(-23.5)
    expect(Math.min(...ys)).toBeLessThan(-21)
  })

  it('contains the house and has a sensible area', () => {
    const [left, mid, right] = row(3)
    const lot = estimateLot(mid, [left, right], street)!
    expect(polygonArea(lot.polygon)).toBeGreaterThan(polygonArea(mid))
    expect(lot.areaM2).toBeGreaterThan(300)
    expect(lot.areaM2).toBeLessThan(1500)
    for (const p of mid) expect(p.x).toBeGreaterThan(Math.min(...lot.polygon.map(q => q.x)))
  })

  it('ignores small sheds as neighbours', () => {
    const [left, mid, right] = row(3)
    const shed = rect(12, -6, 15, -3) // 9 m² shed close to the right of the house
    const withShed = estimateLot(mid, [left, right, shed], street)!
    const without = estimateLot(mid, [left, right], street)!
    expect(Math.abs(withShed.areaM2 - without.areaM2)).toBeLessThan(1)
  })

  it('caps the lot on open land with no neighbours', () => {
    const lot = estimateLot(rect(0, 0, 12, 10), [], [])!
    expect(lot.widthM).toBeLessThan(12 + 2 * 38 + 1)
  })
})

describe('estimateLot: shape', () => {
  it('does not wrap around a neighbour that sticks into the block', () => {
    // a deep house with a neighbour tucked into its back corner: the lot must stay out of the neighbour
    const house = rect(0, 0, 14, 10), nb = rect(14.5, 12, 30, 24)
    const lot = estimateLot(house, [nb], [])!
    const inside = (p: XY) => { let c = false; for (let i = 0, j = lot.polygon.length - 1; i < lot.polygon.length; j = i++) { const a = lot.polygon[i], b = lot.polygon[j]; if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c } return c }
    for (const p of nb) expect(inside(p)).toBe(false)
    expect(inside({ x: 7, y: 5 })).toBe(true)
  })
  it('keeps a detached garage with its own house', () => {
    const house = rect(0, 0, 14, 10), garage = rect(18, 2, 24, 8) // 36 m²
    const lot = estimateLot(house, [garage], [])!
    let c = false // the garage's middle is inside the lot, so it is not split off
    for (let i = 0, j = lot.polygon.length - 1; i < lot.polygon.length; j = i++) { const a = lot.polygon[i], b = lot.polygon[j]; if ((a.y > 5) !== (b.y > 5) && 21 < ((b.x - a.x) * (5 - a.y)) / (b.y - a.y) + a.x) c = !c }
    expect(c).toBe(true)
  })
})
