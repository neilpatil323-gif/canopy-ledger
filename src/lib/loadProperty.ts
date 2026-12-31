// Everything a search loads about one address, put together into what the page shows, with plain messages about what is missing.
import type { BuildingSource } from '../components/MapView'
import { BUSY_MAPS, fetchSurroundings, parseStreetAddress, pickHouse, placeholderFootprint, type Area, type Building, type MappedTree, type Road, type Surroundings } from './api'
import type { RoofForm } from './fitFootprint'
import { toXY, type LatLng, type XY } from './geo'
import { loadMosaic } from './imagery'
import { estimateLot } from './lotEstimate'
import { refineBuildings } from './refine'

export type HouseSpec = { levels?: number; heightM?: number }
export type PropertyState = {
  origin: LatLng; building: XY[]; source: BuildingSource; label: string; lot?: XY[]
  /** the lot outline was estimated from surrounding buildings and roads (not a surveyed parcel) */
  lotEstimated?: boolean
  houseSpec: HouseSpec; neighbors: Building[]; roads: Road[]; areas: Area[]
  /** how the house was chosen: exact street-address match, or just the building nearest the searched point */
  match: 'address' | 'nearest' | null
  sources: string[]
  /** roof form of the searched house, guessed from the aerial photo */
  roof?: RoofForm
  /** the outline as it was found, kept once the user starts dragging its corners */
  original?: { building: XY[]; source: BuildingSource }
}
export const NO_SPEC: HouseSpec = {}

/** No house is known here: the outline is only a stand-in that nobody has fitted yet, so nothing may be worked out from it. */
export const isStandIn = (p: PropertyState) => p.source === 'placeholder' && !p.original

/** A message about a loaded address. `retry` = loading it again may help. */
export type Note = { text: string; retry?: boolean }
export type Loaded = {
  prop: PropertyState; notes: Note[]
  /** every building and mapped tree nearby, for the search for existing trees */
  all: Building[]; mapped: MappedTree[]
  /** the aerial photo: all there, partly there, or not loaded (null = nothing was read from it) */
  photo: 'ok' | 'gaps' | 'down' | null
}

const ASK_TO_DRAW = 'Until then, drag the corners of the dashed outline onto your house in the photo.'

/** Load a property at a known point: building outline (+ storeys/height when mapped), neighbours and roads. Does not fail: what could not be loaded is in `notes`. `outlined` = the link brings the user's own outline. */
export async function loadProperty(g: { label: string; point: LatLng }, onStep: (step: string) => void, outlined = false): Promise<Loaded> {
  const DRAW = outlined ? 'The outline saved in this link is shown.' : ASK_TO_DRAW
  loadMosaic(g.point).catch(() => {}) // the photo comes down while the maps are asked; a failure is seen where it is used
  const none: PropertyState = { origin: g.point, building: placeholderFootprint(), source: 'placeholder', label: g.label, houseSpec: NO_SPEC, neighbors: [], roads: [], areas: [], match: null, sources: [] }
  onStep('Step 2 of 3: loading houses and streets')
  let s: Surroundings
  try { s = await fetchSurroundings(g.point) } catch (e) {
    if ((e as Error)?.message !== BUSY_MAPS) console.error(e) // our own mistake, not a busy service: do not hide it
    return { prop: none, notes: [{ text: `${BUSY_MAPS} ${DRAW}`, retry: true }], all: [], mapped: [], photo: null }
  }

  onStep('Step 3 of 3: matching roofs to the aerial photo')
  const notes: Note[] = []
  let photo: Loaded['photo'] = 'ok'
  try { // fit each outline to its roof edges in the aerial photo and read its roof form
    const r = await refineBuildings(g.point, s.buildings, s.areas, s.roads)
    if (r.missing) photo = 'gaps'
    if (r.houses) s.sources = [...s.sources.filter(x => !x.startsWith('roof outlines') && !x.startsWith('pools') && !x.startsWith('road lines')),
      ...(r.roadsFitted ? [`road lines and widths fitted to the photo (${r.roadsFitted} roads)`] : []),
      `roof outlines fitted to photo edges (${r.moved} of ${r.houses} adjusted${r.shift ? `, area shifted ${Math.hypot(r.shift.x, r.shift.y).toFixed(1)} m` : ''})`,
      ...(r.pools ? [`pools: ${r.pools} (mapped or seen in the photo)`] : [])]
  } catch { photo = 'down' } // keep the outlines as published

  const want = parseStreetAddress(g.label), house = pickHouse(s.buildings, want)
  const noAddresses = s.missing.includes('buildings')
  let prop: PropertyState = { ...none, neighbors: s.buildings, roads: s.roads, areas: s.areas, sources: s.sources }
  if (house) {
    const neighbors = s.buildings.filter(b => b !== house)
    const lot = estimateLot(house.polygon, neighbors.map(b => b.polygon), s.roads)?.polygon
    const match = want && house.address && parseStreetAddress(house.address)?.number === want.number ? 'address' : 'nearest'
    prop = { ...prop, building: house.polygon, source: house.source, neighbors, lot, lotEstimated: !!lot, houseSpec: { levels: house.levels, heightM: house.heightM }, roof: house.roof, match }
    if (match === 'nearest') notes.push(noAddresses
      ? { text: 'The service with street addresses did not answer, so the nearest mapped house is shown. It may not be yours.', retry: true }
      : { text: 'No building in the map data carries this exact street address, so the nearest house to the searched point is shown. Check it is yours; use "Edit outline" in 2D to adjust.' })
  } else {
    notes.push(s.missing.length
      ? { text: `No house was found here, and one of the free map services did not answer. Search again in a minute. ${DRAW}`, retry: true }
      : { text: `The map data has no house at this address. ${outlined ? DRAW : 'Drag the corners of the dashed outline onto your house in the photo.'}` })
  }
  if (house && s.missing.length && !(noAddresses && prop.match === 'nearest')) notes.push({ text: 'Some map data did not load, so parts of the map are missing and the figures may differ.', retry: true })
  if (photo === 'gaps') notes.push({ text: 'Part of the aerial photo did not load, so trees and roof outlines are missing or less exact there.', retry: true })
  return { prop, notes, all: s.buildings, mapped: s.trees, photo }
}

const SAME_PLACE_M = 5
/** Trees planted around `from`, as seen from `to`: null when that is another place. */
export function carryTrees<T extends XY>(trees: T[], from: LatLng, to: LatLng): T[] | null {
  const d = toXY(to, from), far = Math.hypot(d.x, d.y)
  if (!(far <= SAME_PLACE_M)) return null
  return far < 0.01 ? trees : trees.map(t => ({ ...t, x: t.x + d.x, y: t.y + d.y }))
}

/** House number, street and town, for a short line about an address ("4648, Jones Street, Plano, Collin County, …" -> "4648 Jones Street, Plano"). */
export function shortAddress(label: string): string {
  const parts = label.split(',').map(s => s.trim()).filter(Boolean)
  const n = parts.findIndex(p => /^\d+[A-Za-z]?$/.test(p))
  return n >= 0 && parts[n + 1] ? [`${parts[n]} ${parts[n + 1]}`, ...parts.slice(n + 2, n + 3)].join(', ') : parts.slice(0, 2).join(', ')
}
