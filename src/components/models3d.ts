import * as THREE from 'three'
import type { XY } from '../lib/geo'
import { reflective } from './surfaces'
import { v3 } from './base3d'
import { metresPerPixel, nameSize, nameSpot, overlaps, type Flat } from './view3d'

// Everything the 3D view builds is reachable from here; houses and trees live in their own files.
export * from './base3d'
export * from './house3d'
export * from './tree3d'

// ------------------------------------------------------------------ props

/** The page's own font. Text on a canvas does not wait for it: draw labels again once it has loaded. */
export const LABEL_FONT = '700 56px "Inter Variable"'
const BADGE_PX = 26 // like the numbers on the 2D map

/** Round numbered label that always faces the camera, matching the number in the "Your trees" list. `fitBadge` gives it its size. */
export function numberBadge(n: number, selected: boolean): THREE.Sprite {
  const cv = document.createElement('canvas')
  cv.width = cv.height = BADGE_PX * 4 // shrunk by a whole step, so it stays crisp
  const g = cv.getContext('2d')!
  g.scale(cv.width / 64, cv.width / 64)
  g.beginPath(); g.arc(32, 32, 31, 0, Math.PI * 2); g.fillStyle = selected ? '#f2a600' : '#ffffff'; g.fill()
  g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.fillStyle = '#065f46'; g.fill()
  g.fillStyle = '#ffffff'; g.font = `700 ${n > 99 ? 27 : 34}px "Inter Variable", system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(String(n), 32, 34)
  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, toneMapped: false, fog: false }))
  s.material.addEventListener('dispose', () => tex.dispose())
  s.center.set(0.5, 0) // it stands on the treetop, however small the tree is on screen
  s.renderOrder = 10
  return s
}
const seen = new THREE.Vector3()
/** The same size on screen from any distance. */
export function fitBadge(s: THREE.Sprite, camera: THREE.PerspectiveCamera, heightPx: number) {
  const depth = -seen.copy(s.position).applyMatrix4(camera.matrixWorldInverse).z
  s.scale.setScalar(BADGE_PX * metresPerPixel(Math.max(depth, 0.5), camera.fov, heightPx))
}

/** A flat ring on the ground around (x, y); every point follows the ground, so a slope does not swallow half of it. */
export function groundRing(x: number, y: number, inner: number, outer: number, hAt: HeightFn, lift: number, segments: number, material: THREE.Material): THREE.Mesh {
  const geo = new THREE.RingGeometry(inner, outer, segments).rotateX(-Math.PI / 2), pos = geo.getAttribute('position'), y0 = hAt(x, y)
  for (let i = 0; i < pos.count; i++) pos.setY(i, hAt(x + pos.getX(i), y - pos.getZ(i)) - y0)
  const ring = new THREE.Mesh(geo, material)
  ring.position.copy(v3(x, y, y0 + lift))
  return ring
}

export type HeightFn = (x: number, y: number) => number
export const FLAT: HeightFn = () => 0

/** Subdivide a polyline so no segment is longer than `maxLen` metres (so a draped line follows the terrain). */
export function densify(points: XY[], maxLen = 4): XY[] {
  const out: XY[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / maxLen))
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n })
  }
  if (points.length) out.push(points[points.length - 1])
  return out
}

/**
 * Planted medians ("green spacers"). A divided road is mapped as two one-way carriageways running side by side; the strip
 * between them is the median. We pair roads (14 m or wider) whose lines run parallel 4-28 m apart and draw the strip
 * along the midline, slid onto the tree row, but only where at least 2 aerial-photo trees stand on it, so two unrelated
 * roads are never joined. Runs shorter than ~10 m are ignored.
 */
export function findMedians(lines: { pts: XY[]; w: number }[], trees: XY[]): { pts: XY[]; w: number }[] {
  const out: { pts: XY[]; w: number }[] = []
  const nearest = (p: XY, pts: XY[]) => {
    let best = Infinity, q: XY = p, ux = 0, uy = 0, edge = false
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy
      if (len2 < 1e-9) continue
      const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, tc = Math.max(0, Math.min(1, t))
      const cx = a.x + tc * dx, cy = a.y + tc * dy, d = Math.hypot(p.x - cx, p.y - cy)
      if (d < best) { const l = Math.sqrt(len2); best = d; q = { x: cx, y: cy }; ux = dx / l; uy = dy / l; edge = t < 0 || t > 1 }
    }
    return { d: best, q, ux, uy, edge }
  }
  for (let ai = 0; ai < lines.length; ai++) {
    const A = lines[ai]
    if (A.w < 14 || A.pts.length < 2) continue
    for (let bi = ai + 1; bi < lines.length; bi++) {
      const B = lines[bi]
      if (B.w < 14 || B.pts.length < 2) continue
      let run: { m: XY; d: number }[] = []
      const flush = () => {
        if (run.length >= 3) {
          let mids = run.map(r => r.m)
          const dMean = run.reduce((s, r) => s + r.d, 0) / run.length
          // the mapped road lines can sit a few metres off the real road, so slide the strip sideways onto the tree row
          const normal = (i: number) => {
            const a = mids[Math.max(0, i - 1)], b = mids[Math.min(mids.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.y - a.y) || 1
            return { x: -(b.y - a.y) / l, y: (b.x - a.x) / l }
          }
          let sum = 0, cnt = 0
          for (const t of trees) {
            let bi = -1, bd = 6
            mids.forEach((m, i) => { const d = Math.hypot(t.x - m.x, t.y - m.y); if (d < bd) { bd = d; bi = i } })
            if (bi < 0) continue
            const n = normal(bi)
            sum += (t.x - mids[bi].x) * n.x + (t.y - mids[bi].y) * n.y; cnt++
          }
          if (cnt >= 2) {
            const off = Math.max(-5, Math.min(5, sum / cnt))
            mids = mids.map((m, i) => { const n = normal(i); return { x: m.x + n.x * off, y: m.y + n.y * off } })
          }
          const treesOn = trees.filter(t => mids.some(m => Math.hypot(t.x - m.x, t.y - m.y) < 3)).length
          if (treesOn >= 2) out.push({ pts: mids, w: Math.max(2.6, Math.min(4.5, dMean * 0.25)) })
        }
        run = []
      }
      for (let i = 0; i < A.pts.length - 1; i++) {
        const p = A.pts[i], nx = A.pts[i + 1]
        const dl = Math.hypot(nx.x - p.x, nx.y - p.y)
        if (dl < 1e-6) { flush(); continue }
        const ax = (nx.x - p.x) / dl, ay = (nx.y - p.y) / dl
        const n = nearest(p, B.pts)
        const ok = n.d >= 4 && n.d <= 28 && Math.abs(ax * n.ux + ay * n.uy) > 0.93 && !n.edge
        if (ok) run.push({ m: { x: (p.x + n.q.x) / 2, y: (p.y + n.q.y) / 2 }, d: n.d })
        else flush()
      }
      flush()
    }
  }
  return out
}

/** Lane markings of the map-look roads, lying on the road surface at height `y` (the surface and curbs are in roads3d). */
export function buildLaneLines(roads: { points: XY[]; widthM: number }[], medians: { pts: XY[]; w: number }[], y: number, names?: THREE.Group): THREE.Group {
  const g = new THREE.Group()
  const lines = roads.map(rd => ({ pts: densify(rd.points, 4), w: rd.widthM, raw: rd.points }))

  // Lane markings: a dashed centre line on every road wide enough for two lanes, skipped where another road crosses.
  const distToLine = (p: XY, pts: XY[]) => {
    let best = Infinity
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy || 1
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
      best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)))
    }
    return best
  }
  const underName = (p: XY) => !!names?.children.some(o => { // keep the paint clear of the street names
    const a = o.userData.turn as number, dx = p.x - o.position.x, dy = p.y + o.position.z
    return Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) < (o.userData.gap as number) / 2 + 2 && Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) < 2.5
  })
  const inMedian = (p: XY) => medians.some(m => distToLine(p, m.pts) < m.w / 2 + 1)

  // Lane lines follow the measured width. A carriageway of a divided road (another wide road runs parallel 4-35 m away) is
  // one-way, so every boundary between its lanes is dashed. A two-way road gets one dashed centre line, or, when wide
  // enough for four lanes, a centre line plus a dashed line in the middle of each side.
  const partnerOf = (li: number) => {
    const a = lines[li]
    if (a.w < 9) return false
    let hit = 0, total = 0
    for (let i = 0; i < a.raw.length - 1; i += 1) {
      const p = a.raw[i], q = a.raw[i + 1], dl = Math.hypot(q.x - p.x, q.y - p.y)
      if (dl < 1e-6) continue
      const ax = (q.x - p.x) / dl, ay = (q.y - p.y) / dl
      total++
      for (let j = 0; j < lines.length; j++) {
        if (j === li || lines[j].w < 9) continue
        const b = lines[j].pts
        let bd = Infinity, bx = 0, by = 0
        for (let k = 0; k < b.length - 1; k++) {
          const dx = b[k + 1].x - b[k].x, dy = b[k + 1].y - b[k].y, l2 = dx * dx + dy * dy
          if (l2 < 1e-9) continue
          const t = Math.max(0, Math.min(1, ((p.x - b[k].x) * dx + (p.y - b[k].y) * dy) / l2))
          const d = Math.hypot(p.x - (b[k].x + t * dx), p.y - (b[k].y + t * dy))
          if (d < bd) { bd = d; const l = Math.sqrt(l2); bx = dx / l; by = dy / l }
        }
        if (bd >= 4 && bd <= 35 && Math.abs(ax * bx + ay * by) > 0.93) { hit++; break }
      }
    }
    return total > 0 && hit / total > 0.5
  }
  const DASH = 3, GAP = 4.5, LW = 0.28
  const pos: number[] = []
  const placed = new Map<string, XY[]>()
  lines.forEach((l, li) => {
    if (l.w < 7) return
    let offsets: number[]
    if (partnerOf(li)) { const n = Math.max(2, Math.min(4, Math.round(l.w / 3.7))); offsets = Array.from({ length: n - 1 }, (_, k) => -l.w / 2 + ((k + 1) * l.w) / n) }
    else offsets = [0]
    const pts = l.raw
    for (const off of offsets) {
      let carry = 0, on = true // distance into the current dash / gap
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy)
        if (len < 0.01) continue
        const ux = dx / len, uy = dy / len, nx = -uy * LW / 2, ny = ux * LW / 2
        const ox = -uy * off, oy = ux * off
        let s = 0
        while (s < len) {
          const room = (on ? DASH : GAP) - carry, step = Math.min(room, len - s)
          if (on) {
            const p0 = { x: a.x + ux * s + ox, y: a.y + uy * s + oy }, p1 = { x: a.x + ux * (s + step) + ox, y: a.y + uy * (s + step) + oy }
            const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 }
            // skip dashes inside a road that crosses or joins this one (a road running alongside, like the other side of a divided road, does not count)
            const nearOther = lines.some((o, oi) => {
              if (oi === li || distToLine(mid, o.raw) >= o.w / 2 + 1.5) return false
              let bd = Infinity, bx = 0, by = 0
              for (let k = 0; k < o.raw.length - 1; k++) {
                const ex = o.raw[k + 1].x - o.raw[k].x, ey = o.raw[k + 1].y - o.raw[k].y, l2 = ex * ex + ey * ey
                if (l2 < 1e-9) continue
                const t = Math.max(0, Math.min(1, ((mid.x - o.raw[k].x) * ex + (mid.y - o.raw[k].y) * ey) / l2))
                const d = Math.hypot(mid.x - (o.raw[k].x + t * ex), mid.y - (o.raw[k].y + t * ey))
                if (d < bd) { bd = d; const l = Math.sqrt(l2); bx = ex / l; by = ey / l }
              }
              return Math.abs(bx * ux + by * uy) < 0.9
            })
            // overlapping road pieces would repeat the same marking a metre or two apart: keep only the first
            const cx = Math.floor(mid.x / 2), cy = Math.floor(mid.y / 2)
            let dup = false
            for (let ix = cx - 1; ix <= cx + 1 && !dup; ix++) for (let iy = cy - 1; iy <= cy + 1 && !dup; iy++) {
              if (placed.get(`${ix},${iy}`)?.some(q => Math.hypot(q.x - mid.x, q.y - mid.y) < 2.2)) dup = true
            }
            if (!nearOther && !dup && !inMedian(mid) && !underName(mid)) {
              const key = `${cx},${cy}`
              if (!placed.has(key)) placed.set(key, [])
              placed.get(key)!.push(mid)
              const P = [v3(p0.x + nx, p0.y + ny, y), v3(p0.x - nx, p0.y - ny, y), v3(p1.x - nx, p1.y - ny, y), v3(p1.x + nx, p1.y + ny, y)]
              for (const k of [0, 1, 2, 0, 2, 3]) pos.push(P[k].x, P[k].y, P[k].z)
            }
          }
          s += step; carry += step
          if (carry >= (on ? DASH : GAP) - 1e-6) { carry = 0; on = !on }
        }
      }
    }
  })
  if (pos.length) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: MAP_COLORS.lane, side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })))
  }
  return g
}

export const MAP_COLORS = {
  grass: '#c6dcae', // the base lawn: soft, light, not neon
  park: '#b4d49c', // mapped parks / green space, a touch deeper
  water: '#b4d9ee',
  pool: '#90d6e6', // pale cyan
  road: '#a3a6a8', // worn asphalt grey, a step darker than the curb
  curb: '#f6f5f1', // pale concrete
  lane: '#ffffff',
}

/** Parks / green space and water as flat pale shapes; `open` opens them where a road runs through. */
export function buildAreas(areas: { kind: 'park' | 'water' | 'pool'; polygon: XY[] }[], open: (m: THREE.Material, lawn?: boolean) => THREE.Material = m => m): THREE.Group {
  const g = new THREE.Group()
  const mk = (color: string) => new THREE.MeshBasicMaterial({ color, toneMapped: false, side: THREE.DoubleSide })
  const mats = { park: open(mk(MAP_COLORS.park), true), water: reflective(open(mk(MAP_COLORS.water)), 'water'), pool: reflective(mk(MAP_COLORS.pool), 'water') }
  const lift = { park: 0.02, water: 0.025, pool: 0.05 } // pools sit above roads' layer so a pool is never hidden
  for (const a of areas) {
    if (a.polygon.length < 3) continue
    const m = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(a.polygon.map(p => new THREE.Vector2(p.x, p.y)))).rotateX(-Math.PI / 2), mats[a.kind])
    m.position.y = lift[a.kind]
    if (a.kind === 'pool') { // thin lighter rim like a pool coping
      const rim = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(a.polygon.map(p => v3(p.x, p.y, 0.06))), new THREE.LineBasicMaterial({ color: '#e9f7fb' }))
      g.add(rim)
    }
    g.add(m)
  }
  return g
}

/** Street names lying flat along the road (dark text with a white halo), like a navigation map: one per street, near the property (the origin) where no tree covers it. At most `max` labels, nearest first. `fitStreetLabels` gives them their size. */
export function buildStreetLabels(roads: { points: XY[]; widthM: number; name?: string }[], y = 0.12, trees: { x: number; y: number; crownM: number }[] = [], max = 14): THREE.Group {
  const g = new THREE.Group()
  const best = new Map<string, { pts: XY[]; widthM: number; len: number; at: number; dist: number }>() // `at`: metres along the piece to its point nearest the property
  for (const r of roads) {
    if (!r.name) continue
    let len = 0, at = 0, dist = Infinity
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1], dx = r.points[i].x - a.x, dy = r.points[i].y - a.y, seg = Math.hypot(dx, dy)
      const t = Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / (seg * seg || 1))), d = Math.hypot(a.x + t * dx, a.y + t * dy)
      if (d < dist) { dist = d; at = len + t * seg }
      len += seg
    }
    const cur = best.get(r.name), roomy = len > 40
    if (!cur || (roomy === cur.len > 40 ? (roomy ? dist < cur.dist : len > cur.len) : roomy)) best.set(r.name, { pts: r.points, widthM: r.widthM, len, at, dist })
  }
  const EM = 56, H = 88, USUAL = 3 // canvas pixels per letter size and per line; letter size (m) in the opening view
  const font = `${LABEL_FONT}, system-ui, sans-serif`
  for (const [name, { pts, len, at, widthM }] of [...best.entries()].sort((a, b) => a[1].dist - b[1].dist)) {
    if (g.children.length >= max) break
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')!
    ctx.font = font
    const text = ctx.measureText(name).width
    canvas.width = Math.ceil(text + 32); canvas.height = H
    const w = canvas.width / EM // all sizes from here on are for letters of 1 m
    if (len < w * 1.75 * 1.25) continue // street too short for its name
    ctx.font = font
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center'
    ctx.lineJoin = 'round'; ctx.lineWidth = 12; ctx.strokeStyle = 'rgba(255,255,255,0.95)'
    ctx.strokeText(name, canvas.width / 2, H / 2 + 3)
    ctx.fillStyle = '#374151'
    ctx.fillText(name, canvas.width / 2, H / 2 + 3)
    const spot = nameSpot(pts, widthM, at, (w * USUAL) / 2 + 2, trees)
    const tex = new THREE.CanvasTexture(canvas)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 8
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, H / EM).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 }),
    )
    mesh.position.copy(v3(spot.at.x, spot.at.y, y))
    mesh.rotation.y = spot.turn
    mesh.renderOrder = 2
    Object.assign(mesh.userData, { w, h: H / EM, turn: spot.turn, room: spot.room, gap: w * USUAL })
    g.add(mesh)
  }
  return g
}

/** Sizes the street names for this camera so they can be read, the right way up. One that would be longer than its street, runs into a nearer one or is seen edge-on is left out. */
export function fitStreetLabels(names: THREE.Group, camera: THREE.PerspectiveCamera, heightPx: number) {
  const e = camera.matrixWorld.elements, taken: Flat[] = []
  for (const o of names.children) {
    const u = o.userData as { w: number; h: number; turn: number; room: number }, p = o.position
    const along = Math.cos(u.turn) * e[0] - Math.sin(u.turn) * e[2] // text direction against the screen's right
    if (Math.abs(along) > 0.15) o.rotation.y = along < 0 ? u.turn + Math.PI : u.turn
    const depth = -seen.copy(p).applyMatrix4(camera.matrixWorldInverse).z
    if (depth < 1) { o.visible = false; continue }
    const size = nameSize(camera.position, p, u.turn, metresPerPixel(depth, camera.fov, heightPx)), w = u.w * size
    const up = (camera.position.y - p.y) / camera.position.distanceTo(p) // seen edge-on a name is only a white smear
    const alpha = THREE.MathUtils.smoothstep(up, 0.24, 0.4) * (1 - THREE.MathUtils.smoothstep(w / (2 * u.room || 1), 0.9, 1.05))
    const flat: Flat = { x: p.x, y: -p.z, turn: u.turn, w, h: u.h * size }
    o.visible = alpha > 0.02 && !taken.some(q => overlaps(q, flat))
    if (!o.visible) continue
    taken.push(flat)
    o.scale.setScalar(size)
    ;((o as THREE.Mesh).material as THREE.Material).opacity = alpha
  }
}

let pinTex: THREE.CanvasTexture | null = null
/** A red map pin standing on the searched house, tip just above the roof ridge at `ridgeY`. It always faces the camera and is never hidden by leaves. */
export function buildPin(ridgeY: number): THREE.Group {
  if (!pinTex) {
    const cv = document.createElement('canvas')
    cv.width = 128; cv.height = 176
    const g = cv.getContext('2d')!
    g.beginPath(); g.arc(64, 62, 52, Math.PI * 0.86, Math.PI * 2.14)
    g.quadraticCurveTo(100, 112, 64, 170); g.quadraticCurveTo(28, 112, 17, 84); g.closePath()
    g.fillStyle = '#e5382b'; g.fill()
    g.lineWidth = 6; g.lineJoin = 'round'; g.strokeStyle = '#ffffff'; g.stroke()
    g.beginPath(); g.arc(64, 60, 19, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill()
    pinTex = new THREE.CanvasTexture(cv)
    pinTex.colorSpace = THREE.SRGBColorSpace
  }
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: pinTex, depthTest: false, toneMapped: false, fog: false }))
  s.center.set(0.5, 0)
  s.scale.set(4, 5.5, 1)
  s.renderOrder = 9
  const g = new THREE.Group()
  g.add(s)
  g.position.y = ridgeY + 0.2
  return g
}
