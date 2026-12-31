import { startTransition, useEffect, useMemo, useState } from 'react'
import { SPECIES, type TreeSize } from '../data/species'
import { background } from './background'
import { planShade, type PlacedTree, type PlanShade, type Property, type ShadeInputs, type Spot, type SpotInputs } from './simulate'
import type { Site } from './spots'

export type Plan = { property: Property; trees: PlacedTree[]; a: ShadeInputs; shade: PlanShade }

/** Shade of the whole plan, worked out in the background. `plan` is the last finished one; `pending` = a newer one is on its way. */
export function usePlan(property: Property, trees: PlacedTree[], a: ShadeInputs): { plan: Plan; pending: boolean } {
  const [last, setLast] = useState<Plan>(() => ({ property, trees, a, shade: planShade(property, trees, a) }))
  const empty = useMemo<Plan | null>(() => (trees.length ? null : { property, trees, a, shade: planShade(property, trees, a) }), [property, trees, a]) // no work, so no wait
  if (empty && last !== empty) setLast(empty) // so the next first tree does not bring back the figures of the plan before
  const done = last.property === property && last.trees === trees && last.a === a
  useEffect(() => {
    if (done || empty) return
    return background<'plan'>({ kind: 'plan', property, trees, a }, shade => startTransition(() => setLast({ property, trees, a, shade })))
  }, [property, trees, a, done, empty])
  return { plan: empty ?? last, pending: !empty && !done }
}

const NONE: ReadonlyMap<string, Spot | null> = new Map()

/** Best spot of every species on the bare lot. Searched once `site` is settled (null until then); empty while this address was never searched. */
export function useSpots(site: Site | null, a: SpotInputs, size: TreeSize, origin: Property['origin']): { spots: ReadonlyMap<string, Spot | null>; pending: boolean } {
  const [last, setLast] = useState<{ site: Site; a: SpotInputs; size: TreeSize; spots: Map<string, Spot | null> } | null>(null)
  const done = !!last && last.site === site && last.a === a && last.size === size
  useEffect(() => {
    if (!site || done) return
    const spots = new Map<string, Spot | null>()
    const drop = SPECIES.map(q => background<'spot'>({ kind: 'spot', site, sid: q.id, a, size }, s => {
      spots.set(q.id, s)
      if (spots.size === SPECIES.length) startTransition(() => setLast({ site, a, size, spots: new Map(SPECIES.map(x => [x.id, spots.get(x.id)!])) }))
    }))
    return () => drop.forEach(f => f())
  }, [site, a, size, done])
  return { spots: last && last.site.property.origin === origin ? last.spots : NONE, pending: !done }
}
