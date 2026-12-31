import { distToLine, pointInPolygon, type XY } from '../lib/geo'

type P3 = { x: number; y: number; z: number } // three.js axes: y up, z south
/** What a drawn house fills: its real outline (x east, y north) up to the top of its roof. */
export type HouseBody = { poly: XY[]; top: number }

const plan = (p: P3): XY => ({ x: p.x, y: -p.z })

/** Is the camera in the house, or so close to its walls that it would look through them? */
export function insideHouse(camera: P3, h: HouseBody): boolean {
  const p = plan(camera)
  return camera.y < h.top && (pointInPolygon(p, h.poly) || distToLine(p, h.poly, true) < 0.6)
}

/** Does the house stand between the camera and the point looked at? Never true for the house that is being looked at. */
export function blocksView(camera: P3, target: P3, h: HouseBody): boolean {
  const a = plan(camera), b = plan(target), n = h.poly.length
  if (pointInPolygon(b, h.poly)) return false
  const dx = b.x - a.x, dy = b.y - a.y, cuts = [0, 1]
  for (let i = 0; i < n; i++) {
    const p = h.poly[i], q = h.poly[(i + 1) % n], ex = q.x - p.x, ey = q.y - p.y, cross = dx * ey - dy * ex
    if (Math.abs(cross) < 1e-9) continue
    const t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / cross, u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / cross
    if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t)
  }
  cuts.sort((x, y) => x - y)
  const heightAt = (t: number) => camera.y + (target.y - camera.y) * t
  for (let i = 0; i + 1 < cuts.length; i++) {
    const m = (cuts[i] + cuts[i + 1]) / 2
    if (pointInPolygon({ x: a.x + dx * m, y: a.y + dy * m }, h.poly) && Math.min(heightAt(cuts[i]), heightAt(cuts[i + 1])) < h.top) return true
  }
  return false
}

/** Metres that one screen pixel covers this far in front of the camera. */
export const metresPerPixel = (depth: number, fovDeg: number, heightPx: number) => (2 * depth * Math.tan((fovDeg * Math.PI) / 360)) / heightPx

const NAME_PX = 15, NAME_MIN = 1.75 // letter size on screen, and up close on the road (m)
/** Letter size (m) for a name lying on the ground with its text running along `turn`: tall enough to read from here, allowing for how much the view flattens it. */
export function nameSize(camera: P3, at: P3, turn: number, mPerPx: number): number {
  const dx = at.x - camera.x, dy = at.y - camera.y, dz = at.z - camera.z, d = Math.hypot(dx, dy, dz) || 1
  const toward = (-Math.sin(turn) * dx - Math.cos(turn) * dz) / d // how much the letters' height points along the view
  return Math.max(NAME_MIN, (NAME_PX * mPerPx) / Math.max(0.6, Math.sqrt(1 - toward * toward)))
}

export type NameSpot = { at: XY; turn: number; /** how far the street runs straight on either side (m) */ room: number }
/** Where on its street a name lies: near `near` (metres along the line), clear of its ends, its bends and the trees over it. `half`: half the name's length. */
export function nameSpot(pts: XY[], widthM: number, near: number, half: number, trees: { x: number; y: number; crownM: number }[] = []): NameSpot {
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y))
  const len = cum[cum.length - 1]
  const on = (s: number): XY => {
    let i = 1
    while (i < pts.length - 1 && cum[i] < s) i++
    const t = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1), a = pts[i - 1], b = pts[i]
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
  }
  const edge = Math.min(half, len / 2)
  let best: NameSpot = { at: on(len / 2), turn: 0, room: 0 }, least = Infinity
  for (let k = 0, n = Math.max(1, Math.ceil((len - 2 * edge) / 4)); k <= n; k++) {
    const s = edge + ((len - 2 * edge) * k) / n, at = on(s), a = on(s - edge), b = on(s + edge)
    let dx = b.x - a.x, dy = b.y - a.y
    if (dx < 0 || (Math.abs(dx) < 1e-6 && dy < 0)) { dx = -dx; dy = -dy } // text reads west-to-east (south-to-north on N-S streets)
    const l = Math.hypot(dx, dy) || 1, off = (p: XY) => Math.abs((p.x - at.x) * dy - (p.y - at.y) * dx) / l
    let room = 0
    for (let h = Math.min(2, edge); s - h >= -1e-6 && s + h <= len + 1e-6 && h < 150 && off(on(s - h)) < widthM / 2 && off(on(s + h)) < widthM / 2; h += 2) room = h
    const over = trees.filter(t => off(t) < t.crownM / 2 + 1.5 && Math.abs((t.x - at.x) * dx + (t.y - at.y) * dy) / l < half + t.crownM / 2).length
    const cost = Math.abs(s - near) + 25 * over + (room < edge - 2 ? 60 : 0)
    if (cost < least) { least = cost; best = { at, turn: Math.atan2(dy, dx), room } }
  }
  return best
}

export type Flat = { x: number; y: number; turn: number; w: number; h: number }
/** Do two turned rectangles on the ground touch? */
export function overlaps(a: Flat, b: Flat): boolean {
  const dx = b.x - a.x, dy = b.y - a.y
  return [a.turn, a.turn + Math.PI / 2, b.turn, b.turn + Math.PI / 2].every(t => {
    const reach = (r: Flat) => (Math.abs(Math.cos(r.turn - t)) * r.w + Math.abs(Math.sin(r.turn - t)) * r.h) / 2
    return Math.abs(dx * Math.cos(t) + dy * Math.sin(t)) < reach(a) + reach(b)
  })
}

/** Open ground a few metres from the house's walls, on the side seen `from`: where the keyboard's planting circle starts. */
export function openGround(house: XY[], from: XY, open: (p: XY) => boolean): XY | null {
  const xs = house.map(p => p.x), ys = house.map(p => p.y), REACH = 12, STEP = 1.5
  const all: { p: XY; cost: number }[] = []
  for (let x = Math.min(...xs) - REACH; x <= Math.max(...xs) + REACH; x += STEP) for (let y = Math.min(...ys) - REACH; y <= Math.max(...ys) + REACH; y += STEP) {
    const p = { x, y }, d = distToLine(p, house, true)
    if (d >= 3 && d <= REACH && !pointInPolygon(p, house)) all.push({ p, cost: Math.abs(d - 5) + 0.3 * Math.hypot(x - from.x, y - from.y) })
  }
  return all.sort((a, b) => a.cost - b.cost).find(q => open(q.p))?.p ?? null
}

const WINDOW = 60 // frames judged together
/**
 * On a slow graphics card, draw fewer pixels rather than fewer frames. A step down that does not help is undone, and the
 * pixels come back after a while of fast frames (waiting longer each time that turns out to be too much).
 */
export class Sharpness {
  ratio: number
  max: number
  private min: number
  private n = 0; private slow = 0; private sum = 0; private fast = 0
  private prev: number; private before = 0; private trial: 'up' | 'down' | null = null
  private stuck = false; private hold = 2000
  constructor(max: number, min = 0.7) { this.ratio = this.prev = this.max = max; this.min = Math.min(min, max) }
  /** the screen's own pixel ratio changed (browser zoom, another monitor) */
  setMax(max: number) {
    if (max === this.max) return
    this.ratio = this.ratio === this.max ? max : Math.min(this.ratio, max)
    this.max = max; this.min = Math.min(this.min, max); this.trial = null
  }
  /** Feed the time between two frames drawn one after the other. */
  frame(dt: number) {
    if (dt > 250) { this.n = this.slow = this.sum = 0; return } // just loaded something
    this.n++; this.sum += dt
    if (dt > 30) this.slow++
    if (this.n < WINDOW) return
    const mean = this.sum / this.n, slow = this.slow > 40, quick = this.slow <= 3, was = this.trial
    this.trial = null
    if (slow) {
      this.fast = 0
      if (was === 'up') { this.ratio = this.prev; this.hold = Math.min(60000, this.hold * 2) }
      else if (was === 'down' && mean > this.before * 0.9) { this.ratio = this.prev; this.stuck = true } // the pixels were not the problem
      else if (!this.stuck && this.ratio > this.min) { this.before = mean; this.step(Math.max(this.min, this.ratio * 0.8), 'down') }
    } else if (quick) {
      this.stuck = false
      this.fast += this.sum
      if (this.ratio < this.max && this.fast >= this.hold) { this.fast = 0; this.step(Math.min(this.max, this.ratio / 0.8), 'up') }
    } else this.fast = 0
    this.n = this.slow = this.sum = 0
  }
  private step(to: number, trial: 'up' | 'down') { this.prev = this.ratio; this.ratio = to; this.trial = trial }
}
