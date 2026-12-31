// The heavy jobs as plain data: background.ts sends them to the worker, which answers with runJob.
import type { TreeSize } from '../data/species'
import { planShade, type PlacedTree, type PlanShade, type Property, type ShadeInputs, type Spot, type SpotInputs } from './simulate'
import { bestPlanting, searchSpot, type BestPlanting, type Site } from './spots'

export type Job =
  | { kind: 'plan'; property: Property; trees: PlacedTree[]; a: ShadeInputs }
  | { kind: 'best'; site: Site; sid: string; trees: PlacedTree[]; a: SpotInputs & ShadeInputs; size: TreeSize }
  | { kind: 'spot'; site: Site; sid: string; a: SpotInputs; size: TreeSize }
export type Results = { plan: PlanShade; best: BestPlanting; spot: Spot | null }
export type Result = Results[Job['kind']]

export function runJob(j: Job): Result {
  if (j.kind === 'plan') return planShade(j.property, j.trees, j.a)
  if (j.kind === 'best') return bestPlanting(j.site, j.sid, j.trees, j.a, j.size)
  return searchSpot(j.site, j.sid, [], j.a, j.size)
}
