import * as THREE from 'three'
import { principal, type RoofForm } from '../lib/fitFootprint'
import { hash, rng, STOREY_M, type HouseDims } from '../lib/houseDims'
import { pointInPolygon, polygonArea, type XY } from '../lib/geo'
import { patch, reflective, slateRoof } from './surfaces'
import type { Yard } from './yard3d'
import { v3, clamp } from './base3d'
import { EXISTING_LEAF, VARIANTS, instMat, treeVariants } from './tree3d'

// ------------------------------------------------------------------ houses

/** Principal-axes extents (metres) of a polygon, long side first. */
export function orientedExtent(poly: XY[]) {
  const { u, halfU, halfV } = principal(poly)
  return { longM: 2 * halfU, shortM: 2 * halfV, angleRad: Math.atan2(u.y, u.x) }
}

function ccw(poly: XY[]): XY[] {
  let s = 0
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y)
  return s > 0 ? [...poly].reverse() : poly // shoelace as written is positive for clockwise
}

/** Turn a raw photo colour into a clean roof colour: the photo's own hue, only a touch richer. */
export function stylizeRoof(rgb: [number, number, number]): string {
  const c = new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace)
  const hsl = { h: 0, s: 0, l: 0 }
  c.getHSL(hsl, THREE.SRGBColorSpace)
  c.setHSL(hsl.h, clamp(hsl.s * 1.15, 0.03, 0.4), clamp(hsl.l * 1.05, 0.3, 0.62), THREE.SRGBColorSpace)
  return '#' + c.getHexString()
}

// ---- shader touches (all procedural, no image files) ----

/**
 * Light shining through leaves: when you look toward the sun the foliage glows a warm yellow-green. Added to a Lambert
 * material's output, scaled by the sun's colour/intensity (so it vanishes when the sun is down).
 */
export function translucent<T extends THREE.MeshLambertMaterial>(mat: T): T {
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTw;').replace('#include <begin_vertex>', `#include <begin_vertex>
{ vec4 tw = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  tw = instanceMatrix * tw;
#endif
  vTw = (modelMatrix * tw).xyz; }`)
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTw;').replace('#include <color_fragment>', `#include <color_fragment>
{ float cd = length(vViewPosition);
  if (cd < 5.0 && fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) > smoothstep(1.6, 5.0, cd)) discard; // the camera is inside the crown
#ifndef USE_MAP
  // the core behind the leaves: broken into leaf-sized gaps and tones, so it never reads as a smooth ball
  vec3 q = vTw * 6.0;
  float n = sin(q.x + 2.0 * sin(q.y * 0.8)) * sin(q.y * 1.2 + 2.0 * sin(q.z * 0.9)) * sin(q.z + 2.0 * sin(q.x * 0.7));
  float near = 1.0 - smoothstep(12.0, 45.0, cd);
  n = mix(n, 0.45 * n + 0.75 * sin(q.x * 3.1 + 2.0 * sin(q.z * 2.3)) * sin(q.y * 3.7 + 2.0 * sin(q.x * 2.1)), near); // finer up close
  n *= 1.0 - smoothstep(60.0, 170.0, cd);
  if (n > mix(0.2, -0.06, near)) discard; // up close only scraps are left, seen between the leaves
  diffuseColor.rgb *= 0.74 + 0.6 * n;
#endif
}`)
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
#if NUM_SUN_LIGHTS > 0
{
  vec3 Lv = normalize(sunLights[0].direction);
  float tr = pow(clamp(dot(-Lv, normalize(vViewPosition)), 0.0, 1.0), 2.2);
  outgoingLight += diffuseColor.rgb * vec3(1.05, 1.1, 0.42) * sunLights[0].color * tr * 0.8;
}
#endif
#include <opaque_fragment>`)
  }
  mat.customProgramCacheKey = () => 'translucent'
  return mat
}

let aoTex: THREE.CanvasTexture | null = null
let aoMat: THREE.MeshBasicMaterial | null = null
export const aoGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
aoGeo.userData.shared = true
export function contactAoMaterial(): THREE.MeshBasicMaterial {
  if (!aoMat) {
    const cv = document.createElement('canvas')
    cv.width = cv.height = 64
    const g = cv.getContext('2d')!
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    gr.addColorStop(0, 'rgba(20,32,18,0.5)'); gr.addColorStop(0.45, 'rgba(20,32,18,0.26)'); gr.addColorStop(1, 'rgba(20,32,18,0)')
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64)
    aoTex = new THREE.CanvasTexture(cv)
    aoMat = new THREE.MeshBasicMaterial({ map: aoTex, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
    aoMat.userData.shared = true
  }
  return aoMat
}
/** Soft dark pool on the ground under a tree (cheap ambient occlusion where the trunk and crown meet the ground). */
export function contactAO(radiusM: number): THREE.Mesh {
  const m = new THREE.Mesh(aoGeo, contactAoMaterial())
  const s = Math.max(radiusM, 0.5) * 2 * 0.95
  m.scale.set(s, 1, s)
  m.position.y = 0.12
  m.renderOrder = 1
  m.castShadow = false
  m.receiveShadow = false
  return m
}

/** Where this roof meets the roof of the wing beside it: no eave hangs over that line, both roofs start from it at the same height. */
type Seam = { on: (p: XY) => boolean; u: XY }
const SEAM_UP = 0.08, BOARD = 0.18

/** Hip roof lofted from an eave polygon (with overhang) up to a narrow ridge polygon along the long axis. */
function roofGeometry(poly: XY[], wallM: number, rise: number, form?: RoofForm, seam?: Seam): { roof: THREE.BufferGeometry; gables: THREE.BufferGeometry | null; fascia: THREE.BufferGeometry } {
  const { c, u, v, halfU, halfV } = principal(poly)
  if (form?.kind === 'gable' && poly.length === 4) return gableRoof(poly, wallM, form, { c, u, v, halfU, halfV }, seam)
  const OVER = 0.45
  const eave = poly.map(p => {
    const dx = p.x - c.x, dy = p.y - c.y, len = Math.hypot(dx, dy) || 1, o = { x: (dx / len) * OVER, y: (dy / len) * OVER }
    const k = seam?.on(p) ? o.x * seam.u.x + o.y * seam.u.y : 0
    return { x: p.x + o.x - (seam?.u.x ?? 0) * k, y: p.y + o.y - (seam?.u.y ?? 0) * k }
  })
  // Ridge inset so hips and sides have the same run (uniform pitch): ridge ~ narrow strip, shortened at the ends.
  const kv = 0.06
  const runV = halfV * (1 - kv)
  const ku = clamp(1 - runV / Math.max(halfU, 0.01), 0.08, 0.92)
  const top = poly.map(p => {
    const dx = p.x - c.x, dy = p.y - c.y
    const a = (dx * u.x + dy * u.y) * ku, b = (dx * v.x + dy * v.y) * kv
    return { x: c.x + a * u.x + b * v.x, y: c.y + a * u.y + b * v.y }
  })
  const pos: number[] = [], band: number[] = []
  const push = (p: XY, z: number) => { const q = v3(p.x, p.y, z); pos.push(q.x, q.y, q.z) }
  const n = poly.length
  const zE = wallM - Math.min(0.12, (0.36 * rise) / Math.max(halfV, 0.5)), zT = wallM + rise // a shallow roof drops less at the eave, or the wall top would poke through
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    if (seam?.on(poly[i]) && seam.on(poly[j])) { // the slope over the seam rises from the wall itself; what hangs out at its two ends is closed off
      const zS = wallM + SEAM_UP
      push(poly[i], zS); push(poly[j], zS); push(top[j], zT)
      push(poly[i], zS); push(top[j], zT); push(top[i], zT)
      push(eave[i], zE); push(poly[i], zS); push(top[i], zT)
      push(poly[j], zS); push(eave[j], zE); push(top[j], zT)
      eaveEnd(band, eave[i], poly[i], zE, zS); eaveEnd(band, eave[j], poly[j], zE, zS)
      continue
    }
    edgeBoard(band, eave[i], zE, eave[j], zE)
    soffit(band, eave[i], eave[j], poly[j], poly[i], zE)
    push(eave[i], zE); push(eave[j], zE); push(top[j], zT)
    push(eave[i], zE); push(top[j], zT); push(top[i], zT)
  }
  const tri = THREE.ShapeUtils.triangulateShape(top.map(p => new THREE.Vector2(p.x, p.y)), [])
  for (const [a, b, d] of tri) { push(top[a], zT); push(top[b], zT); push(top[d], zT) }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return { roof: g, gables: null, fascia: soup(band) }
}

const soup = (a: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); g.computeVertexNormals(); return g }
const quad = (out: number[], P: THREE.Vector3[]) => { for (const k of [0, 1, 2, 0, 2, 3]) out.push(P[k].x, P[k].y, P[k].z) }
/** A board 18 cm deep hanging from the line between two roof points. */
function edgeBoard(out: number[], a: XY, za: number, b: XY, zb: number) {
  quad(out, [v3(a.x, a.y, za + 0.02), v3(a.x, a.y, za - BOARD), v3(b.x, b.y, zb - BOARD), v3(b.x, b.y, zb + 0.02)])
}
/** The flat white panel under an eave, from the foot of its board back to the wall, so nobody below looks up at the shingles. */
function soffit(out: number[], eaveA: XY, eaveB: XY, wallB: XY, wallA: XY, zE: number) {
  quad(out, [eaveA, eaveB, wallB, wallA].map(p => v3(p.x, p.y, zE - BOARD)))
}
/** Closes the open end of an eave, from the soffit up to the roof (zW: the roof's height above the wall). */
function eaveEnd(out: number[], eave: XY, wall: XY, zE: number, zW: number) {
  quad(out, [v3(eave.x, eave.y, zE - BOARD), v3(wall.x, wall.y, zE - BOARD), v3(wall.x, wall.y, zW), v3(eave.x, eave.y, zE)])
}

type Axes = ReturnType<typeof principal>

/** Gable roof: two sloping planes meeting at a ridge along one axis, with vertical triangular end walls (in wall colour). */
function gableRoof(poly: XY[], wallM: number, form: RoofForm, ax: Axes, seam?: Seam): { roof: THREE.BufferGeometry; gables: THREE.BufferGeometry; fascia: THREE.BufferGeometry } {
  const { c, u, v, halfU, halfV } = ax
  const along = form.ridge === 'long' ? u : v, across = form.ridge === 'long' ? v : u
  const halfAcross = form.ridge === 'long' ? halfV : halfU
  const rise = clamp(0.5 * halfAcross, 0.6, 3.4) // ~6:12 pitch, capped for very wide houses
  const OVER = 0.45, sideways = !!seam && Math.abs(across.x * seam.u.x + across.y * seam.u.y) > 0.5 // the seam runs along an eave, not across a gable end
  const zE = wallM - Math.min(0.12, (0.36 * rise) / Math.max(halfAcross, 0.5)), zT = wallM + rise, zWall = zE + ((zT - zE) * OVER) / (halfAcross + OVER)
  const zs = poly.map(p => (sideways && seam!.on(p) ? wallM + SEAM_UP : zE))
  const foot = poly.map(p => { // the roof ends just proud of the gable wall
    const s = 0.05 * (Math.sign((p.x - c.x) * along.x + (p.y - c.y) * along.y) || 1)
    return { x: p.x + along.x * s, y: p.y + along.y * s }
  })
  const eave = poly.map((p, i) => {
    const dx = p.x - c.x, dy = p.y - c.y
    const a = dx * across.x + dy * across.y // sides overhang across the ridge; the gable ends stay flush
    const s = seam && sideways && seam.on(p) ? 0 : Math.sign(a) || 1
    return { x: foot[i].x + across.x * s * OVER, y: foot[i].y + across.y * s * OVER }
  })
  const ridge = (p: XY) => {
    const dx = p.x - c.x, dy = p.y - c.y, a = dx * along.x + dy * along.y
    return { x: c.x + along.x * a, y: c.y + along.y * a }
  }
  const top = foot.map(ridge)
  const pos: number[] = [], gpos: number[] = [], band: number[] = []
  const push = (arr: number[], p: XY, z: number) => { const q = v3(p.x, p.y, z); arr.push(q.x, q.y, q.z) }
  const n = poly.length
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const dx = poly[j].x - poly[i].x, dy = poly[j].y - poly[i].y, len = Math.hypot(dx, dy) || 1
    const isEnd = Math.abs((dx * along.x + dy * along.y) / len) < 0.5 // edge perpendicular to the ridge
    if (isEnd) {
      push(gpos, poly[i], wallM); push(gpos, poly[j], wallM); push(gpos, ridge(poly[i]), zT)
      edgeBoard(band, eave[i], zs[i], top[i], zT); edgeBoard(band, top[i], zT, eave[j], zs[j])
      for (const k of [i, j]) if (zs[k] === zE) eaveEnd(band, eave[k], foot[k], zE, zWall)
    } else {
      if (zs[i] === zE) { edgeBoard(band, eave[i], zE, eave[j], zE); soffit(band, eave[i], eave[j], foot[j], foot[i], zE) }
      push(pos, eave[i], zs[i]); push(pos, eave[j], zs[j]); push(pos, top[j], zT) // sloping plane from the long edge up to the ridge
      push(pos, eave[i], zs[i]); push(pos, top[j], zT); push(pos, top[i], zT)
    }
  }
  return { roof: soup(pos), gables: soup(gpos), fascia: soup(band) }
}

/**
 * Splits an L-, T- or U-shaped (right-angled) outline into the few largest overlapping rectangles that cover it, biggest
 * first, so each wing can carry its own roof and the roofs meet in valleys like on a real house. null = not right-angled.
 */
export function roofParts(poly: XY[]): XY[][] | null {
  if (poly.length < 5 || poly.length > 16) return null
  const { c, u, v } = principal(poly)
  const loc = poly.map(p => ({ x: (p.x - c.x) * u.x + (p.y - c.y) * u.y, y: (p.x - c.x) * v.x + (p.y - c.y) * v.y }))
  for (let i = 0; i < loc.length; i++) {
    const a = loc[i], b = loc[(i + 1) % loc.length], dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y)
    if (Math.min(dx, dy) > 0.7 && Math.min(dx, dy) > 0.2 * Math.max(dx, dy)) return null
  }
  const cuts = (vals: number[]) => [...vals].sort((a, b) => a - b).reduce<number[]>((o, x) => (o.length && x - o[o.length - 1] < 0.7 ? o : [...o, x]), [])
  const X = cuts(loc.map(p => p.x)), Y = cuts(loc.map(p => p.y)), nx = X.length - 1, ny = Y.length - 1
  const inside = X.slice(0, nx).map((x, i) => Y.slice(0, ny).map((y, j) => pointInPolygon({ x: (x + X[i + 1]) / 2, y: (y + Y[j + 1]) / 2 }, loc)))
  type R = { i0: number; i1: number; j0: number; j1: number; area: number }
  const rects: R[] = []
  for (let i0 = 0; i0 < nx; i0++) for (let i1 = i0; i1 < nx; i1++) for (let j0 = 0; j0 < ny; j0++) for (let j1 = j0; j1 < ny; j1++) {
    let ok = true
    for (let i = i0; i <= i1 && ok; i++) for (let j = j0; j <= j1; j++) if (!inside[i][j]) { ok = false; break }
    if (ok) rects.push({ i0, i1, j0, j1, area: (X[i1 + 1] - X[i0]) * (Y[j1 + 1] - Y[j0]) })
  }
  rects.sort((a, b) => b.area - a.area)
  const done = inside.map(row => row.map(x => !x)), out: XY[][] = []
  for (const q of rects) {
    let gain = 0
    for (let i = q.i0; i <= q.i1; i++) for (let j = q.j0; j <= q.j1; j++) if (!done[i][j]) gain += (X[i + 1] - X[i]) * (Y[j + 1] - Y[j])
    if (gain < 0.5) continue
    for (let i = q.i0; i <= q.i1; i++) for (let j = q.j0; j <= q.j1; j++) done[i][j] = true
    const P = (a: number, b: number) => ({ x: c.x + u.x * a + v.x * b, y: c.y + u.y * a + v.y * b })
    out.push(ccw([P(X[q.i0], Y[q.j0]), P(X[q.i1 + 1], Y[q.j0]), P(X[q.i1 + 1], Y[q.j1 + 1]), P(X[q.i0], Y[q.j1 + 1])]))
    if (out.length > 6) return null // too fussy to roof wing by wing
  }
  return out.length > 1 ? out : null
}

export type HouseOpts = {
  /** roof form read from the aerial photo (gable or hip, ridge axis); defaults to a hip roof */
  roof?: RoofForm
  /** front door with a porch, and shrubs along the street wall (the searched house and its near neighbours) */
  detail: boolean
  seed: number | string
  /** direction (x east, y north) from the house to its street: the door and garage go on that side */
  front?: XY
  /** the searched house gets the signature accent colours */
  main?: boolean
  /** extra wall carried below the base so a house on sloping ground has a foundation instead of floating (metres) */
  skirtM?: number
  /** roof colour (e.g. sampled from the aerial photo); falls back to a muted palette */
  roofColor?: string
  /** the only look there is: matte pastel walls and crisp edges */
  look?: 'map'
  /** distant scenery: one plain block and roof, no wing, windows, chimney, outline or shadow, so hundreds stay cheap */
  simple?: boolean
}

// Colours are artistic, NOT the real paint of a building; roofs only fall back to these when the photo can't be sampled.
const MAP_WALLS = ['#f1e6d2', '#dfe6ee', '#efd9c6', '#d8e4e0', '#f0dede', '#e6ecd6', '#f3e2b8', '#d4d9e4', '#ead0bb', '#fafafa']
const MAP_ROOFS = ['#c6c9cf', '#bfc2c9', '#cdd0d5']

let winTex: THREE.CanvasTexture | null = null
/** One sash window: glass that lightens toward the sky, with white glazing bars. */
function windowTexture(): THREE.CanvasTexture {
  if (winTex) return winTex
  const cv = document.createElement('canvas')
  cv.width = 88; cv.height = 112
  const g = cv.getContext('2d')!
  const gr = g.createLinearGradient(0, 0, 40, 112)
  gr.addColorStop(0, '#a9c0d3'); gr.addColorStop(0.45, '#6f8ba5'); gr.addColorStop(1, '#4d6680')
  g.fillStyle = gr; g.fillRect(0, 0, 88, 112)
  g.fillStyle = 'rgba(255,255,255,0.16)'
  g.beginPath(); g.moveTo(8, 112); g.lineTo(58, 0); g.lineTo(78, 0); g.lineTo(28, 112); g.fill()
  g.fillStyle = '#f4f2ec'
  g.fillRect(42, 0, 4, 112); g.fillRect(0, 53, 88, 6)
  winTex = new THREE.CanvasTexture(cv)
  winTex.colorSpace = THREE.SRGBColorSpace
  winTex.anisotropy = 8
  return winTex
}

const doorTexs = new Map<string, THREE.CanvasTexture>()
/** Raised panels for a garage door (4 rows, short panels) or a front door (2 over 2, with a knob), tinted by the material. */
function doorTexture(kind: 'garage' | 'front'): THREE.CanvasTexture {
  const hit = doorTexs.get(kind)
  if (hit) return hit
  const [W, H, nx, ny] = kind === 'garage' ? [512, 256, 8, 4] : [128, 256, 2, 3]
  const cv = document.createElement('canvas')
  cv.width = W; cv.height = H
  const g = cv.getContext('2d')!, pw = W / nx, ph = H / ny, m = kind === 'garage' ? 8 : 12
  g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, W, H)
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const x = i * pw + m, y = j * ph + m, w = pw - 2 * m, h = ph - 2 * m
    g.fillStyle = '#b9b9b9'; g.fillRect(x, y, w, h) // shadowed rim
    g.fillStyle = '#ffffff'; g.fillRect(x + 3, y + 3, w - 3, h - 3)
    g.fillStyle = '#e9e9e9'; g.fillRect(x + 3, y + 3, w - 6, h - 6)
  }
  if (kind === 'garage') { g.fillStyle = 'rgba(70,70,70,0.45)'; for (let j = 1; j < ny; j++) g.fillRect(0, j * ph - 1, W, 2) }
  else { g.fillStyle = '#3a3a3a'; g.beginPath(); g.arc(W - 10, H * 0.55, 6, 0, 7); g.fill() }
  const t = new THREE.CanvasTexture(cv)
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  doorTexs.set(kind, t)
  return t
}

// ---- one mesh for many parts ----
// Hundreds of houses, each made of dozens of parts, would be thousands of draw calls. So the parts of a house are written
// into two meshes: the shell (what casts a shadow) and the trim (what does not). All houses share the two materials; colours
// are vertex colours, and a number on every vertex tells the shader what the part is made of.
const PLAIN = 0, SIDING = 1, SLATE = 2 // in the shell
const GLASS = 1, GARAGE = 2, FRONT_DOOR = 3 // in the trim. Glass is not tinted: its colour slot holds the window's centre, which decides whether its lamp is lit
const UNSHADED = 8 // added to a part that takes no shadows

const partInputs = (s: THREE.WebGLProgramParametersWithUniforms) => {
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float part; varying float vPart; varying float vShaded;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShaded = part < 7.5 ? 1.0 : 0.0; vPart = mod(part, 8.0);')
  s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vPart; varying float vShaded;')
    .replace('#include <lights_fragment_begin>', 'bool shaded = receiveShadow && vShaded > 0.5;\n#define receiveShadow shaded\n#include <lights_fragment_begin>\n#undef receiveShadow')
}
let mats: { shell: THREE.MeshLambertMaterial; trim: THREE.MeshLambertMaterial; line: THREE.LineBasicMaterial } | null = null
/** Every house is made of these, so they outlive each of them. */
export function houseMaterials() {
  if (mats) return mats
  const shell = patch(slateRoof(new THREE.MeshLambertMaterial({ vertexColors: true })), 'shell', s => {
    partInputs(s)
    // Lap siding is drawn from world height, so it needs no UVs: a thin darker seam at the foot of each board, fading out with distance.
    s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
if (vPart > 0.5 && vPart < 1.5) diffuseColor.rgb *= mix(0.9 + 0.1 * smoothstep(0.0, 0.2, fract(sfPos.y / 0.2)), 1.0, smoothstep(28.0, 80.0, length(vViewPosition)));`)
      .replace('rfAmt = scanReady', 'rfAmt = step(1.5, vPart) * scanReady')
  })
  const trim = patch(reflective(new THREE.MeshLambertMaterial({ map: windowTexture(), vertexColors: true }), 'window'), 'trim', s => {
    partInputs(s)
    s.uniforms.garageMap = { value: doorTexture('garage') }; s.uniforms.doorMap = { value: doorTexture('front') }
    s.vertexShader = s.vertexShader.replace('vec4 wo = vec4(0.0, 0.0, 0.0, 1.0);', 'vec4 wo = vec4(color, 1.0);')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D garageMap; uniform sampler2D doorMap;')
      .replace('#include <map_fragment>', `float onGlass = step(0.5, vPart) * step(vPart, 1.5);
{ vec4 pane = texture2D(map, vMapUv), garage = texture2D(garageMap, vMapUv), door = texture2D(doorMap, vMapUv);
  diffuseColor *= vPart < 0.5 ? vec4(1.0) : vPart < 1.5 ? pane : vPart < 2.5 ? garage : door; }`)
      .replace('#include <color_fragment>', 'if (onGlass < 0.5) {\n#include <color_fragment>\n}')
      .replace('vec3 R = reflect(-V, N);', 'glass *= onGlass; vec3 R = reflect(-V, N);')
  })
  mats = { shell, trim, line: new THREE.LineBasicMaterial({ color: '#a3a7b0', transparent: true, opacity: 0.55 }) }
  for (const m of Object.values(mats)) m.userData.shared = true
  return mats
}

const box1 = new THREE.BoxGeometry(1, 1, 1), BOX = (['position', 'normal', 'uv'] as const).map(n => box1.getAttribute(n).array)
/** Collects parts of a house into one geometry. The arrays are kept from house to house, so building hundreds stays quick. */
class Parts {
  private cap = 4096; private n = 0; private k = 0
  /** position, normal, colour, uv, part: 12 numbers per vertex */
  private v = new Float32Array(this.cap * 12)
  private index = new Uint32Array(this.cap * 2)
  reset() { this.n = this.k = 0; return this }
  private room(verts: number, tris: number) {
    if (this.n + verts > this.cap) { this.cap = 2 * (this.n + verts); const v = new Float32Array(this.cap * 12); v.set(this.v); this.v = v }
    if (this.k + tris > this.index.length) { const i = new Uint32Array(2 * (this.k + tris)); i.set(this.index); this.index = i }
  }
  /** Loose triangles. `both`: seen (and casting a shadow) from both sides, so a second set faces the other way. */
  add(geo: THREE.BufferGeometry, c: THREE.Color, part: number, both = false, at?: THREE.Matrix4, start = 0, count = Infinity) {
    if (at) geo = geo.clone().applyMatrix4(at)
    const pos = geo.getAttribute('position').array, nor = geo.getAttribute('normal').array, n = Math.min(pos.length / 3 - start, count)
    this.room(2 * n, 2 * n)
    const { v, index } = this
    for (const side of both ? [1, -1] : [1]) {
      const first = this.n
      for (let i = start * 3, w = first * 12; i < (start + n) * 3; i += 3) {
        v[w++] = pos[i]; v[w++] = pos[i + 1]; v[w++] = pos[i + 2]
        v[w++] = nor[i] * side; v[w++] = nor[i + 1] * side; v[w++] = nor[i + 2] * side
        v[w++] = c.r; v[w++] = c.g; v[w++] = c.b; v[w++] = 0; v[w++] = 0; v[w++] = part
      }
      for (let i = first; i < first + n; i += 3) { index[this.k++] = i; index[this.k++] = side > 0 ? i + 1 : i + 2; index[this.k++] = side > 0 ? i + 2 : i + 1 }
      this.n += n
    }
  }
  /** A box w x h x d placed by a matrix. `onWall`: its back is inside the wall, so it is left out. `c`: null for glass. */
  box(at: THREE.Matrix4, w: number, h: number, d: number, c: THREE.Color | null, part: number, { both = false, onWall = false } = {}) {
    this.room(48, 72)
    const { v, index } = this, m = at.elements, [P, N, UV] = BOX, count = onWall ? 20 : 24
    const sx = 1 / Math.hypot(m[0], m[1], m[2]), sy = 1 / Math.hypot(m[4], m[5], m[6]), sz = 1 / Math.hypot(m[8], m[9], m[10])
    const r = c ? c.r : m[12], g = c ? c.g : m[13], b = c ? c.b : m[14]
    for (const side of both ? [1, -1] : [1]) {
      const first = this.n
      for (let i = 0, o = first * 12; i < count; i++) {
        const x = P[i * 3] * w, y = P[i * 3 + 1] * h, z = P[i * 3 + 2] * d, nx = N[i * 3] * sx * side, ny = N[i * 3 + 1] * sy * side, nz = N[i * 3 + 2] * sz * side
        for (let a = 0; a < 3; a++) { v[o + a] = m[a] * x + m[a + 4] * y + m[a + 8] * z + m[a + 12]; v[o + a + 3] = m[a] * nx + m[a + 4] * ny + m[a + 8] * nz }
        v[o + 6] = r; v[o + 7] = g; v[o + 8] = b; v[o + 9] = UV[i * 2]; v[o + 10] = UV[i * 2 + 1]; v[o + 11] = part
        o += 12
      }
      const p = side > 0 ? 2 : 1, q = 3 - p
      for (let f = first; f < first + count; f += 4) {
        index[this.k++] = f; index[this.k++] = f + p; index[this.k++] = f + q
        index[this.k++] = f + q; index[this.k++] = f + p; index[this.k++] = f + 3
      }
      this.n += count
    }
  }
  mesh(material: THREE.Material, castShadow: boolean): THREE.Mesh | null {
    if (!this.k) return null
    const g = new THREE.BufferGeometry(), all = new THREE.InterleavedBuffer(this.v.slice(0, this.n * 12), 12)
    for (const [name, size, off] of [['position', 3, 0], ['normal', 3, 3], ['color', 3, 6], ['uv', 2, 9], ['part', 1, 11]] as const) g.setAttribute(name, new THREE.InterleavedBufferAttribute(all, size, off))
    const index = this.index.subarray(0, this.k)
    g.setIndex(new THREE.BufferAttribute(this.n > 65535 ? index.slice() : Uint16Array.from(index), 1))
    const mesh = new THREE.Mesh(g, material)
    mesh.castShadow = castShadow; mesh.receiveShadow = true
    return mesh
  }
}
const SHELL = new Parts(), TRIM = new Parts()
const at = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z)

/** Height of the highest of these roofs straight above a point, or -Infinity where there is none. */
export function roofTopAt(roofs: THREE.BufferGeometry[], p: XY): number {
  let best = -Infinity
  for (const g of roofs) {
    const a = g.getAttribute('position'), x = p.x, z = -p.y
    for (let i = 0; i < a.count; i += 3) {
      const x0 = a.getX(i), z0 = a.getZ(i), x1 = a.getX(i + 1) - x0, z1 = a.getZ(i + 1) - z0, x2 = a.getX(i + 2) - x0, z2 = a.getZ(i + 2) - z0, det = x1 * z2 - x2 * z1
      if (Math.abs(det) < 1e-6) continue
      const s = ((x - x0) * z2 - x2 * (z - z0)) / det, t = (x1 * (z - z0) - (x - x0) * z1) / det
      if (s >= -1e-6 && t >= -1e-6 && s + t <= 1 + 1e-6) best = Math.max(best, a.getY(i) * (1 - s - t) + a.getY(i + 1) * s + a.getY(i + 2) * t)
    }
  }
  return best
}

/**
 * Narrow windows (0.8 to 1 m wide, frame included) for the stretches of the door's wall beside the porch that got no full
 * one: in the middle between the porch post and the corner or garage door, 0.3 m or more from both. `windows`: where the
 * full ones stand. All in metres along the wall.
 */
export function besidePorch(doorT: number, len: number, garage: { t: number; w: number } | undefined, windows: number[]): { t: number; w: number }[] {
  return [-1, 1].flatMap(dir => {
    const post = doorT + dir * 1.27, corner = dir < 0 ? 0.08 : len - 0.08, frame = garage && garage.t - dir * (garage.w / 2 + 0.14)
    const end = frame !== undefined && (frame - post) * dir > 0 ? frame : corner, free = (end - post) * dir
    if (free < 1.4 - 1e-6 || windows.some(t => (t - post) * dir > 0 && (end - t) * dir > 0)) return []
    return [{ t: (post + end) / 2, w: Math.min(1, free - 0.6) }]
  })
}

/** A to-scale house: extruded walls, hip/gable roof, windows, and (`detail`) a garage and a front door with its porch. */
export function buildHouse(footprint: XY[], dims: HouseDims, o: HouseOpts): THREE.Group {
  const poly = ccw(footprint)
  const r = rng(hash(o.seed))
  // Soft pastel walls and a roof tinted from the real roof in the photo, so neighbours read as different houses
  // while the whole scene stays light and calm. The searched house is the same recipe, a little lighter.
  const hex = (c: THREE.Color) => new THREE.Color('#' + c.getHexString()), WHITE = new THREE.Color('#ffffff')
  const wallColor = hex(new THREE.Color(MAP_WALLS[Math.floor(r() * MAP_WALLS.length)]).lerp(WHITE, o.main ? 0.4 : 0))
  const roofColor = hex(new THREE.Color(o.roofColor ?? MAP_ROOFS[Math.floor(r() * MAP_ROOFS.length)])
    .lerp(new THREE.Color('#d2d5db'), o.roofColor ? 0.16 : 0).lerp(WHITE, o.main ? 0.1 : 0))
  const g = new THREE.Group()
  const trim = TRIM.reset(), shell = o.simple ? trim : SHELL.reset(), wallKind = o.simple ? PLAIN : SIDING, roofKind = o.simple ? PLAIN : SLATE // a distant house casts no shadow: it is all one mesh
  const lines: ArrayLike<number>[] = []
  const outline = (geo: THREE.BufferGeometry, angle: number) => { // thin darker edge lines keep ridges and corners crisp on the pale grey
    if (!o.simple) lines.push(new THREE.EdgesGeometry(geo, angle).getAttribute('position').array)
  }

  const skirt = Math.max(0, o.skirtM ?? 0)

  // ---- massing: real houses are rarely one box. A long, rectangular footprint is split into a main block plus a
  // lower side wing (garage / annex) with its own cross-running roof. The outline stays exactly the footprint.
  type Block = { poly: XY[]; wallM: number; levels: number; form?: RoofForm; wing: boolean }
  const shapeR = rng(hash(String(o.seed) + ':shape'))
  const baseForm: RoofForm | undefined = o.roof ?? (!o.main && poly.length === 4 && shapeR() < 0.5 ? { kind: 'gable', ridge: shapeR() < 0.8 ? 'long' : 'short' } as RoofForm : undefined)
  const ax = principal(poly)
  const frac = 0.3 + shapeR() * 0.1, sideRand = shapeR() < 0.5 ? -1 : 1, wantWing = shapeR() < 0.7
  // a house that points its long end at the street gets its garage wing at that end; otherwise either end faces the street
  const toStreet = ax.u.x * (o.front?.x ?? 0) + ax.u.y * (o.front?.y ?? -1), side = Math.abs(toStreet) > 0.5 ? (toStreet > 0 ? 1 : -1) : sideRand
  const rectLike = poly.length === 4 && polygonArea(poly) >= 0.92 * 4 * ax.halfU * ax.halfV
  const blocks: Block[] = []
  const rect = (a0: number, a1: number, b0: number, b1: number): XY[] => {
    const P = (a: number, b: number) => ({ x: ax.c.x + ax.u.x * a + ax.v.x * b, y: ax.c.y + ax.u.y * a + ax.v.y * b })
    return ccw([P(a0, b0), P(a1, b0), P(a1, b1), P(a0, b1)])
  }
  let splitU = 0
  if (!o.simple && wantWing && rectLike && 2 * ax.halfU * frac >= 3.8 && 2 * ax.halfV >= 6.2 && 2 * ax.halfU >= 11) {
    splitU = side * ax.halfU * (1 - 2 * frac)
    const lo = Math.min(splitU, side * ax.halfU), hi = Math.max(splitU, side * ax.halfU)
    const wingWall = !o.main && dims.levels >= 2 ? STOREY_M : dims.wallM // the searched house keeps its real height
    blocks.push({ poly: rect(side > 0 ? -ax.halfU : splitU, side > 0 ? splitU : ax.halfU, -ax.halfV, ax.halfV), wallM: dims.wallM, levels: dims.levels, form: baseForm ?? { kind: 'gable', ridge: 'long' }, wing: false })
    const wingHalfU = (hi - lo) / 2
    blocks.push({ poly: rect(lo, hi, -ax.halfV, ax.halfV), wallM: wingWall, levels: wingWall < dims.wallM ? 1 : dims.levels, form: { kind: 'gable', ridge: ax.halfV >= wingHalfU ? 'long' : 'short' }, wing: true })
  } else {
    blocks.push({ poly, wallM: dims.wallM, levels: dims.levels, form: baseForm, wing: false })
  }

  const board = new THREE.Color('#f7f5ef') // eave boards, corner boards and porch
  const roofGeos: THREE.BufferGeometry[] = [], chimneys: { p: XY; wallM: number }[] = []
  const atSplit = (p: XY) => splitU !== 0 && Math.abs((p.x - ax.c.x) * ax.u.x + (p.y - ax.c.y) * ax.u.y - splitU) < 0.15
  const seam: Seam = { on: atSplit, u: ax.u }
  for (const b of blocks) {
    const meets = blocks.length > 1 && (b.wing || blocks[1].wallM === b.wallM) // the eaves of a taller main block stay above the wing's roof
    const shape = new THREE.Shape(b.poly.map(p => new THREE.Vector2(p.x, p.y)))
    const wallGeo = new THREE.ExtrudeGeometry(shape, { depth: b.wallM + skirt, bevelEnabled: false })
    wallGeo.rotateX(-Math.PI / 2) // extrusion depth -> up
    wallGeo.translate(0, -skirt, 0)
    shell.add(wallGeo, wallColor, wallKind)
    outline(wallGeo, 40)
    if (!o.simple) b.poly.forEach((p, i) => { // a white board up every outside corner
      if (b.wing && atSplit(p)) return // the main block has that one
      const a = b.poly[(i + b.poly.length - 1) % b.poly.length], d = b.poly[(i + 1) % b.poly.length], ax2 = d.x - p.x, ay2 = d.y - p.y
      if ((p.x - a.x) * ay2 - (p.y - a.y) * ax2 <= 0) return
      trim.box(new THREE.Matrix4().makeRotationY(Math.atan2(ay2, ax2)).setPosition(v3(p.x, p.y, b.wallM / 2)), 0.16, b.wallM, 0.16, board, PLAIN + UNSHADED)
    })

    const parts = roofParts(b.poly) // wings of an L / T / U shaped house, each with its own roof
    const roofs = parts
      ? parts.map((part, i) => { const half = principal(part).halfV; return { poly: part, rise: clamp(0.5 * half, 0.5, dims.roofRiseM), form: (i ? { kind: 'gable', ridge: 'long' } : b.form) as RoofForm | undefined } })
      : [{ poly: b.poly, rise: dims.roofRiseM, form: b.form }]
    for (const rf of roofs) {
      const rg = roofGeometry(rf.poly, b.wallM, rf.rise, rf.form, meets ? seam : undefined)
      roofGeos.push(rg.roof)
      shell.add(rg.roof, roofColor, roofKind, true)
      outline(rg.roof, 20)
      if (!o.simple) trim.add(rg.fascia, board, PLAIN + UNSHADED, true)
      if (rg.gables) shell.add(rg.gables, wallColor, wallKind, true)
    }

    // chimney on larger blocks, standing on the roof near one end of the ridge
    const bp = principal(parts ? parts[0] : b.poly)
    if (!b.wing && !o.simple && polygonArea(b.poly) > 90) {
      const off = (r() < 0.5 ? -1 : 1) * bp.halfU * 0.45, x = bp.c.x + bp.u.x * off, y = bp.c.y + bp.u.y * off
      chimneys.push({ p: { x, y }, wallM: b.wallM })
    }
  }
  for (const { p, wallM } of chimneys) { // as building codes ask: 0.6 m above any roof within 3 m
    if (roofTopAt(roofGeos, p) === -Infinity) continue
    let near = -Infinity
    for (const d of [0, 1, 2, 3]) for (let k = 0; k < 16; k++) near = Math.max(near, roofTopAt(roofGeos, { x: p.x + d * Math.cos((k * Math.PI) / 8), y: p.y + d * Math.sin((k * Math.PI) / 8) }))
    const h = near + 0.6 - wallM + 0.1
    shell.box(new THREE.Matrix4().setPosition(v3(p.x, p.y, wallM + h / 2 - 0.1)), 0.7, h, 0.7, new THREE.Color('#b4a89f'), PLAIN + UNSHADED)
  }

  // ---- windows on every storey, a front door and step (searched house), and a garage door on the wing.
  if (poly.length >= 3) { // every house gets windows (distant ones get windows only: no door, garage or trim)
    type Edge = { p: XY; dx: number; dy: number; len: number; nx: number; ny: number }
    const wins: THREE.Matrix4[] = [], trims: THREE.Matrix4[] = [], shrubs: THREE.Matrix4[] = []
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1)
    const place = (e: Edge, t: number, zc: number, out: number, list: THREE.Matrix4[], size = s1) => {
      const x = e.p.x + (e.dx / e.len) * t + e.nx * out, y = e.p.y + (e.dy / e.len) * t + e.ny * out
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(e.dy, e.dx))
      m.compose(v3(x, y, zc), q, size)
      list.push(m.clone())
    }
    const edgesOf = (bp2: XY[]): Edge[] => bp2.map((p, i) => {
      const qq = bp2[(i + 1) % bp2.length], dx = qq.x - p.x, dy = qq.y - p.y, len = Math.hypot(dx, dy)
      return { p, dx, dy, len, nx: dy / (len || 1), ny: -dx / (len || 1) }
    })
    const fr = o.front ?? { x: 0, y: -1 }
    // The wall facing the street: of the walls within 15° of the best-facing one, the outermost (nearest the street, not a
    // wall set back inside an L), and of those the longest.
    const streetFirst = (es: Edge[], minLen: number) => {
      const ok = es.filter(e => e.len >= minLen)
      if (!ok.length) return undefined
      const ang = (e: Edge) => Math.acos(clamp(e.nx * fr.x + e.ny * fr.y, -1, 1)), out = (e: Edge) => (e.p.x + e.dx / 2 - ax.c.x) * fr.x + (e.p.y + e.dy / 2 - ax.c.y) * fr.y
      const top = Math.min(...ok.map(ang)), facing = ok.filter(e => ang(e) <= top + 0.2618), reach = Math.max(...facing.map(out))
      return facing.filter(e => out(e) >= reach - 2.5).sort((a, b) => b.len - a.len)[0]
    }
    const onSplit = (e: Edge) => [e.p, { x: e.p.x + e.dx, y: e.p.y + e.dy }].every(atSplit)
    const doorBlock = blocks.find(b => !b.wing)!
    const door = o.detail && !o.simple ? streetFirst(edgesOf(doorBlock.poly).filter(e => !onSplit(e)), 4) : undefined
    const same = (a: Edge, b?: Edge) => !!b && a.p.x === b.p.x && a.p.y === b.p.y && a.dx === b.dx && a.dy === b.dy
    const inWall = blocks.length === 1 && !!door && door.len >= 11 && polygonArea(poly) > 110
    const garage = inWall ? door : blocks.length > 1 ? streetFirst(edgesOf(blocks[1].poly).filter(e => !onSplit(e)), 3.2) : undefined
    // When the wing takes up the whole street side, the garage moves to one end of that wall and the front door goes beside it.
    const share = inWall || (!!door && !!garage && garage.len >= 8.5 && door.nx * fr.x + door.ny * fr.y < 0.5)
    const doorWall = share ? garage : door, doorT = inWall ? 5.4 + (garage!.len - 5.4) * 0.42 : share ? Math.max(garage!.len * 0.78, 7.05) : // the porch stays clear of the garage door
      (door?.len ?? 0) / 2
    const garageW = garage ? Math.min(4.6, garage.len - 1) : 0, garageT = garage ? (share ? garageW / 2 + 0.8 : garage.len / 2) : 0
    const garageH = Math.min(2.2, (garage && blocks.length > 1 ? blocks[1].wallM : dims.wallM) - 0.52), doorH = Math.min(2.1, (share && blocks.length > 1 ? blocks[1].wallM : dims.wallM) - 0.45) // under the eaves of a low wall
    const opening = (e: Edge, t: number, w: number) => ({ x: e.p.x + (e.dx / e.len) * t, y: e.p.y + (e.dy / e.len) * t, nx: e.nx, ny: e.ny, w })
    g.userData.yard = { garage: garage && opening(garage, garageT, garageW), door: door && doorWall && opening(doorWall, doorT, 1) } satisfies Yard
    for (const b of blocks) {
      for (const e of edgesOf(b.poly)) {
        if (e.len < 2.2 || onSplit(e)) continue
        const storey = Math.min(STOREY_M, b.wallM / b.levels), k1 = (storey / STOREY_M) * (polygonArea(b.poly) < 25 ? 0.75 : 1), zc = (2.5 / STOREY_M) * storey - 0.85 * k1, size = new THREE.Vector3(k1, k1, 1) // frames end below the eaves of a low wall; small panes on sheds
        // what a ground floor window must keep clear of: the porch (with its posts) and the garage door
        const keep: number[][] = [...(same(e, doorWall) ? [[doorT, 2.3, 0.8]] : []), ...(same(e, garage) ? [[garageT, garageW / 2 + 1.05, 0.15]] : [])]
        const count = Math.max(1, Math.floor((e.len - 1.4) / 3.2)), span = e.len - 2 * 1.2
        for (let f = 0; f < b.levels; f++) {
          let last = -Infinity
          const full: number[] = []
          for (let k = 0; k < count; k++) {
            let t = count === 1 ? e.len / 2 : 1.2 + (span * k) / (count - 1)
            if (f === 0) {
              for (const [at, room, shift] of keep) if (Math.abs(t - at) < room && Math.abs(t - at) >= room - shift) t = at + Math.sign(t - at) * room // a little too close: shift it aside
              if (keep.some(([at, room]) => Math.abs(t - at) < room - 1e-6) || t - last < 1.7 || (keep.length && (t < 0.95 || t > e.len - 0.95))) continue // no room: no window
              last = t
            }
            full.push(t)
            place(e, t, f * storey + zc, 0.03, wins, size)
            if (!o.simple) place(e, t, f * storey + zc, 0.015, trims, size)
            if (f === 0 && o.detail && e.nx * fr.x + e.ny * fr.y > 0.7 && r() < 0.85) place(e, same(e, doorWall) && Math.abs(t - doorT) < 2.7 ? doorT + Math.sign(t - doorT) * 2.7 : t, 0, 0.65, shrubs) // no branches through the porch posts
          }
          if (f === 0 && same(e, doorWall)) for (const { t, w } of besidePorch(doorT, e.len, same(e, garage) ? { t: garageT, w: garageW } : undefined, full)) { // rather than a bare wall
            const narrow = new THREE.Vector3(w / 1.4, k1, 1)
            place(e, t, zc, 0.03, wins, narrow); place(e, t, zc, 0.015, trims, narrow)
          }
        }
      }
    }
    if (garage) place(garage, garageT, (garageH + 0.21) / 2, 0.015, trims, new THREE.Vector3((garageW + 0.28) / 1.4, (garageH + 0.21) / 1.7, 1)) // white frame round the garage door
    const white = new THREE.Color('#fbfaf6')
    for (const mm of trims) trim.box(mm, 1.4, 1.7, 0.05, white, PLAIN + UNSHADED, { onWall: true })
    for (const mm of wins) trim.box(mm, 1.1, 1.4, 0.08, null, GLASS + UNSHADED, { onWall: true })
    const spot = (e: Edge, t: number, zc: number, out: number) => { const list: THREE.Matrix4[] = []; place(e, t, zc, out, list); return list[0] }
    if (garage) trim.box(spot(garage, garageT, 0.07 + garageH / 2, 0.04), garageW, garageH, 0.08, wallColor.clone().lerp(WHITE, 0.8), GARAGE + UNSHADED) // two-car garage door facing the street, standing on the driveway
    if (doorWall && door) {
      trim.box(spot(doorWall, doorT, 0.15 + doorH / 2, 0.04), 1, doorH, 0.08, new THREE.Color('#8a5a44'), FRONT_DOOR + UNSHADED) // standing on the porch slab
      // a small porch: slab, two posts and a gabled roof (local x along the wall, z outward)
      const porch = spot(doorWall, doorT, 0, 0), postH = doorH + 0.32, onPorch = (x: number, y: number, z: number) => porch.clone().multiply(at(x, y, z))
      trim.box(onPorch(0, 0.075, 0.8), 2.7, 0.15, 1.6, new THREE.Color('#dcdad4'), PLAIN)
      const top = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-1.45, 0), new THREE.Vector2(1.45, 0), new THREE.Vector2(0, 0.62)]), { depth: 1.7, bevelEnabled: false })
      const ceiling = top.groups[0].count + 6, topAt = onPorch(0, postH, -0.05) // the first side is the ceiling: white like the gable, not shingles
      shell.add(top, board, PLAIN + UNSHADED, true, topAt, 0, ceiling)
      shell.add(top, roofColor, SLATE + UNSHADED, true, topAt, ceiling)
      for (const x of [-1.2, 1.2]) shell.box(onPorch(x, postH / 2, 1.45), 0.14, postH, 0.14, board, PLAIN + UNSHADED, { both: true })
    }
    if (shrubs.length) { // low round bushes under the front windows, from the same leaves as the trees
      const size = shrubs.map(() => new THREE.Vector3(0.85 + r() * 0.35, 0.7 + r() * 0.3, 0.8 + r() * 0.25)), tint = shrubs.map(() => new THREE.Color(EXISTING_LEAF[Math.floor(r() * EXISTING_LEAF.length)]).lerp(new THREE.Color('#c4e3bc'), 0.15))
      for (const part of treeVariants(true, false)[hash(o.seed) % VARIANTS].parts) {
        if (part.kind !== 'cards' && part.kind !== 'leaves') continue
        const sm = new THREE.InstancedMesh(part.geo, instMat(part.kind), shrubs.length), local = new THREE.Matrix4()
        shrubs.forEach((mm, i) => {
          const s = size[i], ky = (0.7 * s.y) / 3.5 // the variant's crown is centred 6.5 m up and 7 m tall
          sm.setMatrixAt(i, mm.clone().multiply(local.compose(new THREE.Vector3(0, 0.5 * s.y - 6.5 * ky, 0), new THREE.Quaternion(), new THREE.Vector3((0.75 * s.x) / 4, ky, (0.75 * s.z) / 4))))
          sm.setColorAt(i, tint[i])
        })
        sm.castShadow = part.kind === 'cards'; sm.receiveShadow = true
        g.add(sm)
      }
    }
  }
  const m = houseMaterials()
  for (const mesh of [shell !== trim && shell.mesh(m.shell, true), trim.mesh(m.trim, false)]) if (mesh) g.add(mesh)
  if (lines.length) {
    const lg = new THREE.BufferGeometry(), all = new Float32Array(lines.reduce((n, a) => n + a.length, 0))
    let n = 0
    for (const a of lines) { all.set(a, n); n += a.length }
    lg.setAttribute('position', new THREE.BufferAttribute(all, 3))
    g.add(new THREE.LineSegments(lg, m.line))
  }
  return g
}
