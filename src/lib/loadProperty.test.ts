import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Building, Surroundings } from './api'

const mock = vi.hoisted(() => ({ surroundings: vi.fn(), refine: vi.fn(), mosaic: vi.fn() }))
vi.mock('./api', async orig => ({ ...(await orig<typeof import('./api')>()), fetchSurroundings: mock.surroundings }))
vi.mock('./refine', () => ({ refineBuildings: mock.refine }))
vi.mock('./imagery', () => ({ loadMosaic: mock.mosaic }))
import { carryTrees, isStandIn, loadProperty, shortAddress } from './loadProperty'

const point = { lat: 33.05, lng: -96.7 }, g = { label: '10 Oak St, Plano, TX', point }
const box = (x: number, address?: string): Building => ({ id: x, source: 'ornl', address, polygon: [{ x, y: -6 }, { x: x + 14, y: -6 }, { x: x + 14, y: 6 }, { x, y: 6 }] })
const answer = (over: Partial<Surroundings> = {}): Surroundings => ({ buildings: [box(-7, '10 OAK STREET'), box(25, '12 OAK STREET')], roads: [], areas: [], trees: [], sources: ['USA Structures (ORNL/FEMA)'], alignment: 'unchecked', missing: [], ...over })
const texts = (r: { notes: { text: string }[] }) => r.notes.map(n => n.text).join(' ')

beforeEach(() => {
  mock.surroundings.mockResolvedValue(answer())
  mock.refine.mockResolvedValue({ houses: 0, moved: 0, pools: 0, roadsFitted: 0, missing: 0 })
  mock.mosaic.mockResolvedValue({})
})

describe('loadProperty', () => {
  it('finds the house by its address, without messages', async () => {
    const steps: string[] = [], r = await loadProperty(g, s => steps.push(s))
    expect(r.prop).toMatchObject({ source: 'ornl', match: 'address', origin: point })
    expect(r.prop.neighbors).toHaveLength(1)
    expect(r.notes).toEqual([])
    expect(r.photo).toBe('ok')
    expect(isStandIn(r.prop)).toBe(false)
    expect(steps).toHaveLength(2)
  })

  it('asks for the photo before the maps answer, and survives its failure', async () => {
    mock.mosaic.mockRejectedValue(new Error('x'))
    mock.refine.mockRejectedValue(new Error('x'))
    const r = await loadProperty(g, () => {})
    expect(mock.mosaic.mock.invocationCallOrder[0]).toBeLessThan(mock.surroundings.mock.invocationCallOrder[0])
    expect(r.photo).toBe('down')
    expect(r.prop.source).toBe('ornl')
  })

  it('both building sources down: a stand-in outline that can be retried, never a house', async () => {
    mock.surroundings.mockRejectedValue(new Error('All promises were rejected'))
    const r = await loadProperty(g, () => {})
    expect(isStandIn(r.prop)).toBe(true)
    expect(r.notes).toHaveLength(1)
    expect(r.notes[0].retry).toBe(true)
    expect(texts(r)).toContain('busy')
    expect(texts(r)).not.toContain('promises')
    expect(isStandIn({ ...r.prop, original: { building: r.prop.building, source: 'placeholder' } })).toBe(false) // a corner was dragged
  })

  it('names what is missing, once', async () => {
    mock.surroundings.mockResolvedValue(answer({ missing: ['buildings'], buildings: [{ ...box(-7), source: 'osm' }] }))
    const near = await loadProperty(g, () => {})
    expect(near.prop.match).toBe('nearest')
    expect(near.notes).toHaveLength(1)
    expect(near.notes[0]).toMatchObject({ retry: true })
    mock.surroundings.mockResolvedValue(answer({ missing: ['osm'] }))
    expect(texts(await loadProperty(g, () => {}))).toContain('figures may differ')
    mock.surroundings.mockResolvedValue(answer({ buildings: [] }))
    const empty = await loadProperty(g, () => {})
    expect(empty.notes).toHaveLength(1)
    expect(empty.notes[0].retry).toBeUndefined() // the services did answer: asking again would not help
  })

  it('reports a photo with holes', async () => {
    mock.refine.mockResolvedValue({ houses: 0, moved: 0, pools: 0, roadsFitted: 0, missing: 3 })
    const r = await loadProperty(g, () => {})
    expect(r.photo).toBe('gaps')
    expect(texts(r)).toContain('Part of the aerial photo')
  })
})

describe('carryTrees', () => {
  const trees = [{ id: 'a', x: 10, y: 0 }]
  it('keeps the same trees at the same point', () => expect(carryTrees(trees, point, { ...point })).toBe(trees))
  it('keeps them on the same ground when the point moved a little', () => {
    const north = { lat: point.lat + 3 / 110_574, lng: point.lng }
    expect(carryTrees(trees, point, north)![0]).toMatchObject({ id: 'a', x: 10, y: expect.closeTo(-3, 3) })
  })
  it('does not carry them to another house', () => expect(carryTrees(trees, point, { lat: point.lat + 0.0003, lng: point.lng })).toBeNull())
})

it('shortAddress', () => {
  expect(shortAddress('4648, Jones Street, Plano, Collin County, Texas, 75024, United States')).toBe('4648 Jones Street, Plano')
  expect(shortAddress('4648 Jones St, Plano, TX')).toBe('4648 Jones St, Plano')
  expect(shortAddress('White House, 1600, Pennsylvania Avenue Northwest, Washington, District of Columbia')).toBe('1600 Pennsylvania Avenue Northwest, Washington')
})
