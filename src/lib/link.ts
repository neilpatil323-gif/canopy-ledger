// The page address carries the property, a corrected house outline, the planted trees and any changed assumptions, so a reload or a copied link brings them back.
import { SIZES, SPECIES, type TreeSize } from '../data/species'
import { cleanAssumptions, type Assumptions } from './assumptions'
import { isValidLatLng, polygonArea, type LatLng, type XY } from './geo'
import type { PropertyState } from './loadProperty'
import { localAssumptions } from './pricing'
import type { PlacedTree } from './simulate'

/** Places are kept to the centimetre, on the page as in the link: a reload then works with exactly the same figures. */
export const cm = (p: XY): XY => ({ x: Math.round(p.x * 100) / 100 + 0, y: Math.round(p.y * 100) / 100 + 0 })
/** The same for the searched point (7 decimals of a degree = 1 cm). */
export const pointCm = (p: LatLng): LatLng => ({ lat: +p.lat.toFixed(7), lng: +p.lng.toFixed(7) })

const treesToParam = (ts: PlacedTree[]) => ts.map(t => `${t.speciesId},${+t.x.toFixed(2)},${+t.y.toFixed(2)}${t.size && t.size !== 'medium' ? ',' + t.size : ''}`).join(';')
function treesFromParam(s: string | null, newId: () => string): PlacedTree[] | null {
  if (s === null) return null
  return s.split(';').flatMap(part => {
    const [speciesId, x, y, z] = part.split(','), size = z in SIZES ? (z as TreeSize) : undefined
    return SPECIES.some(sp => sp.id === speciesId) && Number.isFinite(+x) && Number.isFinite(+y) ? [{ id: newId(), speciesId, x: +x, y: +y, size }] : []
  }).slice(0, 60)
}

/** Only what the user changed, kept inside the panel's limits; everything else follows the area the house is in. */
function assumptionsFromParam(s: string | null): Partial<Assumptions> {
  const known = localAssumptions('Texas'), out: Partial<Assumptions> = {}
  for (const part of (s ?? '').split(';')) {
    const [k, v] = part.split(':')
    if (k in known && v && Number.isFinite(+v)) out[k as keyof Assumptions] = +v
  }
  return cleanAssumptions(out)
}

const MAX_CORNERS = 60, MAX_REACH_M = 150, MIN_AREA_M2 = 4
const side = (a: XY, b: XY, p: XY) => Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))
const crossesItself = (o: XY[]) => o.some((a, i) => {
  const b = o[(i + 1) % o.length]
  return o.slice(i + 1).some((c, k) => { const d = o[(i + k + 2) % o.length]; return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0 })
})
/** Why a link does not carry this outline (null = it does), as the end of "The outline …". The same rules hold for writing and reading. */
export function outlineProblem(o: XY[]): string | null {
  if (o.length < 3 || o.length > MAX_CORNERS) return 'has too many corners'
  if (!o.every(p => Math.hypot(p.x, p.y) <= MAX_REACH_M)) return 'reaches too far' // also NaN
  if (crossesItself(o)) return 'crosses itself'
  return polygonArea(o) < MIN_AREA_M2 ? 'is too small' : null
}
// metres east and north of the searched point: x_y_x_y_… ("_" needs no escaping, unlike "," and ";")
const outlineToParam = (o: XY[]) => o.map(cm).map(p => `${p.x}_${p.y}`).join('_')
function outlineFromParam(s: string): XY[] | null {
  if (s.length > 1200) return null
  const n = s.split('_')
  if (n.length % 2 || !n.every(v => /^-?\d+(\.\d+)?$/.test(v))) return null
  const o = Array.from({ length: n.length / 2 }, (_, i) => cm({ x: +n[2 * i], y: +n[2 * i + 1] }))
  return outlineProblem(o) ? null : o
}

const DRAFT = 'draft_' // a stand-in outline still being fitted: nothing is worked out from it yet

export type Link = {
  addr: string | null; point: LatLng | null; trees: PlacedTree[] | null; mine: Partial<Assumptions>
  /** the user's own house outline; `draft` = "Done editing outline" was not pressed yet */
  outline: XY[] | null; draft: boolean
}
export function readLink(search: string, newId: () => string): Link {
  const q = new URLSearchParams(search), [lat, lng] = (q.get('at') ?? '').split(',').map(Number), point = { lat, lng }
  const o = q.get('o') ?? '', draft = o.startsWith(DRAFT), outline = outlineFromParam(draft ? o.slice(DRAFT.length) : o)
  return { addr: q.get('addr')?.trim() || null, point: isValidLatLng(point) ? point : null, trees: treesFromParam(q.get('t'), newId), mine: assumptionsFromParam(q.get('a')), outline, draft: draft && !!outline }
}

/** The query for what the page shows. `trees` = null when they are the ones this place starts with. Other parameters in `search` stay. */
export function writeLink(search: string, prop: PropertyState, trees: PlacedTree[] | null, mine: Partial<Assumptions>, draft: boolean): string {
  const q = new URLSearchParams(search)
  for (const k of ['addr', 'at', 'o', 't', 'a']) q.delete(k)
  if (prop.source !== 'demo') { const p = pointCm(prop.origin); q.set('addr', prop.label); q.set('at', `${p.lat},${p.lng}`) }
  if (prop.original && !outlineProblem(prop.building)) q.set('o', (draft ? DRAFT : '') + outlineToParam(prop.building))
  if (trees) q.set('t', treesToParam(trees))
  const changed = Object.entries(mine).map(([k, v]) => `${k}:${+v.toFixed(6)}`)
  if (changed.length) q.set('a', changed.join(';'))
  return q.toString()
}
