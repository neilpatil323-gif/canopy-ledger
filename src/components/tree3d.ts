import * as THREE from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { hash, rng } from '../lib/houseDims'
import { scannedBark } from './surfaces'
import { clamp, disposeObject } from './base3d'
import { translucent, aoGeo, contactAoMaterial } from './house3d'

// ------------------------------------------------------------------ trees

const LEAF_COLOR: Record<string, string> = {
  'live-oak': '#3f8f49', 'lacey-oak': '#5f9c72', 'cedar-elm': '#69b04a', 'shumard-oak': '#4f9f48', 'bur-oak': '#5fa84a', 'chinese-pistache': '#82bb48',
}
/** Late-November colours in Texas. Species not listed stay green. */
const FALL_COLOR: Record<string, string> = { 'cedar-elm': '#d9ac38', 'shumard-oak': '#b5432c', 'bur-oak': '#b98c42', 'lacey-oak': '#c48a4c', 'chinese-pistache': '#d3562a' }
const turn = (green: string, autumn: string | undefined, fall: number) => (autumn && fall > 0 ? '#' + new THREE.Color(green).lerp(new THREE.Color(autumn), fall).getHexString() : green)
/** Foliage colour; `fall` runs from 0 (summer) to 1 (full autumn colour). */
export const speciesLeaf = (id: string, fall = 0) => turn(LEAF_COLOR[id] ?? '#43a84b', FALL_COLOR[id], fall)
/** Greens for trees detected on the property (species unknown): varied, natural, all clearly foliage. */
export const EXISTING_LEAF = ['#4a984a', '#59a64d', '#69ad4e', '#4f9c54', '#75b352', '#478c4b']

const leafMats = new Map<string, THREE.MeshLambertMaterial>()
/** Shared foliage material in three tones (0 shadowed, 1 base, 2 sunlit) so lobes read as clustered leaves. */
function leafMat(color: string, tone: 0 | 1 | 2): THREE.MeshLambertMaterial {
  const key = `${color}:${tone}`
  let m = leafMats.get(key)
  if (!m) {
    const c = new THREE.Color(color), hsl = { h: 0, s: 0, l: 0 }
    c.getHSL(hsl)
    c.setHSL(hsl.h + (tone === 2 ? 0.015 : tone === 0 ? -0.01 : 0), hsl.s, clamp(hsl.l + (tone - 1) * 0.07, 0.15, 0.7))
    m = translucent(new THREE.MeshLambertMaterial({ color: c, vertexColors: true }))
    m.userData.shared = true
    leafMats.set(key, m)
  }
  return m
}
const leafTexs = new Map<boolean, THREE.DataTexture>()
const BROAD_LEAF = new Set(['bur-oak', 'shumard-oak'])
export const isBroadLeaf = (speciesId: string) => BROAD_LEAF.has(speciesId)
/** Greyscale leaf-cluster texture (tinted per species by the material): many small pointed leaves with midribs, transparent between. */
function leafCardTexture(broad = false): THREE.DataTexture {
  const hit = leafTexs.get(broad)
  if (hit) return hit
  const S = 256, cv = document.createElement('canvas')
  cv.width = cv.height = S
  const g = cv.getContext('2d')!
  const rr = rng(7)
  const N = broad ? 46 : 74
  for (let i = 0; i < N; i++) {
    const a = rr() * Math.PI * 2, d = Math.sqrt(rr()) * S * 0.37
    const x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d
    const len = broad ? 46 + rr() * 28 : 31 + rr() * 17, wid = len * ((broad ? 0.34 : 0.27) + rr() * 0.12), rot = a + (rr() - 0.5) * 1.8
    const v = Math.round(140 + 115 * Math.min(1, i / N + rr() * 0.35)) // later leaves lie on top and catch more light
    g.save(); g.translate(x, y); g.rotate(rot)
    g.beginPath(); g.moveTo(-len / 2, 0)
    g.quadraticCurveTo(-len * 0.05, -wid, len / 2, 0); g.quadraticCurveTo(-len * 0.05, wid, -len / 2, 0)
    g.fillStyle = `rgb(${v},${v},${v})`; g.fill()
    g.strokeStyle = 'rgba(60,60,60,0.4)'; g.lineWidth = 2
    g.beginPath(); g.moveTo(-len / 2, 0); g.lineTo(len * 0.42, 0); g.stroke()
    g.restore()
  }
  // Give the see-through pixels a leaf-like grey: with canvas black they bleed into the smaller mip levels as dark speckles.
  const px = g.getImageData(0, 0, S, S).data, data = new Uint8Array(px.length)
  for (let i = 0; i < px.length; i += 4) {
    const solid = px[i + 3] > 40
    data[i] = solid ? px[i] : 165; data[i + 1] = solid ? px[i + 1] : 165; data[i + 2] = solid ? px[i + 2] : 165; data[i + 3] = px[i + 3]
  }
  // Right around a leaf they take that leaf's own shade, or every leaf gets a pale outline up close.
  const known = new Uint8Array(S * S)
  for (let i = 0; i < S * S; i++) known[i] = px[i * 4 + 3] > 200 ? 1 : 0
  for (let pass = 0; pass < 4; pass++) {
    const was = known.slice()
    for (let i = S + 1; i < S * S - S - 1; i++) {
      if (was[i]) continue
      const k = [i - 1, i + 1, i - S, i + S].find(j => was[j])
      if (k === undefined) continue
      data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = data[k * 4]; known[i] = 1
    }
  }
  const leafTex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat)
  leafTex.colorSpace = THREE.SRGBColorSpace
  leafTex.magFilter = THREE.LinearFilter
  leafTex.minFilter = THREE.LinearMipmapLinearFilter
  leafTex.generateMipmaps = true
  leafTex.anisotropy = 4
  leafTex.needsUpdate = true
  leafTexs.set(broad, leafTex)
  return leafTex
}
/** Leaf cards are cut out by alpha; alpha-to-coverage gives the cut edges the same smooth antialiasing as solid geometry. */
const CARD_OPTS = { alphaTest: 0.4, alphaToCoverage: true, side: THREE.DoubleSide, vertexColors: true } as const
const cardMats = new Map<string, THREE.MeshLambertMaterial>()
function leafCardMat(color: string, broad: boolean): THREE.MeshLambertMaterial {
  let m = cardMats.get(color + broad)
  if (!m) {
    m = translucent(new THREE.MeshLambertMaterial({ color, map: leafCardTexture(broad), ...CARD_OPTS }))
    m.userData.shared = true
    cardMats.set(color + broad, m)
  }
  return m
}
const EXISTING_FALL = ['#d2a83c', '#bd7f3a', '#b8552f', '#a98f45', '#c9963c']
/** Whether an existing tree (species unknown) is drawn as one that drops its leaves. */
export const existingDrops = (seed: string) => hash(seed) % 10 < 7
export const existingLeaf = (seed: string, fall = 0) => turn(EXISTING_LEAF[hash(seed) % EXISTING_LEAF.length], existingDrops(seed) ? EXISTING_FALL[(hash(seed) >> 4) % EXISTING_FALL.length] : undefined, fall)

function noise3(x: number, y: number, z: number, s: number) {
  return (Math.sin(x * 3.1 + s) * Math.sin(y * 2.7 + s * 1.7) + Math.sin(z * 3.5 + s * 0.6) * Math.sin(x * 2.3 + y * 1.9 + s)) * 0.5
}

const blobCache = new Map<string, THREE.BufferGeometry>()
/**
 * Smooth rounded blob with a soft vertical light gradient baked into vertex colours (darker underneath, lighter on top).
 * Colours are neutral so one geometry serves every species (tinted by the material); geometries are shared and cached.
 */
function blob(detail: number, variant: number, amp: number): THREE.BufferGeometry {
  const key = `${detail}:${variant}:${amp}`
  const hit = blobCache.get(key)
  if (hit) return hit
  const raw = new THREE.IcosahedronGeometry(1, detail)
  raw.deleteAttribute('uv'); raw.deleteAttribute('normal') // so shared vertices merge and normals come out smooth
  const ico = mergeVertices(raw)
  const pos = ico.getAttribute('position'), col = new Float32Array(pos.count * 3)
  const s = variant * 1.7 + 0.3
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    const k = 1 + amp * noise3(x, y, z, s)
    pos.setXYZ(i, x * k, y * k, z * k)
    const l = 0.7 + 0.4 * ((y + 1) / 2)
    col[i * 3] = l; col[i * 3 + 1] = l; col[i * 3 + 2] = l
  }
  ico.setAttribute('color', new THREE.BufferAttribute(col, 3))
  ico.computeVertexNormals()
  ico.userData.shared = true
  blobCache.set(key, ico)
  return ico
}

/** Soften a foliage colour toward pale sage for the light map look (keeps it clearly green, but quieter). */
export function mutedLeaf(color: string, amount = 0.32): string {
  return '#' + new THREE.Color(color).lerp(new THREE.Color('#c4e3bc'), amount).getHexString()
}

export type TreeOpts = {
  heightM: number
  canopyM: number
  seed: string
  leafOff: boolean
  /** foliage colour */
  leaf: string
  /** large-leaved species (bur oak, Shumard oak) */
  broadLeaf?: boolean
  /** crown detail: 3 = cheap (many trees on screen), anything else = full detail (the few trees the user plants) */
  detail?: 3 | 4
  /** distant tree: fewer, coarser leaf clumps, no shadows */
  simple?: boolean
}

const BARK = '#8a6f58'
const barkMat = scannedBark(new THREE.MeshLambertMaterial({ color: BARK, vertexColors: true }))
barkMat.userData.shared = true
const twigMat = new THREE.MeshLambertMaterial({ color: '#8d7c6d', side: THREE.DoubleSide })
twigMat.userData.shared = true

/**
 * A smooth, slightly lumpy tube along a path (one radius per point) with vertical bark streaks baked into vertex colours,
 * darker toward the base. Open-ended: the ends are hidden in the ground or in the next limb. Ready to merge.
 */
function tubeGeo(path: THREE.Vector3[], radii: number[], radial: number, seed: number): THREE.BufferGeometry {
  const n = path.length, pos: number[] = [], col: number[] = [], idx: number[] = []
  const up = new THREE.Vector3(0, 1, 0), alt = new THREE.Vector3(1, 0, 0)
  for (let i = 0; i < n; i++) {
    const t = path[Math.min(n - 1, i + 1)].clone().sub(path[Math.max(0, i - 1)]).normalize()
    const nrm = new THREE.Vector3().crossVectors(t, Math.abs(t.dot(up)) > 0.9 ? alt : up).normalize()
    const bin = new THREE.Vector3().crossVectors(t, nrm)
    for (let k = 0; k < radial; k++) {
      const a = (k / radial) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a)
      const rr = radii[i] * (1 + 0.1 * noise3(ca * 1.4, i * 0.9, sa * 1.4, seed)) // knobbly, not a perfect cylinder
      pos.push(path[i].x + (nrm.x * ca + bin.x * sa) * rr, path[i].y + (nrm.y * ca + bin.y * sa) * rr, path[i].z + (nrm.z * ca + bin.z * sa) * rr)
      const streak = 0.7 + 0.3 * (0.5 + 0.5 * Math.sin(a * 6 + seed * 3 + i * 0.5)) + 0.1 * noise3(ca * 3, i * 0.6, sa * 3, seed + 2)
      const l = streak * (0.82 + 0.18 * (i / Math.max(1, n - 1)))
      col.push(l, l, l)
    }
  }
  for (let i = 0; i + 1 < n; i++) {
    for (let k = 0; k < radial; k++) {
      const a = i * radial + k, b = i * radial + ((k + 1) % radial), c = (i + 1) * radial + k, d = (i + 1) * radial + ((k + 1) % radial)
      idx.push(a, c, b, b, c, d)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  return geo
}

const CROWN_LIGHT = (y: number, depth: number, tone: number) => (0.55 + 0.5 * clamp((y + 0.35) / 1.3, 0, 1)) * (0.74 + 0.32 * clamp(depth, 0, 1)) * tone

// ---- space colonization (branch skeleton) ----
type UnitNode = { u: THREE.Vector3; parent: number }
const skelCache = new Map<string, UnitNode[]>()

/**
 * Space colonization in the unit crown ellipsoid (so one skeleton serves any tree size; it is scaled per tree).
 * Attractor points fill the crown volume (uneven outline via `lobe`); every point pulls on its nearest branch node, each
 * pulled node grows a new node toward the average pull, and points that a node gets close to are consumed. Cached by key.
 */
function unitSkeleton(key: string, tier: number, lobe: (th: number, yy: number) => number): UnitNode[] {
  const hit = skelCache.get(key)
  if (hit) return hit
  const rr = rng(hash(key))
  const nPts = [70, 200, 360][tier], maxNodes = [80, 240, 480][tier], step = [0.2, 0.14, 0.105][tier]
  let pts: THREE.Vector3[] = []
  while (pts.length < nPts) {
    const x = rr() * 2 - 1, y = rr() * 2 - 1, z = rr() * 2 - 1
    if (x * x + y * y + z * z > 1 || y < -0.5) continue // inside the ellipsoid, above the open underside
    const th = Math.atan2(z, x), l = lobe(th, y)
    pts.push(new THREE.Vector3(x * l, y, z * l))
  }
  const nodes: UnitNode[] = [{ u: new THREE.Vector3(0, -0.66, 0), parent: -1 }]
  const kill2 = (step * 1.7) ** 2
  for (let it = 0; it < 90 && pts.length && nodes.length < maxNodes; it++) {
    const sums = new Float32Array(nodes.length * 3), cnt = new Int32Array(nodes.length)
    const keep: THREE.Vector3[] = []
    for (const p of pts) {
      let best = 0, bd = Infinity
      for (let i = 0; i < nodes.length; i++) {
        const u = nodes[i].u, dx = p.x - u.x, dy = p.y - u.y, dz = p.z - u.z, d = dx * dx + dy * dy + dz * dz
        if (d < bd) { bd = d; best = i }
      }
      if (bd < kill2) continue // reached: consumed
      const inv = 1 / Math.sqrt(bd), u = nodes[best].u
      sums[best * 3] += (p.x - u.x) * inv; sums[best * 3 + 1] += (p.y - u.y) * inv; sums[best * 3 + 2] += (p.z - u.z) * inv
      cnt[best]++
      keep.push(p)
    }
    pts = keep
    const n0 = nodes.length
    let grew = false
    for (let i = 0; i < n0 && nodes.length < maxNodes; i++) {
      if (!cnt[i]) continue
      const d = new THREE.Vector3(sums[i * 3], sums[i * 3 + 1] + 0.1 * cnt[i], sums[i * 3 + 2]) // a little upward pull (phototropism)
      d.x += (rr() - 0.5) * 0.25 * cnt[i]; d.z += (rr() - 0.5) * 0.25 * cnt[i]
      if (d.lengthSq() < 1e-8) continue
      nodes.push({ u: nodes[i].u.clone().addScaledVector(d.normalize(), step), parent: i })
      grew = true
    }
    if (!grew) break
  }
  skelCache.set(key, nodes)
  return nodes
}

/** Pipe model: a branch is as thick as its children together (area-preserving, exponent ~2.4); tips are twig-thin. */
function pipeRadii(sk: UnitNode[], tipR: number, topR: number): number[] {
  const E = 2.4, acc = new Float64Array(sk.length), r = new Array<number>(sk.length).fill(tipR)
  for (let i = sk.length - 1; i >= 0; i--) {
    r[i] = acc[i] > 0 ? Math.max(tipR, acc[i] ** (1 / E)) : tipR
    if (sk[i].parent >= 0) acc[sk[i].parent] += r[i] ** E
  }
  const k = r[0] > 0 ? topR / r[0] : 1 // scale so the first branch matches the top of the trunk
  return r.map(v => Math.max(tipR * 0.8, v * k))
}

/** Tapered tube segments (parent -> child) for the whole skeleton, written straight into arrays; bark streaks in vertex colours. */
function branchGeo(nodes: THREE.Vector3[], sk: UnitNode[], radii: number[], radial: number, seed: number): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = []
  const up = new THREE.Vector3(0, 1, 0), alt = new THREE.Vector3(1, 0, 0)
  const d = new THREE.Vector3(), nrm = new THREE.Vector3(), bin = new THREE.Vector3()
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[sk[i].parent], b = nodes[i], ra = radii[sk[i].parent], rb = radii[i]
    d.subVectors(b, a)
    if (d.lengthSq() < 1e-10) continue
    d.normalize()
    nrm.crossVectors(d, Math.abs(d.dot(up)) > 0.9 ? alt : up).normalize()
    bin.crossVectors(d, nrm)
    const base = pos.length / 3
    for (const [p, rad, dark] of [[a, ra, 0.82], [b, rb, 1]] as const) {
      for (let k = 0; k < radial; k++) {
        const ang = (k / radial) * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang)
        const nx = nrm.x * ca + bin.x * sa, ny = nrm.y * ca + bin.y * sa, nz = nrm.z * ca + bin.z * sa
        pos.push(p.x + nx * rad, p.y + ny * rad, p.z + nz * rad)
        nor.push(nx, ny, nz)
        const l = (0.7 + 0.3 * (0.5 + 0.5 * Math.sin(ang * 5 + seed * 3 + i * 0.7))) * dark * (rad > 0.06 ? 0.92 : 1)
        col.push(l, l, l)
      }
    }
    for (let k = 0; k < radial; k++) {
      const a0 = base + k, b0 = base + ((k + 1) % radial), c0 = base + radial + k, d0 = base + radial + ((k + 1) % radial)
      idx.push(a0, c0, b0, b0, c0, d0)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  geo.setIndex(idx)
  return geo
}

type CrownEnv = { rad: number; vy: number; zc: number; fork: THREE.Vector3; tier: number; simple: boolean }

/** Collects leaf-cluster cards (small textured quads) into one geometry; each is shaded by its height and depth in the crown. */
class LeafCards {
  private pos: number[] = []; private nor: number[] = []; private uv: number[] = []; private col: number[] = []; private idx: number[] = []
  private q = new THREE.Quaternion(); private roll = new THREE.Quaternion(); private rt = new THREE.Vector3(); private upv = new THREE.Vector3()
  private z = new THREE.Vector3(0, 0, 1)
  private e: CrownEnv
  private r: () => number
  constructor(e: CrownEnv, r: () => number) { this.e = e; this.r = r }
  /** A card at `c` facing roughly along `face`, `size` metres across. `n` is the direction it is lit from (soft, crown-like). */
  add(c: THREE.Vector3, face: THREE.Vector3, n: THREE.Vector3, size: number, tone: number, hue: number) {
    const { e, r, q, rt, upv } = this
    q.setFromUnitVectors(this.z, face).multiply(this.roll.setFromAxisAngle(this.z, r() * 6.28))
    rt.set(1, 0, 0).applyQuaternion(q).multiplyScalar(size / 2)
    upv.set(0, 1, 0).applyQuaternion(q).multiplyScalar(size / 2)
    const vb = this.pos.length / 3
    const dep = Math.min(1.1, Math.hypot((c.x - e.fork.x) / e.rad, (c.y - e.zc) / e.vy, (c.z - e.fork.z) / e.rad))
    for (const [sx, sy, u, v] of [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]] as const) {
      const py = c.y + rt.y * sx + upv.y * sy
      this.pos.push(c.x + rt.x * sx + upv.x * sy, py, c.z + rt.z * sx + upv.z * sy)
      this.nor.push(n.x, n.y, n.z)
      this.uv.push(u, v)
      const yy = (py - e.zc) / e.vy
      const l = CROWN_LIGHT(yy, 0.25 + 0.75 * dep, tone) * (0.8 + 0.34 * clamp(dep, 0, 1)) * (1 + 0.12 * Math.max(0, yy))
      this.col.push(Math.min(1.12, l * (1 + hue)), Math.min(1.12, l), Math.min(1.12, l * (1 - hue)))
    }
    this.idx.push(vb, vb + 1, vb + 2, vb, vb + 2, vb + 3)
  }
  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    geo.setIndex(this.idx)
    return geo
  }
}

/** Leaf clusters on the twigs: tips get several, the thin branches before them a few. */
function twigCards(out: LeafCards, nodes: THREE.Vector3[], sk: UnitNode[], radii: number[], tipR: number, size0: number, e: CrownEnv, r: () => number) {
  const hasKid = new Uint8Array(sk.length)
  for (let i = 1; i < sk.length; i++) hasKid[sk[i].parent] = 1
  const spots: { i: number; n: number }[] = []
  for (let i = 1; i < nodes.length; i++) {
    if (!hasKid[i]) spots.push({ i, n: e.tier === 0 ? 2 : e.tier === 1 ? 4 : 6 })
    else if (radii[i] < tipR * 4 && i % 2 === 0) spots.push({ i, n: e.tier === 0 ? 0 : 2 })
  }
  const stride = Math.max(1, spots.reduce((s, c) => s + c.n, 0) / [80, 420, 1000][e.tier])
  const c = new THREE.Vector3(), dir = new THREE.Vector3(), face = new THREE.Vector3(), n = new THREE.Vector3()
  let acc = 0
  for (const s of spots) {
    for (let j = 0; j < s.n; j++) {
      acc += 1
      if (acc < stride) continue
      acc -= stride
      const p = nodes[s.i], size = size0 * (j === 0 ? 1.25 : 0.9) * (0.75 + r() * 0.5)
      n.set((p.x - e.fork.x) / e.rad, ((p.y - e.zc) / e.vy) * 0.8 + 0.25, (p.z - e.fork.z) / e.rad)
      dir.set(p.x - e.fork.x, p.y - e.zc, p.z - e.fork.z).normalize()
      face.set(dir.x + (r() - 0.5), dir.y + (r() - 0.5), dir.z + (r() - 0.5)).normalize()
      c.copy(p).addScaledVector(dir, size * 0.3) // nudged outward off the twig, and scattered into a leafy fringe
      c.x += (r() - 0.5) * size * 0.7; c.y += (r() - 0.5) * size * 0.7; c.z += (r() - 0.5) * size * 0.7
      out.add(c, face, n, size, 0.85 + r() * 0.3, (r() - 0.5) * 0.26)
    }
  }
}
/**
 * A realistic-looking tree, in two merged meshes (so hundreds stay cheap):
 *  - trunk and limbs: a thick, sinuous trunk that tapers upward, flares out into roots at the base, has streaked bark,
 *    and forks low into a few thick curving limbs that reach into the crown (so there is no long bare "pole");
 *  - crown: many irregular leaf clumps (noisy blobs of different sizes) packed around the limb tips and through the
 *    volume, each shaded by height and by depth into the crown, with small hue differences, so it reads as foliage with
 *    sunlit tops, shaded undersides and gaps instead of one smooth ball.
 * Everything stays inside the same ellipsoid the shade model uses (centre at 65% of height, vertical semi-axis 35% of
 * height, horizontal semi-axis canopy/2), so what you see matches what is computed.
 */
export function buildTree(o: TreeOpts): THREE.Group {
  const h = Math.max(o.heightM, 0.3), rad = Math.max(o.canopyM / 2, 0.15), leafOff = o.leafOff
  const r = rng(hash(o.seed))
  const seed = (hash(o.seed) % 1000) / 100
  const g = new THREE.Group()
  const zc = 0.65 * h, vy = 0.35 * h

  // ---- trunk and limbs (local metres, y up) ----
  const trunkR = clamp(0.028 * h + 0.07, 0.1, 0.5) // a mature 8 m tree is about 0.5 m across at the base
  const forkY = zc * (0.6 + r() * 0.16) // low fork: the limbs start inside the bottom of the crown
  const steps = o.simple ? 3 : 7
  const bend = (r() - 0.5) * 0.12 * h, bendDir = r() * Math.PI * 2, phase = r() * 6.28
  const trunkPath: THREE.Vector3[] = [], trunkRadii: number[] = []
  for (let i = 0; i <= steps; i++) {
    const s = i / steps
    const lateral = bend * s * s + 0.03 * h * Math.sin(s * 3.2 + phase) * s // gentle S-curve and lean
    trunkPath.push(new THREE.Vector3(Math.cos(bendDir) * lateral, -0.2 + (forkY + 0.2) * s, Math.sin(bendDir) * lateral))
    trunkRadii.push(trunkR * (1 - 0.42 * s) * (1 + 0.5 * Math.exp(-s * 13))) // tapering, with a root flare at the ground
  }
  const fork = trunkPath[steps]
  // the trunk runs on a little into the fork and closes there, so no sky shows between it and the first limb
  const up = fork.clone().sub(trunkPath[steps - 1]).normalize(), topR = trunkRadii[steps]
  const parts: THREE.BufferGeometry[] = [tubeGeo(
    [...trunkPath, fork.clone().addScaledVector(up, topR * 0.7), fork.clone().addScaledVector(up, topR * 1.1)],
    [...trunkRadii, topR * 0.72, topR * 0.05], o.simple ? 5 : 9, seed)]

  // ---- branches by space colonization: the crown's volume is seeded with attractor points and the branches grow toward
  // them from the fork (nearest-branch wins, points are consumed when reached), so the structure forks like a real tree ----
  const rl = rng(hash(o.seed) + 99)
  const ph1 = rl() * 6.28, ph2 = rl() * 6.28, ph3 = rl() * 6.28
  const lobe = (th: number, yy: number) => 1 + 0.2 * Math.sin(2 * th + ph1) + 0.14 * Math.sin(3 * th + ph2) + 0.09 * Math.sin(5 * th + ph3 + yy * 2) // uneven outline
  const tier = o.simple ? 0 : o.detail === 3 ? 1 : 2
  const sk = unitSkeleton(`${o.seed}|${tier}`, tier, lobe)
  const nodes = sk.map((n, i) => (i === 0 ? fork.clone() : new THREE.Vector3(n.u.x * rad + fork.x, zc + n.u.y * vy, n.u.z * rad + fork.z)))
  const tipR = clamp(trunkR * 0.05, 0.008, 0.03)
  const radii = pipeRadii(sk, tipR, trunkRadii[steps])
  parts.push(branchGeo(nodes, sk, radii, o.simple ? 3 : tier === 1 ? 4 : 5, seed))
  const wood = new THREE.Mesh(mergeGeometries(parts)!, barkMat)
  wood.castShadow = !o.simple
  g.add(wood)

  // ---- crown: merged leaf clumps in unit-ellipsoid space, then scaled to the real crown ----
  const crown = new THREE.Group()
  crown.position.y = zc
  crown.scale.set(rad, vy, rad)
  if (leafOff) {
    // bare winter crown: fine twigs fan out from the thin branches (thin slivers, one triangle each)
    const hasKid = new Uint8Array(sk.length), seg: number[] = []
    for (let i = 1; i < sk.length; i++) hasKid[sk[i].parent] = 1
    const dir = new THREE.Vector3(), tw = new THREE.Vector3(), at = new THREE.Vector3(), end = new THREE.Vector3()
    for (let i = 1; i < nodes.length; i++) {
      if (hasKid[i] && radii[i] > tipR * 4) continue
      const from = nodes[sk[i].parent], to = nodes[i], L = clamp(rad * 0.2, 0.15, 1.1)
      dir.subVectors(to, from).normalize()
      for (let k = 0; k < 7; k++) {
        at.lerpVectors(from, to, 0.3 + 0.7 * r())
        tw.set(dir.x + (r() - 0.5) * 1.5, dir.y + (r() - 0.35) * 1.3, dir.z + (r() - 0.5) * 1.5).normalize()
        end.copy(at).addScaledVector(tw, L * (0.5 + r() * 0.6))
        seg.push(at.x, at.y, at.z, end.x, end.y, end.z)
        for (let j = 0; j < 2; j++) { // each twig splits once more
          at.lerpVectors(at, end, 0.45 + 0.2 * r())
          seg.push(at.x, at.y, at.z, at.x + (tw.x + (r() - 0.5) * 1.6) * L * 0.4, at.y + (tw.y + (r() - 0.3) * 1.4) * L * 0.4, at.z + (tw.z + (r() - 0.5) * 1.6) * L * 0.4)
        }
      }
    }
    const tri = new Float32Array(seg.length / 6 * 9), w = clamp(rad * 0.0055, 0.008, 0.026)
    for (let i = 0; i < seg.length / 6; i++) {
      const [ax, ay, az, bx, by, bz] = seg.slice(i * 6, i * 6 + 6), th = r() * 6.28, cx = Math.cos(th) * w, cz = Math.sin(th) * w
      tri.set([ax - cx, ay, az - cz, ax + cx, ay, az + cz, bx, by, bz], i * 9)
    }
    const tg = new THREE.BufferGeometry()
    tg.setAttribute('position', new THREE.BufferAttribute(tri, 3))
    tg.computeVertexNormals()
    const twigs = new THREE.Mesh(tg, twigMat)
    twigs.castShadow = !o.simple
    g.add(twigs)
  } else {
    const env: CrownEnv = { rad, vy, zc, fork, tier, simple: !!o.simple }
    const cards = new LeafCards(env, r)
    const leafSize = clamp(rad * 0.25, 0.2, 1.7) * (o.simple ? 2 : tier === 1 ? 1.2 : 1)
    const count = o.simple ? 15 : o.detail === 3 ? 26 : 40
    const coat = [22, 66, 110][tier] // leaf clusters on each clump
    const clumps: THREE.BufferGeometry[] = []
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sv = new THREE.Vector3(), pv = new THREE.Vector3()
    const d = new THREE.Vector3(), c = new THREE.Vector3(), face = new THREE.Vector3(), n = new THREE.Vector3()
    const golden = Math.PI * (3 - Math.sqrt(5))
    for (let i = 0; i < count; i++) {
      // spiral through the crown volume: heights spread low to high, a mix of outer-shell and inner clumps
      const t = (i + 0.5) / count
      const yy = -0.42 + 1.4 * t + (r() - 0.5) * 0.2
      if (!o.simple && yy < 0.05 && i % 3 === 1) continue // open underside: gaps where the limbs and sky show through
      const shell = Math.sqrt(Math.max(0.05, 1 - yy * yy)) // horizontal extent of the ellipsoid at this height
      const th = i * golden + (r() - 0.5) * 0.6
      const reachR = shell * (i % 3 === 0 ? 0.25 + r() * 0.2 : 0.55 + r() * 0.3) * (i % 3 === 0 ? 1 : lobe(th, yy))
      const size = (0.2 + r() * 0.15) * (1.15 - 0.3 * Math.abs(yy)) * (o.simple ? 1.7 : 1)
      pv.set(Math.cos(th) * reachR, yy, Math.sin(th) * reachR)
      sv.set(size * (1 + (r() - 0.5) * 0.3), size * (0.78 + r() * 0.2), size * (1 + (r() - 0.5) * 0.3))
      q.setFromEuler(e.set(r() * 0.5, r() * Math.PI * 2, r() * 0.5))
      const tone = 0.84 + r() * 0.28, hue = (r() - 0.5) * 0.2
      // the clump itself is only a dim core that fills the gaps between leaves (and casts the shadow)...
      m.compose(pv, q, c.copy(sv).multiplyScalar([0.52, 0.34, 0.32][tier]))
      const geo = blob(o.simple ? 1 : 2, (hash(o.seed) + i) % 4, 0.34).clone()
      geo.applyMatrix4(m)
      const pos = geo.getAttribute('position'), col = geo.getAttribute('color') as THREE.BufferAttribute
      for (let k = 0; k < pos.count; k++) {
        const dep = Math.hypot(pos.getX(k), pos.getY(k), pos.getZ(k))
        const l = CROWN_LIGHT(pos.getY(k), dep, tone) * (0.5 + 0.2 * clamp(dep, 0, 1))
        col.setXYZ(k, l * (1 + hue), l, l * (1 - hue))
      }
      clumps.push(geo)
      // ...and what you see is a coat of leaf clusters all over it
      for (let k = 0; k < coat; k++) {
        const u = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - u * u)
        d.set(Math.cos(a) * s, u, Math.sin(a) * s)
        const ux = pv.x + d.x * sv.x, uy = pv.y + d.y * sv.y, uz = pv.z + d.z * sv.z
        if (Math.hypot(ux, uy, uz) < 0.42) continue // buried in the middle: never seen
        c.set(ux * rad, zc + uy * vy, uz * rad)
        n.set(d.x * 0.7 + ux * 0.6, d.y * 0.7 + uy * 0.5 + 0.2, d.z * 0.7 + uz * 0.6).normalize() // lit partly by its clump, partly by the whole crown
        face.set(d.x + (r() - 0.5) * 1.1, d.y + (r() - 0.5) * 1.1 + 0.15, d.z + (r() - 0.5) * 1.1).normalize()
        const top = 0.8 + 0.26 * (d.y * 0.5 + 0.5) // each clump is lighter on top than underneath, so clumps read apart
        cards.add(c, face, n, leafSize * (0.7 + r() * 0.6), tone * top * (0.92 + r() * 0.16), hue + (r() - 0.5) * 0.12)
      }
    }
    const leaves = new THREE.Mesh(mergeGeometries(clumps)!, leafMat(o.leaf, 1))
    leaves.castShadow = !o.simple
    leaves.receiveShadow = true
    crown.add(leaves)
    twigCards(cards, nodes, sk, radii, tipR, leafSize, env, r)
    const cm = new THREE.Mesh(cards.build(), leafCardMat(o.leaf, !!o.broadLeaf))
    cm.receiveShadow = true
    cm.castShadow = !o.simple // the leaves cast the shadow too, so its edge is leafy and as wide as the crown
    g.add(cm)
  }  g.add(crown)
  return g
}

// ------------------------------------------------------------------ procedural tree instancing

export type TreeInstance = {
  id: string
  pos: THREE.Vector3
  heightM: number
  canopyM: number
  /** foliage colour (multiplies the shared white crown geometry) */
  leaf: string
  /** distant tree: uses the cheap variants */
  simple: boolean
  /** leafless (winter) */
  bare?: boolean
}

export const VARIANTS = 8
const VAR_H = 10, VAR_C = 8 // the variants are built at this size and scaled per instance
type Variant = { parts: { geo: THREE.BufferGeometry; kind: 'wood' | 'twigs' | 'leaves' | 'cards' }[] }
const variantCache = new Map<string, Variant[]>()
const instLeafMats = new Map<string, THREE.MeshLambertMaterial>()
export function instMat(kind: 'leaves' | 'cards'): THREE.MeshLambertMaterial {
  let m = instLeafMats.get(kind)
  if (!m) {
    m = kind === 'leaves'
      ? translucent(new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true }))
      : translucent(new THREE.MeshLambertMaterial({ color: '#ffffff', map: leafCardTexture(), ...CARD_OPTS }))
    m.userData.shared = true
    instLeafMats.set(kind, m)
  }
  return m
}

/** A handful of procedurally different tree shapes (different seeds: lobes, limbs, clump layout), built once and cached. */
export function treeVariants(simple: boolean, bare: boolean): Variant[] {
  const key = `${simple}${bare}`, hit = variantCache.get(key)
  if (hit) return hit
  const out: Variant[] = []
  for (let i = 0; i < VARIANTS; i++) {
    const g = buildTree({ heightM: VAR_H, canopyM: VAR_C, seed: `variant${simple ? 's' : 'd'}${i}`, leafOff: bare, leaf: '#ffffff', detail: 3, simple })
    g.updateMatrixWorld(true)
    const parts: Variant['parts'] = []
    g.traverse(o => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      const geo = m.geometry.clone().applyMatrix4(m.matrixWorld) // bake the crown's own scale and offset in
      geo.userData.shared = true
      parts.push({ geo, kind: m.material === barkMat ? 'wood' : m.material === twigMat ? 'twigs' : (m.material as THREE.MeshLambertMaterial).map ? 'cards' : 'leaves' })
    })
    disposeObject(g)
    out.push({ parts })
  }
  variantCache.set(key, out)
  return out
}

/**
 * Many trees as GPU instances: each tree picks one of a few cached procedural shapes (by its id), then gets its own
 * position, turn, height/width, and a slightly different green. One draw call per variant part instead of several
 * meshes and a fresh geometry per tree. Instanced meshes carry `userData.ids` so a click (instanceId) maps back to a tree.
 */
export function buildTreeInstances(items: TreeInstance[]): THREE.Group {
  const group = new THREE.Group()
  for (const [simple, bare] of [[false, false], [true, false], [false, true], [true, true]]) {
    const set = items.filter(t => t.simple === simple && !!t.bare === bare)
    if (!set.length) continue
    const variants = treeVariants(simple, bare)
    const byVar: TreeInstance[][] = variants.map(() => [])
    for (const t of set) byVar[hash(t.id) % VARIANTS].push(t)
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color()
    variants.forEach((v, vi) => {
      const list = byVar[vi]
      if (!list.length) return
      for (const part of v.parts) {
        const mat = part.kind === 'wood' ? barkMat : part.kind === 'twigs' ? twigMat : instMat(part.kind)
        const mesh = new THREE.InstancedMesh(part.geo, mat, list.length)
        list.forEach((t, k) => {
          const rr = rng(hash(t.id) + 17)
          const w = Math.max(t.canopyM, 0.3) / VAR_C * (0.94 + rr() * 0.12), hh = Math.max(t.heightM, 0.3) / VAR_H
          q.setFromAxisAngle(up, rr() * Math.PI * 2)
          m.compose(t.pos, q, s.set(w, hh, w))
          mesh.setMatrixAt(k, m)
          if (part.kind === 'leaves' || part.kind === 'cards') {
            col.set(t.leaf)
            const hsl = { h: 0, s: 0, l: 0 }
            col.getHSL(hsl)
            col.setHSL(hsl.h + (rr() - 0.5) * 0.025, clamp(hsl.s * (0.9 + rr() * 0.2), 0, 1), clamp(hsl.l * (0.9 + rr() * 0.2), 0.08, 0.8))
            mesh.setColorAt(k, col)
          }
        })
        mesh.instanceMatrix.needsUpdate = true
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
        mesh.computeBoundingSphere()
        mesh.castShadow = !simple
        mesh.receiveShadow = part.kind === 'leaves' || part.kind === 'cards'
        mesh.userData.ids = list.map(t => t.id)
        group.add(mesh)
      }
    })
  }
  if (items.length) { // contact shadows: one instanced soft pool per tree
    const ao = new THREE.InstancedMesh(aoGeo, contactAoMaterial(), items.length)
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3()
    items.forEach((t, k) => {
      const d = Math.max(t.canopyM, 1) * 0.95
      m.compose(p.set(t.pos.x, t.pos.y + 0.12, t.pos.z), q, s.set(d, 1, d))
      ao.setMatrixAt(k, m)
    })
    ao.instanceMatrix.needsUpdate = true
    ao.computeBoundingSphere()
    ao.renderOrder = 1
    ao.castShadow = false
    ao.raycast = () => {} // never picked by clicks
    group.add(ao)
  }
  return group
}
