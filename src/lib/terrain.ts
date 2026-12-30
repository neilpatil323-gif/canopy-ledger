// Real ground relief around the property from the public AWS "Terrarium" elevation tiles (global DEM, ~4 m/pixel at z15
// but built from ~10 m source data, so it shows the gentle slope of a lot, not individual kerbs or retaining walls).
import { toLatLng, type LatLng } from './geo'

export type Terrain = {
  /** ground height in metres above the lowest point of the area (never negative), at local (x, y) */
  heightAt: (x: number, y: number) => number
  /** highest minus lowest ground within 60 m of the origin */
  reliefM: number
}

const Z = 15
const HALF = 300 // metres: matches the wide photo
const STEP = 6
const FADE_FROM = 180 // relief is faded to zero toward the edge so it meets the flat horizon plane

const tileX = (lng: number) => ((lng + 180) / 360) * 2 ** Z
const tileY = (lat: number) => {
  const r = (lat * Math.PI) / 180
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z
}

async function loadTile(x: number, y: number): Promise<ImageData | null> {
  return new Promise(resolve => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = img.width; c.height = img.height
      const g = c.getContext('2d', { willReadFrequently: true })!
      g.drawImage(img, 0, 0)
      resolve(g.getImageData(0, 0, c.width, c.height))
    }
    img.onerror = () => resolve(null)
    img.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`
  })
}

const smooth = (t: number) => t * t * (3 - 2 * t)

export async function loadTerrain(origin: LatLng): Promise<Terrain | null> {
  const n = Math.round((2 * HALF) / STEP) + 1
  const pts: { lat: number; lng: number }[] = []
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pts.push(toLatLng(origin, { x: -HALF + i * STEP, y: -HALF + j * STEP }))
  const tiles = new Map<string, ImageData | null>()
  const keys = new Set(pts.map(p => `${Math.floor(tileX(p.lng))},${Math.floor(tileY(p.lat))}`))
  await Promise.all([...keys].map(async k => { const [x, y] = k.split(',').map(Number); tiles.set(k, await loadTile(x, y)) }))

  const elevAt = (lat: number, lng: number): number | null => {
    const fx = tileX(lng), fy = tileY(lat)
    const tile = tiles.get(`${Math.floor(fx)},${Math.floor(fy)}`)
    if (!tile) return null
    const px = (fx - Math.floor(fx)) * tile.width - 0.5, py = (fy - Math.floor(fy)) * tile.height - 0.5
    const x0 = Math.max(0, Math.min(tile.width - 2, Math.floor(px))), y0 = Math.max(0, Math.min(tile.height - 2, Math.floor(py)))
    const ax = Math.min(1, Math.max(0, px - x0)), ay = Math.min(1, Math.max(0, py - y0))
    const e = (x: number, y: number) => { const i = (y * tile.width + x) * 4; return tile.data[i] * 256 + tile.data[i + 1] + tile.data[i + 2] / 256 - 32768 }
    return (e(x0, y0) * (1 - ax) + e(x0 + 1, y0) * ax) * (1 - ay) + (e(x0, y0 + 1) * (1 - ax) + e(x0 + 1, y0 + 1) * ax) * ay
  }

  const grid = new Float32Array(n * n)
  for (let k = 0; k < pts.length; k++) {
    const e = elevAt(pts[k].lat, pts[k].lng)
    if (e == null) return null // a missing tile: stay flat rather than guess
    grid[k] = e
  }
  // two passes of 3×3 smoothing (the DEM is blocky at this scale)
  for (let pass = 0; pass < 2; pass++) {
    const src = grid.slice()
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      let s = 0
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) s += src[(j + dj) * n + i + di]
      grid[j * n + i] = s / 9
    }
  }
  let min = Infinity
  for (const v of grid) min = Math.min(min, v)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = -HALF + i * STEP, y = -HALF + j * STEP
    const d = Math.max(Math.abs(x), Math.abs(y))
    const fade = d <= FADE_FROM ? 1 : 1 - smooth(Math.min(1, (d - FADE_FROM) / (HALF - FADE_FROM)))
    grid[j * n + i] = (grid[j * n + i] - min) * fade
  }

  const heightAt = (x: number, y: number) => {
    const fx = (Math.max(-HALF, Math.min(HALF, x)) + HALF) / STEP, fy = (Math.max(-HALF, Math.min(HALF, y)) + HALF) / STEP
    const i = Math.min(n - 2, Math.floor(fx)), j = Math.min(n - 2, Math.floor(fy)), ax = fx - i, ay = fy - j
    return (grid[j * n + i] * (1 - ax) + grid[j * n + i + 1] * ax) * (1 - ay) + (grid[(j + 1) * n + i] * (1 - ax) + grid[(j + 1) * n + i + 1] * ax) * ay
  }
  let lo = Infinity, hi = -Infinity
  for (let y = -60; y <= 60; y += STEP) for (let x = -60; x <= 60; x += STEP) { const h = heightAt(x, y); lo = Math.min(lo, h); hi = Math.max(hi, h) }
  return { heightAt, reliefM: hi - lo }
}
