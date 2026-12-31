import * as THREE from 'three'

/*
 * Photo-scanned surface detail (asphalt, lawn, roof slates, bark) and window / water reflections.
 *
 * The scans never set a colour. Each one is divided by its own average, so it only adds grain, cracks and relief to the
 * colour the scene already uses. `*_color.webp` is the scan, `*_relief.webp` packs its normal map (red, green) and height
 * (blue). All scans are CC0: asphalt, roof and bark from Poly Haven, grass from ambientCG (listed on the Sources tab).
 */

const FILES = ['tarmac', 'asphalt', 'grass', 'roof', 'bark'] as const
type Scan = (typeof FILES)[number]
/** Average linear colour of each scan, measured when the files were packed. */
const MEAN: Record<Scan, string> = { tarmac: 'vec3(0.0595, 0.0618, 0.0621)', asphalt: 'vec3(0.112, 0.110, 0.098)', grass: 'vec3(0.127, 0.161, 0.034)', roof: 'vec3(0.165, 0.160, 0.142)', bark: 'vec3(0.128, 0.105, 0.063)' }

const flat = (r: number, g: number, b: number) => { const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1); t.needsUpdate = true; return t }
const PLAIN = { color: flat(90, 90, 90), relief: flat(128, 128, 128) }
/** `on`: 0 until the scan is on the graphics card, then 1. Surfaces keep their plain look meanwhile, or for good if loading fails. */
const scans = {} as Record<Scan, { color: { value: THREE.Texture }; relief: { value: THREE.Texture }; on: { value: number } }>
for (const n of FILES) scans[n] = { color: { value: PLAIN.color }, relief: { value: PLAIN.relief }, on: { value: 0 } }
/** Bark and cracks only show up close, so these wait until the camera comes near (`needScan`). */
const LATER: Scan[] = ['bark', 'asphalt']

const KINDS = ['color', 'relief'] as const
type Loaded = { n: Scan; k: (typeof KINDS)[number]; t: THREE.Texture }
const asked = new Set<Scan>()
const loaded: Loaded[] = []
/** loaded, but not yet on the graphics card */
let waiting: Loaded[] = []
export function needScan(n: Scan) {
  if (asked.has(n) || typeof document === 'undefined') return
  asked.add(n)
  const loader = new THREE.TextureLoader(), base = import.meta.env.BASE_URL
  Promise.all(KINDS.map(async k => {
    const t = await loader.loadAsync(`${base}textures/${n}_${k}.webp`)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.anisotropy = 8
    if (k === 'color') t.colorSpace = THREE.SRGBColorSpace
    await (t.image as HTMLImageElement).decode?.().catch(() => { /* decoded on upload instead */ })
    return { n, k, t }
  })).then(pair => { loaded.push(...pair); waiting.push(...pair) }).catch(() => { /* the plain colours stay */ })
}
/** Puts one waiting picture on the graphics card (call once per frame: all at once would be a hitch). True when a surface got its scan. */
export function uploadScan(renderer: THREE.WebGLRenderer): boolean {
  const s = waiting.shift()
  if (!s) return false
  renderer.initTexture(s.t)
  scans[s.n][s.k].value = s.t
  if (waiting.some(w => w.n === s.n)) return false
  scans[s.n].on.value = 1
  return true
}
export const scansWaiting = () => waiting.length > 0
/** A new or restored graphics context holds no pictures yet: queue the loaded ones again. */
export function restartScans() {
  for (const n of FILES) { scans[n].color.value = PLAIN.color; scans[n].relief.value = PLAIN.relief; scans[n].on.value = 0 }
  waiting = [...loaded]
}

type Shader = THREE.WebGLProgramParametersWithUniforms
/** Adds one more shader edit to a material, keeping the edits it already has. */
export function patch<M extends THREE.Material>(m: M, key: string, f: (s: Shader) => void): M {
  const prev = m.onBeforeCompile
  m.onBeforeCompile = (s, r) => { prev.call(m, s, r); f(s) }
  const full = (m.userData.patchKey = `${m.userData.patchKey ?? ''}|${key}`)
  m.customProgramCacheKey = () => full
  return m
}

/** Uniforms and helper functions the ground shaders need for one scan. */
export function scanInputs(s: Shader, n: Scan) {
  if (!LATER.includes(n)) needScan(n)
  s.uniforms.scanColor = scans[n].color; s.uniforms.scanRelief = scans[n].relief; s.uniforms.scanReady = scans[n].on
}
export const SCAN_GLSL = `
uniform sampler2D scanColor; uniform sampler2D scanRelief; uniform float scanReady;
float scHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float scNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(scHash(i), scHash(i + vec2(1, 0)), f.x), mix(scHash(i + vec2(0, 1)), scHash(i + vec2(1, 1)), f.x), f.y); }
// The same scan read at two shifted places and blended by slow noise, so the tile's repeat does not show.
struct Tiles { vec2 a; vec2 b; float w; vec2 dx; vec2 dy; };
Tiles scTiles(vec2 uv, float k) { float l = k * 8.0, i = floor(l); Tiles t; t.a = sin(vec2(3.0, 7.0) * i); t.b = sin(vec2(3.0, 7.0) * (i + 1.0));
  t.w = smoothstep(0.25, 0.75, l - i); t.dx = dFdx(uv); t.dy = dFdy(uv); return t; }
vec3 scRead(sampler2D m, Tiles t, vec2 uv) { return mix(textureGrad(m, uv + t.a, t.dx, t.dy).rgb, textureGrad(m, uv + t.b, t.dx, t.dy).rgb, t.w); }
`

/** Lawn: blades up close, soft uneven patches from afar. Expects `gp` (ground position) and `sunDir` in scope. */
export const GRASS_GLSL = `{
  float gd = length(cameraPosition - vec3(gp.x, 0.0, gp.y)), gf = scanReady * (1.0 - smoothstep(50.0, 260.0, gd));
  Tiles gt = scTiles(gp / 2.4, scNoise(gp * 0.13));
  vec3 gc = clamp(scRead(scanColor, gt, gp / 2.4) / ${MEAN.grass}, 0.0, 2.4);
  gc = mix(vec3(dot(gc, vec3(0.45, 0.55, 0.0))), vec3(gc.rg, 1.0), 0.25);
  vec2 gn = scRead(scanRelief, gt, gp / 2.4).xy * 2.0 - 1.0;
  float patchy = 0.6 * scNoise(gp * 0.05) + 0.4 * scNoise(gp * 0.23 + 7.0);
  diffuseColor.rgb *= mix(vec3(1.0), gc * (1.0 + 0.5 * dot(gn, sunDir.xz)), 0.5 * gf) * mix(1.0, 0.93 + 0.13 * patchy, scanReady);
}`

/** Second scan for the road: the unbroken asphalt between the cracked stretches. The road is ready with this one; cracks follow when theirs is. */
export function tarmacInputs(s: Shader) {
  needScan('tarmac')
  s.uniforms.baseColor = scans.tarmac.color; s.uniforms.baseRelief = scans.tarmac.relief; s.uniforms.scanReady = scans.tarmac.on; s.uniforms.crackReady = scans.asphalt.on
}
export const TARMAC_GLSL = 'uniform sampler2D baseColor; uniform sampler2D baseRelief; uniform float crackReady;\n'

/** Asphalt with parallax occlusion mapping: the view ray is walked into the scan's height, so grain and cracks have depth. */
export const asphaltGlsl = (roadY: number) => `{
  vec3 toEye = cameraPosition - vec3(gp.x, ${roadY.toFixed(3)}, gp.y);
  float ad = length(toEye), near = scanReady * (1.0 - smoothstep(18.0, 45.0, ad));
  mat2 turn = mat2(0.79, 0.61, -0.61, 0.79); // so cracks do not run square to the scene
  vec2 uv = turn * gp / 3.6;
  float cracked = 0.8 * crackReady * smoothstep(0.7, 0.86, scNoise(gp * 0.06 + 11.0)) * (1.0 - smoothstep(14.0, 32.0, ad)); // most of the road is whole, some stretches are cracked
  Tiles at = scTiles(uv, scNoise(gp * 0.07));
  if (near > 0.0) {
    vec3 v = toEye / ad;
    vec2 slide = turn * -v.xz / max(v.y, 0.12) * (0.035 / 3.6) * near; // 3.5 cm from the top of the stones to the bottom of a crack
    float lay = 0.0, was = 0.0, h = 0.0, hWas = 0.0;
    for (int i = 0; i < 14; i++) {
      vec2 q = uv + slide * lay;
      h = 1.0 - mix(0.6 + 0.4 * textureGrad(baseRelief, q * 1.7, at.dx * 1.7, at.dy * 1.7).z, scRead(scanRelief, at, q).z, cracked);
      if (lay >= h) break;
      was = lay; hWas = h; lay += 1.0 / 14.0;
    }
    float a = hWas - was, b = lay - h;
    uv += slide * mix(was, lay, clamp(a / max(a + b, 1e-4), 0.0, 1.0));
  }
  vec3 ac = mix(texture2D(baseColor, uv * 1.7).rgb / ${MEAN.tarmac}, scRead(scanColor, at, uv) / ${MEAN.asphalt}, cracked);
  ac = clamp(ac, 0.1, 2.2);
  vec2 an = (mix(texture2D(baseRelief, uv * 1.7).xy, scRead(scanRelief, at, uv).xy, cracked) * 2.0 - 1.0) * turn;
  float worn = 0.93 + 0.14 * scNoise(gp * 0.09 + 3.0);
  diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(dot(ac, vec3(0.333))), ac, 0.5) * (1.0 + 0.7 * dot(an, sunDir.xz)), 0.85 * scanReady) * mix(1.0, worn, scanReady);
}`

const WORLD_VERT = `#include <begin_vertex>
{ vec4 wp4 = vec4(transformed, 1.0); vec3 wn3 = normal;
#ifdef USE_INSTANCING
  wp4 = instanceMatrix * wp4; wn3 = mat3(instanceMatrix) * wn3;
#endif
  sfPos = (modelMatrix * wp4).xyz; sfNor = mat3(modelMatrix) * wn3; }`
const world = (s: Shader) => {
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 sfPos; varying vec3 sfNor;').replace('#include <begin_vertex>', WORLD_VERT)
}

/** Roof slates laid along each slope, with their relief catching the sun. */
export const slateRoof = <M extends THREE.MeshLambertMaterial>(m: M): M => patch(m, 'slate', s => {
  scanInputs(s, 'roof'); world(s)
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 sfPos; varying vec3 sfNor;${SCAN_GLSL}
vec3 rfT; vec3 rfB; vec2 rfUV; float rfAmt;`)
    .replace('#include <color_fragment>', `#include <color_fragment>
{ vec3 N = normalize(sfNor); if (N.y < 0.0) N = -N;
  vec2 h = vec2(N.z, -N.x); float hl = length(h);
  rfT = hl > 0.03 ? vec3(h.x / hl, 0.0, h.y / hl) : vec3(1.0, 0.0, 0.0); rfB = cross(N, rfT);
  rfUV = vec2(dot(sfPos, rfT), dot(sfPos, rfB)) / 2.8;
  rfAmt = scanReady * mix(1.0, 0.35, smoothstep(35.0, 120.0, length(vViewPosition))) * (1.0 - smoothstep(140.0, 260.0, length(vViewPosition)));
  vec3 rc = clamp(texture2D(scanColor, rfUV).rgb / ${MEAN.roof}, 0.25, 1.9);
  diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(dot(rc, vec3(0.333))), rc, 0.35), 0.75 * rfAmt); }`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{ vec2 rn = texture2D(scanRelief, rfUV).xy * 2.0 - 1.0;
  normal = normalize(normal + (viewMatrix * vec4(rfT * rn.x + rfB * rn.y, 0.0)).xyz * 0.9 * rfAmt); }`)
})

/** Scanned bark wrapped around trunks and limbs. Fades out with distance, where it could only shimmer. */
export const scannedBark = <M extends THREE.MeshLambertMaterial>(m: M): M => patch(m, 'bark', s => {
  scanInputs(s, 'bark'); world(s)
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 sfPos; varying vec3 sfNor;${SCAN_GLSL}\nvec2 bkUV; vec3 bkT; float bkAmt;`)
    .replace('#include <color_fragment>', `#include <color_fragment>
{ bkAmt = scanReady * (1.0 - smoothstep(35.0, 90.0, length(vViewPosition)));
  bool side = abs(sfNor.x) > abs(sfNor.z);
  bkUV = (side ? sfPos.zy : sfPos.xy) / 1.1; bkT = side ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  float bl = dot(texture2D(scanColor, bkUV).rgb / ${MEAN.bark}, vec3(0.333)), bh = texture2D(scanRelief, bkUV).z;
  diffuseColor.rgb *= mix(1.0, clamp(bl, 0.25, 1.9) * (0.6 + 0.75 * bh), 0.9 * bkAmt); }`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{ vec2 bn = texture2D(scanRelief, bkUV).xy * 2.0 - 1.0;
  normal = normalize(normal + (viewMatrix * vec4(bkT * bn.x + vec3(0.0, bn.y, 0.0), 0.0)).xyz * bkAmt); }`)
})

// ---------------------------------------------------------------- reflections

/** The latest picture of the surroundings, shared by every window and pool. \`on\` is 0 until the first one is complete. */
const mirror = { cube: { value: null as THREE.CubeTexture | null }, on: { value: 0 }, sun: { value: new THREE.Vector3() }, sunCol: { value: new THREE.Color(0, 0, 0) }, lamps: { value: 0 } }
/** Sun direction and brightness for the glint in windows and water, and the lamps that come on indoors as it gets dark. */
export function setMirrorSun(dir: THREE.Vector3, elevationDeg: number, up: boolean) {
  mirror.sun.value.copy(dir)
  mirror.sunCol.value.set(elevationDeg < 18 ? '#ffd9a0' : '#fff6e0').multiplyScalar(up ? 1.6 : 0)
  mirror.lamps.value = THREE.MathUtils.clamp((1.5 - elevationDeg) / 6, 0, 1)
}

/** Glass and water mirror the neighbourhood, more strongly at a glancing angle (Fresnel), and flash where the sun hits. */
export const reflective = <M extends THREE.Material>(m: M, kind: 'window' | 'water'): M => patch(m, `mirror-${kind}`, s => {
  world(s)
  if (kind === 'window') s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float winLit;').replace('#include <begin_vertex>', `#include <begin_vertex>
{ vec4 wo = vec4(0.0, 0.0, 0.0, 1.0);
#ifdef USE_INSTANCING
  wo = instanceMatrix * wo;
#endif
  wo = modelMatrix * wo; winLit = step(0.5, fract(sin(dot(floor(wo.xyz * 4.0 + 0.5), vec3(12.99, 78.23, 37.72))) * 4375.85)); } // about half the rooms are lit`)
  Object.assign(s.uniforms, { mirLamps: mirror.lamps, mirCube: mirror.cube, mirOn: mirror.on, mirSun: mirror.sun, mirSunCol: mirror.sunCol })
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 sfPos; varying vec3 sfNor; uniform samplerCube mirCube; uniform float mirOn; uniform vec3 mirSun; uniform vec3 mirSunCol;${kind === 'window' ? ' varying float winLit; uniform float mirLamps;' : ''}`)
    .replace('#include <opaque_fragment>', `{
  vec3 V = normalize(cameraPosition - sfPos), N = ${kind === 'water' ? 'normalize(vec3(0.02 * sin(sfPos.x * 5.0 + sfPos.z * 3.1), 1.0, 0.02 * sin(sfPos.z * 6.3 - sfPos.x * 2.3)))' : 'normalize(sfNor)'};
  float glass = ${kind === 'window' ? '1.0 - smoothstep(0.55, 0.75, texture2D(map, vMapUv).r)' : '1.0'}; // not on the white glazing bars
  vec3 R = reflect(-V, N);
  float fres = ${kind === 'window' ? '0.22 + 0.68' : '0.1 + 0.75'} * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  outgoingLight = mix(outgoingLight, textureCube(mirCube, R).rgb, fres * glass * mirOn);
  outgoingLight += mirSunCol * glass * pow(clamp(dot(R, normalize(mirSun + vec3(1e-5))), 0.0, 1.0), 260.0);${kind === 'window' ? '\n  outgoingLight = mix(outgoingLight, vec3(2.1, 1.45, 0.72) * (0.75 + 0.35 * vMapUv.y), 0.92 * glass * winLit * mirLamps);' : ''}
}
#include <opaque_fragment>`)
})

/**
 * Keeps the mirror picture up to date. A new picture is drawn one cube side per frame into a spare target and swapped in
 * when all six are done, so it never causes a hitch and never reads the picture it is drawing. It waits until the scene has
 * been left alone for a moment, so dragging a slider does not draw everything again and again.
 */
const SETTLE_MS = 300
export class Mirror {
  private targets = [0, 1].map(() => new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType }))
  private cam = new THREE.CubeCamera(0.4, 900, this.targets[0])
  private draw = 0; private face = 0; private due = 0
  constructor() { mirror.cube.value = this.targets[1].texture; mirror.on.value = 0 }
  /** the scene changed: take a new picture soon (one in progress is dropped) */
  invalidate() { this.due = performance.now() + SETTLE_MS; this.face = 0 }
  /** the graphics card lost its pictures */
  reset() { mirror.on.value = 0; this.invalidate() }
  /** any picture for the shaders to be compiled against */
  get target() { return this.targets[this.draw] }
  /** True when a new picture was swapped in, so the view needs drawing. */
  step(renderer: THREE.WebGLRenderer, scene: THREE.Scene, at: THREE.Vector3, hide: THREE.Object3D[]): boolean {
    if (this.face === 0) {
      if (performance.now() < this.due) return false
      this.due = Infinity
      this.cam.position.copy(at)
      if (this.cam.coordinateSystem !== renderer.coordinateSystem) { this.cam.coordinateSystem = renderer.coordinateSystem; this.cam.updateCoordinateSystem() }
      this.cam.updateMatrixWorld(true)
    }
    const was = hide.map(o => o.visible)
    hide.forEach(o => { o.visible = false })
    renderer.setRenderTarget(this.targets[this.draw], this.face)
    renderer.render(scene, this.cam.children[this.face] as THREE.PerspectiveCamera)
    renderer.setRenderTarget(null)
    hide.forEach((o, i) => { o.visible = was[i] })
    if (++this.face < 6) return false
    this.face = 0
    mirror.cube.value = this.targets[this.draw].texture; mirror.on.value = 1
    this.draw = 1 - this.draw
    return true
  }
  dispose() { this.targets.forEach(t => t.dispose()); mirror.on.value = 0 }
}
