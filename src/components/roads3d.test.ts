import { describe, expect, it } from 'vitest'
import { buildStreets, fieldAt, roadField, roadUniforms } from './roads3d'

const main = { points: [{ x: -200, y: 0 }, { x: 200, y: 0 }], widthM: 8 }

describe('road grid', () => {
  it('measures the distance to a road edge, negative on the road', () => {
    const f = roadField([main])
    expect(fieldAt(f, 33.3, 4)).toBeCloseTo(0, 2)
    expect(fieldAt(f, 33.3, 6)).toBeCloseTo(2, 2)
    expect(fieldAt(f, 33.3, 1.7)).toBeCloseTo(-2.3, 1)
    expect(fieldAt(f, 33.3, 60)).toBe(6)
  })

  it('keeps a diagonal road at its true width', () => {
    const f = roadField([{ points: [{ x: -100, y: -60 }, { x: 100, y: 60 }], widthM: 8 }])
    const l = Math.hypot(200, 120), nx = -120 / l, ny = 200 / l
    for (const s of [0, 0.13, 0.31]) expect(fieldAt(f, 200 * s + nx * 4, 120 * s + ny * 4)).toBeCloseTo(0, 1)
  })

  it('rounds the corners of a T junction and leaves the straight parts alone', () => {
    const f = roadField([main, { points: [{ x: 0, y: 0 }, { x: 0, y: 150 }], widthM: 8 }])
    expect(fieldAt(f, 4.6, 4.6)).toBeLessThan(0) // lawn in a square corner, road once it is rounded
    expect(fieldAt(f, 7.5, 7.5)).toBeGreaterThan(0)
    expect(fieldAt(f, 0, -4)).toBeCloseTo(0, 1) // the far side of the T stays straight
    expect(fieldAt(f, 4, 60)).toBeCloseTo(0, 1)
  })

  it('turns a tree-lined median into an island', () => {
    const lane = (y: number) => ({ points: [{ x: -100, y }, { x: 100, y }], widthM: 14 })
    const f = roadField([lane(-7), lane(7)], [{ x: -20, y: 0 }, { x: 0, y: 0 }, { x: 20, y: 0 }])
    expect(f.medians.length).toBe(1)
    expect(fieldAt(f, 5, 0)).toBeGreaterThan(0)
    expect(fieldAt(f, 5, 5)).toBeLessThan(0)
  })

  it('does not remember the median once its trees are gone', () => {
    const lane = (y: number) => ({ points: [{ x: -100, y }, { x: 100, y }], widthM: 14 }), roads = [lane(-7), lane(7)]
    expect(fieldAt(roadField(roads, [{ x: -20, y: 0 }, { x: 0, y: 0 }, { x: 20, y: 0 }]), 5, 0)).toBeGreaterThan(0)
    expect(fieldAt(roadField(roads), 5, 0.8)).toBeLessThan(0)
  })

  it('builds a curb for roads and none without them', () => {
    expect(buildStreets(roadField([main]), roadUniforms()).children.length).toBe(2)
    expect(buildStreets(roadField([]), roadUniforms()).children.length).toBe(1)
  })
})
