import { describe, expect, it } from 'vitest'
import { isPrivateWay, normStreet, parseStreetAddress, sameBuilding, shareInside } from './api'
import { decide, weightedMedian } from './roadFit'
import type { XY } from './geo'

const rect = (x0: number, y0: number, x1: number, y1: number): XY[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]

describe('street names', () => {
  it('every spelling of an ending matches', () => {
    expect(parseStreetAddress('2002 Lacey Oak Cove, Round Rock, TX')).toEqual(parseStreetAddress('2002 LACEY OAK CV'))
    expect(normStreet('Pecan Loop')).toBe(normStreet('PECAN LP'))
    expect(normStreet('North Main Street')).toBe(normStreet('N MAIN ST'))
    expect(normStreet('Willow Way')).toBe(normStreet('WILLOW WY'))
    expect(normStreet('Oak Crossing')).toBe(normStreet('OAK XING'))
    expect(normStreet('Jones Street')).not.toBe(normStreet('Jones Court'))
  })
})

describe('private ways', () => {
  it('driveways and parking aisles are not streets', () => {
    expect(isPrivateWay({ highway: 'service', service: 'driveway' })).toBe(true)
    expect(isPrivateWay({ highway: 'service', service: 'parking_aisle' })).toBe(true)
    expect(isPrivateWay({ highway: 'service', service: 'alley' })).toBe(false)
    expect(isPrivateWay({ highway: 'residential' })).toBe(false)
  })
})

describe('same building in two sources', () => {
  const U = [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 10 }, { x: 8, y: 10 }, { x: 8, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 10 }, { x: 0, y: 10 }]
  it('a U-shaped house is still recognised when its centre is outside it', () => {
    const shifted = U.map(p => ({ x: p.x + 0.7, y: p.y - 0.5 }))
    expect(sameBuilding(U, shifted)).toBe(true)
  })
  it('neighbours and sheds are not the same building', () => {
    expect(sameBuilding(rect(0, 0, 10, 10), rect(11, 0, 21, 10))).toBe(false)
    expect(sameBuilding(rect(0, 0, 10, 10), rect(9, 9, 13, 13))).toBe(false)
    expect(shareInside(rect(1, 1, 3, 3), rect(0, 0, 10, 10))).toBeCloseTo(1, 1)
  })
})

describe('road fit decisions', () => {
  it('weighted median', () => { expect(weightedMedian([{ x: 1, n: 1 }, { x: 5, n: 10 }, { x: 9, n: 1 }])).toBe(5) })
  it('steady votes move the street, by the median', () => {
    const d = decide([{ c: 1.2, w: 10, n: 20 }, { c: 1.0, w: 10.5, n: 10 }], 10)!
    expect(d.shift).toBeCloseTo(1.2); expect(d.width).toBeGreaterThan(9)
  })
  it('pieces that disagree, or a shift at the limit, leave the street where it was mapped', () => {
    expect(decide([{ c: 2, w: 10, n: 10 }, { c: -2, w: 10, n: 10 }], 10)!.shift).toBe(0)
    expect(decide([{ c: 4.5, w: 10, n: 10 }], 10)!.shift).toBe(0) // pinned at the edge of the search: it never found the pavement
    expect(decide([{ c: 2.5, w: 10, n: 10, spread: 3 }], 10)!.shift).toBe(0) // its own samples scatter
    expect(decide([{ c: 2.5, w: 10, n: 10, spread: 0.5 }], 10)!.shift).toBe(2.5) // a steady 2.5 m offset is real and is followed
  })
  it('an untrusted fit changes neither the line nor the width', () => {
    const d = decide([{ c: 0.2, w: 7, n: 30, spread: 7.6 }], 10)!
    expect(d.shift).toBe(0); expect(d.width).toBe(10); expect(d.trusted).toBe(false)
    expect(decide([{ c: 0.2, w: 8, n: 2 }], 10)!.width).toBe(10) // too few samples
  })
  it('streets are measured both ways within 7 to 13 m; arterials only narrower', () => {
    expect(decide([{ c: 0, w: 12.4, n: 9 }], 10)!.width).toBeCloseTo(12.4)
    expect(decide([{ c: 0, w: 14, n: 9 }], 10)!.width).toBe(13)
    expect(decide([{ c: 0, w: 22, n: 9 }], 17)!.width).toBe(17)
  })
})
