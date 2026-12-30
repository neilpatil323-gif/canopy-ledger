import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { followView, homeSun, pickCascadeByPlace } from './sunlight'

describe('sun shadow cascades', () => {
  it('still finds the shader lines it replaces in this version of three', () => {
    expect(THREE.ShaderChunk.shadowmap_pars_fragment).toContain('mix( wide, sharp, w )')
    expect(pickCascadeByPlace('something else')).toBeNull()
  })

  it('moves the sharp cascade only when the view really changed', () => {
    const sun = homeSun(1024)
    expect(followView(sun, new THREE.Vector3(5, 0, 5), 40)).toBe(true)
    expect(followView(sun, new THREE.Vector3(5.5, 0, 5), 41)).toBe(false)
    expect(followView(sun, new THREE.Vector3(30, 0, 5), 41)).toBe(true)
  })

  it('puts the point you look at in the middle of the sharp map', () => {
    const sun = homeSun(1024), at = new THREE.Vector3(12, 0, -7)
    sun.position.set(100, 80, 40); sun.updateMatrixWorld()
    followView(sun, at, 40)
    sun.shadow.updateMatrices(sun)
    const p = new THREE.Vector4(at.x, at.y, at.z, 1).applyMatrix4(sun.shadow.getMatrix(0))
    expect(p.x).toBeCloseTo(0.25, 3) // the left half of the atlas
    expect(p.y).toBeCloseTo(0.5, 3)
  })
})
