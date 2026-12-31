import * as THREE from 'three'
import { getSpecies } from '../data/species'
import type { Area, Building, Road } from '../lib/api'
import { CROWN_OPACITY_LEAF_OFF } from '../lib/assumptions'
import type { RoofForm } from '../lib/fitFootprint'
import { frontDirection } from '../lib/front'
import { centroid, pointInPolygon, polygonArea, type XY } from '../lib/geo'
import type { Mosaic } from '../lib/imagery'
import { sampleRoofRgb } from '../lib/roofColor'
import type { PlacedTree } from '../lib/simulate'
import type { DetectedTree } from '../lib/trees'
import {
  buildAreas, buildHouse, buildLaneLines, buildPin, buildStreetLabels, buildTree, buildTreeInstances, contactAO, densify, disposeObject, existingDrops, existingLeaf, FLAT, groundRing, houseDims, isBroadLeaf, mutedLeaf, speciesLeaf, stylizeRoof, v3,
  type HeightFn, type HouseSpec, type TreeInstance,
} from './models3d'
import { buildStreets, cutRoads, fieldAt, groundShade, lawn, ROAD_Y, roadField, setRoadField, type RoadField, type RoadUniforms } from './roads3d'
import type { HouseBody } from './view3d'
import { buildYards, type Yard } from './yard3d'

/*
 * What stands in the 3D view, in pieces that are only rebuilt when what they are made from changes.
 *
 * The map look and the satellite look are different scenes (roof colours read from the photo, ground heights), so each has
 * its own pieces. The ones not shown are kept, off the scene: switching the look or "My lot" back only puts them in again.
 */

type Piece = { home: THREE.Group; from: unknown[]; objs: THREE.Object3D[]; /** outlines of the drives and paths */ areas?: XY[][] }

export class Pieces {
  private all = new Map<string, Piece>()
  get(key: string) { return this.all.get(key) }
  /** The piece, if it was made from exactly these things. */
  fresh(key: string, from: unknown[]) {
    const p = this.all.get(key)
    return p && p.from.length === from.length && p.from.every((v, i) => Object.is(v, from[i])) ? p : undefined
  }
  /** Makes a piece unless the one there is still right. `build` may pause between steps; stopped halfway, nothing is left behind. */
  *make(key: string, home: THREE.Group, from: unknown[], build: (out: THREE.Object3D[]) => Iterable<void> | XY[][] | void): Generator<void, Piece> {
    const has = this.fresh(key, from)
    if (has) return has
    const objs: THREE.Object3D[] = []
    let done = false, areas: XY[][] | undefined
    try {
      const made = build(objs)
      if (Array.isArray(made)) areas = made
      else if (made) yield* made
      done = true
    } finally { if (!done) objs.forEach(disposeObject) }
    this.drop(key)
    const piece: Piece = { home, from, objs, areas }
    this.all.set(key, piece)
    return piece
  }
  /** Puts exactly these pieces in the scene. */
  show(keys: string[]) {
    for (const [k, p] of this.all) if (!keys.includes(k)) p.home.remove(...p.objs)
    for (const k of keys) { const p = this.all.get(k); if (p?.objs.length && p.objs[0].parent !== p.home) p.home.add(...p.objs) }
  }
  private drop(key: string) {
    const p = this.all.get(key)
    if (!p) return
    p.home.remove(...p.objs); p.objs.forEach(disposeObject)
    this.all.delete(key)
  }
  clear() { for (const k of [...this.all.keys()]) this.drop(k) }
}

export type Stage = {
  pieces: Pieces
  houseGroup: THREE.Group
  contextGroup: THREE.Group
  existingGroup: THREE.Group
  photoGroup: THREE.Group
  /** shader inputs that cut the roads into the map look's ground, and ones without any road for the satellite look */
  road: RoadUniforms
  noRoad: RoadUniforms
  field: { from: unknown[]; f: RoadField | null } | null
  maxAniso: number
  /** what the photo and the lines on it are multiplied by: white by day (`dusk`), and without it */
  daylight?: THREE.Color
}
/** The satellite look's own ground: the photo and the heights under it. */
export type Photo = { mosaic: Mosaic; hAt: HeightFn }
export type View = {
  building: XY[]; houseSpec: HouseSpec; roof?: RoofForm; front?: XY; lot?: XY[]
  neighbors: Building[]; roads: Road[]; areas?: Area[]
  /** every tree found on the photo (roads and driveways go round these) and those still drawn */
  detected: DetectedTree[]; existing: DetectedTree[]
  showExisting: boolean; canDismiss: boolean; winter: boolean; fall: number
  focus: boolean
  /** null: the map look */
  photo: Photo | null
  /** the page's font has loaded, so the street names can be drawn in it */
  font?: boolean
}

/**
 * The satellite look by the sun's height: the photo has no light of its own, so it is tinted, and the sky light over the houses
 * and trees fades with it. By day (from 16°) nothing is changed. `sun` fades to nothing where the app stops casting shade (5°).
 */
export function dusk(elDeg: number): { photo: THREE.Color; sky: THREE.Color; skyPower: number; sun: number } {
  const S = THREE.MathUtils.smoothstep, lit = S(elDeg, -9, 7), day = S(elDeg, 4, 16)
  const by = (night: string, low: string) => new THREE.Color(night).lerp(new THREE.Color(low), lit).lerp(new THREE.Color('#ffffff'), day)
  return { photo: by('#6777a8', '#dfc8b0'), sky: by('#a9b8f0', '#fff1e2'), skyPower: THREE.MathUtils.lerp(1, 2.7, lit), sun: S(elDeg, 5, 10) }
}

const RING = '#3d9a4c'
/** Foliage over the aerial photo: a little darker and greyer, so the trees sit in the picture instead of glowing. */
const photoLeaf = (color: string) => '#' + new THREE.Color(color).lerp(new THREE.Color('#4a5a3a'), 0.42).getHexString()

/** Roof colour of a footprint read from the aerial photo (undefined on the map, or if it can't be sampled). */
function roofOf(m: Mosaic | undefined, polygon: XY[]): string | undefined {
  const rgb = m && sampleRoofRgb(m, polygon)
  return rgb ? stylizeRoof(rgb) : undefined
}

const enhanced = new WeakMap<Mosaic, HTMLCanvasElement>()
/** The aerial photo with a little extra colour and contrast: the stylised, vibrant look. */
function vibrant(m: Mosaic): HTMLCanvasElement {
  let c = enhanced.get(m)
  if (!c) {
    c = document.createElement('canvas')
    c.width = m.canvas.width; c.height = m.canvas.height
    const g = c.getContext('2d')!
    g.filter = 'saturate(1.45) contrast(1.05) brightness(1.14)'
    g.drawImage(m.canvas, 0, 0)
    enhanced.set(m, c)
  }
  return c
}

/** Satellite photo draped over the terrain, plus a shadow-catcher on top so the sun's shadows fall on it. */
function buildGround(m: Mosaic, hAt: HeightFn, maxAniso: number, daylight = new THREE.Color('#ffffff')): THREE.Mesh[] {
  const tex = new THREE.CanvasTexture(vibrant(m))
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = maxAniso
  const w = m.br.x - m.tl.x, h = m.tl.y - m.br.y
  const cx = (m.tl.x + m.br.x) / 2, cy = (m.tl.y + m.br.y) / 2
  const geo = new THREE.PlaneGeometry(w, h, 160, 160).rotateX(-Math.PI / 2)
  const pos = geo.getAttribute('position')
  for (let i = 0; i < pos.count; i++) pos.setY(i, hAt(cx + pos.getX(i), cy - pos.getZ(i)) + 0.01)
  geo.computeVertexNormals()
  const photo = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }))
  photo.material.color = daylight // shared: the sun's height darkens it without building anything again
  photo.material.addEventListener('dispose', () => tex.dispose())
  photo.userData.photo = true
  photo.position.set(cx, 0, -cy)
  const catcher = new THREE.Mesh(geo, new THREE.ShadowMaterial({ opacity: 0.4 }))
  catcher.position.set(cx, 0.03, -cy)
  catcher.receiveShadow = true
  return [photo, catcher]
}

/** A ring pushed outward from its centroid by about `m` metres (good enough for the near-convex lots used here). */
export function growRing(ring: XY[], m: number): XY[] {
  const c = centroid(ring)
  return ring.map(p => { const dx = p.x - c.x, dy = p.y - c.y, l = Math.hypot(dx, dy) || 1; return { x: p.x + (dx / l) * m, y: p.y + (dy / l) * m } })
}

/** Min / max ground height under a footprint (corners + centre), so the house sits on the high side with a foundation below. */
function groundRange(poly: XY[], hAt: HeightFn) {
  const c = centroid(poly)
  let lo = hAt(c.x, c.y), hi = lo
  for (const p of poly) { const h = hAt(p.x, p.y); lo = Math.min(lo, h); hi = Math.max(hi, h) }
  return { lo, hi }
}

/** The lot: a slightly lighter lawn (map look) and a white property-line ribbon, both lying just under the sun-shadow layer so shadows still fall across them. */
function buildLot(out: THREE.Object3D[], lot: XY[], map: boolean, focus: boolean, hAt: HeightFn, road: RoadUniforms, daylight = new THREE.Color('#ffffff')) {
  if (map) {
    const tri = THREE.ShapeUtils.triangulateShape(lot.map(q => new THREE.Vector2(q.x, q.y)), [])
    const pos: number[] = []
    for (const [a, b, d] of tri) for (const i of [a, b, d]) { const q = v3(lot[i].x, lot[i].y, hAt(lot[i].x, lot[i].y) + 0.065); pos.push(q.x, q.y, q.z) }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    const plate = new THREE.Mesh(geo, lawn(new THREE.MeshBasicMaterial({ color: '#dbecc4', side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), road))
    plate.renderOrder = 1
    out.push(plate)
  }
  const W = focus ? 0.55 : 0.3, ribbon: number[] = []
  const ring = densify([...lot, lot[0]], 3)
  for (let i = 0; i + 1 < ring.length; i++) {
    const a = ring[i], b = ring[i + 1], len = Math.hypot(b.x - a.x, b.y - a.y) || 1
    const nx = (-(b.y - a.y) / len) * (W / 2), ny = ((b.x - a.x) / len) * (W / 2)
    const P = (x: number, y: number) => v3(x, y, hAt(x, y) + 0.075)
    const q0 = P(a.x + nx, a.y + ny), q1 = P(a.x - nx, a.y - ny), q2 = P(b.x - nx, b.y - ny), q3 = P(b.x + nx, b.y + ny)
    for (const q of [q0, q1, q2, q0, q2, q3]) ribbon.push(q.x, q.y, q.z)
  }
  const rg = new THREE.BufferGeometry()
  rg.setAttribute('position', new THREE.Float32BufferAttribute(ribbon, 3))
  const line = new THREE.Mesh(rg, cutRoads(new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), road))
  if (!map) line.material.color = daylight
  line.renderOrder = 2
  out.push(line)
}

/** Stands a built house on its ground, ready to be clicked and to step out of the camera's way. */
function settle(out: THREE.Object3D[], house: THREE.Group, poly: XY[], y: number, map: boolean) {
  house.position.y = y
  const body: HouseBody = { poly, top: new THREE.Box3().setFromObject(house).max.y }
  house.userData.body = body
  house.traverse(o => { o.userData.solid = true })
  out.push(house)
  if (!map) return
  const shade = groundShade(poly)
  shade.userData.body = body // hidden together with its house, or an empty footprint stays on the lawn
  out.push(shade)
}

function* buildNeighbors(out: THREE.Object3D[], v: View, hAt: HeightFn): Generator<void> {
  const hub = hubOf(v.building)
  for (const b of v.neighbors) {
    if (b.polygon.length < 3) continue
    const a = polygonArea(b.polygon)
    if (a < 6 || a > 4000) continue
    const { lo, hi } = groundRange(b.polygon, hAt), q = centroid(b.polygon), away = Math.hypot(q.x - hub.x, q.y - hub.y)
    // doors, garages and porches only on homes: not on sheds or detached garages
    const h = buildHouse(b.polygon, houseDims(b.polygon, { levels: b.levels, heightM: b.heightM }, b.id), { detail: away < 70 && a >= 60 && !b.outbuilding, seed: b.id, skirtM: hi - lo + 0.3, roofColor: roofOf(v.photo?.mosaic, b.polygon), roof: b.roof, front: frontDirection(b.polygon, b.address, v.roads), look: 'map', simple: away > 130 })
    settle(out, h, b.polygon, hi, !v.photo)
    yield
  }
}

/** Trees already there: instanced (a few cached procedural shapes, one draw call per shape part), the ones that can be clicked away with a ring. */
function buildExisting(out: THREE.Object3D[], v: View, hAt: HeightFn) {
  const sat = !!v.photo, hub = hubOf(v.building)
  const ringMat = new THREE.MeshBasicMaterial({ color: sat ? '#d4ff4a' : RING, side: THREE.DoubleSide, toneMapped: false, transparent: true, opacity: sat ? 0.7 : 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 }) // the offset beats the lot plate's, which would swallow it
  // "my lot" view: only trees whose trunk stands on the lot (a metre of slack so a tree on the line still counts)
  const near = v.focus && v.lot && v.lot.length > 2 ? growRing(v.lot, 1) : null
  const items: TreeInstance[] = []
  for (const t of v.existing) {
    if (near && !pointInPolygon(t, near)) continue
    const far = Math.hypot(t.x - hub.x, t.y - hub.y) > 100 // distant trees: cheap model, no ring
    const pos = v3(t.x, t.y, hAt(t.x, t.y)), leaf = existingLeaf(t.id, v.fall)
    items.push({ id: t.id, pos, heightM: t.heightM, canopyM: t.crownM, leaf: sat ? photoLeaf(leaf) : mutedLeaf(leaf, 0.22), simple: far, bare: v.winter && existingDrops(t.id) })
    if (far || !v.canDismiss) continue
    const r = Math.max(t.crownM / 2, 0.8)
    const ring = groundRing(t.x, t.y, r * 0.96, r * 0.96 + (sat ? 0.2 : 0.16), hAt, 0.14, 48, ringMat)
    ring.castShadow = false
    out.push(ring)
  }
  out.push(buildTreeInstances(items))
}

/** The chosen house: how far things are is measured from here, not from the searched point (which can be 100 m away). */
export const hubOf = (building: XY[]): XY => (building.length > 2 ? centroid(building) : { x: 0, y: 0 })

/**
 * Makes every piece this view needs and does not have yet, a step at a time, and says which to show. `areas`: outlines of
 * the drives and front paths (null: this look draws none).
 */
export function* furnish(c: Stage, v: View): Generator<void, { keys: string[]; areas: XY[][] | null }> {
  const map = !v.photo, look = map ? 'map' : 'sat', hAt = v.photo?.hAt ?? FLAT, m = v.photo?.mosaic, { pieces } = c
  const keys: string[] = []
  const make = (key: string, home: THREE.Group, from: unknown[], build: Parameters<Pieces['make']>[3]) => { keys.push(key); return pieces.make(key, home, from, build) }

  if (m) yield* make('photo', c.photoGroup, [m, hAt], function* (out) { yield; vibrant(m); yield; out.push(...buildGround(m, hAt, c.maxAniso, c.daylight)) })

  const { lot } = v
  if (lot && lot.length > 2) yield* make(`lot:${look}:${v.focus}`, c.houseGroup, [lot, hAt], out => buildLot(out, lot, map, v.focus, hAt, map ? c.road : c.noRoad, c.daylight))
  const house = v.building.length > 2 ? yield* make(`house:${look}`, c.houseGroup, [v.building, v.houseSpec, v.roof, v.front, hAt, m], out => {
    const { lo, hi } = groundRange(v.building, hAt), dims = houseDims(v.building, v.houseSpec)
    settle(out, buildHouse(v.building, dims, { detail: true, seed: 'main', main: true, skirtM: hi - lo + 0.3, roofColor: roofOf(m, v.building), roof: v.roof, front: v.front, look: 'map' }), v.building, hi, map)
    if (map) { // red pin on the searched house, like the destination marker on a navigation map
      const ctr = centroid(v.building), pin = buildPin(hi + dims.ridgeM + 0.6)
      pin.position.x = ctr.x; pin.position.z = -ctr.y
      pin.userData.pin = true
      out.push(pin)
    }
  }) : undefined
  yield
  const near = v.focus ? undefined : yield* make(`near:${look}`, c.contextGroup, [v.building, v.neighbors, v.roads, hAt, m], out => buildNeighbors(out, v, hAt)) // "my lot" view: only the chosen house, no neighbouring buildings

  if (v.showExisting) yield* make(`trees:${look}:${v.focus}`, c.existingGroup, [v.existing, v.canDismiss, v.winter, v.fall, v.building, v.focus && v.lot, hAt], out => buildExisting(out, v, hAt))
  yield
  if (!map) return { keys, areas: null }

  // map look: parks and water, then roads sunk below the lawn with a curb along each edge
  if (v.areas?.length) yield* make('areas', c.contextGroup, [v.areas], out => { out.push(buildAreas(v.areas!, (mat, grass) => (grass ? lawn : cutRoads)(mat, c.road))) })
  if (c.field?.from[0] !== v.roads || c.field.from[1] !== v.detected) {
    c.field = { from: [v.roads, v.detected], f: v.roads.length ? roadField(v.roads, v.detected) : null }
    setRoadField(c.road, c.field.f)
  }
  const { f } = c.field
  if (!f) return { keys, areas: [] }
  const lanes = v.roads.filter(r => !r.disc)
  yield* make('lanes', c.contextGroup, [f, v.font], out => {
    const names = buildStreetLabels(lanes, undefined, v.detected.flatMap(t => [t, { ...t, x: t.x - 0.33 * t.heightM, y: t.y + 0.62 * t.heightM }])) // from the opening view a crown also hides the ground behind it
    names.userData.names = true
    for (const o of names.children) { const mat = (o as THREE.Mesh).material as THREE.MeshBasicMaterial; mat.addEventListener('dispose', () => mat.map?.dispose()) }
    out.push(buildLaneLines(lanes, f.medians, ROAD_Y + 0.02, names), names)
  })
  // The curbs dip where a drive crosses, and only the drives of the houses shown are drawn, so "my lot" has its own.
  const madeOf = [f, v.building, v.neighbors, v.detected, house]
  const streets = yield* make(`streets:${v.focus}`, c.contextGroup, [...madeOf, near], out => {
    const box = (b: XY[]) => ({ b, x0: Math.min(...b.map(q => q.x)), x1: Math.max(...b.map(q => q.x)), y0: Math.min(...b.map(q => q.y)), y1: Math.max(...b.map(q => q.y)) })
    const solid = [v.building, ...v.neighbors.map(b => b.polygon)].filter(b => b.length > 2).map(box)
    const blocked = (q: XY) => v.detected.some(t => Math.abs(t.x - q.x) < 0.7 && Math.abs(t.y - q.y) < 0.7)
      || solid.some(s => q.x > s.x0 && q.x < s.x1 && q.y > s.y0 && q.y < s.y1 && pointInPolygon(q, s.b))
    const yards = [...(house?.objs ?? []), ...(near?.objs ?? [])].flatMap(o => (o.userData.yard ? [o.userData.yard as Yard] : []))
    const { mesh, dip, areas } = buildYards(yards, q => fieldAt(f, q.x, q.y), ROAD_Y, blocked)
    if (mesh) out.push(mesh)
    out.push(buildStreets(f, c.road, dip))
    return areas
  })
  const whole = v.focus && pieces.fresh('streets:false', [...madeOf, pieces.get('near:map')]) // the neighbours' drives are still there when "my lot" hides them
  return { keys, areas: (whole || streets).areas ?? [] }
}

/** The same, all at once. */
export function furnishNow(c: Stage, v: View) {
  const it = furnish(c, v)
  for (;;) { const r = it.next(); if (r.done) return r.value }
}

// ---------------------------------------------------------------- planted trees

type Held = { g: THREE.Group; shape: string; /** size it was built at */ h: number; c: number; toH: number; toC: number; leaf: string; opts: Omit<Parameters<typeof buildTree>[0], 'heightM' | 'canopyM' | 'leaf'> }
const meshesOf = (g: THREE.Object3D) => { const out: THREE.Mesh[] = []; g.traverse(o => { if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh) }); return out }
const AO_Y = 0.12

const tints = new Map<string, THREE.Material[]>()
/** The materials a tree of this colour is made of, in the order of its meshes. Trees share them, so a tiny sample tree tells. */
function tintOf(leaf: string, broadLeaf: boolean): THREE.Material[] {
  const key = leaf + broadLeaf
  let t = tints.get(key)
  if (!t) {
    const g = buildTree({ heightM: 1, canopyM: 1, seed: 'tint', leafOff: false, broadLeaf, leaf, simple: true })
    t = meshesOf(g).map(m => m.material as THREE.Material)
    disposeObject(g)
    tints.set(key, t)
  }
  return t
}

/**
 * The trees the user planted. A tree is only built again when it is a different tree. While its size changes (the year
 * slider) the one there is stretched, and `refine` then builds it at its true size; a new colour only swaps materials.
 */
export class Planted {
  readonly group = new THREE.Group()
  private have = new Map<string, Held>()

  update(trees: PlacedTree[], dimOf: Map<string, { heightM: number; canopyM: number; opacity: number }>, fall: number, sat: boolean, hAt: HeightFn) {
    const gone = new Set(this.have.keys())
    for (const t of trees) {
      const sp = getSpecies(t.speciesId), d = dimOf.get(t.id)
      if (!sp || !d) continue
      const leafOff = sp.leaf === 'deciduous' && d.opacity <= CROWN_OPACITY_LEAF_OFF, shape = `${sp.id}:${leafOff}`, green = speciesLeaf(sp.id, fall)
      const leaf = sat ? photoLeaf(green) : mutedLeaf(green, 0.18)
      gone.delete(t.id)
      let q = this.have.get(t.id)
      if (!q) {
        q = { g: new THREE.Group(), shape: '', h: 0, c: 0, toH: 0, toC: 0, leaf, opts: { seed: t.id, leafOff, broadLeaf: isBroadLeaf(sp.id) } }
        q.g.userData.treeId = t.id
        this.have.set(t.id, q); this.group.add(q.g)
      }
      q.toH = Math.max(d.heightM, 0.3); q.toC = Math.max(d.canopyM, 0.3)
      if (q.shape !== shape) { q.shape = shape; q.opts = { seed: t.id, leafOff, broadLeaf: isBroadLeaf(sp.id) }; q.leaf = leaf; this.build(q) }
      else if (q.leaf !== leaf) { q.leaf = leaf; if (!leafOff) this.recolour(q) }
      const kh = q.toH / q.h, kc = q.toC / q.c
      q.g.scale.set(kc, kh, kc)
      q.g.children[q.g.children.length - 1].position.y = AO_Y / kh // the soft pool under it stays just above the lawn
      q.g.position.copy(v3(t.x, t.y, hAt(t.x, t.y)))
    }
    for (const id of gone) { const { g } = this.have.get(id)!; this.group.remove(g); disposeObject(g); this.have.delete(id) }
  }
  /** Builds one stretched tree at its true size. False when none is left. */
  refine(): boolean {
    for (const q of this.have.values()) if (q.toH !== q.h || q.toC !== q.c) { this.build(q); return true }
    return false
  }
  private build(q: Held) {
    const was = [...q.g.children]
    const made = buildTree({ ...q.opts, heightM: q.toH, canopyM: q.toC, leaf: q.leaf })
    q.g.remove(...was); was.forEach(disposeObject)
    q.g.add(...made.children, contactAO(q.toC / 2)) // into the same group: it may be under the pointer
    q.g.scale.setScalar(1)
    q.h = q.toH; q.c = q.toC
  }
  private recolour(q: Held) {
    const tint = tintOf(q.leaf, !!q.opts.broadLeaf), meshes = meshesOf(q.g).slice(0, -1) // the last one is the pool under it
    if (meshes.length === tint.length) meshes.forEach((m, i) => { m.material = tint[i] })
    else this.build(q)
  }
}
