import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { disposeObject, houseDims } from './base3d'
import { besidePorch, buildHouse, houseMaterials, roofTopAt } from './house3d'

describe('roof height under a chimney', () => {
  // one slope rising from 3 m at y = 0 to 5 m at y = 4, over x 0..10, and a lower flat roof across its middle
  const tri = (...p: number[][]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p.flatMap(([x, y, z]) => [x, z, -y]), 3)); return g }
  const slope = tri([0, 0, 3], [10, 0, 3], [10, 4, 5], [0, 0, 3], [10, 4, 5], [0, 4, 5]), flat = tri([4, 0, 3.5], [6, 0, 3.5], [6, 4, 3.5])

  it('takes the highest roof at that spot, and says when there is none', () => {
    expect(roofTopAt([slope], { x: 2, y: 2 })).toBeCloseTo(4)
    expect(roofTopAt([slope, flat], { x: 5.8, y: 0.2 })).toBeCloseTo(3.5)
    expect(roofTopAt([slope, flat], { x: 5.8, y: 3 })).toBeCloseTo(4.5)
    expect(roofTopAt([slope], { x: 11, y: 2 })).toBe(-Infinity)
  })
})

describe('narrow windows beside the porch', () => {
  it('stands in the middle of the free wall, 0.3 m or more from the post and the corner', () => {
    const [q, ...more] = besidePorch(10, 13, { t: 3, w: 4.6 }, [7]) // a full window stands on the other side
    expect(more).toEqual([])
    expect(q.w).toBe(1)
    expect(q.t - q.w / 2 - 11.27).toBeGreaterThanOrEqual(0.3)
    expect(12.92 - q.t - q.w / 2).toBeCloseTo(q.t - q.w / 2 - 11.27)
    expect(besidePorch(10, 12.76, { t: 3, w: 4.6 }, [7])[0].w).toBeCloseTo(0.81)
  })
  it('leaves the wall bare when there is no room, or a full window already', () => {
    expect(besidePorch(10, 12.6, { t: 3, w: 4.6 }, [7])).toEqual([])
    expect(besidePorch(5, 10, undefined, [1.5, 8.5])).toEqual([])
  })
  it('keeps clear of the garage door', () => {
    const [q] = besidePorch(8.2, 9.6, { t: 3, w: 4.6 }, [])
    expect(q.t - q.w / 2).toBeGreaterThanOrEqual(5.44 + 0.3 - 1e-9)
    expect(q.t + q.w / 2).toBeLessThanOrEqual(6.93 - 0.3 + 1e-9)
  })
})

describe('a house is a few meshes', () => {
  const ctx = new Proxy({}, { get: () => () => ({ addColorStop() {}, data: [] }), set: () => true })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }), createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }) })
  const poly = [{ x: 0, y: 0 }, { x: 16, y: 0 }, { x: 16, y: 10 }, { x: 0, y: 10 }]
  const build = (simple: boolean, seed = 'a') => buildHouse(poly, houseDims(poly, {}, seed), { detail: false, seed, simple })
  const meshes = (g: THREE.Object3D) => g.children.filter(o => (o as THREE.Mesh).isMesh) as THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]

  it('one for a distant house, and a second for what casts shadows on a near one', () => {
    expect(meshes(build(true)).map(m => m.castShadow)).toEqual([false])
    expect(meshes(build(false)).map(m => m.castShadow)).toEqual([true, false])
  })
  it('keeps its own colours but shares its materials, which outlive it', () => {
    const [a, b] = [build(false, 'a'), build(false, 'q')], freed = vi.fn(), geo = vi.fn()
    expect(meshes(a).map(m => m.material)).toEqual(meshes(b).map(m => m.material))
    for (const m of meshes(a)) { m.material.addEventListener('dispose', freed); m.geometry.addEventListener('dispose', geo) }
    disposeObject(a)
    expect(freed).not.toHaveBeenCalled()
    expect(geo).toHaveBeenCalledTimes(2)
    expect(meshes(b)[0].geometry.getAttribute('position').count).toBeGreaterThan(50) // not written over by a later house
  })
  it('has whole triangles that face the way their normals say', () => {
    const porch = buildHouse(poly, houseDims(poly, {}, 'a'), { detail: true, seed: 'a', main: true })
    for (const { geometry: g } of meshes(porch).filter(m => !(m as unknown as THREE.InstancedMesh).isInstancedMesh)) {
      const p = g.getAttribute('position'), n = g.getAttribute('normal'), ix = g.index!, v = [0, 1, 2].map(() => new THREE.Vector3()), nor = new THREE.Vector3()
      let wrong = 0
      for (let i = 0; i < ix.count; i += 3) {
        v.forEach((q, k) => q.fromBufferAttribute(p, ix.getX(i + k)))
        const face = v[1].sub(v[0]).cross(v[2].sub(v[0]))
        if (!(face.dot(nor.fromBufferAttribute(n, ix.getX(i))) > 0.9 * face.length())) wrong++
      }
      expect(wrong).toBe(0)
    }
  })
  it('finds every line of shader text it replaces', () => {
    const { shell, trim } = houseMaterials()
    const lib = () => ({ uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader })
    const s = lib(), t = lib()
    shell.onBeforeCompile(s as never, null as never); trim.onBeforeCompile(t as never, null as never)
    for (const x of [s, t]) { expect(x.fragmentShader).toContain('#define receiveShadow shaded'); expect(x.vertexShader).toContain('vPart = mod') }
    expect(s.fragmentShader).toContain('rfAmt = step(1.5, vPart) * scanReady'); expect(s.fragmentShader).toContain('fract(sfPos.y / 0.2)')
    expect(t.vertexShader).toContain('vec4 wo = vec4(color, 1.0);')
    expect(t.fragmentShader).toContain('glass *= onGlass;'); expect(t.fragmentShader).toContain('if (onGlass < 0.5)'); expect(t.fragmentShader).toContain('texture2D(garageMap')
  })
})
