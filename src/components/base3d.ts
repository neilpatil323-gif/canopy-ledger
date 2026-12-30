import * as THREE from 'three'

// Local frame (x east, y north, z up) -> three.js (x east, y up, z south).
export const v3 = (x: number, y: number, z = 0) => new THREE.Vector3(x, z, -y)

export { hash, houseDims, rng, STOREY_M, type HouseDims, type HouseSpec } from '../lib/houseDims'
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function disposeObject(o: THREE.Object3D) {
  o.traverse(c => {
    if ((c as THREE.InstancedMesh).isInstancedMesh) (c as THREE.InstancedMesh).dispose() // frees its per-instance buffers (geometry/material may be shared)
    const m = c as THREE.Mesh
    if (m.geometry && !m.geometry.userData.shared) m.geometry.dispose()
    const mat = m.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(mat)) mat.forEach(x => { if (!x.userData.shared) x.dispose() })
    else if (mat && !mat.userData.shared) mat.dispose()
  })
}
