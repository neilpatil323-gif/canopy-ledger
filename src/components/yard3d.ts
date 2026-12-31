import * as THREE from 'three'
import { pointInPolygon, type XY } from '../lib/geo'
import { v3 } from './models3d'

/*
 * Driveways and front paths for the map look. The map data has neither, so they are drawn from the modelled garage and front
 * door straight to the street, and only where nothing stands in the way. They are for looks: nothing is calculated from them.
 */

/** Where a garage or front door meets the ground: middle of the opening, the way it faces, and its width. */
export type Opening = { x: number; y: number; nx: number; ny: number; w: number }
export type Yard = { garage?: Opening; door?: Opening }
/** A driveway crossing the curb. */
type Crossing = { o: Opening; half: number; len: number }

const LAWN_Y = 0.07, REACH = 28

let concreteTex: THREE.CanvasTexture | null = null
/** 3 m of poured concrete: faint speckle, with a joint along two sides so slabs show when it repeats. */
function concrete(): THREE.CanvasTexture {
  if (concreteTex) return concreteTex
  const S = 256, cv = document.createElement('canvas')
  cv.width = cv.height = S
  const g = cv.getContext('2d')!, img = g.createImageData(S, S)
  let seed = 9
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647
    const v = 238 + (seed / 2147483647 - 0.5) * 20
    img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v - 2; img.data[i + 3] = 255
  }
  g.putImageData(img, 0, 0)
  g.fillStyle = 'rgba(118,120,118,0.55)'
  g.fillRect(0, 0, S, 3); g.fillRect(0, 0, 3, S)
  concreteTex = new THREE.CanvasTexture(cv)
  concreteTex.wrapS = concreteTex.wrapT = THREE.RepeatWrapping
  concreteTex.colorSpace = THREE.SRGBColorSpace
  concreteTex.anisotropy = 8
  return concreteTex
}

/** Walks out from an opening until `stop` holds, or null if something is in the way or the street is too far. */
export function walkOut(o: Opening, side: number, stop: (p: XY) => boolean, blocked: (p: XY) => boolean): number | null {
  const x = o.x - o.ny * side, y = o.y + o.nx * side
  for (let t = 0.6; t <= REACH; t += 0.2) {
    const p = { x: x + o.nx * t, y: y + o.ny * t }
    if (stop(p)) return t
    if (blocked(p)) return null
  }
  return null
}

const slide = (o: Opening, by: number): Opening => ({ ...o, x: o.x - o.ny * by, y: o.y + o.nx * by })

/**
 * Where a tree stands in the way of the full driveway: a narrower one beside it, the widest that fits and as straight in
 * front of the garage as possible. The last, single-car width may reach a little past the door. null when nothing fits.
 */
function narrowDrive(g: Opening, full: number, stop: (p: XY) => boolean, blocked: (p: XY) => boolean): { o: Opening; half: number; ends: number[] } | null {
  for (const half of [2, 1.6, 1.25]) for (let by = 0; by <= full - half + (half < 1.3 ? 1.1 : 0); by += 0.25) for (const s of by ? [by, -by] : [0]) {
    const o = slide(g, s), ends: number[] = []
    for (let k = 0; k <= 6; k++) { const t = walkOut(o, half * (k / 3 - 1), stop, blocked); if (t === null) break; ends.push(t) }
    if (ends.length === 7 && ends[3] > 3) return { o, half, ends }
  }
  return null
}

/**
 * Builds the slabs. `roadAt` is the distance to the road edge (negative on the road), `blocked` says whether a building or
 * tree stands at a point. Returns the mesh and a function telling the curb how far to dip (0 to 1) at a point.
 */
export function buildYards(yards: Yard[], roadAt: (p: XY) => number, roadY: number, blocked: (p: XY) => boolean): { mesh: THREE.Mesh | null; dip: (p: XY) => number; /** outlines of every drive and front path, for keeping trees off them */ areas: XY[][] } {
  const pos: number[] = [], uv: number[] = [], crossings: Crossing[] = [], areas: XY[][] = []
  /** height of a slab at a point: level with the lawn, easing down over the curb line and onto the road */
  const lift = (p: XY) => {
    const d = roadAt(p)
    if (d > 0.45) return THREE.MathUtils.lerp(-0.01, LAWN_Y, THREE.MathUtils.smoothstep(d, 0.45, 2))
    return THREE.MathUtils.lerp(roadY + 0.025, -0.01, THREE.MathUtils.smoothstep(d, -0.5, 0.45))
  }
  const strip = (o: Opening, half: number, from: number, left: number, right: number) => {
    const rows = Math.max(2, Math.ceil((Math.max(left, right) - from) / 0.35))
    const at = (k: number, side: 1 | -1) => {
      const t = from + (((side < 0 ? left : right) - from) * k) / rows, p = { x: o.x + o.nx * t - o.ny * half * side, y: o.y + o.ny * t + o.nx * half * side }
      return { q: v3(p.x, p.y, lift(p)), u: (half * side) / 3 + 0.5, v: t / 3, p }
    }
    const edgeL: XY[] = [], edgeR: XY[] = []
    for (let k = 0; k <= rows; k++) { edgeL.push(at(k, -1).p); edgeR.push(at(k, 1).p) }
    areas.push([...edgeL, ...edgeR.reverse()])
    for (let k = 0; k < rows; k++) {
      const a = at(k, -1), b = at(k, 1), c = at(k + 1, 1), d = at(k + 1, -1)
      for (const e of [a, b, c, a, c, d]) { pos.push(e.q.x, e.q.y, e.q.z); uv.push(e.u, e.v) }
    }
  }
  const turn = 1.9, step = 0.55 // the front path: where it turns toward the driveway, and half its width
  // every driveway first, so a front path that meets one ends there
  const drives = yards.map(y => {
    let drive: { o: Opening; half: number } | null = null
    if (y.garage) {
      const half = y.garage.w / 2 + 0.15, stop = (p: XY) => roadAt(p) <= -0.5
      const [l, m, r] = [-half, 0, half].map(s => walkOut(y.garage!, s, stop, blocked))
      if (l && m && r && m > 3) { strip(y.garage, half, 0, l, r); drive = { o: y.garage, half }; crossings.push({ o: y.garage, half, len: m }) }
      else if (!(l && m && r)) {
        const n = narrowDrive(y.garage, half, stop, blocked)
        if (n) {
          // the full width in front of the door where that is clear, deep enough for the front path to join it
          const g = y.garage, apron = Math.max(2.6, y.door ? turn + step + 0.1 - (g.x - y.door.x) * y.door.nx - (g.y - y.door.y) * y.door.ny : 0)
          const clear = apron < 4.5 && apron < Math.min(...n.ends) - 1 && [...Array(11).keys()].every(k => (walkOut(g, half * (k / 5 - 1), p => (p.x - g.x) * g.nx + (p.y - g.y) * g.ny >= apron, blocked) ?? 0) > 0)
          if (clear) strip(g, half, 0, apron, apron)
          strip(n.o, n.half, clear ? apron : 0, n.ends[0], n.ends[6])
          drive = clear ? { o: g, half } : n; crossings.push({ o: n.o, half: n.half, len: n.ends[3] })
        }
      }
    }
    return drive
  }), paved = [...areas], onDrive = (p: XY) => paved.some(a => pointInPolygon(p, a))
  yards.forEach((y, i) => {
    const drive = drives[i]
    if (y.door) {
      const o = y.door, half = step
      const across = drive ? (drive.o.x - o.x) * -o.ny + (drive.o.y - o.y) * o.nx : 0
      if (drive && drive.o.nx * o.nx + drive.o.ny * o.ny > 0.95 && Math.abs(across) > drive.half) { // out from the step, then along the wall to the driveway
        const s = Math.sign(across), ahead = (drive.o.x - o.x) * o.nx + (drive.o.y - o.y) * o.ny
        if (turn - half > ahead) {
          strip(o, half, 0.9, turn + half, turn + half)
          strip({ x: o.x + o.nx * turn, y: o.y + o.ny * turn, nx: -o.ny * s, ny: o.nx * s, w: 1 }, half, half, Math.abs(across) - drive.half, Math.abs(across) - drive.half)
        }
      } else {
        const ends = [-half, half].map(s => walkOut(o, s, p => roadAt(p) <= 0.4 || onDrive(p), blocked))
        if (ends[0] && ends[1] && Math.min(ends[0], ends[1]) > 0.9) strip(o, half, 0.9, ends[0], ends[1])
      }
    }
  })
  const dip = (p: XY) => {
    let v = 0
    for (const { o, half, len } of crossings) {
      const t = (p.x - o.x) * o.nx + (p.y - o.y) * o.ny
      if (Math.abs(t - len) > 4) continue
      v = Math.max(v, 1 - THREE.MathUtils.smoothstep(Math.abs((p.x - o.x) * -o.ny + (p.y - o.y) * o.nx), half, half + 0.8))
    }
    return v
  }
  if (!pos.length) return { mesh: null, dip, areas }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#dfe0dc', map: typeof document === 'undefined' ? null : concrete(), side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 }))
  mesh.renderOrder = 2
  return { mesh, dip, areas }
}
