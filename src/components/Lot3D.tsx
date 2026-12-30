import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { getSpecies } from '../data/species'
import type { Area, Building, Road } from '../lib/api'
import { CROWN_OPACITY_LEAF_OFF } from '../lib/assumptions'
import { centroid, pointInPolygon, polygonArea, type LatLng, type XY } from '../lib/geo'
import { loadMosaic, type Mosaic } from '../lib/imagery'
import type { RoofForm } from '../lib/fitFootprint'
import { sampleRoofRgb } from '../lib/roofColor'
import type { PlacedTree } from '../lib/simulate'
import type { SunPosition } from '../lib/solar'
import { loadTerrain, type Terrain } from '../lib/terrain'
import type { DetectedTree } from '../lib/trees'
import { isBroadLeaf, numberBadge,
  buildAreas, buildHouse, MAP_COLORS, buildPin, buildLaneLines, buildStreetLabels, buildTree, buildTreeInstances, contactAO, densify, disposeObject, existingDrops, existingLeaf, FLAT, houseDims, mutedLeaf, rng,
  orientedExtent, speciesLeaf, stylizeRoof, v3,
  type HeightFn, type HouseSpec, type TreeInstance,
} from './models3d'
import { buildStreets, cutRoads, fieldAt, groundShade, lawn, ROAD_Y, roadField, roadUniforms, setRoadField, setRoadSun, type RoadUniforms } from './roads3d'
import { followView, homeSun, SunBeams, type HomeSun } from './sunlight'
import { Mirror, setMirrorSun } from './surfaces'
import { buildYards, type Yard } from './yard3d'
import { frontDirection } from '../lib/front'

export type TreeDimView = { id: string; heightM: number; canopyM: number; opacity: number }

type Props = {
  origin: LatLng
  building: XY[]
  houseSpec: HouseSpec
  /** roof form of the searched house (gable / hip and ridge axis), read from the aerial photo */
  roof?: RoofForm
  neighbors: Building[]
  roads: Road[]
  /** parks and water (map look only) */
  areas?: Area[]
  lot?: XY[]
  /** true when the lot outline is an estimate from the surrounding buildings and roads, not a surveyed parcel */
  lotEstimated?: boolean
  /** "my lot" view: only the chosen house and its lot are shown (neighbouring buildings and trees outside the lot are hidden) */
  focus?: boolean
  /** true: satellite photo look; false: the clean light-grey map look */
  imagery: boolean
  /** direction from the searched house to its street (x east, y north) */
  front?: XY
  trees: PlacedTree[]
  dims: TreeDimView[]
  /** trees already on the property, detected from imagery (dismissed ones are already removed) */
  existing: DetectedTree[]
  showExisting: boolean
  /** existing trees can be clicked away (they come from detection): shows the rings that say so */
  canDismiss: boolean
  /** Dec to Feb: most existing trees are drawn leafless */
  winter: boolean
  /** autumn colour, 0 to 1 */
  fall: number
  sun: SunPosition
  sunUp: boolean
  selectedTreeId: string | null
  autoRotate: boolean
  /** bump to re-frame the camera */
  resetKey: number
  onAddTree: (p: XY) => void
  onMoveTree: (id: string, p: XY) => void
  /** why a tree cannot stand here, or null when it can */
  blockedReason: (p: XY) => string | null
  onSelectTree: (id: string | null) => void
  onDismissExisting: (id: string) => void
  onImageryError?: (msg: string) => void
  /** the outlines of the drives and front paths drawn, so the app can keep trees off them (empty when none are drawn) */
  onYards?: (areas: XY[][]) => void
}

type Ctx = {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
  houseGroup: THREE.Group
  contextGroup: THREE.Group
  treesGroup: THREE.Group
  /** selection ring(s) of planted trees, separate so selecting does not rebuild the trees */
  ringGroup: THREE.Group
  existingGroup: THREE.Group
  satellite: THREE.Group | null
  photo: THREE.Mesh | null
  sunLight: HomeSun
  /** what windows and pools reflect */
  mirror: Mirror
  /** street names lying on the roads */
  streetNames: THREE.Group | null
  /** direction to the sun, and its height in degrees (-90 when it is down) */
  toSun: THREE.Vector3
  sunDeg: number
  hemi: THREE.HemisphereLight
  sky: THREE.CanvasTexture | null
  /** the map look's cloudy sky, painted once and reused */
  mapSky: ReturnType<typeof mapSkyTexture> | null
  ground: THREE.Mesh
  /** shared shader inputs that cut the roads into the ground and light their curbs */
  road: RoadUniforms
  /** map look: a transparent plane that only shows the sun's shadows, drawn over the flat ground, roads and parks */
  mapShadow: THREE.Mesh
  /** preview circle under the pointer (or moved with the keyboard) where a click would plant */
  ghost: THREE.Mesh
  /** the red marker over the searched house: shrinks as the camera gets close, so it stays a marker */
  pin: THREE.Object3D | null
}

const GROUND = '#bfe58f' // lawn green seen beyond the edge of the satellite photo
// The map look (light grey like a navigation map): everything is flat unlit colour, shadows come from one catcher plane.
const MAP = { ground: MAP_COLORS.grass, sky: '#eaf0e6', ring: '#3d9a4c', ringSelected: '#2f7d4f' }

/** Vertical sky gradient that follows the sun: blue day, warm low sun, navy night. Also gives the horizon haze colour. */
function skyTexture(elDeg: number): { tex: THREE.CanvasTexture; horizon: THREE.Color } {
  const mix = (a: string, b: string, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), THREE.MathUtils.clamp(t, 0, 1))
  const t = THREE.MathUtils.clamp(elDeg / 22, 0, 1), n = THREE.MathUtils.clamp((elDeg + 8) / 8, 0, 1)
  const top = mix('#0e1530', mix('#7f9fcf', '#7db4e4', t).getStyle(), n), horizon = mix('#2a3558', mix('#f6d6b8', '#dfeef6', t).getStyle(), n)
  const c = document.createElement('canvas')
  c.width = 4; c.height = 256
  const g = c.getContext('2d')!
  const grd = g.createLinearGradient(0, 0, 0, 256)
  grd.addColorStop(0, top.getStyle()); grd.addColorStop(0.55, mix(top.getStyle(), horizon.getStyle(), 0.7).getStyle()); grd.addColorStop(1, horizon.getStyle())
  g.fillStyle = grd
  g.fillRect(0, 0, 4, 256)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return { tex, horizon }
}

/** Map-look sky: a subtle light blue fading to a pale horizon, with a few soft low-contrast clouds (wraps all the way round). */
function mapSkyTexture(): { tex: THREE.CanvasTexture; horizon: THREE.Color } {
  const W = 2048, H = 1024, horizon = new THREE.Color('#e4eef4')
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const g = c.getContext('2d')!
  const grd = g.createLinearGradient(0, 0, 0, H / 2)
  grd.addColorStop(0, '#a8cbe8'); grd.addColorStop(0.6, '#c9dff0'); grd.addColorStop(1, horizon.getStyle())
  g.fillStyle = grd
  g.fillRect(0, 0, W, H / 2)
  g.fillStyle = horizon.getStyle()
  g.fillRect(0, H / 2, W, H / 2)
  const r = rng(7)
  const puff = (x: number, y: number, rx: number, ry: number, a: number) => {
    g.save()
    g.translate(x, y); g.scale(rx, ry)
    const rg = g.createRadialGradient(0, 0, 0, 0, 0, 1)
    rg.addColorStop(0, `rgba(255,255,255,${a})`); rg.addColorStop(0.55, `rgba(255,255,255,${a * 0.45})`); rg.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = rg
    g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill()
    g.restore()
  }
  for (let i = 0; i < 14; i++) { // 14 small clouds spread around the sky, each a clump of overlapping soft puffs
    const cx = (i + r() * 0.6) * (W / 14), cy = H * (0.33 + r() * 0.13), s = 0.9 + r() * 0.8
    for (let k = 0; k < 6; k++) {
      const x = cx + (k - 2.5) * 38 * s + r() * 20, y = cy + (r() - 0.5) * 14 * s, rx = (60 + r() * 50) * s, ry = (16 + r() * 10) * s
      for (const side of [-W, 0, W]) puff(x + side, y, rx, ry, 0.7) // drawn past both edges, so a cloud there wraps round without a seam
    }
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.mapping = THREE.EquirectangularReflectionMapping
  return { tex, horizon }
}

/** Foliage over the aerial photo: a little darker and greyer, so the trees sit in the picture instead of glowing. */
const photoLeaf = (color: string) => '#' + new THREE.Color(color).lerp(new THREE.Color('#4a5a3a'), 0.42).getHexString()
const ftIn = (m: number) => `${Math.round(m * 3.28084)} ft`
const sqft = (m2: number) => `${(Math.round((m2 * 10.7639) / 10) * 10).toLocaleString('en-US')} ft²`

/** Whole-scene tint for the map look: none by day, warm when the sun is low, blue-grey once it is down. */
function dayTint(elDeg: number): string {
  const white = new THREE.Color('#ffffff'), warm = new THREE.Color('#ffeedb'), night = new THREE.Color('#8492c4')
  const c = elDeg >= 5 ? warm.lerp(white, THREE.MathUtils.clamp((elDeg - 5) / 17, 0, 1)) : night.lerp(warm, THREE.MathUtils.clamp((elDeg + 7) / 12, 0, 1))
  return '#' + c.getHexString()
}

/** Roof colour of a footprint read from the aerial photo (undefined until the photo is loaded or if it can't be sampled). */
function roofOf(m: Mosaic | null, polygon: XY[]): string | undefined {
  if (!m) return undefined
  const rgb = sampleRoofRgb(m, polygon)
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
function buildGround(m: Mosaic, hAt: HeightFn, maxAniso: number): { group: THREE.Group; photo: THREE.Mesh } {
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
  photo.position.set(cx, 0, -cy)
  const catcher = new THREE.Mesh(geo, new THREE.ShadowMaterial({ opacity: 0.4 }))
  catcher.position.set(cx, 0.03, -cy)
  catcher.receiveShadow = true
  const group = new THREE.Group()
  group.add(photo, catcher)
  return { group, photo }
}

function frameCamera(c: Ctx, building: XY[], lot: XY[] | undefined, hAt: HeightFn, focus = false) {
  const focusLot = focus && lot && lot.length > 2
  const pts = focusLot ? lot : building.length ? building : lot ?? [{ x: 0, y: 0 }]
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y)
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 10)
  // neighbourhood view: far enough back to see the whole block; my-lot view: close enough that the lot fills the frame
  const dist = focusLot ? Math.max(50, span * 2.25) : Math.max(112, span * 6.6)
  const target = focusLot ? v3(cx, cy, hAt(cx, cy) + 1.5) : v3(cx, cy + 10, hAt(cx, cy) + 2) // aim a little beyond the house so it sits slightly below centre with more neighbourhood around it
  c.controls.target.copy(target)
  const polar = THREE.MathUtils.degToRad(focusLot ? 52 : 47), az = THREE.MathUtils.degToRad(28)
  c.camera.position.set(target.x + dist * Math.sin(polar) * Math.sin(az), target.y + dist * Math.cos(polar), target.z + dist * Math.sin(polar) * Math.cos(az))
  c.controls.update()
}

/** A ring pushed outward from its centroid by about `m` metres (good enough for the near-convex lots used here). */
function growRing(ring: XY[], m: number): XY[] {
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

function clearGroup(g: THREE.Group) {
  for (const ch of [...g.children]) { g.remove(ch); disposeObject(ch) }
}

export default function Lot3D(p: Props) {
  const host = useRef<HTMLDivElement>(null)
  const compass = useRef<HTMLDivElement>(null)
  const ctx = useRef<Ctx | null>(null)
  const cb = useRef(p)
  /** the chosen house: how far things are is measured from here, not from the searched point (which can be 100 m away) */
  const hub = useRef<XY>({ x: 0, y: 0 })
  useEffect(() => { cb.current = p; hub.current = p.building.length > 2 ? centroid(p.building) : { x: 0, y: 0 } })

  // --- terrain (only meaningful under the satellite photo) ---
  const originKey = `${p.origin.lat.toFixed(6)},${p.origin.lng.toFixed(6)}`
  const [loaded, setLoaded] = useState<{ key: string; t: Terrain | null } | null>(null)
  const [mosaic, setMosaic] = useState<Mosaic | null>(null) // the aerial photo, once loaded: roof colours are read from it
  const [moreInfo, setMoreInfo] = useState(false) // extra notes in the info card (hidden by default so the scene stays visible)
  const photo = p.imagery ? mosaic : null
  useEffect(() => {
    if (!p.imagery) return
    let cancelled = false
    loadTerrain(p.origin).then(t => { if (!cancelled) setLoaded({ key: originKey, t }) }).catch(() => { if (!cancelled) setLoaded({ key: originKey, t: null }) })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.imagery, originKey])
  const terrain = p.imagery && loaded?.key === originKey ? loaded.t : null
  const hAt: HeightFn = useMemo(() => (terrain ? terrain.heightAt : FLAT), [terrain])
  /** the ground height under the camera is read inside the animation loop, which is set up once */
  const camFloor = useRef<HeightFn>(FLAT)
  useEffect(() => { camFloor.current = hAt }, [hAt])

  const info = useMemo(() => {
    if (p.building.length < 3) return null
    const d = houseDims(p.building, p.houseSpec), e = orientedExtent(p.building)
    return { d, area: polygonArea(p.building), longM: e.longM, shortM: e.shortM }
  }, [p.building, p.houseSpec])
  const lotInfo = useMemo(() => {
    if (!p.lot || p.lot.length < 3) return null
    const e = orientedExtent(p.lot), grown = growRing(p.lot, 1)
    return { area: polygonArea(p.lot), longM: e.longM, shortM: e.shortM, trees: p.existing.filter(t => pointInPolygon(t, grown)).length }
  }, [p.lot, p.existing])

  // --- one-time scene, renderer, controls, input ---
  useEffect(() => {
    const el = host.current!
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.domElement.style.background = '#000' // leaf edges leave the canvas slightly see-through; the white page behind would give every leaf a pale outline
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap // (PCFSoft was removed from three; PCF honours shadow.radius for soft edges)
    renderer.shadowMap.autoUpdate = false // redrawn only when the sun or something in the scene changes
    renderer.toneMapping = THREE.NeutralToneMapping // keeps saturated colours true while taming highlights
    renderer.toneMappingExposure = 1
    el.prepend(renderer.domElement)
    renderer.domElement.style.display = 'block'
    renderer.domElement.setAttribute('aria-label', '3D view of the property. Drag to rotate, scroll to zoom, click the ground to plant a tree, drag a planted tree to move it. Keyboard: arrow keys rotate, plus and minus zoom, Shift with arrow keys moves the planting circle, Enter plants there.')
    renderer.domElement.setAttribute('role', 'application')
    renderer.domElement.tabIndex = 0

    const scene = new THREE.Scene()
    scene.fog = new THREE.Fog('#d6efff', 140, 430) // distant ground melts into a bright haze
    const camera = new THREE.PerspectiveCamera(34, 1, 0.5, 4000)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.maxPolarAngle = Math.PI / 2 - 0.03
    controls.minDistance = 4
    controls.maxDistance = 520
    controls.autoRotateSpeed = 1.2
    controls.screenSpacePanning = false // sliding the view follows the ground, so the camera can never end up under it
    renderer.domElement.style.touchAction = 'pan-y' // phones: swiping up and down scrolls the page, sideways turns the view, two fingers zoom

    const hemi = new THREE.HemisphereLight('#ffffff', '#f2f6e6', 2.7)
    scene.add(hemi)
    const small = window.matchMedia('(pointer: coarse)').matches || renderer.capabilities.maxTextureSize < 8192 // phones and older graphics chips
    const sunLight = homeSun(small ? 2048 : 3072)
    scene.add(sunLight)

    const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 64).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: GROUND }))
    ground.position.y = -0.04
    ground.receiveShadow = true
    scene.add(ground)

    const mapShadow = new THREE.Mesh(new THREE.PlaneGeometry(800, 800).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.2, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 })) // depthWrite off so the labels and roads under it are not hidden; the offset must beat the lot plate's, or shadows vanish on the lot
    mapShadow.position.y = 0.1
    mapShadow.renderOrder = 3
    mapShadow.receiveShadow = true
    mapShadow.visible = false
    scene.add(mapShadow)

    const houseGroup = new THREE.Group(), contextGroup = new THREE.Group(), treesGroup = new THREE.Group(), ringGroup = new THREE.Group(), existingGroup = new THREE.Group()
    scene.add(houseGroup, contextGroup, treesGroup, ringGroup, existingGroup)

    const ghost = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.5, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#15803d', transparent: true, opacity: 0.9, side: THREE.DoubleSide, toneMapped: false, depthTest: false }))
    ghost.visible = false
    ghost.renderOrder = 5
    scene.add(ghost)

    const c: Ctx = { renderer, scene, camera, controls, houseGroup, contextGroup, treesGroup, ringGroup, existingGroup, satellite: null, photo: null, sunLight, mirror: new Mirror(), streetNames: null, toSun: new THREE.Vector3(0, 1, 0), sunDeg: -90, hemi, sky: null, mapSky: null, ground, road: roadUniforms(), mapShadow, ghost, pin: null }
    ctx.current = c
    const beams = small ? null : new SunBeams()

    const resize = () => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1
      renderer.setSize(w, h, false)
      renderer.domElement.style.width = '100%'
      renderer.domElement.style.height = '100%'
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(el)

    const mirrorAt = new THREE.Vector3(0, 2.5, 0)
    // Up close, a neighbour's house standing between you and what you are looking at steps aside.
    const sight = new THREE.Ray(), hitAt = new THREE.Vector3()
    const inTheWay = (box: THREE.Box3) => {
      const d = camera.position.distanceTo(controls.target)
      if (d > 80) return false
      sight.origin.copy(camera.position); sight.direction.subVectors(controls.target, camera.position).normalize()
      return !!sight.intersectBox(box, hitAt) && hitAt.distanceTo(camera.position) < d
    }
    // On a slow graphics card, draw fewer pixels rather than fewer frames.
    let lastFrame = 0, frames = 0, slow = 0
    const keepSmooth = (now: number) => {
      const dt = now - lastFrame
      lastFrame = now
      if (dt > 250) { frames = slow = 0; return } // just loaded something, or came back to the tab
      frames++
      if (dt > 30) slow++
      if (frames < 60) return
      if (slow > 40 && renderer.getPixelRatio() > 0.7) { renderer.setPixelRatio(Math.max(0.7, renderer.getPixelRatio() * 0.8)); resize() }
      frames = slow = 0
    }
    renderer.setAnimationLoop(now => {
      if (!el.clientWidth) return // hidden (another tab is showing): skip drawing
      keepSmooth(now)
      const far = Math.hypot(controls.target.x, controls.target.z)
      if (far > 250) { // stay over the part of the map that is loaded
        const k = 250 / far - 1, dx = controls.target.x * k, dz = controls.target.z * k
        controls.target.x += dx; controls.target.z += dz; camera.position.x += dx; camera.position.z += dz
      }
      controls.update()
      // on sloping ground the camera must never dip under the terrain (the photo ground is one-sided and the scene would flip)
      const floor = camFloor.current(camera.position.x, -camera.position.z) + 1.2
      if (camera.position.y < floor) { camera.position.y = floor; controls.update() } // update again so damping does not keep pulling it back down
      for (const g of [contextGroup, houseGroup]) for (const o of g.children) { // never show a house from the inside
        const box = o.userData.box as THREE.Box3 | undefined
        if (box) o.visible = !box.containsPoint(camera.position) && !(g === contextGroup && inTheWay(box))
      }
      if (c.streetNames) { // keep street names the right way up from every side
        const e = camera.matrixWorld.elements
        for (const o of c.streetNames.children) {
          const a = o.userData.turn as number, along = Math.cos(a) * e[0] - Math.sin(a) * e[2] // text direction against the screen's right
          if (Math.abs(along) > 0.15) o.rotation.y = along < 0 ? a + Math.PI : a
          const up = (camera.position.y - o.position.y) / camera.position.distanceTo(o.position) // seen edge-on a name is only a white smear
          ;((o as THREE.Mesh).material as THREE.Material).opacity = THREE.MathUtils.smoothstep(up, 0.24, 0.4)
        }
      }
      for (const o of ringGroup.children) if ((o as THREE.Sprite).isSprite) o.scale.setScalar(camera.position.distanceTo(o.position) * 0.026)
      if (c.pin) c.pin.scale.setScalar(THREE.MathUtils.clamp(camera.position.distanceTo(c.pin.position) / 115, 0.12, 1.5))
      if (followView(sunLight, controls.target, camera.position.distanceTo(controls.target))) renderer.shadowMap.needsUpdate = true
      else if (renderer.shadowMap.needsUpdate) c.mirror.invalidate() // the sun or something in the scene changed
      renderer.render(scene, camera)
      const labels = [ringGroup, ghost, ...(c.pin ? [c.pin] : [])]
      beams?.render(renderer, scene, camera, c.toSun, c.sunDeg, labels)
      c.mirror.step(renderer, scene, mirrorAt, [...labels, ...houseGroup.children.filter(o => o.userData.box)])
      if (compass.current) {
        const deg = Math.round(THREE.MathUtils.radToDeg(controls.getAzimuthalAngle()))
        if (compass.current.dataset.deg !== String(deg)) {
          compass.current.dataset.deg = String(deg)
          compass.current.style.transform = `rotate(${deg}deg)`
          for (const el of compass.current.querySelectorAll('[data-letter]')) el.setAttribute('transform', `rotate(${-deg} ${el.getAttribute('data-letter')})`) // letters stay upright
        }
      }
    })

    // Pointer: click selects / removes / plants, dragging a planted tree moves it, hovering previews where a click would plant.
    const ray = new THREE.Raycaster()
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
    const aim = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect()
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera)
    }
    const groundAt = (exact: boolean): THREE.Vector3 | null => {
      const hit = exact && c.photo ? ray.intersectObject(c.photo, false)[0]?.point : undefined
      return hit ?? ray.ray.intersectPlane(groundPlane, new THREE.Vector3())
    }
    const shown = (o: THREE.Object3D | null) => { while (o && o.visible) o = o.parent; return !o } // a house that has stepped aside must not catch clicks
    const idOf = (o: THREE.Object3D | null, key: string) => { while (o && o.userData[key] == null) o = o.parent; return o }
    const showGhost = (x: number, y: number, z: number) => {
      ghost.position.set(x, y + 0.2, z)
      ;(ghost.material as THREE.MeshBasicMaterial).depthTest = !c.photo // hidden behind houses, except over terrain, which can rise above it
      ;(ghost.material as THREE.MeshBasicMaterial).color.set(cb.current.blockedReason({ x, y: -z }) ? '#dc2626' : '#15803d')
      ghost.visible = true
    }
    let down: { x: number; y: number; t: number } | null = null
    let drag: { id: string; tree: THREE.Object3D; dx: number; dz: number; moved: boolean } | null = null
    let hoverFrame = 0
    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY, t: performance.now() }
      ghost.visible = false
      if (e.button !== 0) return
      aim(e)
      const first = ray.intersectObjects([treesGroup, houseGroup, contextGroup], true).find(h => (h.object as THREE.Mesh).isMesh && h.object.castShadow !== false && shown(h.object))
      const tree = first && idOf(first.object, 'treeId'), at = tree && groundAt(false)
      if (!tree || !at) return
      drag = { id: tree.userData.treeId as string, tree, dx: tree.position.x - at.x, dz: tree.position.z - at.z, moved: false }
      controls.enabled = false
    }
    const onMove = (e: PointerEvent) => {
      if (drag && down) {
        if (!drag.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 5) return
        aim(e)
        const at = groundAt(false)
        if (!at) return
        drag.moved = true
        drag.tree.position.x = at.x + drag.dx; drag.tree.position.z = at.z + drag.dz
        ringGroup.visible = false
        renderer.shadowMap.needsUpdate = true
        showGhost(drag.tree.position.x, drag.tree.position.y, drag.tree.position.z)
        return
      }
      if (e.pointerType !== 'mouse' || e.buttons || hoverFrame) return
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0
        aim(e)
        const at = groundAt(false)
        if (at && Math.hypot(at.x - hub.current.x, at.z + hub.current.y) < 90) showGhost(at.x, at.y, at.z); else ghost.visible = false
      })
    }
    const endDrag = () => { drag = null; controls.enabled = true; ringGroup.visible = true }
    const onLeave = () => { ghost.visible = false }
    const onCancel = () => { down = null; if (drag) { const d = drag; endDrag(); cb.current.onMoveTree(d.id, { x: NaN, y: NaN }) } } // put it back
    const onUp = (e: PointerEvent) => {
      if (drag) {
        const d = drag
        endDrag(); down = null
        if (d.moved) cb.current.onMoveTree(d.id, { x: d.tree.position.x, y: -d.tree.position.z })
        else cb.current.onSelectTree(d.id)
        return
      }
      if (!down || e.button !== 0) return
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t
      down = null
      if (moved > 5 || dt > 600) return
      aim(e)
      const hit = ray.intersectObjects([existingGroup, houseGroup, contextGroup], true)
        .find(h => (h.object as THREE.Mesh).isMesh && (h.object as THREE.Mesh).castShadow !== false && shown(h.object))
      if (hit) {
        const ids = hit.object.userData.ids as string[] | undefined // instanced existing trees: the instance index says which one
        if (ids && hit.instanceId != null) cb.current.onDismissExisting(ids[hit.instanceId])
        else if (hit.object.userData.solid) cb.current.onAddTree({ x: hit.point.x, y: -hit.point.z }) // refused with a message that says why
        return
      }
      const pt = groundAt(true)
      if (pt && Math.hypot(pt.x - hub.current.x, pt.z + hub.current.y) < 90) cb.current.onAddTree({ x: pt.x, y: -pt.z })
    }
    // Keyboard: arrows turn, +/- zoom, Shift+arrows move the planting circle, Enter plants.
    const spot = new THREE.Vector3(-14, 0, 0)
    const onKey = (e: KeyboardEvent) => {
      const dir = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[e.key]
      if (dir && e.shiftKey) { // relative to the way you are looking
        const f = new THREE.Vector3().subVectors(controls.target, camera.position).setY(0).normalize(), rt = new THREE.Vector3(-f.z, 0, f.x)
        spot.addScaledVector(rt, dir[0]).addScaledVector(f, dir[1])
        showGhost(spot.x, 0, spot.z)
      } else if (dir) {
        const off = camera.position.clone().sub(controls.target), s = new THREE.Spherical().setFromVector3(off)
        s.theta += dir[0] * 0.12; s.phi = THREE.MathUtils.clamp(s.phi - dir[1] * 0.08, 0.05, controls.maxPolarAngle)
        camera.position.copy(controls.target).add(off.setFromSpherical(s))
      } else if (e.key === '+' || e.key === '=' || e.key === '-') {
        const off = camera.position.clone().sub(controls.target).multiplyScalar(e.key === '-' ? 1.12 : 0.89)
        off.setLength(THREE.MathUtils.clamp(off.length(), controls.minDistance, controls.maxDistance))
        camera.position.copy(controls.target).add(off)
      } else if (e.key === 'Enter') {
        if (ghost.visible) cb.current.onAddTree({ x: ghost.position.x, y: -ghost.position.z }); else showGhost(spot.x, 0, spot.z)
      } else return
      e.preventDefault()
    }
    const cv = renderer.domElement
    cv.addEventListener('pointerdown', onDown)
    cv.addEventListener('pointermove', onMove)
    cv.addEventListener('pointerup', onUp)
    cv.addEventListener('pointerleave', onLeave)
    cv.addEventListener('pointercancel', onCancel)
    cv.addEventListener('keydown', onKey)
    cv.addEventListener('blur', onLeave)

    return () => {
      renderer.setAnimationLoop(null)
      ro.disconnect()
      cancelAnimationFrame(hoverFrame)
      controls.dispose()
      c.sky?.dispose(); c.mapSky?.tex.dispose(); c.road.tex.value.dispose(); c.mirror.dispose(); beams?.dispose()
      disposeObject(scene)
      renderer.dispose()
      renderer.domElement.remove()
      ctx.current = null
    }
  }, [])

  // --- the searched house, lot outline, scale figure ---
  useEffect(() => {
    const c = ctx.current!
    c.renderer.shadowMap.needsUpdate = true
    clearGroup(c.houseGroup)
    c.pin = null
    const map = !p.imagery
    if (p.lot && p.lot.length > 2) {
      // lot plate (map look: a slightly lighter lawn tone so the property reads as its own piece of ground) and a white
      // property-line ribbon, both lying just under the sun-shadow layer so shadows still fall across them
      const lotPoly = p.lot
      if (map) {
        const tri = THREE.ShapeUtils.triangulateShape(lotPoly.map(q => new THREE.Vector2(q.x, q.y)), [])
        const pos: number[] = []
        for (const [a, b, d] of tri) for (const i of [a, b, d]) { const q = v3(lotPoly[i].x, lotPoly[i].y, hAt(lotPoly[i].x, lotPoly[i].y) + 0.065); pos.push(q.x, q.y, q.z) }
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
        const plate = new THREE.Mesh(geo, lawn(new THREE.MeshBasicMaterial({ color: '#dbecc4', side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), c.road))
        plate.renderOrder = 1
        c.houseGroup.add(plate)
      }
      const W = p.focus ? 0.55 : 0.3, ribbon: number[] = []
      const ring = densify([...lotPoly, lotPoly[0]], 3)
      for (let i = 0; i + 1 < ring.length; i++) {
        const a = ring[i], b = ring[i + 1], len = Math.hypot(b.x - a.x, b.y - a.y) || 1
        const nx = (-(b.y - a.y) / len) * (W / 2), ny = ((b.x - a.x) / len) * (W / 2)
        const P = (x: number, y: number) => v3(x, y, hAt(x, y) + 0.075)
        const q0 = P(a.x + nx, a.y + ny), q1 = P(a.x - nx, a.y - ny), q2 = P(b.x - nx, b.y - ny), q3 = P(b.x + nx, b.y + ny)
        for (const q of [q0, q1, q2, q0, q2, q3]) ribbon.push(q.x, q.y, q.z)
      }
      const rg = new THREE.BufferGeometry()
      rg.setAttribute('position', new THREE.Float32BufferAttribute(ribbon, 3))
      const line = new THREE.Mesh(rg, cutRoads(new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), c.road))
      line.renderOrder = 2
      c.houseGroup.add(line)
    }
    if (p.building.length > 2) {
      const { lo, hi } = groundRange(p.building, hAt)
      const dims = houseDims(p.building, p.houseSpec)
      const house = buildHouse(p.building, dims, { detail: true, seed: 'main', main: true, skirtM: hi - lo + 0.3, roofColor: roofOf(photo, p.building), roof: p.roof, front: p.front, look: 'map' })
      house.position.y = hi
      house.userData.box = new THREE.Box3().setFromObject(house)
      house.traverse(o => { o.userData.solid = true })
      c.houseGroup.add(house)
      if (map) c.houseGroup.add(groundShade(p.building))
      if (map) { // red pin on the searched house, like the destination marker on a navigation map
        const ctr = centroid(p.building)
        const pin = buildPin(hi + dims.ridgeM + 0.6)
        pin.position.x = ctr.x; pin.position.z = -ctr.y
        c.pin = pin
        c.houseGroup.add(pin)
      }
    }
  }, [p.building, p.houseSpec, p.roof, p.front, p.lot, p.focus, p.imagery, hAt, photo])

  // --- neighbouring buildings and roads (context only) ---
  const streets = useMemo(() => (!p.imagery && p.roads.length ? roadField(p.roads, p.existing) : null), [p.imagery, p.roads, p.existing])
  useEffect(() => {
    const c = ctx.current!
    c.renderer.shadowMap.needsUpdate = true
    clearGroup(c.contextGroup)
    c.streetNames = null
    let yardAreas: XY[][] = []
    const yards: Yard[] = c.houseGroup.children.flatMap(o => (o.userData.yard ? [o.userData.yard as Yard] : []))
    for (const b of p.focus ? [] : p.neighbors) { // "my lot" view: only the chosen house, no neighbouring buildings
      if (b.polygon.length < 3) continue
      const a = polygonArea(b.polygon)
      if (a < 6 || a > 4000) continue
      const { lo, hi } = groundRange(b.polygon, hAt)
      const away = (() => { const q = centroid(b.polygon), h0 = hub.current; return Math.hypot(q.x - h0.x, q.y - h0.y) })()
      // doors, garages and porches only on homes: not on sheds or detached garages
      const h = buildHouse(b.polygon, houseDims(b.polygon, { levels: b.levels, heightM: b.heightM }, b.id), { detail: away < 70 && polygonArea(b.polygon) >= 60 && !b.outbuilding, seed: b.id, skirtM: hi - lo + 0.3, roofColor: roofOf(photo, b.polygon), roof: b.roof, front: frontDirection(b.polygon, b.address, p.roads), look: 'map', simple: away > 130 })
      h.position.y = hi
      h.userData.box = new THREE.Box3().setFromObject(h)
      h.traverse(o => { o.userData.solid = true })
      c.contextGroup.add(h)
      if (h.userData.yard) yards.push(h.userData.yard as Yard)
      if (!p.imagery) {
        const shade = groundShade(b.polygon)
        shade.userData.box = h.userData.box // hidden together with its house, or an empty footprint stays on the lawn
        c.contextGroup.add(shade)
      }
    }
    if (!p.imagery) { // map look: parks and water, then roads sunk below the lawn with a curb along each edge
      if (p.areas?.length) c.contextGroup.add(buildAreas(p.areas, (m, grass) => (grass ? lawn : cutRoads)(m, c.road)))
      if (streets) {
        const solid = [p.building, ...p.neighbors.map(b => b.polygon)].filter(b => b.length > 2).map(b => ({ b, x0: Math.min(...b.map(q => q.x)), x1: Math.max(...b.map(q => q.x)), y0: Math.min(...b.map(q => q.y)), y1: Math.max(...b.map(q => q.y)) }))
        const blocked = (q: XY) => p.existing.some(t => Math.abs(t.x - q.x) < 0.7 && Math.abs(t.y - q.y) < 0.7)
          || solid.some(s => q.x > s.x0 && q.x < s.x1 && q.y > s.y0 && q.y < s.y1 && pointInPolygon(q, s.b))
        const { mesh, dip, areas } = buildYards(yards, q => fieldAt(streets, q.x, q.y), ROAD_Y, blocked)
        if (mesh) c.contextGroup.add(mesh)
        yardAreas = areas
        const lanes = p.roads.filter(r => !r.disc)
        c.streetNames = buildStreetLabels(lanes, ROAD_Y + 0.03)
        c.contextGroup.add(buildStreets(streets, c.road, dip), buildLaneLines(lanes, streets.medians, ROAD_Y + 0.02, c.streetNames), c.streetNames)
      }
    }
    setRoadField(c.road, streets)
    cb.current.onYards?.(yardAreas)
  }, [p.building, p.houseSpec, p.roof, p.front, p.neighbors, p.roads, p.areas, p.existing, p.imagery, streets, p.focus, hAt, photo])

  // --- planted trees (rebuilt only when a tree, its size or its leaves change, not on every sun step) ---
  const dimsKey = p.dims.map(d => `${d.id}:${d.heightM.toFixed(2)}:${d.canopyM.toFixed(2)}:${d.opacity}`).join('|')
  const dimOf = useMemo(() => new Map(p.dims.map(d => [d.id, d])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dimsKey])
  useEffect(() => {
    const c = ctx.current!
    c.renderer.shadowMap.needsUpdate = true
    clearGroup(c.treesGroup)
    for (const t of p.trees) {
      const sp = getSpecies(t.speciesId), d = dimOf.get(t.id)
      if (!sp || !d) continue
      const leafOff = sp.leaf === 'deciduous' && d.opacity <= CROWN_OPACITY_LEAF_OFF
      const g = buildTree({ heightM: d.heightM, canopyM: d.canopyM, seed: t.id, leafOff, broadLeaf: isBroadLeaf(sp.id), leaf: p.imagery ? photoLeaf(speciesLeaf(sp.id, p.fall)) : mutedLeaf(speciesLeaf(sp.id, p.fall), 0.18) })
      g.userData.treeId = t.id
      g.add(contactAO(d.canopyM / 2))
      g.position.copy(v3(t.x, t.y, hAt(t.x, t.y)))
      c.treesGroup.add(g)
    }
  }, [p.trees, dimOf, p.imagery, p.fall, hAt])

  // --- ring around the selected planted tree, and a numbered badge over every one ---
  useEffect(() => {
    const c = ctx.current!
    c.renderer.shadowMap.needsUpdate = true
    clearGroup(c.ringGroup)
    c.ringGroup.visible = true
    p.trees.forEach((q, i) => {
      const dq = dimOf.get(q.id)
      if (!dq) return
      const b = numberBadge(i + 1, q.id === p.selectedTreeId)
      b.position.copy(v3(q.x, q.y, hAt(q.x, q.y) + dq.heightM + 1.4))
      c.ringGroup.add(b)
    })
    const t = p.trees.find(q => q.id === p.selectedTreeId), d = t && dimOf.get(t.id)
    if (!t || !d) return
    const r = Math.max(d.canopyM / 2, 0.4)
    const ring = new THREE.Mesh(new THREE.RingGeometry(r + 0.2, r + 0.45, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: p.imagery ? '#ffffff' : MAP.ringSelected, side: THREE.DoubleSide, toneMapped: false, transparent: true, opacity: 0.95, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 }))
    ring.position.copy(v3(t.x, t.y, hAt(t.x, t.y) + 0.12))
    ring.renderOrder = 4
    c.ringGroup.add(ring)
  }, [p.trees, dimOf, p.selectedTreeId, p.imagery, hAt])
  // --- existing trees (detected from the photo): every one is highlighted with a lime ring ---
  useEffect(() => {
    const c = ctx.current!
    c.renderer.shadowMap.needsUpdate = true
    clearGroup(c.existingGroup)
    if (!p.showExisting) return
    const ringMat = new THREE.MeshBasicMaterial({ color: p.imagery ? '#d4ff4a' : MAP.ring, side: THREE.DoubleSide, toneMapped: false, transparent: true, opacity: p.imagery ? 0.7 : 0.6 })
    // "my lot" view: only trees whose trunk stands on the lot (a metre of slack so a tree on the line still counts)
    const onLot = (t: XY) => !p.focus || !p.lot || p.lot.length < 3 || pointInPolygon(t, growRing(p.lot, 1))
    const items: TreeInstance[] = []
    for (const t of p.existing) {
      if (!onLot(t)) continue
      const far = Math.hypot(t.x - hub.current.x, t.y - hub.current.y) > 100 // distant trees: cheap model, no ring
      const pos = v3(t.x, t.y, hAt(t.x, t.y))
      items.push({ id: t.id, pos, heightM: t.heightM, canopyM: t.crownM, leaf: p.imagery ? photoLeaf(existingLeaf(t.id, p.fall)) : mutedLeaf(existingLeaf(t.id, p.fall), 0.22), simple: far, bare: p.winter && existingDrops(t.id) })
      if (far || !p.canDismiss) continue
      const r = Math.max(t.crownM / 2, 0.8)
      const ring = new THREE.Mesh(new THREE.RingGeometry(r * 0.96, r * 0.96 + (p.imagery ? 0.2 : 0.16), 48).rotateX(-Math.PI / 2), ringMat)
      ring.position.set(pos.x, pos.y + 0.14, pos.z)
      ring.castShadow = false
      c.existingGroup.add(ring)
    }
    c.existingGroup.add(buildTreeInstances(items)) // instanced: a few cached procedural shapes, one draw call per shape part
  }, [p.existing, p.showExisting, p.canDismiss, p.winter, p.fall, p.imagery, p.focus, p.lot, hAt])

  // --- sun, sky ---
  useEffect(() => {
    const c = ctx.current!
    c.renderer.shadowMap.needsUpdate = true
    const el = THREE.MathUtils.degToRad(p.sun.elevationDeg), az = THREE.MathUtils.degToRad(p.sun.azimuthDeg)
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el))
    c.sunLight.position.copy(dir.clone().multiplyScalar(150))
    c.toSun.copy(dir); c.sunDeg = p.sunUp ? p.sun.elevationDeg : -90
    setMirrorSun(dir, p.sun.elevationDeg, p.sunUp)
    c.sunLight.shadow.intensity = p.sunUp ? 1 : 0 // dimmed, never hidden: hiding a light makes every material recompile (a visible freeze at sunset)
    setRoadSun(c.road, dir, p.sunUp)
    c.sunLight.color.set(p.sun.elevationDeg < 18 ? '#ffe3c2' : '#fffaf0')
    const fog = c.scene.fog as THREE.Fog
    c.sky?.dispose(); c.sky = null
    if (p.imagery) {
      c.sunLight.intensity = p.sunUp ? THREE.MathUtils.clamp(0.5 + p.sun.elevationDeg / 55, 0.5, 1.4) : 0
      c.hemi.intensity = p.sunUp ? 2.7 : 1.0
      const { tex, horizon } = skyTexture(p.sun.elevationDeg)
      c.sky = tex
      c.scene.background = tex
      fog.color.copy(horizon); fog.near = 200; fog.far = 560
      c.ground.material = c.ground.userData.lawn ??= new THREE.MeshLambertMaterial({ color: GROUND })
    } else { // map look: a calm pale backdrop the map fades into, soft light, shadows from the sun
      c.sunLight.intensity = p.sunUp ? THREE.MathUtils.clamp(1.1 + p.sun.elevationDeg / 70, 1.1, 2.0) : 0
      c.hemi.intensity = p.sunUp ? 2.3 : 1.7
      const { tex, horizon } = (c.mapSky ??= mapSkyTexture())
      c.sky = tex
      c.scene.background = tex
      fog.color.copy(horizon); fog.near = 320; fog.far = 820
      c.ground.material = c.ground.userData.flat ??= lawn(new THREE.MeshBasicMaterial({ color: MAP.ground, toneMapped: false }), c.road)
    }
    c.mapShadow.visible = !p.imagery
    ;(c.mapShadow.material as THREE.ShadowMaterial).opacity = p.sunUp ? 0.3 * THREE.MathUtils.clamp((p.sun.elevationDeg - 3) / 9, 0.25, 1) : 0
  }, [p.sun.elevationDeg, p.sun.azimuthDeg, p.sunUp, p.imagery])

  // --- satellite ground (photo draped over the terrain) ---
  useEffect(() => {
    const c = ctx.current!
    c.renderer.shadowMap.needsUpdate = true
    if (c.satellite) { c.scene.remove(c.satellite); disposeObject(c.satellite); c.satellite = null; c.photo = null }
    if (!p.imagery) return
    let cancelled = false
    loadMosaic(p.origin)
      .then(m => {
        if (cancelled) return
        const ground = buildGround(m, hAt, c.renderer.capabilities.getMaxAnisotropy())
        c.satellite = ground.group; c.photo = ground.photo; c.scene.add(ground.group); c.renderer.shadowMap.needsUpdate = true
        setMosaic(m)
      })
      .catch(err => { if (!cancelled) p.onImageryError?.((err as Error).message) })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.imagery, originKey, hAt])

  // --- camera framing (when the property changes or on "Reset view") ---
  useEffect(() => { frameCamera(ctx.current!, p.building, p.lot, hAt, p.focus) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [originKey, p.resetKey, p.focus, p.lot])

  useEffect(() => { ctx.current!.controls.autoRotate = p.autoRotate }, [p.autoRotate])

  const src = info && ({ 'osm-height': 'height from map data', 'osm-levels': 'stories from map data', assumed: 'height assumed: not in map data' } as const)[info.d.source]
  return (
    <div ref={host} className="relative h-full w-full select-none">
      {!p.imagery && <div className="pointer-events-none absolute inset-0 mix-blend-multiply" style={{ background: dayTint(p.sun.elevationDeg) }} aria-hidden />}
      <div className="pointer-events-none absolute left-3 top-[4.25rem] z-10 sm:top-12 max-w-[min(17rem,calc(100%-1.5rem))] rounded-lg bg-white/95 text-xs leading-snug text-stone-600 shadow-sm ring-1 ring-stone-200">
        <button type="button" onClick={() => setMoreInfo(v => !v)} aria-expanded={moreInfo} className="pointer-events-auto flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left tabular-nums text-stone-700 hover:bg-stone-50">
          <span>{info && <><b className="font-semibold text-stone-900">House</b> {sqft(info.area)}</>}{info && lotInfo && ' · '}{lotInfo && <><b className="font-semibold text-stone-900">Lot</b> {p.lotEstimated ? '≈ ' : ''}{sqft(lotInfo.area)}</>}{!info && !lotInfo && 'About this view'}</span>
          <svg viewBox="0 0 12 12" className={`h-3 w-3 shrink-0 text-stone-500 transition-transform ${moreInfo ? 'rotate-180' : ''}`} aria-hidden><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="sr-only">{moreInfo ? 'Hide details' : 'Show details'}</span>
        </button>
        {moreInfo && (
          <div className="space-y-1.5 border-t border-stone-200 px-2.5 py-2">
            {info && (
              <div>
                House {ftIn(info.longM)} × {ftIn(info.shortM)} at its widest, {info.d.levels} {info.d.levels === 1 ? 'story' : 'stories'}. Walls {ftIn(info.d.wallM)} high, roof peak {ftIn(info.d.ridgeM)} ({src}).
              </div>
            )}
            {lotInfo && (
              <div>
                Lot {ftIn(lotInfo.longM)} × {ftIn(lotInfo.shortM)} at its widest{info && <>, {Math.min(100, (100 * info.area) / lotInfo.area).toFixed(0)}% covered by the house</>}. {p.lotEstimated ? 'Estimated from nearby buildings and roads, not the legal boundary: check your deed or county map.' : 'Illustrative outline.'}
              </div>
            )}
            {p.showExisting && p.existing.length > 0 && (
              <div>
                {p.focus && lotInfo ? `${lotInfo.trees} existing ${lotInfo.trees === 1 ? 'tree' : 'trees'} on this lot` : `${p.existing.length} existing trees`}{p.canDismiss && <> ({p.imagery ? 'lime' : 'green'} rings)</>}{p.lotEstimated ? ', detected from the aerial photo. Click one to remove a wrong detection.' : ', made up for the demo.'}
              </div>
            )}
            <div>Neighbors and existing trees are context only: they are not in the shade or finance numbers.</div>
            {terrain && !p.focus && <div>Ground relief here: {ftIn(terrain.reliefM)} (elevation data is coarse).</div>}
            <div>{p.imagery ? 'Colors are made up, not the real paint. Shadows already in the photo are from the day it was taken; the ones that move are simulated.' : 'Building colors are made up, not the real paint.'} Doors, porches, driveways and shrubs are drawn in.</div>
            <div className="hidden lg:block">Keyboard: click the map, then use the arrow keys to turn, + and − to zoom, Shift with the arrows to aim, and Enter to plant.</div>
          </div>
        )}
      </div>
      <div className="pointer-events-none absolute bottom-[4.75rem] right-3 z-10 hidden rounded-md bg-white/80 px-2 py-1 text-[11px] text-stone-600 min-[1400px]:bottom-4 min-[1400px]:right-24 min-[1400px]:block">Click to plant · drag a tree to move it · scroll to zoom</div>
      <div className="pointer-events-none absolute bottom-3 right-3 z-10 h-16 w-16 rounded-full bg-white/95 shadow-md ring-1 ring-stone-300/70" aria-hidden>
        <div ref={compass} className="h-full w-full">
          <svg viewBox="0 0 64 64" className="h-full w-full">
            <circle cx="32" cy="32" r="25.5" fill="none" stroke="#e7e5e4" strokeWidth="1" />
            {Array.from({ length: 24 }, (_, i) => {
              const a = (i * 15 * Math.PI) / 180, major = i % 6 === 0, mid = i % 2 === 0
              const r1 = major ? 22.5 : mid ? 24 : 24.8, r2 = 27.5
              return <line key={i} x1={32 + Math.sin(a) * r1} y1={32 - Math.cos(a) * r1} x2={32 + Math.sin(a) * r2} y2={32 - Math.cos(a) * r2}
                stroke={major ? '#78716c' : '#c4bfb9'} strokeWidth={major ? 1.4 : 0.8} strokeLinecap="round" />
            })}
            <path d="M32 15 L36.2 32 L27.8 32 Z" fill="#c62828" />
            <path d="M32 49 L36.2 32 L27.8 32 Z" fill="#d6d3d1" />
            <circle cx="32" cy="32" r="2" fill="#fff" stroke="#78716c" strokeWidth="1" />
            <text data-letter="32 9.2" x="32" y="12.2" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#c62828" fontFamily="inherit">N</text>
            <text data-letter="53 32.7" x="53" y="35" textAnchor="middle" fontSize="6.5" fontWeight="600" fill="#78716c" fontFamily="inherit">E</text>
            <text data-letter="32 56.2" x="32" y="58.5" textAnchor="middle" fontSize="6.5" fontWeight="600" fill="#78716c" fontFamily="inherit">S</text>
            <text data-letter="11 32.7" x="11" y="35" textAnchor="middle" fontSize="6.5" fontWeight="600" fill="#78716c" fontFamily="inherit">W</text>
          </svg>
        </div>
      </div>
    </div>
  )
}

