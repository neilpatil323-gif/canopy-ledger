// What a user can change about a place, as steps that can be undone: the planted trees, the house outline and the existing trees taken off the map.
import type { XY } from './geo'
import { cm } from './link'
import type { PropertyState } from './loadProperty'
import type { PlacedTree } from './simulate'

export type Outline = { building: XY[]; source: PropertyState['source']; original: PropertyState['original'] }
/** New values, or as an undo step the old ones: only the parts that the action changed. */
export type Edit = { trees?: PlacedTree[]; outline?: Outline; dismissed?: ReadonlySet<string> }

export const outlineOf = (p: PropertyState): Outline => ({ building: p.building, source: p.source, original: p.original })
/** The user's own outline in place of the one that was found, which is kept for "Reset outline". */
export const ownOutline = (p: PropertyState, building: XY[]): Outline => ({
  building: building.map(cm), source: p.source === 'demo' ? 'demo' : 'placeholder', original: p.original ?? { building: p.building, source: p.source },
})
/** The step that takes `edit` back. */
export const stepBefore = (edit: Edit, now: Required<Edit>): Edit => ({
  ...(edit.trees && { trees: now.trees }), ...(edit.outline && { outline: now.outline }), ...(edit.dismissed && { dismissed: now.dismissed }),
})
/** The same address was loaded again: its trees are still the same, but the outline and the existing trees are new. */
export const treeSteps = (steps: Edit[]) => steps.filter(s => s.trees)
