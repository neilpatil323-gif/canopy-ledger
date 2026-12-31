import { describe, expect, it } from 'vitest'
import { DEMO_BUILDING } from './demo'
import { outlineOf, ownOutline, stepBefore, treeSteps, type Edit } from './edits'
import { cm, outlineProblem, readLink, writeLink } from './link'
import type { PropertyState } from './loadProperty'

let n = 0
const id = () => `n${n++}`
const house: PropertyState = {
  origin: { lat: 33.0712345, lng: -96.7654321 }, building: DEMO_BUILDING, source: 'ornl', label: '10 Oak St, Plano, TX',
  houseSpec: {}, neighbors: [], roads: [], areas: [], match: 'address', sources: [],
}
const moved: PropertyState = { ...house, ...ownOutline(house, DEMO_BUILDING.map((p, i) => (i ? p : { x: -9.12345, y: -4.5678 }))) }

describe('link', () => {
  it('brings back the point, trees, outline and assumptions exactly', () => {
    const trees = [{ id: 'a', speciesId: 'live-oak', ...cm({ x: -12.3456, y: 0.001 }), size: undefined }, { id: 'b', speciesId: 'cedar-elm', x: 3, y: 9.5, size: 'large' as const }]
    const q = writeLink('?view=2d', moved, trees, { electricityPrice: 0.2 }, false), l = readLink('?' + q, id)
    expect(l.addr).toBe(house.label)
    expect(l.point).toEqual(house.origin)
    expect(l.outline).toEqual(moved.building)
    expect(l.trees!.map(t => ({ ...t, id: '' }))).toEqual(trees.map(t => ({ ...t, id: '' })))
    expect(l.mine).toEqual({ electricityPrice: 0.2 })
    expect(l.draft).toBe(false)
    expect(q).toContain('view=2d')
  })
  it('carries an outline only while it is the user’s own, and says when it is unfinished', () => {
    expect(writeLink('?o=1_2', house, null, {}, false)).not.toContain('o=')
    expect(readLink('?' + writeLink('', moved, null, {}, true), id)).toMatchObject({ draft: true, outline: moved.building })
  })
  it('reads old links', () => {
    expect(readLink('?addr=4648+Jones+St&t=live-oak,-12,3', id)).toMatchObject({ addr: '4648 Jones St', point: null, outline: null, trees: [{ x: -12, y: 3 }] })
    expect(readLink('?at=33.1,-96.7', id).addr).toBeNull()
  })
  it('refuses outlines that make no sense', () => {
    for (const o of ['', '1_2', '0_0_9_0_9', '0_0_9_0_9_NaN', '0_0_9_0_9_1e400', '0_0_9_0_9_', '0_0_9_0_9_151', '0_0_9_9_9_0_0_9', '0_0_1_0_1_1', Array(61).fill('1_2').join('_'), '1'.repeat(5000)])
      expect(readLink('?o=' + o, id).outline, o.slice(0, 40)).toBeNull()
    expect(readLink('?o=0_0_9_0_9_9', id).outline).toHaveLength(3)
  })
  it('knows a crossing from a corner or a shared line', () => {
    expect(outlineProblem(DEMO_BUILDING)).toBeNull()
    expect(outlineProblem([{ x: 0, y: 0 }, { x: 9, y: 9 }, { x: 9, y: 0 }, { x: 0, y: 8 }])).toBe('crosses itself')
  })
})

describe('edits', () => {
  const now = { trees: [{ id: 'a', speciesId: 'live-oak', x: 1, y: 2 }], outline: outlineOf(house), dismissed: new Set(['x']) }
  it('a step holds only what the action changed', () => {
    expect(stepBefore({ trees: [] }, now)).toEqual({ trees: now.trees })
    expect(stepBefore({ dismissed: new Set() }, now)).toEqual({ dismissed: now.dismissed })
    const back = stepBefore({ outline: outlineOf(moved) }, now)
    expect(back).toEqual({ outline: now.outline })
    expect({ ...moved, ...back.outline }).toEqual({ ...house, original: undefined })
  })
  it('keeps the outline as found through more changes', () => {
    const twice = ownOutline(moved, moved.building)
    expect(twice.original).toEqual({ building: DEMO_BUILDING, source: 'ornl' })
    expect(twice.source).toBe('placeholder')
  })
  it('only tree steps survive loading the address again', () => {
    const steps: Edit[] = [{ trees: [] }, { outline: outlineOf(house) }, { dismissed: new Set() }]
    expect(treeSteps(steps)).toEqual([steps[0]])
    expect(treeSteps(steps)[0]).toBe(steps[0])
  })
})
