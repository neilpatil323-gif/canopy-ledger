import type { Building, MappedTree, Road } from './api'
import type { LatLng, XY } from './geo'
import { loadMosaic } from './imagery'
import { runInWorker } from './photoWorker'
import { estimateHeightM, findTrees, type DetectedTree, type TreeJob } from './trees'

/**
 * Trees already on and around the property: detected from the aerial photo (see trees.ts), plus any tree OpenStreetMap
 * volunteers have mapped (those win over a detection at the same spot and may carry a real height / crown width).
 */
export async function detectExistingTrees(origin: LatLng, buildings: Building[], mapped: MappedTree[], roads: Road[] = [], center?: XY): Promise<DetectedTree[]> {
  const m = await loadMosaic(origin)
  const job: TreeJob = { exclude: buildings.map(b => b.polygon), radiusM: 190, roads, center }
  const found = await runInWorker(m, { kind: 'trees', input: job }, true).catch(() => findTrees(m, job))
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
