import { describe, expect, it } from 'vitest'
import { blocksView, insideHouse, metresPerPixel, nameSize, nameSpot, openGround, overlaps, Sharpness } from './view3d'

// an L: the corner x > 6, y > 6 is open garden, but lies inside the outline's bounding box
const L = { poly: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 6 }, { x: 6, y: 6 }, { x: 6, y: 20 }, { x: 0, y: 20 }], top: 6 }
const at = (x: number, y: number, up: number) => ({ x, y: up, z: -y })

describe('houses that step aside', () => {
  it('keeps a house when you look at open ground inside its bounding box', () => {
    expect(blocksView(at(40, 40, 10), at(12, 12, 1), L)).toBe(false)
  })
  it('keeps the house you are looking at', () => {
    expect(blocksView(at(40, 3, 10), at(10, 3, 1), L)).toBe(false)
  })
  it('hides a house that stands in between, unless you look over its roof', () => {
    expect(blocksView(at(10, -20, 3), at(10, 30, 1), L)).toBe(true)
    expect(blocksView(at(10, -20, 60), at(10, 30, 1), L)).toBe(false)
  })
  it('hides a house only when the camera is really in it', () => {
    expect(insideHouse(at(3, 3, 2), L)).toBe(true)
    expect(insideHouse(at(12, 12, 2), L)).toBe(false)
    expect(insideHouse(at(3, 3, 9), L)).toBe(false)
  })
})

describe('street names', () => {
  const street = [{ x: -100, y: 0 }, { x: 100, y: 0 }]
  it('are at least 15 pixels high on screen, and never smaller than up close', () => {
    const mPerPx = metresPerPixel(120, 34, 460), over = { x: 0, y: 120, z: 0 }, at = { x: 0, y: 0, z: 0 }
    expect(nameSize(over, at, 0, mPerPx) / mPerPx).toBeCloseTo(15)
    expect(nameSize({ x: 0, y: 85, z: 85 }, at, 0, mPerPx) / mPerPx).toBeCloseTo(15 * Math.SQRT2) // flattened by the view: drawn taller
    expect(nameSize({ x: 85, y: 85, z: 0 }, at, 0, mPerPx) / mPerPx).toBeCloseTo(15) // text running away from the viewer keeps its height
    expect(nameSize(over, at, 0, 0.001)).toBe(1.75)
  })
  it('lie near the property, clear of the ends and of trees', () => {
    expect(Math.abs(nameSpot(street, 8, 100, 15).at.x)).toBeLessThanOrEqual(2) // places are tried about every 4 m
    expect(nameSpot(street, 8, 0, 15).at.x).toBe(-85)
    const s = nameSpot(street, 8, 100, 15, [{ x: 0, y: 3, crownM: 8 }])
    expect(Math.abs(s.at.x)).toBeGreaterThan(18)
  })
  it('know how far the street runs straight', () => {
    expect(nameSpot(street, 8, 100, 15).room).toBeGreaterThan(90)
    const bend = nameSpot([{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }], 8, 20, 15)
    expect(bend.turn).toBeCloseTo(0); expect(bend.room).toBeLessThan(45)
  })
  it('notice when two would touch', () => {
    const a = { x: 0, y: 0, turn: 0, w: 30, h: 4 }
    expect(overlaps(a, { ...a, x: 20 })).toBe(true)
    expect(overlaps(a, { ...a, y: 5 })).toBe(false)
    expect(overlaps(a, { ...a, y: 10, turn: Math.PI / 2 })).toBe(true)
  })
})

describe('where the keyboard starts', () => {
  it('is open ground beside the house, on the side seen from', () => {
    const p = openGround(L.poly, { x: 10, y: -60 }, () => true)!
    expect(p.y).toBeLessThan(-2); expect(p.y).toBeGreaterThan(-9)
  })
  it('skips ground where no tree can stand', () => {
    expect(openGround(L.poly, { x: 10, y: -60 }, q => q.y > 0)!.y).toBeGreaterThan(0)
    expect(openGround(L.poly, { x: 10, y: -60 }, () => false)).toBeNull()
  })
})

describe('sharpness', () => {
  const run = (s: Sharpness, frames: number, ms: (ratio: number) => number) => { for (let i = 0; i < frames; i++) s.frame(ms(s.ratio)) }
  it('drops on a slow graphics card and comes back when it is fast again', () => {
    const s = new Sharpness(2)
    run(s, 240, r => 25 * r) // the time goes into the pixels
    expect(s.ratio).toBeLessThan(1.3)
    run(s, 1500, () => 16)
    expect(s.ratio).toBe(2)
  })
  it('undoes a step that did not help', () => {
    const s = new Sharpness(2)
    run(s, 60, () => 60)
    expect(s.ratio).toBeCloseTo(1.6)
    run(s, 600, () => 60)
    expect(s.ratio).toBe(2)
  })
  it('goes back down when the raise was too much', () => {
    const s = new Sharpness(2)
    run(s, 6000, r => (r > 1.7 ? 40 : 16))
    expect(s.ratio).toBeCloseTo(1.6)
  })
  it('ignores a single long pause', () => {
    const s = new Sharpness(2)
    run(s, 600, () => 900)
    expect(s.ratio).toBe(2)
  })
})
