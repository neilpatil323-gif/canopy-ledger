import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Area, Building, Road } from '../lib/api'
import { distToLine, pointInPolygon, polygonArea, type LatLng, type XY } from '../lib/geo'
import { loadMosaic } from '../lib/imagery'
import type { RoofForm } from '../lib/fitFootprint'
import type { PlacedTree } from '../lib/simulate'
import type { SunPosition } from '../lib/solar'
import { loadTerrain, type Terrain } from '../lib/terrain'
import type { DetectedTree } from '../lib/trees'
import { MAP_COLORS, disposeObject, fitBadge, fitStreetLabels, FLAT, groundRing, houseDims, LABEL_FONT, numberBadge, orientedExtent, rng, v3, type HeightFn, type HouseSpec } from './models3d'
import { lawn, roadUniforms, setRoadSun } from './roads3d'
import { dusk, furnish, furnishNow, growRing, hubOf, Pieces, Planted, type Photo, type Stage, type View } from './scene3d'
import { followView, homeSun, SunBeams, type HomeSun } from './sunlight'
import { Mirror, needScan, restartScans, scansWaiting, setMirrorSun, uploadScan } from './surfaces'
import { blocksView, insideHouse, openGround, Sharpness, type HouseBody } from './view3d'

export type TreeDimView = { id: string; heightM: number; canopyM: number; opacity: number }

type Props = {
  /** kept, but not on screen (the 2D map is showing) */
  hidden?: boolean
  /** places on the page's own map frame for the house and lot chip and for the map credit */
  chipAt: HTMLElement | null
  creditAt: HTMLElement | null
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
  /** the same with the dismissed ones: roads and driveways keep their shape when a tree is dismissed */
  detected?: DetectedTree[]
  showExisting: boolean
  /** there was no aerial photo to look for them in, which is not the same as no trees */
  treesUnknown?: boolean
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
  /** the graphics card dropped the 3D view and did not bring it back within a few seconds */
  onLost?: () => void
}

type Ctx = Stage & {
  daylight: THREE.Color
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
  photoGroup: THREE.Group
  planted: Planted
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
  /** map look: a transparent plane that only shows the sun's shadows, drawn over the flat ground, roads and parks */
  mapShadow: THREE.Mesh
  /** preview circle under the pointer (or moved with the keyboard) where a click would plant */
  ghost: THREE.Mesh
  /** the red marker over the searched house: shrinks as the camera gets close, so it stays a marker */
  pin: THREE.Object3D | null
  /** The view is only drawn when asked: call this after every change. `rebuilt`: something other than the camera or a label changed, so shadows and reflections must follow. */
  invalidate: (rebuilt?: boolean) => void
  /** Makes what a view needs in small steps while another one is on screen, down to its shaders. `view` gives null to stop. */
  prepare: (view: () => View | null) => Promise<void>
}

const GROUND = '#bfe58f' // lawn green seen beyond the edge of the satellite photo
// The map look (light grey like a navigation map): everything is flat unlit colour, shadows come from one catcher plane.
const MAP = { ground: MAP_COLORS.grass, ringSelected: '#2f7d4f' }

const viewOf = (p: Props, photo: Photo | null, font = false): View => ({ ...p, detected: p.detected ?? p.existing, focus: !!p.focus, photo, font })
const badges = new Map<string, THREE.Sprite>()
/** Badges are kept: they only move when a tree grows. */
function badge(n: number, selected: boolean, font: boolean): THREE.Sprite {
  const key = `${n}${selected}${font}`, b = badges.get(key) ?? numberBadge(n, selected)
  badges.set(key, b)
  return b
}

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

const ftIn = (m: number) => `${Math.round(m * 3.28084)} ft`
const sqft = (m2: number) => `${(Math.round((m2 * 10.7639) / 10) * 10).toLocaleString('en-US')} ft²`

/** Whole-scene tint for the map look: none by day, warm when the sun is low, blue-grey once it is down. */
function dayTint(elDeg: number): string {
  const white = new THREE.Color('#ffffff'), warm = new THREE.Color('#ffeedb'), night = new THREE.Color('#8492c4')
  const c = elDeg >= 5 ? warm.lerp(white, THREE.MathUtils.clamp((elDeg - 5) / 17, 0, 1)) : night.lerp(warm, THREE.MathUtils.clamp((elDeg + 7) / 12, 0, 1))
  return '#' + c.getHexString()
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

/** While hidden (the 2D map is showing) nothing is rebuilt: the changes are made in one go when it is shown again. */
export default memo(Lot3D, (_, next) => !!next.hidden)

function Lot3D(p: Props) {
  const host = useRef<HTMLDivElement>(null)
  const compass = useRef<HTMLDivElement>(null)
  const ctx = useRef<Ctx | null>(null)
  const cb = useRef(p)
  /** the chosen house: how far things are is measured from here, not from the searched point (which can be 100 m away) */
  const hub = useRef<XY>({ x: 0, y: 0 })
  useEffect(() => { cb.current = p; hub.current = hubOf(p.building) })

  // --- terrain (only meaningful under the satellite photo) ---
  const originKey = `${p.origin.lat.toFixed(6)},${p.origin.lng.toFixed(6)}`
  /** the photo of this place and the ground under it, once everything the satellite look needs is ready; until then the map stays */
  const [sat, setSat] = useState<(Photo & { key: string; terrain: Terrain | null }) | null>(null)
  const [moreInfo, setMoreInfo] = useState(false) // extra notes in the info card (hidden by default so the scene stays visible)
  const [stage, setStage] = useState<'loading' | 'shown' | 'lost'>('loading')
  const [font, setFont] = useState(() => document.fonts.check(LABEL_FONT)) // labels painted before the page's font is there are painted again
  useEffect(() => { if (!font) document.fonts.load(LABEL_FONT).then(() => setFont(true), () => { /* the system font stays */ }) }, [font])
  const photo = p.imagery && sat?.key === originKey ? sat : null, imagery = !!photo, terrain = photo?.terrain
  const hAt: HeightFn = photo?.hAt ?? FLAT
  useEffect(() => {
    if (!p.imagery) return
    let off = false
    const has = sat?.key === originKey ? sat : null
    void (async () => {
      const [terrain, mosaic] = await Promise.all([has?.terrain ?? loadTerrain(p.origin).catch(() => null), loadMosaic(p.origin)])
      if (off || has?.mosaic === mosaic) return
      const next = { key: originKey, mosaic, terrain, hAt: terrain?.heightAt ?? FLAT }
      await ctx.current?.prepare(() => (off ? null : viewOf(cb.current, next)))
      if (!off) setSat(next)
    })().catch(err => { if (!off) cb.current.onImageryError?.((err as Error).message) })
    return () => { off = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.imagery, originKey])
  /** the ground height under the camera is read inside the animation loop, which is set up once */
  const camFloor = useRef<HeightFn>(FLAT)
  useEffect(() => { camFloor.current = hAt; ctx.current?.invalidate() }, [hAt])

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
    const screenRatio = () => Math.min(window.devicePixelRatio, 2)
    renderer.setPixelRatio(screenRatio())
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

    const houseGroup = new THREE.Group(), contextGroup = new THREE.Group(), planted = new Planted(), treesGroup = planted.group, ringGroup = new THREE.Group(), existingGroup = new THREE.Group(), photoGroup = new THREE.Group()
    scene.add(houseGroup, contextGroup, treesGroup, ringGroup, existingGroup, photoGroup)

    const ghost = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.5, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#15803d', transparent: true, opacity: 0.9, side: THREE.DoubleSide, toneMapped: false, depthTest: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 })) // the offset must beat the lot plate's, or the circle vanishes on the lot
    ghost.visible = false
    ghost.renderOrder = 5
    scene.add(ghost)

    const c: Ctx = { renderer, scene, camera, controls, houseGroup, contextGroup, treesGroup, ringGroup, existingGroup, photoGroup, planted, pieces: new Pieces(), noRoad: roadUniforms(), field: null, daylight: new THREE.Color('#ffffff'), maxAniso: renderer.capabilities.getMaxAnisotropy(), photo: null, sunLight, mirror: new Mirror(), streetNames: null, toSun: new THREE.Vector3(0, 1, 0), sunDeg: -90, hemi, sky: null, mapSky: null, ground, road: roadUniforms(), mapShadow, ghost, pin: null, invalidate, prepare }
    ctx.current = c
    restartScans()
    const beams = small ? null : new SunBeams()

    /** frames still to draw: a few after each change, because some things settle one frame later */
    let frames = 0
    function invalidate(rebuilt = false) {
      frames = 3
      if (rebuilt) { renderer.shadowMap.needsUpdate = true; c.mirror.invalidate() }
    }
    let started = false, extras = false, dead = false, lost = false, onScreen = true
    const sharp = new Sharpness(screenRatio())
    const resize = () => {
      if (started && !el.clientWidth) return // hidden (another tab or the 2D map is showing): keep the picture
      if (lost && el.clientWidth) waitForIt() // it was lost while hidden: nobody has been told yet
      const w = el.clientWidth || 1, h = el.clientHeight || 1
      sharp.setMax(screenRatio())
      renderer.setPixelRatio(sharp.ratio)
      renderer.setSize(w, h, false)
      renderer.domElement.style.width = '100%'
      renderer.domElement.style.height = '100%'
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      invalidate()
      if (started && !lost) draw() // resizing empties the canvas: fill it again before it is shown
    }
    const ro = new ResizeObserver(resize)

    const mirrorAt = new THREE.Vector3(0, 2.5, 0)
    // Up close, a neighbour's house standing between you and what you are looking at steps aside.
    const inTheWay = (h: HouseBody) => camera.position.distanceTo(controls.target) <= 80 && blocksView(camera.position, controls.target, h)
    const labels = () => [ringGroup, ghost, ...(c.pin ? [c.pin] : [])]
    let lastTick = 0, lastDrawn = 0, streak = 0, movedAt = -1e9
    const shownFrom = new THREE.Vector3(Infinity, 0, 0), shownAt = new THREE.Vector3() // where the camera was, and looked at, in the picture on screen
    const tick = (now: number) => {
      if (!el.clientWidth) return // hidden (another tab is showing): skip drawing
      controls.dampingFactor = 1 - 0.95 ** THREE.MathUtils.clamp((now - lastTick) / 16.7, 1, 6) // the glide after a turn takes as long on a slow computer as on a fast one, not many times longer
      lastTick = now
      const far = Math.hypot(controls.target.x, controls.target.z)
      if (far > 250) { // stay over the part of the map that is loaded
        const k = 250 / far - 1, dx = controls.target.x * k, dz = controls.target.z * k
        controls.target.x += dx; controls.target.z += dz; camera.position.x += dx; camera.position.z += dz
      }
      controls.update()
      // on sloping ground the camera must never dip under the terrain (the photo ground is one-sided and the scene would flip)
      const floor = camFloor.current(camera.position.x, -camera.position.z) + 1.2
      if (camera.position.y < floor) { camera.position.y = floor; controls.update() } // update again so damping does not keep pulling it back down
      // Every camera move counts, whoever made it, once it adds up to about a tenth of a pixel: the glide after a turn has a very long tail.
      const near = camera.position.distanceTo(controls.target) * 1e-4
      if (shownFrom.distanceTo(camera.position) > near || shownAt.distanceTo(controls.target) > near) { movedAt = now; invalidate() }
      const high = camera.position.y - floor
      if (high < 70) needScan('bark')
      if (high < 45 && c.streetNames) needScan('asphalt')
      if (uploadScan(renderer)) invalidate()
      if (frames > 0) {
        frames--
        // While things move, a slow graphics card gets fewer pixels; a still picture is always sharp.
        const ratio = streak > 30 || now - movedAt < 400 ? sharp.ratio : sharp.max
        if (streak && renderer.getPixelRatio() === sharp.ratio) sharp.frame(now - lastDrawn) // only frames drawn one after the other: a rest is not a slow frame
        renderer.setPixelRatio(ratio)
        streak++; lastDrawn = now
        draw()
      } else {
        streak = 0
        if (renderer.getPixelRatio() < sharp.max && now - lastDrawn > 400) { renderer.setPixelRatio(sharp.max); draw() }
      }
      if (extras && c.mirror.step(renderer, scene, mirrorAt, [...labels(), ...houseGroup.children.filter(o => o.userData.body)])) invalidate()
    }
    function draw() {
      camera.updateMatrixWorld() // the labels below read it
      shownFrom.copy(camera.position); shownAt.copy(controls.target)
      for (const g of [contextGroup, houseGroup]) for (const o of g.children) { // never show a house from the inside
        const body = o.userData.body as HouseBody | undefined
        if (body) o.visible = !insideHouse(camera.position, body) && !(g === contextGroup && inTheWay(body))
      }
      if (c.streetNames) fitStreetLabels(c.streetNames, camera, el.clientHeight || 1)
      for (const o of ringGroup.children) if ((o as THREE.Sprite).isSprite) fitBadge(o as THREE.Sprite, camera, el.clientHeight || 1)
      if (c.pin) c.pin.scale.setScalar(THREE.MathUtils.clamp(camera.position.distanceTo(c.pin.position) / 115, 0.12, 1.5))
      if (followView(sunLight, controls.target, camera.position.distanceTo(controls.target))) renderer.shadowMap.needsUpdate = true
      renderer.render(scene, camera)
      if (extras) beams?.render(renderer, scene, camera, c.toSun, c.sunDeg, labels())
      if (compass.current) {
        const deg = Math.round(THREE.MathUtils.radToDeg(controls.getAzimuthalAngle()))
        if (compass.current.dataset.deg !== String(deg)) {
          compass.current.dataset.deg = String(deg)
          compass.current.style.transform = `rotate(${deg}deg)`
          for (const el of compass.current.querySelectorAll('[data-letter]')) el.setAttribute('transform', `rotate(${-deg} ${el.getAttribute('data-letter')})`) // letters stay upright
        }
      }
    }
    // Runs only while the view can be seen. A tick without a change costs next to nothing.
    const wake = () => { renderer.setAnimationLoop(started && !lost && onScreen && !document.hidden ? tick : null); invalidate() }
    const nextFrame = () => new Promise(r => requestAnimationFrame(r))
    /** Has the graphics driver build every shader the scene needs, in the background, for drawing to the screen or into `target`. */
    const compile = async (target: THREE.WebGLRenderTarget | null, part: THREE.Object3D = scene) => {
      if (dead || lost) return
      renderer.setRenderTarget(target)
      renderer.compile(part, camera, scene)
      renderer.setRenderTarget(null)
      const until = performance.now() + 6000
      while (!dead && !lost && performance.now() < until && renderer.info.programs?.some(q => !(q as unknown as { isReady: () => boolean }).isReady())) await nextFrame()
    }
    async function prepare(view: () => View | null) {
      while (!started && !dead) await nextFrame() // the first picture comes first
      const v = view()
      if (!v) return
      const work = furnish(c, v), bag = new THREE.Group()
      for (let r: ReturnType<typeof work.next> | null = null; !r?.done;) {
        const until = performance.now() + 7
        do r = work.next(); while (!r.done && performance.now() < until)
        await nextFrame()
        if (dead || !view()) { work.return({ keys: [], areas: null }); return }
        if (!r.done) continue
        bag.add(...r.value.keys.flatMap(k => c.pieces.get(k)!.objs).filter(o => !o.parent))
      }
      await compile(null, bag)
      for (const o of bag.children) if (o.userData.photo && !dead) renderer.initTexture(((o as THREE.Mesh).material as THREE.MeshBasicMaterial).map!)
      bag.clear()
      await nextFrame()
    }
    let starts = 0
    const start = async () => {
      const run = ++starts, stop = () => dead || lost || run !== starts // a restored graphics card starts it again
      await nextFrame() // the effects below have built the scene by then
      resize()
      await compile(null)
      while (!stop() && scansWaiting()) { uploadScan(renderer); await nextFrame() }
      if (stop()) return
      started = true
      resize()
      setStage('shown')
      wake()
      for (let i = 0; i < 20; i++) await nextFrame() // the picture first, then what sunbeams and reflections need
      await compile(c.mirror.target)
      if (stop()) return
      extras = true
      invalidate()
    }
    void start()
    ro.observe(el)
    const io = new IntersectionObserver(e => { onScreen = e[e.length - 1].isIntersecting; wake() })
    io.observe(el)
    document.addEventListener('visibilitychange', wake)

    // The graphics card can drop the view (driver restart, too many 3D pages). three.js rebuilds itself when it comes back.
    let lostTimer = 0
    const onContextLost = (e: Event) => {
      e.preventDefault() // without this the browser never gives it back
      lost = true; started = extras = false
      wake(); setStage('lost')
      waitForIt()
    }
    const waitForIt = () => { clearTimeout(lostTimer); lostTimer = window.setTimeout(() => { if (el.clientWidth) cb.current.onLost?.() }, 3000) }
    const onContextRestored = () => {
      clearTimeout(lostTimer)
      lost = false
      restartScans(); c.mirror.reset(); invalidate(true)
      void start()
    }
    renderer.domElement.addEventListener('webglcontextlost', onContextLost)
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored)

    // Scrolling zooms, but at the end of the zoom the wheel belongs to the page again. Caught before the camera controls take it.
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return // a pinch would zoom the whole page
      const d = camera.position.distanceTo(controls.target)
      if (e.deltaY > 0 ? d > controls.maxDistance * 0.995 : d < controls.minDistance * 1.005) e.stopPropagation()
    }
    el.addEventListener('wheel', onWheel, { capture: true, passive: true })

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
      invalidate()
    }
    const hideGhost = () => { if (ghost.visible) { ghost.visible = false; invalidate() } }
    let down: { x: number; y: number; t: number } | null = null
    let drag: { id: string; tree: THREE.Object3D; dx: number; dz: number; moved: boolean } | null = null
    let hoverFrame = 0
    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY, t: performance.now() }
      hideGhost()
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
        invalidate(true)
        showGhost(drag.tree.position.x, drag.tree.position.y, drag.tree.position.z)
        return
      }
      if (e.pointerType !== 'mouse' || e.buttons || hoverFrame) return
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0
        aim(e)
        const at = groundAt(false)
        if (at && Math.hypot(at.x - hub.current.x, at.z + hub.current.y) < 90) showGhost(at.x, at.y, at.z); else hideGhost()
      })
    }
    const endDrag = () => { drag = null; controls.enabled = true; ringGroup.visible = true; invalidate() }
    const onLeave = hideGhost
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
    const spot = new THREE.Vector3()
    let spotAt: LatLng | null = null
    /** Each property's circle starts on open ground beside its house, on the side you look from. */
    const startSpot = () => {
      const q = cb.current
      if (spotAt === q.origin) return
      spotAt = q.origin
      const from = { x: camera.position.x, y: -camera.position.z }, size = new Map(q.dims.map(d => [d.id, d]))
      const off = controls.target.clone().sub(camera.position), back = 0.6 / Math.max(0.2, -off.y) // a crown also hides the ground behind it, as far back as the view is flat
      const crowns = [...q.trees.map(t => ({ ...t, r: (size.get(t.id)?.canopyM ?? 0) / 2, h: size.get(t.id)?.heightM ?? 0 })), ...q.existing.map(t => ({ ...t, r: t.crownM / 2, h: t.heightM }))]
        .map(t => ({ r: t.r, line: [{ x: t.x, y: t.y }, { x: t.x + off.x * back * t.h, y: t.y - off.z * back * t.h }] }))
      const clear = (p: XY) => !q.blockedReason(p) && (!q.lot || pointInPolygon(p, q.lot)) && crowns.every(t => Math.hypot(t.line[0].x - p.x, t.line[0].y - p.y) > t.r + 2)
      const seen = (p: XY) => clear(p) && crowns.every(t => distToLine(p, t.line) > t.r + 1.5)
      const at = q.building.length > 2 && (openGround(q.building, from, seen) ?? openGround(q.building, from, clear) ?? openGround(q.building, from, p => !q.blockedReason(p)))
      if (at) spot.set(at.x, 0, -at.y); else spot.copy(controls.target)
    }
    const showSpot = () => showGhost(spot.x, camFloor.current(spot.x, -spot.z), spot.z)
    const onKey = (e: KeyboardEvent) => {
      const dir = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[e.key]
      if (dir && e.shiftKey) { // relative to the way you are looking
        startSpot()
        const f = new THREE.Vector3().subVectors(controls.target, camera.position).setY(0).normalize(), rt = new THREE.Vector3(-f.z, 0, f.x)
        spot.addScaledVector(rt, dir[0]).addScaledVector(f, dir[1])
        showSpot()
      } else if (dir) {
        const off = camera.position.clone().sub(controls.target), s = new THREE.Spherical().setFromVector3(off)
        s.theta += dir[0] * 0.12; s.phi = THREE.MathUtils.clamp(s.phi - dir[1] * 0.08, 0.05, controls.maxPolarAngle)
        camera.position.copy(controls.target).add(off.setFromSpherical(s))
      } else if (e.key === '+' || e.key === '=' || e.key === '-') {
        const off = camera.position.clone().sub(controls.target).multiplyScalar(e.key === '-' ? 1.12 : 0.89)
        off.setLength(THREE.MathUtils.clamp(off.length(), controls.minDistance, controls.maxDistance))
        camera.position.copy(controls.target).add(off)
      } else if (e.key === 'Enter') {
        if (ghost.visible) cb.current.onAddTree({ x: ghost.position.x, y: -ghost.position.z }); else { startSpot(); showSpot() }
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
      dead = true
      renderer.setAnimationLoop(null)
      ro.disconnect(); io.disconnect()
      document.removeEventListener('visibilitychange', wake)
      el.removeEventListener('wheel', onWheel, { capture: true })
      cv.removeEventListener('webglcontextlost', onContextLost); cv.removeEventListener('webglcontextrestored', onContextRestored)
      clearTimeout(lostTimer)
      cancelAnimationFrame(hoverFrame)
      controls.dispose()
      c.sky?.dispose(); c.mapSky?.tex.dispose(); c.road.tex.value.dispose(); c.noRoad.tex.value.dispose(); c.pieces.clear(); c.mirror.dispose(); beams?.dispose()
      disposeObject(scene)
      renderer.dispose()
      renderer.domElement.remove()
      ctx.current = null
    }
  }, [])

  // --- houses, roads, existing trees ---
  useEffect(() => { ctx.current!.pieces.clear() }, [originKey]) // another place: nothing kept is of use
  const detected = p.detected ?? p.existing
  /** outlines last reported, and the property they were for */
  const told = useRef<{ areas: XY[][] | null; of: unknown[] }>({ areas: null, of: [] })
  useEffect(() => {
    const c = ctx.current!
    const { keys, areas } = furnishNow(c, viewOf(p, photo, font))
    c.pieces.show(keys)
    c.photo = c.photoGroup.children.find(o => o.userData.photo) as THREE.Mesh | undefined ?? null
    c.pin = c.houseGroup.children.find(o => o.userData.pin) ?? null
    c.streetNames = c.contextGroup.children.find(o => o.userData.names) as THREE.Group | undefined ?? null
    c.invalidate(true)
    const of = [p.origin, p.building, p.houseSpec, p.roof, p.front, p.lot, p.neighbors, p.roads, p.areas]
    if ((areas && areas !== told.current.areas) || of.some((v, i) => v !== told.current.of[i])) {
      told.current = { areas, of }
      cb.current.onYards?.(areas ?? [])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.origin, p.building, p.houseSpec, p.roof, p.front, p.lot, p.neighbors, p.roads, p.areas, detected, p.existing, p.showExisting, p.canDismiss, p.winter, p.fall, p.focus, photo, font])

  // --- planted trees ---
  const dimsKey = p.dims.map(d => `${d.id}:${d.heightM.toFixed(2)}:${d.canopyM.toFixed(2)}:${d.opacity}`).join('|')
  const dimOf = useMemo(() => new Map(p.dims.map(d => [d.id, d])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dimsKey])
  useEffect(() => {
    const c = ctx.current!
    c.planted.update(p.trees, dimOf, p.fall, imagery, hAt)
    c.invalidate(true)
    let frame = 0
    const refine = () => { if (c.planted.refine()) { c.invalidate(true); frame = requestAnimationFrame(refine) } } // one tree per frame
    const timer = window.setTimeout(refine, 250) // when the year slider has come to rest
    return () => { clearTimeout(timer); cancelAnimationFrame(frame) }
  }, [p.trees, dimOf, imagery, p.fall, hAt])

  // --- ring around the selected planted tree, and a numbered badge over every one ---
  useEffect(() => {
    const c = ctx.current!
    c.invalidate(true)
    for (const o of [...c.ringGroup.children]) { c.ringGroup.remove(o); if (!(o as THREE.Sprite).isSprite) disposeObject(o) }
    c.ringGroup.visible = true
    p.trees.forEach((q, i) => {
      const dq = dimOf.get(q.id)
      if (!dq) return
      const b = badge(i + 1, q.id === p.selectedTreeId, font)
      b.position.copy(v3(q.x, q.y, hAt(q.x, q.y) + dq.heightM + 0.5))
      c.ringGroup.add(b)
    })
    const t = p.trees.find(q => q.id === p.selectedTreeId), d = t && dimOf.get(t.id)
    if (!t || !d) return
    const r = Math.max(d.canopyM / 2, 0.4)
    const ring = groundRing(t.x, t.y, r + 0.2, r + 0.45, hAt, 0.12, 64, new THREE.MeshBasicMaterial({ color: imagery ? '#ffffff' : MAP.ringSelected, side: THREE.DoubleSide, toneMapped: false, transparent: true, opacity: 0.95, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 }))
    ring.renderOrder = 4
    c.ringGroup.add(ring)
  }, [p.trees, dimOf, p.selectedTreeId, imagery, hAt, font])

  // --- sun, sky ---
  useEffect(() => {
    const c = ctx.current!
    c.invalidate(true)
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
    if (imagery) {
      const d = dusk(p.sun.elevationDeg)
      c.daylight.copy(d.photo)
      c.sunLight.intensity = THREE.MathUtils.clamp(0.5 + p.sun.elevationDeg / 55, 0.5, 1.4) * d.sun
      c.sunLight.shadow.intensity = d.sun
      c.hemi.intensity = d.skyPower
      c.hemi.color.copy(d.sky)
      const { tex, horizon } = skyTexture(p.sun.elevationDeg)
      c.sky = tex
      c.scene.background = tex
      fog.color.copy(horizon); fog.near = 200; fog.far = 560
      c.ground.material = c.ground.userData.lawn ??= new THREE.MeshLambertMaterial({ color: GROUND })
    } else { // map look: a calm pale backdrop the map fades into, soft light, shadows from the sun
      c.sunLight.intensity = p.sunUp ? THREE.MathUtils.clamp(1.1 + p.sun.elevationDeg / 70, 1.1, 2.0) : 0
      c.hemi.intensity = p.sunUp ? 2.3 : 1.7
      c.hemi.color.set('#ffffff')
      const { tex, horizon } = (c.mapSky ??= mapSkyTexture())
      c.scene.background = tex
      fog.color.copy(horizon); fog.near = 320; fog.far = 820
      c.ground.material = c.ground.userData.flat ??= lawn(new THREE.MeshBasicMaterial({ color: MAP.ground, toneMapped: false }), c.road)
    }
    c.mapShadow.visible = !imagery
    ;(c.mapShadow.material as THREE.ShadowMaterial).opacity = p.sunUp ? 0.3 * THREE.MathUtils.clamp((p.sun.elevationDeg - 3) / 9, 0.25, 1) : 0
  }, [p.sun.elevationDeg, p.sun.azimuthDeg, p.sunUp, imagery])

  // --- camera framing (when the property changes or on "Reset view") ---
  useEffect(() => { frameCamera(ctx.current!, p.building, p.lot, hAt, p.focus); ctx.current!.invalidate() },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [originKey, p.resetKey, p.focus, p.lot])

  useEffect(() => { ctx.current!.controls.autoRotate = p.autoRotate; ctx.current!.invalidate() }, [p.autoRotate])

  const src = info && ({ 'osm-height': 'height from map data', 'osm-levels': 'stories from map data', assumed: 'height assumed: not in map data' } as const)[info.d.source]
  return (
    <div ref={host} className="relative h-full w-full select-none">
      {!imagery && <div className="pointer-events-none absolute inset-0 mix-blend-multiply" style={{ background: dayTint(p.sun.elevationDeg) }} aria-hidden />}
      {stage !== 'shown' && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-white px-8 text-center text-sm text-stone-500" role="status">
          {stage === 'loading' ? 'Loading 3D view…' : 'The graphics card stopped the 3D view. Trying to bring it back… If it stays away, choose 2D at the top left.'}
        </div>
      )}
      {p.imagery && !imagery && stage === 'shown' && (
        <div className="pointer-events-none absolute inset-x-0 top-40 z-10 flex justify-center px-3" role="status"><span className="rounded-full bg-stone-900/90 px-3.5 py-1.5 text-xs font-medium text-white shadow-md">Loading the satellite photo…</span></div>
      )}
      {/* its place ends above the map's buttons: longer notes scroll inside */}
      {p.chipAt && stage === 'shown' && createPortal(
      <div className="flex max-h-full w-fit flex-col rounded-lg bg-white/95 text-xs leading-snug text-stone-600 shadow-sm ring-1 ring-stone-200">
        <button type="button" onClick={() => setMoreInfo(v => !v)} aria-expanded={moreInfo} className="pointer-events-auto flex w-full shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left tabular-nums text-stone-700 hover:bg-stone-50">
          <span>{info && <><b className="font-semibold text-stone-900">House footprint</b> {sqft(info.area)}</>}{info && lotInfo && ' · '}{lotInfo && <><b className="font-semibold text-stone-900">Lot</b> {p.lotEstimated ? '≈ ' : ''}{sqft(lotInfo.area)}</>}{!info && !lotInfo && 'About this view'}</span>
          <svg viewBox="0 0 12 12" className={`h-3 w-3 shrink-0 text-stone-500 transition-transform ${moreInfo ? 'rotate-180' : ''}`} aria-hidden><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="sr-only">{moreInfo ? 'Hide details' : 'Show details'}</span>
        </button>
        {moreInfo && (
          <div className="pointer-events-auto min-h-0 space-y-1.5 overflow-y-auto overscroll-contain border-t border-stone-200 px-2.5 py-2">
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
            {p.treesUnknown && <div>The aerial photo did not load, so trees that already stand here are not shown.</div>}
            {!p.treesUnknown && p.showExisting && p.existing.length > 0 && (
              <div>
                {p.focus && lotInfo ? `${lotInfo.trees} existing ${lotInfo.trees === 1 ? 'tree' : 'trees'} on this lot` : `${p.existing.length} existing trees`}{p.canDismiss && <> ({imagery ? 'lime' : 'green'} rings)</>}{p.canDismiss ? ', detected from the aerial photo. Click or tap one to remove a wrong detection.' : ', made up for the demo.'}
              </div>
            )}
            <div>Neighbors and existing trees are context only: they are not in the shade or finance numbers.</div>
            {terrain && !p.focus && <div>Ground relief here: {ftIn(terrain.reliefM)} (elevation data is coarse).</div>}
            <div>{imagery ? 'Colors are made up, not the real paint. Shadows already in the photo are from the day it was taken; the ones that move are simulated.' : 'Building colors are made up, not the real paint.'} Doors, porches, driveways and shrubs are drawn in.</div>
            <div className="hidden lg:block">Keyboard: click the map, then use the arrow keys to turn, + and − to zoom, Shift with the arrows to aim, and Enter to plant.</div>
          </div>
        )}
      </div>, p.chipAt)}
      <div className="pointer-events-none absolute bottom-[4.75rem] right-3 z-10 hidden rounded-md bg-white/80 px-2 py-1 text-xs text-stone-600 min-[1400px]:bottom-6 min-[1400px]:right-24 min-[1400px]:block">Click to plant · drag a tree to move it · scroll to zoom</div>
      {p.canDismiss && p.creditAt && stage === 'shown' && createPortal( /* a licence condition, like the line on the 2D map; the demo lot is made up */
        <div className={`rounded bg-white/85 px-1.5 py-0.5 text-right text-[0.6875rem] leading-tight text-stone-700 *:pointer-events-auto sm:max-w-[14.5rem] min-[87.5rem]:max-w-none ${moreInfo ? 'max-sm:hidden' : ''}`}>
          {imagery && 'Photo © Esri, Maxar, Earthstar Geographics · '}© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="text-emerald-800 hover:underline">OpenStreetMap</a> contributors, USA Structures{!imagery && p.roads.some(r => r.id < 0 && !r.disc) && ', roads US Census'}
        </div>, p.creditAt)}
      <div className="pointer-events-none absolute bottom-3 right-3 z-10 max-[18rem]:hidden h-[4.75rem] w-[4.75rem] rounded-full bg-white/95 shadow-md ring-1 ring-stone-300/70" aria-hidden>
        <div ref={compass} className="h-full w-full">
          <svg viewBox="0 0 64 64" className="h-full w-full">
            {Array.from({ length: 24 }, (_, i) => {
              if (i % 6 === 0) return null // the letters stand here
              const a = (i * 15 * Math.PI) / 180, r1 = i % 2 === 0 ? 26 : 27, r2 = 29.5
              return <line key={i} x1={32 + Math.sin(a) * r1} y1={32 - Math.cos(a) * r1} x2={32 + Math.sin(a) * r2} y2={32 - Math.cos(a) * r2} stroke="#a8a29e" strokeWidth="0.9" strokeLinecap="round" />
            })}
            <path d="M32 17.5 L36 32 L28 32 Z" fill="#c62828" />
            <path d="M32 46.5 L36 32 L28 32 Z" fill="#d6d3d1" />
            <circle cx="32" cy="32" r="2" fill="#fff" stroke="#78716c" strokeWidth="1" />
            {([['N', 32, 9.5, 11], ['E', 54, 32, 9], ['S', 32, 54, 9], ['W', 10, 32, 9]] as const).map(([l, x, y, size]) => (
              <text key={l} data-letter={`${x} ${y}`} x={x} y={y + size * 0.365} textAnchor="middle" fontSize={size} fontWeight="700" fill={l === 'N' ? '#c62828' : '#44403c'} fontFamily="inherit">{l}</text>
            ))}
          </svg>
        </div>
      </div>
    </div>
  )
}

