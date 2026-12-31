import { describe, expect, it } from 'vitest'
import { placeStreetNames } from './streetNames'

const box = { left: 0, top: 0, right: 400, bottom: 400 }, house = { x: 100, y: 200 }, w = (n: string) => n.length * 7

describe('street names on the 2D map', () => {
  it('one name per road, even when the map splits it at crossings', () => {
    const r = placeStreetNames([
      { name: 'Jones St', points: [{ x: 60, y: 300 }, { x: 0, y: 300 }] },
      { name: 'Jones St', points: [{ x: 60, y: 300 }, { x: 110, y: 300 }] },
      { points: [{ x: 0, y: 50 }, { x: 400, y: 50 }] },
    ], box, house, w)
    expect(r).toHaveLength(1)
    expect(r[0].y).toBeCloseTo(300)
    expect(r[0].angle).toBeCloseTo(0)
  })
  it('sits on the straight part, inside the view, nearest the house', () => {
    const [r] = placeStreetNames([{ name: 'Elm Ave', points: [{ x: 20, y: 380 }, { x: 40, y: 350 }, { x: 50, y: 300 }, { x: 50, y: -900 }] }], box, house, w)
    expect(r.x).toBeCloseTo(50, 0)
    expect(r.y).toBeCloseTo(200, 0)
    expect(Math.abs(r.angle)).toBeCloseTo(90, 0)
  })
  it('slides along the street to stay clear of the buttons', () => {
    const button = { left: 0, top: 180, right: 150, bottom: 220 }
    const [r] = placeStreetNames([{ name: 'Oak Rd', points: [{ x: 0, y: 200 }, { x: 400, y: 200 }] }], box, house, w, [button])
    expect(r.x - w('Oak Rd') / 2).toBeGreaterThan(150)
  })
  it('names never cover each other, and one that fits nowhere is left out', () => {
    const r = placeStreetNames([
      { name: 'First Street', points: [{ x: 0, y: 200 }, { x: 400, y: 200 }] },
      { name: 'Second Street', points: [{ x: 100, y: 0 }, { x: 100, y: 400 }] },
      { name: 'Short Court', points: [{ x: 300, y: 300 }, { x: 320, y: 300 }] },
    ], box, house, w)
    expect(r.map(q => q.name).sort()).toEqual(['First Street', 'Second Street'])
    const [a, b] = r
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(50)
  })
})
