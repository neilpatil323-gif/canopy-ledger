import { describe, expect, it } from 'vitest'
import type { Road } from './api'
import type { Mosaic } from './imagery'
import { fitRoads, isAsphalt } from './roadFit'

/** A fake 400 px photo at 0.5 m/px: grass everywhere, with a grey strip (the "real road") centred at y = `centreY` metres. */
function fakePhoto(centreY: number, widthM: number): Mosaic {
  const W = 400, H = 400, mpp = 0.5
  const data = new Uint8ClampedArray(W * H * 4)
  for (let py = 0; py < H; py++) {
    const y = (H / 2 - py) * mpp // local metres, y up, origin in the middle
    const road = Math.abs(y - centreY) <= widthM / 2
    for (let px = 0; px < W; px++) {
      const i = (py * W + px) * 4
      const [r, g, b] = road ? [120, 120, 124] : [70, 140, 60]
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255
    }
  }
  const canvas = { width: W, height: H, getContext: () => ({ getImageData: () => ({ data }) }) } as unknown as HTMLCanvasElement
  return {
    canvas, tl: { x: -W * mpp / 2, y: H * mpp / 2 }, br: { x: W * mpp / 2, y: -H * mpp / 2 }, mpp,
    missing: 0, gaps: [],
    toXY: (px, py) => ({ x: (px - W / 2) * mpp, y: (H / 2 - py) * mpp }),
    toPx: p => ({ x: p.x / mpp + W / 2, y: H / 2 - p.y / mpp }),
  }
}

describe('isAsphalt', () => {
  it('accepts grey pavement and rejects grass, water and bright roofs', () => {
    expect(isAsphalt(120, 120, 124)).toBe(true)
    expect(isAsphalt(70, 140, 60)).toBe(false)
    expect(isAsphalt(60, 110, 190)).toBe(false)
    expect(isAsphalt(235, 235, 235)).toBe(false)
  })
})

describe('fitRoads', () => {
  it('slides a mapped line 2 m onto the real road and measures its width', () => {
    const road: Road = { id: 1, widthM: 17, points: [{ x: -60, y: 0 }, { x: 60, y: 0 }] } // mapped at y=0, real road centred at y=2, 12 m wide
    const r = fitRoads(fakePhoto(2, 12), [road])
    expect(r.fitted).toBe(1)
    expect(road.points[0].y).toBeCloseTo(2, 0)
    expect(road.widthM).toBeGreaterThan(10.5)
    expect(road.widthM).toBeLessThanOrEqual(17)
  })

  it('does not move a street further than 2.5 m: a fit out there is following something else', () => {
    const road: Road = { id: 7, widthM: 17, points: [{ x: -60, y: 0 }, { x: 60, y: 0 }] }
    fitRoads(fakePhoto(5, 12), [road])
    expect(road.points[0].y).toBe(0)
  })

  it('leaves a road alone when the photo shows no pavement', () => {
    const road: Road = { id: 2, widthM: 17, points: [{ x: -60, y: 60 }, { x: 60, y: 60 }] }
    expect(fitRoads(fakePhoto(-60, 6), [road]).fitted).toBe(0)
    expect(road.points[0].y).toBe(60)
  })

  it('measures an ordinary street too, within 7 to 13 m', () => {
    const street: Road = { id: 3, widthM: 10, points: [{ x: -60, y: 0 }, { x: 60, y: 0 }] }
    expect(fitRoads(fakePhoto(1, 12.5), [street]).fitted).toBe(1)
    expect(street.widthM).toBeGreaterThan(11.5); expect(street.widthM).toBeLessThanOrEqual(13)
    expect(street.points[0].y).toBeCloseTo(1, 0)
  })

  it('moves the pieces of one street together, and fits each road only once', () => {
    const a: Road = { id: 4, widthM: 10, name: 'Main St', points: [{ x: -60, y: 0 }, { x: 0, y: 0 }] }
    const b: Road = { id: 5, widthM: 10, name: 'Main St', points: [{ x: 0, y: 0 }, { x: 60, y: 0 }] }
    const m = fakePhoto(1.5, 10)
    fitRoads(m, [a, b])
    expect(a.points[0].y).toBeCloseTo(b.points[1].y, 5)
    expect(a.points[1].y).toBeCloseTo(b.points[0].y, 5) // still joined in the middle
    const y = a.points[0].y
    expect(fitRoads(m, [a, b]).fitted).toBe(0)
    expect(a.points[0].y).toBe(y)
  })
})
