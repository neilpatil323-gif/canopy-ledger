import { describe, expect, it } from 'vitest'
import { detectPools, isPoolWater } from './pools'
import { centroid } from './geo'
import type { Mosaic } from './imagery'

/** Fake photo: 0.25 m/px, green lawn, a grey roof block, a turquoise pool and a teal-tinted patch ON the roof. */
function fake(): { m: Mosaic; roof: { x: number; y: number }[] } {
  const W = 400, H = 400, mpp = 0.25, data = new Uint8ClampedArray(W * H * 4)
  const toX = (px: number) => px * mpp - 50, toY = (py: number) => 50 - py * mpp
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const x = toX(px), y = toY(py), i = (py * W + px) * 4
    let c: [number, number, number] = [70, 130, 60] // lawn
    if (x >= -20 && x <= -4 && y >= -6 && y <= 6) c = [110, 115, 120] // grey roof
    if (x >= -12 && x <= -9 && y >= 0 && y <= 3) c = [60, 190, 200] // teal patch on the roof (must be ignored)
    if (x >= 6 && x <= 12 && y >= -4 && y <= 2) c = [70, 200, 215] // pool, 6 x 6 m
    data.set([c[0], c[1], c[2], 255], i)
  }
  const canvas = { width: W, height: H, getContext: () => ({ getImageData: () => ({ data }) }) } as unknown as HTMLCanvasElement
  const m: Mosaic = { canvas, tl: { x: -50, y: 50 }, br: { x: 50, y: -50 }, mpp, missing: 0, gaps: [], toXY: (px, py) => ({ x: toX(px), y: toY(py) }), toPx: p => ({ x: (p.x + 50) / mpp, y: (50 - p.y) / mpp }) }
  return { m, roof: [{ x: -20, y: -6 }, { x: -4, y: -6 }, { x: -4, y: 6 }, { x: -20, y: 6 }] }
}

describe('isPoolWater', () => {
  it('accepts turquoise and rejects lawn, grey roof, brown pavement and dark water', () => {
    expect(isPoolWater(70, 200, 215)).toBe(true)
    expect(isPoolWater(70, 130, 60)).toBe(false)
    expect(isPoolWater(110, 115, 120)).toBe(false)
    expect(isPoolWater(150, 130, 100)).toBe(false)
    expect(isPoolWater(10, 40, 50)).toBe(false)
  })
})

describe('detectPools', () => {
  it('finds the pool in the yard and ignores a teal patch on a roof', () => {
    const { m, roof } = fake()
    const pools = detectPools(m, [{ polygon: roof }])
    expect(pools).toHaveLength(1)
    const c = centroid(pools[0].polygon)
    expect(c.x).toBeCloseTo(9, 0)
    expect(c.y).toBeCloseTo(-1, 0)
    expect(pools[0].kind).toBe('pool')
  })
})
