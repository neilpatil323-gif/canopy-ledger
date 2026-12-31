// Esri World Imagery mosaic around a point (the same photo the 2D map shows), fetched once and shared by the 3D ground
// texture and by existing-tree detection. Tiles are CORS-enabled, so the canvas stays readable.
import { toXY, type LatLng, type XY } from './geo'

export const IMAGERY_ZOOM = 19
const N = 9 // 9×9 tiles ≈ 600 m square at zoom 19: the photo reaches well past the loaded buildings, out toward the haze
const QUIET_MS = 7000 // no tile has arrived for this long: the ones still out have stalled
const FEW = 8, FEW_QUIET_MS = 3500 // with all but a few in, the line is clearly fine and the last ones are stuck: half as long
const ROUND_MS = 14000 // a slow line may trickle, but one round of requests never lasts longer than this
const SHARE_MS = 8000 // an incomplete photo serves the search that asked for it this long, then is loaded afresh
const KEEP = 2 // photos kept in memory (20 MB each, several times that with what is derived from them)
const GROUND = 'rgb(124,133,106)' // drawn where a tile is missing: dull lawn, neither tree, asphalt nor water to the detectors

/** A rectangle of photo pixels (x1 / y1 exclusive). */
export type PxBox = { x0: number; y0: number; x1: number; y1: number }

export type Mosaic = {
  canvas: HTMLCanvasElement
  /** top-left / bottom-right corners in local metres */
  tl: XY
  br: XY
  /** metres per pixel */
  mpp: number
  toXY: (px: number, py: number) => XY
  toPx: (p: XY) => { x: number; y: number }
  /** tiles that never arrived (0 = the whole photo), and where they are: plain green there, nothing may be read from it */
  missing: number
  gaps: PxBox[]
}

/** Whether a pixel position is in (or within `pad` pixels of) a part of the photo that did not load. */
export const inGap = (gaps: PxBox[] | undefined, x: number, y: number, pad = 0) =>
  !!gaps?.some(g => x >= g.x0 - pad && x < g.x1 + pad && y >= g.y0 - pad && y < g.y1 + pad)

/** Whether an outline (its bounding box, grown by `padM` metres) touches a part of the photo that did not load. */
export function touchesGap(m: Mosaic, poly: XY[], padM = 0): boolean {
  if (!m.gaps.length || !poly.length) return false
  const px = poly.map(m.toPx), xs = px.map(p => p.x), ys = px.map(p => p.y), pad = padM / m.mpp
  const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad
  return m.gaps.some(g => x1 >= g.x0 && x0 < g.x1 && y1 >= g.y0 && y0 < g.y1)
}

const tileX = (lng: number, z: number) => ((lng + 180) / 360) * 2 ** z
const tileY = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z
}
const tileLng = (x: number, z: number) => (x / 2 ** z) * 360 - 180
const tileLat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI

const cache = new Map<string, Promise<Mosaic>>() // least recently used first

/** The photo around a point. Safe to call early and often: calls for the same point share one request. */
export function loadMosaic(origin: LatLng): Promise<Mosaic> {
  const key = `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}`
  const p = cache.get(key) ?? build(origin)
  const drop = () => { if (cache.get(key) === p) cache.delete(key) }
  if (!cache.has(key)) p.then(m => { if (m.missing) setTimeout(drop, SHARE_MS) }, drop) // allow a retry after a failure, whole or partial
  cache.delete(key); cache.set(key, p)
  for (const old of cache.keys()) { if (cache.size <= KEEP) break; cache.delete(old) }
  return p
}

async function build(origin: LatLng): Promise<Mosaic> {
  const z = IMAGERY_ZOOM, size = 256
  const tx = Math.floor(tileX(origin.lng, z)), ty = Math.floor(tileY(origin.lat, z))
  const half = (N - 1) / 2
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = N * size
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  const out = new Set(Array.from({ length: N * N }, (_, i) => i)) // tiles still to come
  const open = new Set<HTMLImageElement>()
  let closed = false
  let told = (_tile: number, _arrived: boolean) => {} // how the round now running hears that a tile arrived or failed
  /** Ask for every tile still out and wait until all have answered or the rest have gone quiet. */
  const round = (retry: boolean) => new Promise<void>(resolve => {
    const waiting = new Set(out)
    let quiet = 0
    const end = () => { clearTimeout(quiet); clearTimeout(cap); resolve() }
    const listen = () => { clearTimeout(quiet); quiet = window.setTimeout(end, out.size <= FEW ? FEW_QUIET_MS : QUIET_MS) }
    const cap = window.setTimeout(end, ROUND_MS)
    const mine = told = (tile, arrived) => { waiting.delete(tile); if (!waiting.size) end(); else if (arrived) listen() }
    listen()
    for (const i of [...out]) {
      const col = i % N, row = Math.floor(i / N)
      const img = new Image()
      open.add(img)
      img.crossOrigin = 'anonymous'
      img.onload = () => { // a late first answer still counts during the retry
        open.delete(img)
        if (closed || !out.delete(i)) return
        g.drawImage(img, col * size, row * size, size, size); told(i, true)
      }
      img.onerror = () => { open.delete(img); if (told === mine) told(i, false) }
      // the retry has its own address: the browser would otherwise hang it onto the request that is stuck
      img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty + row - half}/${tx + col - half}${retry ? '?retry=1' : ''}`
    }
  })
  await round(false)
  if (out.size) await round(true)
  closed = true // from here on the picture must not change: it has been read
  for (const img of open) img.src = ''
  if (out.size > (N * N) / 2) throw new Error('The aerial photo could not be loaded.')
  const gaps = [...out].map(i => { const x0 = (i % N) * size, y0 = Math.floor(i / N) * size; return { x0, y0, x1: x0 + size, y1: y0 + size } })
  g.fillStyle = GROUND
  for (const b of gaps) g.fillRect(b.x0, b.y0, size, size)
  const tl = toXY(origin, { lat: tileLat(ty - half, z), lng: tileLng(tx - half, z) })
  const br = toXY(origin, { lat: tileLat(ty + half + 1, z), lng: tileLng(tx + half + 1, z) })
  return { canvas, ...frame(tl, br, canvas.width, canvas.height), missing: gaps.length, gaps }
}

/** Metres <-> pixels for a photo with these corners. */
function frame(tl: XY, br: XY, w: number, h: number): Pick<Mosaic, 'tl' | 'br' | 'mpp' | 'toXY' | 'toPx'> {
  const sx = (br.x - tl.x) / w, sy = (tl.y - br.y) / h
  return {
    tl, br, mpp: (sx + sy) / 2,
    toXY: (px, py) => ({ x: tl.x + px * sx, y: tl.y - py * sy }),
    toPx: p => ({ x: (p.x - tl.x) / sx, y: (tl.y - p.y) / sy }),
  }
}

/** The photo as plain data, for the photo worker (which has no canvas). */
export type PhotoData = { tl: XY; br: XY; gaps: PxBox[]; img: ImageData }
export function packMosaic(m: Mosaic): PhotoData {
  const { width, height } = m.canvas
  return { tl: m.tl, br: m.br, gaps: m.gaps, img: m.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, width, height) }
}
export function unpackMosaic(d: PhotoData): Mosaic {
  const { width, height } = d.img
  const canvas = { width, height, getContext: () => ({ getImageData: () => d.img }) } as unknown as HTMLCanvasElement // all the detectors ever ask of it
  return { canvas, ...frame(d.tl, d.br, width, height), missing: d.gaps.length, gaps: d.gaps }
}
