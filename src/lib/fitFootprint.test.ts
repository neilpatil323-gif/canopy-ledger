import { describe, expect, it } from 'vitest'
import { fitFootprint, fitGlobalShift, roofForm } from './fitFootprint'
import { centroid, type XY } from './geo'
import type { Mosaic } from './imagery'

/** A fake aerial photo: 0.25 m/px, light lawn with a dark roof rectangle; `shade` can darken one half of the roof. */
function fakeMosaic(roof: { x0: number; y0: number; x1: number; y1: number }, shade?: (x: number, y: number) => number): Mosaic {
  const W = 400, H = 400, mpp = 0.25
  const data = new Uint8ClampedArray(W * H * 4)
  const toX = (px: number) => px * mpp - 50, toY = (py: number) => 50 - py * mpp // local metres, origin at the centre
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const x = toX(px), y = toY(py)
    const inside = x >= roof.x0 && x <= roof.x1 && y >= roof.y0 && y <= roof.y1
    const v = inside ? (shade ? shade(x, y) : 70) : 190
    const i = (py * W + px) * 4
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255
  }
  const canvas = { width: W, height: H, getContext: () => ({ getImageData: () => ({ data }) }) } as unknown as HTMLCanvasElement
  return {
    canvas, tl: { x: -50, y: 50 }, br: { x: 50, y: -50 }, mpp,
    missing: 0, gaps: [],
    toXY: (px, py) => ({ x: toX(px), y: toY(py) }),
    toPx: p => ({ x: (p.x + 50) / mpp, y: (50 - p.y) / mpp }),
  }
}

const rect = (x0: number, y0: number, x1: number, y1: number): XY[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]

describe('fitFootprint', () => {
  it('pulls an offset outline back onto the roof edges', () => {
    const roof = { x0: -8, y0: -6, x1: 8, y1: 6 }
    const m = fakeMosaic(roof)
    const off = rect(-6.5, -6.8, 9.5, 5.2) // 1.5 m east, 0.8 m south of the real roof
    const f = fitFootprint(m, off)
    expect(f.improved).toBe(true)
    const c = centroid(f.polygon)
    expect(Math.hypot(c.x, c.y)).toBeLessThan(0.45)
  })

  it('leaves an outline that is already on the roof alone', () => {
    const m = fakeMosaic({ x0: -8, y0: -6, x1: 8, y1: 6 })
    const f = fitFootprint(m, rect(-8, -6, 8, 6))
    expect(f.improved).toBe(false)
  })
})

describe('fitGlobalShift', () => {
  it('recovers a shared 4.5 m offset that a per-house search could not', () => {
    // three identical roofs in a row, but every outline is drawn 4.5 m east and 1 m north of its roof
    const m = fakeMosaic({ x0: -8, y0: -6, x1: 8, y1: 6 })
    const outlines = [0, 1, 2, 3, 4].map(() => rect(-8, -6, 8, 6).map(p => ({ x: p.x + 4.5, y: p.y + 1 })))
    const s = fitGlobalShift(m, outlines)
    expect(s).not.toBeNull()
    expect(s!.x).toBeCloseTo(-4.5, 0)
    expect(s!.y).toBeCloseTo(-1, 0)
  })
  it('does nothing with too few outlines', () => {
    expect(fitGlobalShift(fakeMosaic({ x0: -8, y0: -6, x1: 8, y1: 6 }), [rect(-8, -6, 8, 6)])).toBeNull()
  })
})

describe('roofForm', () => {
  const poly = rect(-8, -6, 8, 6)
  it('reads a roof split into two bright/dark planes along the long axis as a gable with the ridge along it', () => {
    const m = fakeMosaic({ x0: -8, y0: -6, x1: 8, y1: 6 }, (_x, y) => (y > 0 ? 150 : 70))
    expect(roofForm(m, poly)).toEqual({ kind: 'gable', ridge: 'long' })
  })
  it('reads a split across the long axis as a gable with the ridge along the short axis', () => {
    const m = fakeMosaic({ x0: -8, y0: -6, x1: 8, y1: 6 }, x => (x > 0 ? 150 : 70))
    expect(roofForm(m, poly)).toEqual({ kind: 'gable', ridge: 'short' })
  })
  it('falls back to a hip roof when the shading is even', () => {
    const m = fakeMosaic({ x0: -8, y0: -6, x1: 8, y1: 6 })
    expect(roofForm(m, poly).kind).toBe('hip')
  })
})
