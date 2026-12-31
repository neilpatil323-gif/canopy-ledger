import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { groundRing } from './models3d'
import { dusk, Pieces, Planted } from './scene3d'

// a stand-in tree: the real one draws its leaf texture on a canvas, which this test environment does not have
const built = vi.hoisted(() => [] as { heightM: number; canopyM: number; leaf: string }[])
vi.mock('./models3d', async old => ({
  ...(await old<typeof import('./models3d')>()),
  buildTree: (o: { heightM: number; canopyM: number; leaf: string }) => {
    built.push(o)
    const g = new THREE.Group(), leaves = new THREE.MeshBasicMaterial({ color: o.leaf })
    leaves.userData.shared = true
    g.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()), new THREE.Mesh(new THREE.BoxGeometry(), leaves))
    return g
  },
  contactAO: () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()),
}))

const run = <T>(it: Generator<void, T>) => { for (;;) { const r = it.next(); if (r.done) return r.value } }
const box = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
const watch = (m: THREE.Mesh) => { const f = vi.fn(); m.geometry.addEventListener('dispose', f); return f }

describe('scene pieces', () => {
  it('builds a piece once for the same things, and frees the old one when they change', () => {
    const p = new Pieces(), home = new THREE.Group(), a = {}, m = box(), freed = watch(m), build = vi.fn((out: THREE.Object3D[]) => { out.push(m) })
    run(p.make('x', home, [a, 1], build)); run(p.make('x', home, [a, 1], build))
    expect(build).toHaveBeenCalledTimes(1)
    p.show(['x'])
    run(p.make('x', home, [a, 2], out => { out.push(box()) }))
    expect(freed).toHaveBeenCalled()
    expect(home.children.length).toBe(0) // the new one is put in by show()
    p.show(['x'])
    expect(home.children.length).toBe(1)
  })

  it('keeps what is not shown, and frees everything on clear', () => {
    const p = new Pieces(), home = new THREE.Group(), map = box(), sat = box(), freed = watch(map)
    run(p.make('map', home, [], out => { out.push(map) })); run(p.make('sat', home, [], out => { out.push(sat) }))
    p.show(['map']); expect(home.children).toEqual([map])
    p.show(['sat']); expect(home.children).toEqual([sat])
    p.show(['map']); expect(home.children).toEqual([map])
    expect(freed).not.toHaveBeenCalled()
    p.show(['sat']); p.clear()
    expect(freed).toHaveBeenCalled(); expect(home.children.length).toBe(0)
  })

  it('leaves nothing behind when it is stopped halfway', () => {
    const p = new Pieces(), m = box(), freed = watch(m)
    const it = p.make('x', new THREE.Group(), [], function* (out) { out.push(m); yield; out.push(box()) })
    it.next(); it.return(undefined as never)
    expect(freed).toHaveBeenCalled(); expect(p.get('x')).toBeUndefined()
  })
})

describe('satellite look after sunset', () => {
  it('leaves the day alone and only gets darker as the sun goes down', () => {
    for (const el of [16, 34, 80]) { const d = dusk(el); expect([d.photo.getHexString(), d.sky.getHexString(), d.skyPower, d.sun]).toEqual(['ffffff', 'ffffff', 2.7, 1]) }
    const light = (el: number) => { const { photo: c, skyPower, sun } = dusk(el); return (c.r + c.g + c.b) * 10 + skyPower + sun }
    for (let el = 20; el > -20; el--) { expect(light(el - 1)).toBeLessThanOrEqual(light(el)); expect(light(el) - light(el - 1)).toBeLessThan(4) }
    expect(dusk(4.9).sun).toBe(0)
    expect(dusk(-30).photo.g).toBeGreaterThan(0.1) // still readable
  })
})

describe('rings on the ground', () => {
  it('follow a slope all the way round', () => {
    const ring = groundRing(10, 20, 3, 3.2, x => x * 0.2, 0.1, 24, new THREE.MeshBasicMaterial()), pos = ring.geometry.getAttribute('position')
    for (let i = 0; i < pos.count; i++) expect(ring.position.y + pos.getY(i)).toBeCloseTo((ring.position.x + pos.getX(i)) * 0.2 + 0.1)
  })
})

describe('planted trees', () => {
  const tree = { id: 'a', speciesId: 'live-oak', x: 3, y: 4 }, size = (h: number, c: number) => new Map([['a', { heightM: h, canopyM: c, opacity: 1 }]]), flat = () => 0

  it('stretches a growing tree, then builds it at its true size', () => {
    const p = new Planted()
    p.update([tree], size(4, 2), 0, false, flat)
    expect(p.refine()).toBe(false)
    built.length = 0
    p.update([tree], size(8, 3), 0, false, flat)
    const g = p.group.children[0]
    expect(built.length).toBe(0)
    expect(g.scale.toArray()).toEqual([1.5, 2, 1.5])
    expect(g.children[2].position.y * g.scale.y).toBeCloseTo(0.12)
    expect(p.refine()).toBe(true); expect(p.refine()).toBe(false)
    expect(built.map(b => [b.heightM, b.canopyM])).toEqual([[8, 3]])
    expect(p.group.children[0]).toBe(g); expect(g.scale.toArray()).toEqual([1, 1, 1])
  })

  it('moves and recolours without building, and removes', () => {
    const p = new Planted()
    p.update([tree], size(4, 2), 0, false, flat)
    const g = p.group.children[0], leaves = g.children[1] as THREE.Mesh, before = leaves.material
    p.update([{ ...tree, x: 9 }], size(4, 2), 0, true, () => 2)
    expect(g.children[1]).toBe(leaves); expect(leaves.material).not.toBe(before)
    expect(g.position.toArray()).toEqual([9, 2, -4])
    p.update([], size(4, 2), 0, true, flat)
    expect(p.group.children.length).toBe(0)
  })
})
