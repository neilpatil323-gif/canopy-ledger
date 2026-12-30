// Esri World Imagery mosaic around a point (the same photo the 2D map shows), fetched once and shared by the 3D ground
// texture and by existing-tree detection. Tiles are CORS-enabled, so the canvas stays readable.
import { toXY, type LatLng, type XY } from './geo'

export const IMAGERY_ZOOM = 19
const N = 9 // 9×9 tiles ≈ 600 m square at zoom 19: the photo reaches well past the loaded buildings, out toward the haze

export type Mosaic = {
  canvas: HTMLCanvasElement
  /** top-left / bottom-right corners in local metres */
  tl: XY
  br: XY
  /** metres per pixel */
  mpp: number
  toXY: (px: number, py: number) => XY
  toPx: (p: XY) => { x: number; y: number }
}

const tileX = (lng: number, z: number) => ((lng + 180) / 360) * 2 ** z
const tileY = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z
}
const tileLng = (x: number, z: number) => (x / 2 ** z) * 360 - 180
const tileLat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI

const cache = new Map<string, Promise<Mosaic>>()

export function loadMosaic(origin: LatLng): Promise<Mosaic> {
  const key = `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}`
  let p = cache.get(key)
  if (!p) {
    p = build(origin)
    cache.set(key, p)
    p.catch(() => cache.delete(key)) // allow a retry after a failure
  }
  return p
}

async function build(origin: LatLng): Promise<Mosaic> {
  const z = IMAGERY_ZOOM, size = 256
  const tx = Math.floor(tileX(origin.lng, z)), ty = Math.floor(tileY(origin.lat, z))
  const half = (N - 1) / 2
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = N * size
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  let loaded = 0
  await Promise.all(Array.from({ length: N * N }, (_, i) => new Promise<void>(resolve => {
    const dx = (i % N) - half, dy = Math.floor(i / N) - half
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => { g.drawImage(img, (dx + half) * size, (dy + half) * size, size, size); loaded++; resolve() }
    img.onerror = () => resolve()
    img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty + dy}/${tx + dx}`
  })))
  if (!loaded) throw new Error('Satellite tiles could not be loaded')
  const tl = toXY(origin, { lat: tileLat(ty - half, z), lng: tileLng(tx - half, z) })
  const br = toXY(origin, { lat: tileLat(ty + half + 1, z), lng: tileLng(tx + half + 1, z) })
  const sx = (br.x - tl.x) / canvas.width, sy = (tl.y - br.y) / canvas.height
  return {
    canvas, tl, br, mpp: (sx + sy) / 2,
    toXY: (px, py) => ({ x: tl.x + px * sx, y: tl.y - py * sy }),
    toPx: p => ({ x: (p.x - tl.x) / sx, y: (tl.y - p.y) / sy }),
  }
}
