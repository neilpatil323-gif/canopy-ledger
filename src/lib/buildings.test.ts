import { describe, expect, it } from 'vitest'
import { addressMatches, parseStreetAddress, pickHouse, registrationShift, type Building } from './api'
import type { XY } from './geo'
import { detectTrees, estimateHeightM, type Raster } from './trees'

const rect = (x0: number, y0: number, x1: number, y1: number): XY[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const house = (id: number, poly: XY[], extra: Partial<Building> = {}): Building => ({ id, polygon: poly, source: 'ornl', ...extra })

describe('street address parsing and matching', () => {
  it('parses the forms the geocoders return', () => {
    expect(parseStreetAddress('4648, Jones Street, The Estates of Willow Crest, Plano')).toEqual({ number: '4648', street: 'JONES ST' })
    expect(parseStreetAddress('4648 Jones St, Plano, TX')).toEqual({ number: '4648', street: 'JONES ST' })
    expect(parseStreetAddress('Plano Texas')).toBeNull()
  })
  it('matches abbreviations and case: "4648 Jones St" == "4648 JONES STREET"', () => {
    const want = parseStreetAddress('4648 Jones St, Plano, TX')!
    expect(addressMatches('4648 JONES STREET', want)).toBe(true)
    expect(addressMatches('4647 JONES STREET', want)).toBe(false)
    expect(addressMatches('4648 PEABODY PLACE', want)).toBe(false)
    expect(addressMatches(undefined, want)).toBe(false)
  })
  it('normalises directionals and suffixes', () => {
    expect(addressMatches('100 NORTH MAIN AVENUE', parseStreetAddress('100 N Main Ave')!)).toBe(true)
  })
})

describe('pickHouse', () => {
  const a = house(1, rect(-30, -10, -18, 2), { address: '4647 JONES STREET' })
  const b = house(2, rect(10, 6, 22, 18), { address: '4648 JONES STREET' }) // far from the point, but it IS the address
  const shed = house(3, rect(-1, -1, 1, 1), { outbuilding: true })
  it('prefers the exact address match over the building nearest the point', () => {
    expect(pickHouse([a, b, shed], parseStreetAddress('4648 Jones St'))).toBe(b)
  })
  it('falls back to the containing / nearest house, never a shed', () => {
    expect(pickHouse([a, b, shed])).toBe(b) // b is nearer to the point (20 m) than a (24 m)
    const under = house(4, rect(-8, -8, 8, 8)) // contains the searched point: wins over a nearer-centroid neighbour
    expect(pickHouse([a, b, under])).toBe(under)
    expect(pickHouse([shed])).toBeNull()
  })
})

describe('registrationShift (align national footprints to the aerial photo)', () => {
  const osm = [house(10, rect(0, 0, 12, 10), { source: 'osm' }), house(11, rect(20, 0, 32, 10), { source: 'osm' }), house(12, rect(40, 0, 52, 10), { source: 'osm' }), house(13, rect(60, 0, 72, 10), { source: 'osm' })]
  const shift = (dx: number, dy: number) => osm.map((o, i) => house(i + 1, o.polygon.map(p => ({ x: p.x - dx, y: p.y - dy }))))
  it('recovers a consistent offset', () => {
    const r = registrationShift(shift(3.5, -2), osm)!
    expect(r.x).toBeCloseTo(3.5, 6)
    expect(r.y).toBeCloseTo(-2, 6)
    expect(r.n).toBe(4)
  })
  it('does nothing when already aligned, or with too few matches', () => {
    expect(registrationShift(shift(0.1, 0), osm)).toBeNull()
    expect(registrationShift(shift(3, 0).slice(0, 2), osm)).toBeNull()
  })
  it('refuses an inconsistent offset', () => {
    const mixed = [house(1, rect(-3, 0, 9, 10)), house(2, rect(26, 4, 38, 14)), house(3, rect(35, -3, 47, 7)), house(4, rect(67, 5, 79, 15))]
    expect(registrationShift(mixed, osm)).toBeNull()
  })
})

describe('detectTrees on a synthetic aerial image', () => {
  const W = 160, H = 160, MPP = 0.5
  // light "lawn" background with two dark-green round crowns (radius 5 m and 3 m) and a smooth dark "shadow" strip
  const img: Raster = { data: new Uint8ClampedArray(W * H * 4), width: W, height: H }
  const crowns = [{ x: 40, y: 50, r: 10 }, { x: 110, y: 100, r: 6 }]
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      let c = [150, 165, 110]
      if (crowns.some(k => Math.hypot(x - k.x, y - k.y) <= k.r)) { const n = ((x * 7 + y * 13) % 5) * 3; c = [30 + n, 70 + n, 35 + n] } // leafy: green and textured
      if (y > 140) c = [40, 42, 48] // flat dark shadow strip: smooth and neutral, must NOT count
      img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255
    }
  }
  const found = detectTrees(img, { mpp: MPP, toXY: (px, py) => ({ x: px * MPP, y: -py * MPP }), toPx: p => ({ x: p.x / MPP, y: -p.y / MPP }) })
  it('finds each crown once, with about the right size, and ignores the shadow strip', () => {
    expect(found).toHaveLength(2)
    const big = found.find(t => t.crownM > 7)!, small = found.find(t => t.crownM <= 7)!
    expect(big.crownM).toBeGreaterThan(8)
    expect(big.crownM).toBeLessThan(12)
    expect(small.crownM).toBeGreaterThan(5)
    expect(small.crownM).toBeLessThan(8)
    expect(big.x).toBeCloseTo(40 * MPP, 0)
  })
  it('estimates height from crown width within sane bounds', () => {
    expect(estimateHeightM(1)).toBe(3)
    expect(estimateHeightM(10)).toBeCloseTo(10.5, 5)
    expect(estimateHeightM(60)).toBe(22)
  })
})
