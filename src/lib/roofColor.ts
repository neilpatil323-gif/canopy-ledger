// Roof colour read from the aerial photo, so each 3D house gets the colour of its real roof instead of a random one.
import { centroid, pointInPolygon, type XY } from './geo'
import { touchesGap, type Mosaic } from './imagery'

const pixels = new WeakMap<Mosaic, ImageData>()
function data(m: Mosaic): ImageData {
  let d = pixels.get(m)
  if (!d) { d = m.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, m.canvas.width, m.canvas.height); pixels.set(m, d) }
  return d
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }

/**
 * Median colour of the pixels inside the middle of a footprint, ignoring deep shadow and very bright glare.
 * Returns [r, g, b] (0-255) or null when the footprint is off the photo (or where it did not load) or too small to sample.
 */
export function sampleRoofRgb(m: Mosaic, polygon: XY[]): [number, number, number] | null {
  if (touchesGap(m, polygon)) return null
  const c = centroid(polygon)
  const inner = polygon.map(p => ({ x: c.x + (p.x - c.x) * 0.7, y: c.y + (p.y - c.y) * 0.7 }))
  const xs = inner.map(p => p.x), ys = inner.map(p => p.y)
  const step = Math.max(0.5, m.mpp * 2)
  const img = data(m), W = img.width, H = img.height
  const R: number[] = [], G: number[] = [], B: number[] = []
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += step) {
    for (let y = Math.min(...ys); y <= Math.max(...ys); y += step) {
      if (!pointInPolygon({ x, y }, inner)) continue
      const px = m.toPx({ x, y }), ix = Math.round(px.x), iy = Math.round(px.y)
      if (ix < 0 || iy < 0 || ix >= W || iy >= H) continue
      const i = (iy * W + ix) * 4, r = img.data[i], g = img.data[i + 1], b = img.data[i + 2]
      const lum = 0.299 * r + 0.587 * g + 0.114 * b
      if (lum < 45 || lum > 235) continue
      R.push(r); G.push(g); B.push(b)
    }
  }
  if (R.length < 8) return null
  return [median(R), median(G), median(B)]
}
