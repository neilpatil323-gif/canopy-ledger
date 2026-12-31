import * as THREE from 'three'
import type { XY } from '../lib/geo'
import { densify, findMedians, MAP_COLORS, v3 } from './models3d'
import { asphaltGlsl, GRASS_GLSL, patch, SCAN_GLSL, scanInputs, TARMAC_GLSL, tarmacInputs } from './surfaces'

/*
 * Map-look streets with real depth: the road surface lies below the lawn and a raised curb runs along every edge.
 *
 * All streets are merged into one signed-distance grid (metres to the nearest road edge, negative on the road). The curb is
 * the grid's zero line, so junctions, bends and planted medians get one continuous curb instead of overlapping ribbons.
 * The same grid, as a texture, cuts the road-shaped opening into the flat ground layers and shades the gutter.
 */

const CELL = 0.8, N = 1001 // grid spacing (m) and nodes per side: covers 400 m each way
const SIZE = N * CELL
const FAR = 6 // distances are only kept up to this far outside a road
const FILLET = 4 // corner radius where two streets meet (m)

/** Heights (m). The step is about 23 cm, a little more than a real 15 cm curb, so it still reads from the default view. */
export const ROAD_Y = -0.18
const CURB_TOP = 0.05, CURB_W = 0.45

export type RoadField = { d: Float32Array; medians: { pts: XY[]; w: number }[]; /** the road edges, once a curb was drawn */ edge?: [XY, XY][] }

const nodeAt = (i: number) => (i - (N - 1) / 2) * CELL
const indexOf = (m: number) => m / CELL + (N - 1) / 2

/** Calls `put(node, distance)` for every grid node within `reach` metres of segment a-b. */
function nearSegment(a: XY, b: XY, reach: number, put: (k: number, dist: number) => void) {
  const i0 = Math.max(0, Math.ceil(indexOf(Math.min(a.x, b.x) - reach))), i1 = Math.min(N - 1, Math.floor(indexOf(Math.max(a.x, b.x) + reach)))
  const j0 = Math.max(0, Math.ceil(indexOf(Math.min(a.y, b.y) - reach))), j1 = Math.min(N - 1, Math.floor(indexOf(Math.max(a.y, b.y) + reach)))
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const px = nodeAt(i) - a.x, py = nodeAt(j) - a.y, t = Math.max(0, Math.min(1, (px * dx + py * dy) / l2))
    const dist = Math.hypot(px - t * dx, py - t * dy)
    if (dist <= reach) put(j * N + i, dist)
  }
}

/** Line segments where the grid crosses `level`, optionally only in cells where `only` is set. */
function contour(d: Float32Array, level: number, only?: Float32Array): [XY, XY][] {
  const out: [XY, XY][] = []
  const tri = [[0, 0, 1, 0, 1, 1], [0, 0, 1, 1, 0, 1]]
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const k = j * N + i
    if (only && !only[k]) continue
    const a = d[k] < level, b = d[k + 1] < level, c = d[k + N] < level, e = d[k + N + 1] < level
    if (a === b && b === c && c === e) continue
    for (const t of tri) {
      const cut: XY[] = []
      for (let s = 0; s < 3; s++) {
        const u = s * 2, v = ((s + 1) % 3) * 2
        const f0 = d[k + t[u + 1] * N + t[u]] - level, f1 = d[k + t[v + 1] * N + t[v]] - level
        if (f0 < 0 === f1 < 0) continue
        const m = f0 / (f0 - f1)
        cut.push({ x: nodeAt(i + t[u] + (t[v] - t[u]) * m), y: nodeAt(j + t[u + 1] + (t[v + 1] - t[u + 1]) * m) })
      }
      if (cut.length === 2 && Math.hypot(cut[0].x - cut[1].x, cut[0].y - cut[1].y) > 1e-4) out.push([cut[0], cut[1]])
    }
  }
  return out
}

/** Places where two streets meet at an angle, with how far the rounded corner reaches from there. */
function junctions(segs: { a: XY; b: XY; w: number }[]): { p: XY; r: number }[] {
  const out: { p: XY; r: number }[] = []
  const foot = (p: XY, s: { a: XY; b: XY }) => {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, t = Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / (dx * dx + dy * dy || 1)))
    return Math.hypot(p.x - s.a.x - t * dx, p.y - s.a.y - t * dy)
  }
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], q = segs[j]
    if (Math.min(s.a.x, s.b.x) > Math.max(q.a.x, q.b.x) + 2 || Math.min(q.a.x, q.b.x) > Math.max(s.a.x, s.b.x) + 2) continue
    if (Math.min(s.a.y, s.b.y) > Math.max(q.a.y, q.b.y) + 2 || Math.min(q.a.y, q.b.y) > Math.max(s.a.y, s.b.y) + 2) continue
    const ux = s.b.x - s.a.x, uy = s.b.y - s.a.y, vx = q.b.x - q.a.x, vy = q.b.y - q.a.y
    const cross = ux * vy - uy * vx, sin = Math.abs(cross) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1)
    if (sin < 0.5) continue // nearly in line: nothing to round
    const t = ((q.a.x - s.a.x) * vy - (q.a.y - s.a.y) * vx) / cross, h = ((q.a.x - s.a.x) * uy - (q.a.y - s.a.y) * ux) / cross
    const p = t >= 0 && t <= 1 && h >= 0 && h <= 1 ? { x: s.a.x + ux * t, y: s.a.y + uy * t } : [s.a, s.b].find(e => foot(e, q) < 2) ?? [q.a, q.b].find(e => foot(e, s) < 2)
    if (p) out.push({ p, r: ((s.w + q.w) / 2 + 2 * FILLET) / sin })
  }
  return out
}

type RoadLine = { points: XY[]; widthM: number; disc?: boolean }
const bare = new WeakMap<RoadLine[], Float32Array>()

export function roadField(roads: RoadLine[], trees: XY[] = []): RoadField {
  let d = bare.get(roads) // the trees arrive after the roads, and only medians depend on them
  if (!d) bare.set(roads, d = bareField(roads))
  // Planted medians are islands of lawn in the road, so they get a curb of their own.
  const medians = findMedians(roads.filter(r => !r.disc).map(r => ({ pts: densify(r.points, 4), w: r.widthM })), trees)
  if (medians.length) d = d.slice()
  for (const m of medians) {
    const island = new Map<number, number>()
    along(m.pts, m.w / 2 + FAR, (k, dist) => { island.set(k, Math.max(island.get(k) ?? -Infinity, m.w / 2 - dist)) })
    for (const [k, v] of island) if (v > d[k]) d[k] = v
  }
  return { d, medians }
}

const along = (pts: XY[], reach: number, put: (k: number, dist: number) => void) => {
  const q = densify(pts, 12) // short pieces keep each one's bounding box small
  for (let i = 0; i + 1 < q.length; i++) nearSegment(q[i], q[i + 1], reach, put)
}

/** The grid without medians. */
function bareField(roads: RoadLine[]): Float32Array {
  const d = new Float32Array(N * N).fill(FAR)
  const segs: { a: XY; b: XY; w: number }[] = []
  for (const r of roads) for (let i = 0; i + 1 < r.points.length; i++) {
    const a = r.points[i], b = r.points[i + 1]
    if (Math.hypot(b.x - a.x, b.y - a.y) > 0.01) segs.push({ a, b, w: r.widthM })
  }
  for (const s of segs) along([s.a, s.b], s.w / 2 + FAR, (k, dist) => { if (dist - s.w / 2 < d[k]) d[k] = dist - s.w / 2 })

  // Round the corners: a point stays lawn only if a circle of the corner radius fits there without touching a road.
  const js = junctions(segs)
  if (js.length) {
    const weight = new Float32Array(N * N), wide = new Float32Array(N * N)
    for (const { p, r } of js) {
      nearSegment(p, p, r + FILLET + 2, k => { wide[k] = 1 })
      nearSegment(p, p, r, (k, dist) => { weight[k] = Math.max(weight[k], Math.min(1, (r - dist) / 3)) })
    }
    const toFree = new Float32Array(N * N).fill(FILLET + 2)
    for (const [a, b] of contour(d, FILLET, wide)) nearSegment(a, b, FILLET + 2, (k, dist) => { if (dist < toFree[k]) toFree[k] = dist })
    for (let k = 0; k < d.length; k++) if (weight[k] && d[k] < FILLET) d[k] += (Math.min(d[k], FILLET - toFree[k]) - d[k]) * weight[k]
  }
  return d
}

/** Metres to the nearest road edge at a point (negative on the road), read from the grid. */
export function fieldAt(f: RoadField, x: number, y: number): number {
  const u = Math.max(0, Math.min(N - 1.001, indexOf(x))), v = Math.max(0, Math.min(N - 1.001, indexOf(y)))
  const i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j, k = j * N + i
  return (f.d[k] * (1 - s) + f.d[k + 1] * s) * (1 - t) + (f.d[k + N] * (1 - s) + f.d[k + N + 1] * s) * t
}

// ---------------------------------------------------------------- shared shader inputs

/** `tex`: the distance grid. `sun`: x and z of the curb's shadow offset (m), and how strong that shadow is. `dir`: toward the sun. */
export type RoadUniforms = { tex: { value: THREE.DataTexture }; sun: { value: THREE.Vector3 }; dir: { value: THREE.Vector3 } }

const gridTexture = (data: Uint16Array<ArrayBuffer>, n: number) => {
  const t = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.HalfFloatType)
  t.magFilter = t.minFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}
const noRoads = () => gridTexture(new Uint16Array([THREE.DataUtils.toHalfFloat(FAR)]), 1)

export const roadUniforms = (): RoadUniforms => ({ tex: { value: noRoads() }, sun: { value: new THREE.Vector3() }, dir: { value: new THREE.Vector3() } })

/** Point the shaders at a new grid, or at "no roads" (satellite look). */
export function setRoadField(u: RoadUniforms, f: RoadField | null) {
  u.tex.value.dispose()
  u.tex.value = f ? gridTexture(Uint16Array.from(f.d, v => THREE.DataUtils.toHalfFloat(v)), N) : noRoads()
}

export function setRoadSun(u: RoadUniforms, dir: THREE.Vector3, up: boolean) {
  const flat = Math.hypot(dir.x, dir.z) || 1, len = up ? Math.min(2.5, ((CURB_TOP - ROAD_Y) * flat) / Math.max(dir.y, 0.02)) : 0
  u.sun.value.set((dir.x / flat) * len, (dir.z / flat) * len, up ? 1 : 0)
  u.dir.value.copy(dir).multiplyScalar(up ? 1 : 0)
}

function withField<M extends THREE.Material>(m: M, u: RoadUniforms, key: string, head: string, body: string, scan?: 'grass' | 'asphalt'): M {
  return patch(m, key, s => {
    s.uniforms.roadTex = u.tex; s.uniforms.roadSun = u.sun; s.uniforms.sunDir = u.dir
    if (scan) scanInputs(s, scan)
    if (scan === 'asphalt') tarmacInputs(s)
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vRoadP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoadP = (modelMatrix * vec4(transformed, 1.0)).xz;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec2 vRoadP; uniform sampler2D roadTex; uniform vec3 roadSun; uniform vec3 sunDir;
float roadD(vec2 p) { return texture2D(roadTex, vec2(p.x, -p.y) / ${SIZE.toFixed(4)} + 0.5).r; }${scan ? SCAN_GLSL : ''}${scan === 'asphalt' ? TARMAC_GLSL : ''}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${head}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${body}`)
  })
}

const HOLE = `if (roadD(vRoadP) < ${(CURB_W / 2).toFixed(2)}) discard;`
/** Opens a road-shaped hole in a flat ground layer. The hole's edge is hidden under the curb. */
export const cutRoads = <M extends THREE.Material>(m: M, u: RoadUniforms): M => withField(m, u, 'cut', HOLE, '')
/** The same for grass, which also gets the scanned lawn. */
export const lawn = <M extends THREE.Material>(m: M, u: RoadUniforms): M => withField(m, u, 'lawn', HOLE, `vec2 gp = vRoadP;\n${GRASS_GLSL}`, 'grass')

// ---------------------------------------------------------------- meshes

/** The sunken road surface (darker towards the gutter, with the curb's own shadow) and the raised curb around it, lowered where `dip` says a driveway crosses. */
export function buildStreets(f: RoadField, u: RoadUniforms, dip: (p: XY) => number = () => 0): THREE.Group {
  const g = new THREE.Group()
  const bed = new THREE.Mesh(new THREE.PlaneGeometry(1800, 1800).rotateX(-Math.PI / 2), withField(
    new THREE.MeshBasicMaterial({ color: MAP_COLORS.road, toneMapped: false }), u,
    'road', 'float rd = roadD(vRoadP); if (rd > 0.3) discard;',
    `vec2 gp = vRoadP;
${asphaltGlsl(ROAD_Y)}
diffuseColor.rgb *= 1.0 - 0.2 * smoothstep(-1.4, 0.0, rd);
float rs = roadD(vRoadP + roadSun.xy), rw = max(fwidth(rs), 0.05);
diffuseColor.rgb *= 1.0 - 0.26 * roadSun.z * smoothstep(-rw, rw, rs);`, 'asphalt'))
  bed.position.y = ROAD_Y
  g.add(bed)

  const pos: number[] = [], nor: number[] = []
  const up = new THREE.Vector3(0, 1, 0)
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, na: THREE.Vector3, nb: THREE.Vector3) => {
    for (const [p, n] of [[a, na], [b, nb], [c, nb], [a, na], [c, nb], [d, na]] as const) { pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z) }
  }
  const h = CELL * 0.6
  const outward = (p: XY): XY => { // away from the road
    const x = fieldAt(f, p.x + h, p.y) - fieldAt(f, p.x - h, p.y), y = fieldAt(f, p.x, p.y + h) - fieldAt(f, p.x, p.y - h), l = Math.hypot(x, y) || 1
    return { x: x / l, y: y / l }
  }
  for (const [p, q] of (f.edge ??= contour(f.d, 0))) {
    const np = outward(p), nq = outward(q)
    const wp = v3(-np.x, -np.y), wq = v3(-nq.x, -nq.y)
    const hp = CURB_TOP - 0.1 * dip(p), hq = CURB_TOP - 0.1 * dip(q)
    const p1 = v3(p.x, p.y, hp), q1 = v3(q.x, q.y, hq)
    const p2 = v3(p.x + np.x * CURB_W, p.y + np.y * CURB_W, hp), q2 = v3(q.x + nq.x * CURB_W, q.y + nq.y * CURB_W, hq)
    quad(v3(p.x, p.y, ROAD_Y), v3(q.x, q.y, ROAD_Y), q1, p1, wp, wq) // face
    quad(p1, q1, q2, p2, up, up) // top
    quad(p2, q2, q2.clone().setY(-0.06), p2.clone().setY(-0.06), wp.clone().negate(), wq.clone().negate()) // back, down to the lawn
  }
  if (pos.length) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    const mat = new THREE.MeshBasicMaterial({ color: MAP_COLORS.curb, side: THREE.DoubleSide, toneMapped: false })
    mat.onBeforeCompile = s => { // tops keep the flat map colour, faces are shaded by which way they look at the sun
      s.uniforms.roadSun = u.sun
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform vec3 roadSun; varying float vShade;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vShade = normal.y > 0.5 ? 1.0 : 0.66 + 0.24 * roadSun.z * max(0.0, dot(normal.xz, roadSun.xy / max(length(roadSun.xy), 1e-4)));`)
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vShade;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vShade;')
    }
    g.add(new THREE.Mesh(geo, mat))
  }
  return g
}

/** Soft darkening on the ground around a building's walls, so it sits in the lawn instead of on it. */
export function groundShade(poly: XY[], reach = 1.7, strength = 0.3): THREE.Mesh {
  let area = 0
  poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length]; area += p.x * q.y - q.x * p.y })
  const ring = area > 0 ? poly : [...poly].reverse(), n = ring.length // counter-clockwise: outward is to the right of travel
  const pos: number[] = [], col: number[] = []
  const put = (p: XY, out: XY | null) => { const q = out ? { x: p.x + out.x * reach, y: p.y + out.y * reach } : p; const w = v3(q.x, q.y, 0.085); pos.push(w.x, w.y, w.z); col.push(0.12, 0.18, 0.1, out ? 0 : strength) }
  const normal = (i: number): XY => { const a = ring[(i + n) % n], b = ring[(i + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.y - a.y) / l, y: -(b.x - a.x) / l } }
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], m = normal(i), prev = normal(i - 1)
    put(a, null); put(a, m); put(b, m); put(a, null); put(b, m); put(b, null)
    if (prev.x * m.y - prev.y * m.x > 0.01) { // outside corner: a fan joins the two strips
      const t0 = Math.atan2(prev.y, prev.x), dt = Math.atan2(prev.x * m.y - prev.y * m.x, prev.x * m.x + prev.y * m.y)
      for (let k = 0; k < 6; k++) { const u = t0 + (dt * k) / 6, v = t0 + (dt * (k + 1)) / 6; put(a, null); put(a, { x: Math.cos(u), y: Math.sin(u) }); put(a, { x: Math.cos(v), y: Math.sin(v) }) }
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4))
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 }))
  mesh.renderOrder = 2
  return mesh
}
