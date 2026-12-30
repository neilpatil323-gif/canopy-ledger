import type { Building, MappedTree, Road } from './api'
import type { LatLng, XY } from './geo'
import { loadMosaic } from './imagery'
import { detectTrees, estimateHeightM, type DetectedTree } from './trees'

/**
 * Trees already on and around the property: detected from the aerial photo (see trees.ts), plus any tree OpenStreetMap
 * volunteers have mapped (those win over a detection at the same spot and may carry a real height / crown width).
 */
export async function detectExistingTrees(origin: LatLng, buildings: Building[], mapped: MappedTree[], roads: Road[] = [], center?: XY): Promise<DetectedTree[]> {
  const m = await loadMosaic(origin)
  const ctx = m.canvas.getContext('2d', { willReadFrequently: true })!
  const img = ctx.getImageData(0, 0, m.canvas.width, m.canvas.height)
  const found = detectTrees({ data: img.data, width: img.width, height: img.height }, {
    mpp: m.mpp, toXY: m.toXY, toPx: m.toPx, exclude: buildings.map(b => b.polygon), radiusM: 190, roads, center,
  })
  const out = [...found]
  for (const t of mapped) {
    const crown = t.crownM ?? 5
    const i = out.findIndex(f => Math.hypot(f.x - t.x, f.y - t.y) < Math.max(crown, f.crownM) / 2)
    const merged = { id: '', x: t.x, y: t.y, crownM: crown, heightM: t.heightM ?? estimateHeightM(crown) }
    if (i >= 0) out[i] = { ...merged, id: out[i].id }
    else out.push(merged)
  }
  return out.map((t, i) => ({ ...t, id: `e${i + 1}` }))
}
