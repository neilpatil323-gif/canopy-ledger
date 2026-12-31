// Fit every footprint to its real roof in the aerial photo, guess its roof form, and find swimming pools. Runs once per
// building / area list (results are stored on the cached objects), and is skipped silently if the photo can't be loaded.
// The work itself is in photoFit.ts and runs in the photo worker.
import type { Area, Building, Road } from './api'
import type { LatLng } from './geo'
import { loadMosaic, type Mosaic } from './imagery'
import { applyRefine, refineJob, refineSteps, type RefineStats } from './photoFit'
import { runInWorker, startPhotoWorker } from './photoWorker'

export { gapBetween, type RefineStats } from './photoFit'

const SLICE_MS = 12
let turn: Promise<unknown> = Promise.resolve() // one at a time: two searches can share the same cached buildings

export async function refineBuildings(origin: LatLng, buildings: Building[], areas?: Area[], roads?: Road[]): Promise<RefineStats> {
  void startPhotoWorker() // comes up while the photo loads
  const m = await loadMosaic(origin)
  const run = turn.then(() => refine(m, buildings, areas, roads))
  turn = run.catch(() => {})
  return run
}

async function refine(m: Mosaic, buildings: Building[], areas?: Area[], roads?: Road[]): Promise<RefineStats> {
  let answer
  try { answer = await runInWorker(m, { kind: 'refine', input: refineJob(buildings, areas, roads) }) } catch { return refineOnPage(m, buildings, areas, roads) }
  applyRefine(answer, buildings, areas, roads)
  return answer.stats
}

/** The same work on the page, in short slices so it stays usable. */
async function refineOnPage(m: Mosaic, buildings: Building[], areas?: Area[], roads?: Road[]): Promise<RefineStats> {
  const steps = refineSteps(m, buildings, areas, roads)
  for (;;) {
    const end = performance.now() + SLICE_MS
    do { const s = steps.next(); if (s.done) return s.value } while (performance.now() < end)
    await new Promise(r => setTimeout(r))
  }
}
