import * as THREE from 'three'
import { principal, type RoofForm } from '../lib/fitFootprint'
import { hash, rng, STOREY_M, type HouseDims } from '../lib/houseDims'
import { pointInPolygon, polygonArea, type XY } from '../lib/geo'
import { reflective, slateRoof } from './surfaces'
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

// Stylised palettes: colours are artistic, NOT the real paint or roofing of a building.
// Believable suburban palette: warm stucco, brick and cream walls; roofs only fall back to these when the photo can't be sampled.
const WALLS = ['#f3e3c8', '#e9d2b0', '#d9a68a', '#cdd6d0', '#efe6d8', '#e4c9a0', '#c98f73', '#dde4ea']
const ROOFS = ['#6e6a66', '#7b5a48', '#555b63', '#8a4f3a', '#4d5258', '#6d6258']
const MAIN_WALL = '#fff1d6', MAIN_ROOF = '#8f5a44'

/** Turn a raw photo colour into a clean roof colour: the photo's own hue, only a touch richer. */
export function stylizeRoof(rgb: [number, number, number]): string {
  const c = new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace)
  const hsl = { h: 0, s: 0, l: 0 }
  c.getHSL(hsl, THREE.SRGBColorSpace)
  c.setHSL(hsl.h, clamp(hsl.s * 1.15, 0.03, 0.4), clamp(hsl.l * 1.05, 0.3, 0.62), THREE.SRGBColorSpace)
  return '#' + c.getHexString()
}

// ---- shader touches (all procedural, no image files) ----

/** Lap siding drawn from world height, so it needs no UVs: a thin darker seam at the foot of each board, fading out with distance. */
export function lapSiding(mat: THREE.MeshLambertMaterial): THREE.MeshLambertMaterial {
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vWY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWY = (modelMatrix * vec4(transformed, 1.0)).y;')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vWY;')
      .replace('#include <color_fragment>', `#include <color_fragment>
diffuseColor.rgb *= mix(0.9 + 0.1 * smoothstep(0.0, 0.2, fract(vWY / 0.2)), 1.0, smoothstep(28.0, 80.0, length(vViewPosition)));`)
  }
  mat.customProgramCacheKey = () => 'lap-siding'
  return mat
}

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

let toonGradient: THREE.DataTexture | null = null
function toon(color: string, side: THREE.Side = THREE.FrontSide) {
  if (!toonGradient) { // 4-step light ramp: soft cel shading
    toonGradient = new THREE.DataTexture(Uint8Array.from([120, 175, 225, 255]), 4, 1, THREE.RedFormat)
    toonGradient.minFilter = toonGradient.magFilter = THREE.NearestFilter
    toonGradient.needsUpdate = true
  }
  return new THREE.MeshToonMaterial({ color, gradientMap: toonGradient, side })
}

/** Hip roof lofted from an eave polygon (with overhang) up to a narrow ridge polygon along the long axis. */
function roofGeometry(poly: XY[], wallM: number, rise: number, form?: RoofForm): { roof: THREE.BufferGeometry; gables: THREE.BufferGeometry | null; fascia: THREE.BufferGeometry } {
  const { c, u, v, halfU, halfV } = principal(poly)
  if (form?.kind === 'gable' && poly.length === 4) return gableRoof(poly, wallM, form, { c, u, v, halfU, halfV })
  const OVER = 0.45
  const eave = poly.map(p => {
    const dx = p.x - c.x, dy = p.y - c.y, len = Math.hypot(dx, dy) || 1
    return { x: p.x + (dx / len) * OVER, y: p.y + (dy / len) * OVER }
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
  const pos: number[] = []
  const push = (p: XY, z: number) => { const q = v3(p.x, p.y, z); pos.push(q.x, q.y, q.z) }
  const n = poly.length
  const zE = wallM - Math.min(0.12, (0.36 * rise) / Math.max(halfV, 0.5)), zT = wallM + rise // a shallow roof drops less at the eave, or the wall top would poke through
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    push(eave[i], zE); push(eave[j], zE); push(top[j], zT)
    push(eave[i], zE); push(top[j], zT); push(top[i], zT)
  }
  const tri = THREE.ShapeUtils.triangulateShape(top.map(p => new THREE.Vector2(p.x, p.y)), [])
  for (const [a, b, d] of tri) { push(top[a], zT); push(top[b], zT); push(top[d], zT) }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  const band: number[] = []
  for (let i = 0; i < n; i++) edgeBoard(band, eave[i], zE, eave[(i + 1) % n], zE)
  return { roof: g, gables: null, fascia: soup(band) }
}

const soup = (a: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); g.computeVertexNormals(); return g }
/** A board 18 cm deep hanging from the line between two roof points. */
function edgeBoard(out: number[], a: XY, za: number, b: XY, zb: number) {
  const D = 0.18, P = [v3(a.x, a.y, za + 0.02), v3(a.x, a.y, za - D), v3(b.x, b.y, zb - D), v3(b.x, b.y, zb + 0.02)]
  for (const k of [0, 1, 2, 0, 2, 3]) out.push(P[k].x, P[k].y, P[k].z)
}

type Axes = ReturnType<typeof principal>

/** Gable roof: two sloping planes meeting at a ridge along one axis, with vertical triangular end walls (in wall colour). */
function gableRoof(poly: XY[], wallM: number, form: RoofForm, ax: Axes): { roof: THREE.BufferGeometry; gables: THREE.BufferGeometry; fascia: THREE.BufferGeometry } {
  const { c, u, v, halfU, halfV } = ax
  const along = form.ridge === 'long' ? u : v, across = form.ridge === 'long' ? v : u
  const halfAcross = form.ridge === 'long' ? halfV : halfU
  const rise = clamp(0.5 * halfAcross, 0.6, 3.4) // ~6:12 pitch, capped for very wide houses
  const OVER = 0.45
  const zE = wallM - Math.min(0.12, (0.36 * rise) / Math.max(halfAcross, 0.5)), zT = wallM + rise
  const eave = poly.map(p => {
    const dx = p.x - c.x, dy = p.y - c.y
    const a = dx * across.x + dy * across.y // sides overhang across the ridge; the gable ends stay flush
    const s = Math.sign(a) || 1
    return { x: p.x + across.x * s * OVER, y: p.y + across.y * s * OVER }
  })
  const top = poly.map(p => {
    const dx = p.x - c.x, dy = p.y - c.y, a = dx * along.x + dy * along.y
    return { x: c.x + along.x * a, y: c.y + along.y * a }
  })
  const pos: number[] = [], gpos: number[] = [], band: number[] = []
  const push = (arr: number[], p: XY, z: number) => { const q = v3(p.x, p.y, z); arr.push(q.x, q.y, q.z) }
  const n = poly.length
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const dx = poly[j].x - poly[i].x, dy = poly[j].y - poly[i].y, len = Math.hypot(dx, dy) || 1
    const isEnd = Math.abs((dx * along.x + dy * along.y) / len) < 0.5 // edge perpendicular to the ridge
    if (isEnd) {
      push(gpos, poly[i], wallM); push(gpos, poly[j], wallM); push(gpos, top[i], zT)
      const s = 0.05 * (Math.sign((poly[i].x - c.x) * along.x + (poly[i].y - c.y) * along.y) || 1), o = (q: XY) => ({ x: q.x + along.x * s, y: q.y + along.y * s }) // just proud of the gable wall
      edgeBoard(band, o(eave[i]), zE, o(top[i]), zT); edgeBoard(band, o(top[i]), zT, o(eave[j]), zE)
    } else {
      edgeBoard(band, eave[i], zE, eave[j], zE) // sloping plane from the long edge up to the ridge
      push(pos, eave[i], zE); push(pos, eave[j], zE); push(pos, top[j], zT)
      push(pos, eave[i], zE); push(pos, top[j], zT); push(pos, top[i], zT)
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
  /** 'map': the clean light-grey map look (matte grey walls and roofs, crisp edges, no windows or colour) */
  look?: 'map'
  /** distant scenery: one plain block and roof, no wing, windows, chimney, outline or shadow, so hundreds stay cheap */
  simple?: boolean
}

// Map look: every building the same soft grey family (like a navigation map), the searched one a touch lighter.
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

/** A to-scale house: extruded walls, hip/gable roof, and (photo look, main house only) windows and a front door. */
export function buildHouse(footprint: XY[], dims: HouseDims, o: HouseOpts): THREE.Group {
  const poly = ccw(footprint)
  const r = rng(hash(o.seed))
  const map = o.look === 'map'
  // Map look: soft pastel walls and a roof tinted from the real roof in the photo, so neighbours read as different houses
  // while the whole scene stays light and calm. The searched house is the same recipe, a little lighter.
  const mapWall = new THREE.Color(MAP_WALLS[Math.floor(r() * MAP_WALLS.length)]).lerp(new THREE.Color('#ffffff'), o.main ? 0.4 : 0)
  const mapRoof = new THREE.Color(o.roofColor ?? MAP_ROOFS[Math.floor(r() * MAP_ROOFS.length)])
    .lerp(new THREE.Color('#d2d5db'), o.roofColor ? 0.16 : 0).lerp(new THREE.Color('#ffffff'), o.main ? 0.1 : 0)
  const wallColor = map ? '#' + mapWall.getHexString() : o.main ? MAIN_WALL : WALLS[Math.floor(r() * WALLS.length)]
  const roofColor = map ? '#' + mapRoof.getHexString() : o.roofColor ?? (o.main ? MAIN_ROOF : ROOFS[Math.floor(r() * ROOFS.length)])
  const surface = (color: string, side: THREE.Side = THREE.FrontSide, kind?: 'roof' | 'wall') => map ? (kind && !o.simple ? (kind === 'roof' ? slateRoof : lapSiding)(new THREE.MeshLambertMaterial({ color, side })) : new THREE.MeshLambertMaterial({ color, side })) : toon(color, side)
  const g = new THREE.Group()
  const outline = (geo: THREE.BufferGeometry, angle: number) => { // thin darker edge lines keep ridges and corners crisp on the pale grey
    if (!map || o.simple) return
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(geo, angle), new THREE.LineBasicMaterial({ color: '#a3a7b0', transparent: true, opacity: 0.55 }))
    g.add(l)
  }

  const skirt = Math.max(0, o.skirtM ?? 0)

  // ---- massing: real houses are rarely one box. A long, rectangular footprint is split into a main block plus a
  // lower side wing (garage / annex) with its own cross-running roof. The outline stays exactly the footprint.
  type Block = { poly: XY[]; wallM: number; levels: number; form?: RoofForm; wing: boolean }
  const shapeR = rng(hash(String(o.seed) + ':shape'))
  const baseForm: RoofForm | undefined = o.roof ?? (map && !o.main && poly.length === 4 && shapeR() < 0.5 ? { kind: 'gable', ridge: shapeR() < 0.8 ? 'long' : 'short' } as RoofForm : undefined)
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
  if (map && !o.simple && wantWing && rectLike && 2 * ax.halfU * frac >= 3.8 && 2 * ax.halfV >= 6.2 && 2 * ax.halfU >= 11) {
    splitU = side * ax.halfU * (1 - 2 * frac)
    const lo = Math.min(splitU, side * ax.halfU), hi = Math.max(splitU, side * ax.halfU)
    const wingWall = !o.main && dims.levels >= 2 ? STOREY_M : dims.wallM // the searched house keeps its real height
    blocks.push({ poly: rect(side > 0 ? -ax.halfU : splitU, side > 0 ? splitU : ax.halfU, -ax.halfV, ax.halfV), wallM: dims.wallM, levels: dims.levels, form: baseForm ?? { kind: 'gable', ridge: 'long' }, wing: false })
    const wingHalfU = (hi - lo) / 2
    blocks.push({ poly: rect(lo, hi, -ax.halfV, ax.halfV), wallM: wingWall, levels: wingWall < dims.wallM ? 1 : dims.levels, form: { kind: 'gable', ridge: ax.halfV >= wingHalfU ? 'long' : 'short' }, wing: true })
  } else {
    blocks.push({ poly, wallM: dims.wallM, levels: dims.levels, form: baseForm, wing: false })
  }

  const wallMat = surface(wallColor, THREE.FrontSide, 'wall'), roofMat = surface(roofColor, THREE.DoubleSide, 'roof'), gableMat = surface(wallColor, THREE.DoubleSide, 'wall')
  const boardMat = new THREE.MeshLambertMaterial({ color: '#f7f5ef', side: THREE.DoubleSide }) // eave boards, corner boards and porch
  const corners: THREE.Matrix4[] = []
  for (const b of blocks) {
    const shape = new THREE.Shape(b.poly.map(p => new THREE.Vector2(p.x, p.y)))
    const wallGeo = new THREE.ExtrudeGeometry(shape, { depth: b.wallM + skirt, bevelEnabled: false })
    wallGeo.rotateX(-Math.PI / 2) // extrusion depth -> up
    wallGeo.translate(0, -skirt, 0)
    const walls = new THREE.Mesh(wallGeo, wallMat)
    walls.castShadow = !o.simple; walls.receiveShadow = true
    g.add(walls)
    outline(wallGeo, 40)
    if (!o.simple) b.poly.forEach((p, i) => { // a white board up every outside corner
      const a = b.poly[(i + b.poly.length - 1) % b.poly.length], d = b.poly[(i + 1) % b.poly.length], ax2 = d.x - p.x, ay2 = d.y - p.y
      if ((p.x - a.x) * ay2 - (p.y - a.y) * ax2 <= 0) return
      corners.push(new THREE.Matrix4().compose(v3(p.x, p.y, b.wallM / 2), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(ay2, ax2)), new THREE.Vector3(0.16, b.wallM, 0.16)))
    })

    const parts = roofParts(b.poly) // wings of an L / T / U shaped house, each with its own roof
    const roofs = parts
      ? parts.map((part, i) => { const half = principal(part).halfV; return { poly: part, rise: clamp(0.5 * half, 0.5, dims.roofRiseM), form: (i ? { kind: 'gable', ridge: 'long' } : b.form) as RoofForm | undefined } })
      : [{ poly: b.poly, rise: dims.roofRiseM, form: b.form }]
    for (const rf of roofs) {
      const rg = roofGeometry(rf.poly, b.wallM, rf.rise, rf.form)
      const roof = new THREE.Mesh(rg.roof, roofMat)
      roof.castShadow = !o.simple; roof.receiveShadow = true
      g.add(roof)
      outline(rg.roof, 20)
      if (!o.simple) g.add(new THREE.Mesh(rg.fascia, boardMat))
      if (rg.gables) {
        const ends = new THREE.Mesh(rg.gables, gableMat)
        ends.castShadow = !o.simple; ends.receiveShadow = true
        g.add(ends)
      }
    }

    // chimney on larger blocks, standing on the roof near one end of the ridge
    const bp = principal(parts ? parts[0] : b.poly)
    if (!b.wing && !o.simple && polygonArea(b.poly) > 90) {
      const off = (r() < 0.5 ? -1 : 1) * bp.halfU * 0.45, x = bp.c.x + bp.u.x * off, y = bp.c.y + bp.u.y * off
      const h = dims.roofRiseM + 0.9
      const ch = new THREE.Mesh(new THREE.BoxGeometry(0.7, h, 0.7), map ? new THREE.MeshLambertMaterial({ color: '#b4a89f' }) : toon(r() < 0.5 ? '#94705f' : '#9a8f86'))
      ch.position.copy(v3(x, y, b.wallM + h / 2 - 0.1))
      ch.castShadow = true
      g.add(ch)
    }
  }

  if (corners.length) {
    const cm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), boardMat, corners.length)
    corners.forEach((mm, i) => cm.setMatrixAt(i, mm))
    g.add(cm)
  }

  // ---- windows on every storey, a front door and step (searched house), and a garage door on the wing.
  if (poly.length >= 3) { // every house gets windows (distant ones get windows only: no door, garage or trim)
    type Edge = { p: XY; dx: number; dy: number; len: number; nx: number; ny: number }
    const winM = reflective(new THREE.MeshLambertMaterial({ map: windowTexture() }), 'window') // dark glass so the windows read at a distance
    const trimM = new THREE.MeshLambertMaterial({ color: '#fbfaf6' }) // white frames
    const wins: THREE.Matrix4[] = [], trims: THREE.Matrix4[] = [], shrubs: THREE.Matrix4[] = []
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1)
    const place = (e: Edge, t: number, zc: number, out: number, list: THREE.Matrix4[]) => {
      const x = e.p.x + (e.dx / e.len) * t + e.nx * out, y = e.p.y + (e.dy / e.len) * t + e.ny * out
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(e.dy, e.dx))
      m.compose(v3(x, y, zc), q, s1)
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
    const onSplit = (e: Edge) => splitU !== 0 && [e.p, { x: e.p.x + e.dx, y: e.p.y + e.dy }].every(pt => Math.abs((pt.x - ax.c.x) * ax.u.x + (pt.y - ax.c.y) * ax.u.y - splitU) < 0.15)
    const doorBlock = blocks.find(b => !b.wing)!
    const door = o.detail && !o.simple ? streetFirst(edgesOf(doorBlock.poly).filter(e => !onSplit(e)), 4) : undefined
    const same = (a: Edge, b?: Edge) => !!b && a.p.x === b.p.x && a.p.y === b.p.y && a.dx === b.dx && a.dy === b.dy
    const inWall = blocks.length === 1 && !!door && door.len >= 11 && polygonArea(poly) > 110
    const garage = inWall ? door : blocks.length > 1 ? streetFirst(edgesOf(blocks[1].poly).filter(e => !onSplit(e)), 3.2) : undefined
    // When the wing takes up the whole street side, the garage moves to one end of that wall and the front door goes beside it.
    const share = inWall || (!!door && !!garage && garage.len >= 8.5 && door.nx * fr.x + door.ny * fr.y < 0.5)
    const doorWall = share ? garage : door, doorT = inWall ? 5.4 + (garage!.len - 5.4) * 0.42 : share ? garage!.len * 0.78 : (door?.len ?? 0) / 2
    const garageW = garage ? Math.min(4.6, garage.len - 1) : 0, garageT = garage ? (share ? garageW / 2 + 0.8 : garage.len / 2) : 0
    const opening = (e: Edge, t: number, w: number) => ({ x: e.p.x + (e.dx / e.len) * t, y: e.p.y + (e.dy / e.len) * t, nx: e.nx, ny: e.ny, w })
    g.userData.yard = { garage: garage && opening(garage, garageT, garageW), door: door && doorWall && opening(doorWall, doorT, 1) } satisfies Yard
    for (const b of blocks) {
      for (const e of edgesOf(b.poly)) {
        if (e.len < 2.2 || onSplit(e)) continue
        const count = Math.max(1, Math.floor((e.len - 1.4) / 3.2)), span = e.len - 2 * 1.2
        for (let f = 0; f < b.levels; f++) {
          for (let k = 0; k < count; k++) {
            const t = count === 1 ? e.len / 2 : 1.2 + (span * k) / (count - 1)
            if (f === 0 && same(e, doorWall) && Math.abs(t - doorT) < 1.5) continue // leave room for the door
            if (f === 0 && same(e, garage) && Math.abs(t - garageT) < garageW / 2 + 0.9) continue // and for the garage
            place(e, t, f * STOREY_M + 1.65, 0.03, wins)
            if (!o.simple) place(e, t, f * STOREY_M + 1.65, 0.015, trims)
            if (f === 0 && o.detail && e.nx * fr.x + e.ny * fr.y > 0.7 && r() < 0.85) place(e, t, 0, 0.65, shrubs)
          }
        }
      }
    }
    const winMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 1.4, 0.08), winM, Math.max(wins.length, 1))
    wins.forEach((mm, i) => winMesh.setMatrixAt(i, mm))
    winMesh.count = wins.length
    g.add(winMesh)
    if (trims.length) {
      const trimMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 1.7, 0.05), trimM, trims.length)
      trims.forEach((mm, i) => trimMesh.setMatrixAt(i, mm))
      g.add(trimMesh)
    }
    if (garage) { // two-car garage door facing the street, a shade darker than the wall
      const gd: THREE.Matrix4[] = []
      place(garage, garageT, 1.1, 0.04, gd)
      const gm = new THREE.Mesh(new THREE.BoxGeometry(garageW, 2.2, 0.08), new THREE.MeshLambertMaterial({ color: new THREE.Color(wallColor).lerp(new THREE.Color('#ffffff'), 0.45), map: doorTexture('garage') }))
      gm.applyMatrix4(gd[0])
      g.add(gm)
    }
    if (doorWall && door) {
      const dm: THREE.Matrix4[] = []
      place(doorWall, doorT, 1.05, 0.04, dm)
      const d = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.1, 0.08), new THREE.MeshLambertMaterial({ color: map ? '#8a5a44' : '#8a4b2d', map: doorTexture('front') }))
      d.applyMatrix4(dm[0])
      g.add(d)
      // a small porch: slab, two posts and a gabled roof (local x along the wall, z outward)
      const porch = new THREE.Group(), at: THREE.Matrix4[] = []
      place(doorWall, doorT, 0, 0, at)
      const slab = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.15, 1.6), new THREE.MeshLambertMaterial({ color: '#dcdad4' }))
      slab.position.set(0, 0.075, 0.8)
      slab.receiveShadow = true
      const top = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-1.45, 0), new THREE.Vector2(1.45, 0), new THREE.Vector2(0, 0.62)]), { depth: 1.7, bevelEnabled: false }), [boardMat, roofMat])
      top.position.set(0, 2.42, -0.05)
      top.castShadow = true
      porch.add(slab, top)
      for (const x of [-1.2, 1.2]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.4, 0.14), boardMat)
        post.position.set(x, 1.2, 1.45)
        post.castShadow = true
        porch.add(post)
      }
      porch.applyMatrix4(at[0])
      g.add(porch)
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
  return g
}
