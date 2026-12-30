import * as THREE from 'three'
import type { XY } from '../lib/geo'
import { reflective } from './surfaces'
import { v3 } from './base3d'

// Everything the 3D view builds is reachable from here; houses and trees live in their own files.
export * from './base3d'
export * from './house3d'
export * from './tree3d'

// ------------------------------------------------------------------ props

/** Round numbered label that always faces the camera, matching the number in the "Your trees" list. */
export function numberBadge(n: number, selected: boolean): THREE.Sprite {
  const cv = document.createElement('canvas')
  cv.width = cv.height = 64
  const g = cv.getContext('2d')!
  g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fillStyle = selected ? '#f2a600' : '#ffffff'; g.fill()
  g.beginPath(); g.arc(32, 32, 24.5, 0, Math.PI * 2); g.fillStyle = '#065f46'; g.fill()
  g.fillStyle = '#ffffff'; g.font = '700 30px "Inter Variable", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(String(n), 32, 34)
  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, toneMapped: false, fog: false }))
  s.material.addEventListener('dispose', () => tex.dispose())
  s.renderOrder = 10
  return s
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
    return Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) < (o.userData.w as number) / 2 + 2 && Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) < 2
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

/** Street names lying flat along the road (grey text with a white halo), like a navigation map: one per street, at the point nearest the property (the origin). At most `max` labels. */
export function buildStreetLabels(roads: { points: XY[]; widthM: number; name?: string }[], y = 0.09, max = 14): THREE.Group {
  const g = new THREE.Group()
  const best = new Map<string, { pts: XY[]; len: number; at: number; dist: number }>() // `at`: metres along the piece to its point nearest the property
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
    if (!cur || (roomy === cur.len > 40 ? (roomy ? dist < cur.dist : len > cur.len) : roomy)) best.set(r.name, { pts: r.points, len, at, dist })
  }
  const H = 2.8 // letter height in metres (readable from the default zoomed-out framing)
  let count = 0
  for (const [name, { pts, len, at }] of [...best.entries()].sort((a, b) => a[1].dist - b[1].dist)) {
    if (count >= max) break
    const canvas = document.createElement('canvas')
    canvas.height = 64
    const ctx = canvas.getContext('2d')!
    ctx.font = '600 40px "Segoe UI", Arial, sans-serif'
    const textW = ctx.measureText(name).width
    canvas.width = Math.ceil(textW + 24)
    ctx.font = '600 40px "Segoe UI", Arial, sans-serif'
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center'
    ctx.lineJoin = 'round'; ctx.lineWidth = 9; ctx.strokeStyle = 'rgba(255,255,255,0.95)'
    ctx.strokeText(name, canvas.width / 2, 34)
    ctx.fillStyle = '#7b818b'
    ctx.fillText(name, canvas.width / 2, 34)
    const w = H * (canvas.width / 64)
    if (len < w * 1.25) continue // street too short for its name
    // that point on the polyline (kept clear of its ends) and the local direction there
    const along = Math.max(w * 0.6, Math.min(len - w * 0.6, at))
    let acc = 0, mid = pts[0], dx = 1, dy = 0
    for (let i = 1; i < pts.length; i++) {
      const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
      if (acc + seg >= along) { const t = (along - acc) / (seg || 1); mid = { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t }; dx = pts[i].x - pts[i - 1].x; dy = pts[i].y - pts[i - 1].y; break }
      acc += seg
    }
    if (dx < 0 || (Math.abs(dx) < 1e-6 && dy < 0)) { dx = -dx; dy = -dy } // text reads west-to-east (south-to-north on N-S streets)
    const tex = new THREE.CanvasTexture(canvas)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 8
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, H).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 }),
    )
    mesh.position.copy(v3(mid.x, mid.y, y))
    mesh.rotation.y = Math.atan2(dy, dx)
    mesh.renderOrder = 2
    mesh.userData.w = w
    mesh.userData.turn = mesh.rotation.y // the view turns it round when seen from the other side
    g.add(mesh)
    count++
  }
  return g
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
