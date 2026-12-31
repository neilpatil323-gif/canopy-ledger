import { describe, expect, it } from 'vitest'
import { DEFAULT_ASSUMPTIONS as A } from './assumptions'
import { DEMO_BUILDING, DEMO_LOT, DEMO_NEIGHBORS, DEMO_ORIGIN, DEMO_ROADS, DEMO_TREES } from './demo'
import { buildFinance } from './finance'
import { simulate } from './simulate'
import { blockedAt, insideHouse, treeAt, treesOutside } from './spots'

const house = { origin: DEMO_ORIGIN, building: DEMO_BUILDING }

describe('planted trees', () => {
  it('finds the tree already standing at a point', () => {
    const [a, b] = DEMO_TREES
    expect(treeAt(DEMO_TREES, a)).toBe(0)
    expect(treeAt(DEMO_TREES, { x: b.x + 0.7, y: b.y - 0.6 })).toBe(1)
    expect(treeAt(DEMO_TREES, { x: a.x + 1.1, y: a.y })).toBe(-1)
    expect(treeAt(DEMO_TREES, a, a.id)).toBe(-1) // a tree is not in its own way
  })

  it('leaves a normal plan alone: the very same list, so the very same figures', () => {
    expect(treesOutside(DEMO_BUILDING, DEMO_TREES)).toBe(DEMO_TREES)
    expect(treesOutside([], DEMO_TREES)).toBe(DEMO_TREES)
  })

  it('leaves out a tree that the outline was moved over, savings and cost', () => {
    const building = DEMO_BUILDING.map(p => (p.x === -8 ? { ...p, x: -14 } : p)), moved = { ...house, building }
    expect(DEMO_TREES.map(t => insideHouse(building, t))).toEqual([true, false])
    const counted = treesOutside(building, DEMO_TREES)
    expect(counted).toEqual([DEMO_TREES[1]])
    const f = buildFinance(simulate(moved, counted, A), A), both = buildFinance(simulate(moved, DEMO_TREES, A), A)
    expect(f.initialInvestment).toBeLessThan(both.initialInvestment)
    expect(f.totalBenefits).toBeLessThan(both.totalBenefits)
  })
})

it('names the lot line', () => {
  const ground = { property: house, lot: DEMO_LOT, neighbors: DEMO_NEIGHBORS, roads: DEMO_ROADS, areas: [], yards: [] }
  expect(blockedAt(ground, { x: 22, y: 0 })).toBe('That is outside your lot line.')
  expect(blockedAt(ground, DEMO_TREES[0])).toBeNull()
})
