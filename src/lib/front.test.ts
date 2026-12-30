import { describe, expect, it } from 'vitest'
import type { Road } from './api'
import { frontDirection } from './front'
import type { XY } from './geo'

const rect = (x0: number, y0: number, x1: number, y1: number): XY[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
// a house with Jones St (10 m wide) in front, 20 m south, and a wide main road (McDermott Rd) 8 m north, behind the garden
const jones: Road = { id: 1, name: 'Jones Street', widthM: 10, points: [{ x: -80, y: -20 }, { x: 80, y: -20 }] }
const main: Road = { id: 2, name: 'McDermott Rd', widthM: 17, points: [{ x: -80, y: 18 }, { x: 80, y: 18 }] }
const drive: Road = { id: 3, widthM: 5.5, points: [{ x: 0, y: -2 }, { x: 0, y: -10 }] }
const house = rect(-8, -4, 8, 4)

describe('which street a house faces', () => {
  it('uses the street in its address even when another road is closer', () => {
    expect(frontDirection(house, '4650 JONES STREET', [jones, main])!.y).toBeLessThan(-0.9)
    expect(frontDirection(house, '4650 Jones St', [jones, main])!.y).toBeLessThan(-0.9)
  })
  it('without an address prefers an ordinary street over a main road or an access way', () => {
    expect(frontDirection(house, undefined, [main, jones])!.y).toBeLessThan(-0.9)
    expect(frontDirection(house, undefined, [drive, jones, main])!.y).toBeLessThan(-0.9)
  })
  it('falls back to any road, and gives nothing when there is none', () => {
    expect(frontDirection(house, undefined, [main])!.y).toBeGreaterThan(0.9)
    expect(frontDirection(house, undefined, [])).toBeUndefined()
  })
  it('matches the address street even when one name carries a compass word', () => {
    const wild: Road = { id: 5, name: 'South Wild Iris Run', widthM: 8, points: [{ x: 30, y: -40 }, { x: 30, y: 40 }] }
    const sunset: Road = { id: 6, name: 'Sunset Ridge Road', widthM: 10, points: [{ x: -80, y: 12 }, { x: 80, y: 12 }] }
    expect(frontDirection(house, '9005 WILD IRIS RUN', [sunset, wild])!.x).toBeGreaterThan(0.9)
  })
  it('never faces a cul-de-sac disc', () => {
    const disc: Road = { id: 4, widthM: 21, disc: true, points: [{ x: 0, y: 8 }, { x: 0.05, y: 8 }] }
    expect(frontDirection(house, undefined, [disc, jones])!.y).toBeLessThan(-0.9)
  })
})
