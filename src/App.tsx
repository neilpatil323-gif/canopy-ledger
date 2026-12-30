import { lazy, memo, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import AddressSearch from './components/AddressSearch'
import Fallback3D from './components/Fallback3D'
import AssumptionsPanel from './components/AssumptionsPanel'
import DashboardRaw from './components/Dashboard'
import EnvironmentRaw from './components/Environment'
import MapView, { type BuildingSource } from './components/MapView'
import Sources from './components/Sources'
import SpeciesCompareRaw from './components/SpeciesCompare'
import { SIZES, SPECIES, type TreeSize } from './data/species'
import { fetchSurroundings, geocode, parseStreetAddress, pickHouse, placeholderFootprint, type Area, type Building, type Road } from './lib/api'
import type { Assumptions } from './lib/assumptions'
import { DEMO_BUILDING, DEMO_EXISTING, DEMO_LABEL, DEMO_LOT, DEMO_NEIGHBORS, DEMO_ORIGIN, DEMO_ROADS, DEMO_TREES } from './lib/demo'
import { detectExistingTrees } from './lib/existingTrees'
import { frontDirection } from './lib/front'
import { refineBuildings } from './lib/refine'
import { estimateLot } from './lib/lotEstimate'
import type { RoofForm } from './lib/fitFootprint'
import { breakEven, buildFinance } from './lib/finance'
import { clockOffset, fmtClock, stateOf, timeZoneFor } from './lib/clock'
import { ft, pct, usd } from './lib/format'
import { treeDims } from './lib/growth'
import { localAssumptions, plantingPrice } from './lib/pricing'
import { houseDims } from './lib/houseDims'
import { centroid, distToLine, pointInPolygon, type LatLng, type XY } from './lib/geo'
import { bestSpot, shadowsAt, simulate, type PlacedTree } from './lib/simulate'
import type { DetectedTree } from './lib/trees'

// the charts do not depend on the time of day, so they are left alone while the sun moves
const Dashboard = memo(DashboardRaw), Environment = memo(EnvironmentRaw), SpeciesCompare = memo(SpeciesCompareRaw)
const Lot3D = lazy(() => import('./components/Lot3D'))

type HouseSpec = { levels?: number; heightM?: number }
type PropertyState = {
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
const NO_SPEC: HouseSpec = {}
const DEMO: PropertyState = {
  origin: DEMO_ORIGIN, building: DEMO_BUILDING, source: 'demo', label: DEMO_LABEL, lot: DEMO_LOT,
  houseSpec: NO_SPEC, neighbors: DEMO_NEIGHBORS, roads: DEMO_ROADS, areas: [], match: null, sources: [],
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** Usual clearance from a wall: 15 ft, or 10 ft for species that stay under about 28 ft wide in 30 years. */
const NO_YARDS: XY[][] = []
const wallFor = (speciesId: string) => { const sp = SPECIES.find(q => q.id === speciesId); return sp && treeDims(sp, 30).canopyM <= 8.6 ? 3 : 4.5 }
/** Crown width in 20 years, used to keep trees out of each other. */
const crown20 = (speciesId: string) => { const sp = SPECIES.find(q => q.id === speciesId); return sp ? treeDims(sp, 20).canopyM : 6 }
/** Species name inside a sentence: "live oak", but "Chinese pistache" and "Shumard oak". */
const inText = (name: string) => (/^(Chinese|Shumard|Lacey)/.test(name) ? name : name.toLowerCase())
const COMPASS = ['east', 'northeast', 'north', 'northwest', 'west', 'southwest', 'south', 'southeast']
let nextId = 1

// The page address carries the property, the planted trees and any changed assumptions, so a reload or a copied link brings them back.
const treesToParam = (ts: PlacedTree[]) => ts.map(t => `${t.speciesId},${+t.x.toFixed(2)},${+t.y.toFixed(2)}${t.size && t.size !== 'medium' ? ',' + t.size : ''}`).join(';')
function treesFromParam(s: string | null): PlacedTree[] | null {
  if (s === null) return null
  return s.split(';').flatMap(part => {
    const [speciesId, x, y, z] = part.split(','), size = z in SIZES ? (z as TreeSize) : undefined
    return SPECIES.some(sp => sp.id === speciesId) && Number.isFinite(+x) && Number.isFinite(+y) ? [{ id: `t${nextId++}`, speciesId, x: +x, y: +y, size }] : []
  }).slice(0, 60)
}
/** Only what the user changed; everything else follows the area the house is in. */
function assumptionsFromParam(s: string | null): Partial<Assumptions> {
  const known = localAssumptions('Texas'), out: Partial<Assumptions> = {}
  for (const part of (s ?? '').split(';')) {
    const [k, v] = part.split(':')
    if (k in known && v && Number.isFinite(+v)) out[k as keyof Assumptions] = +v
  }
  return out
}
const startParams = new URLSearchParams(window.location.search)
const startTrees = treesFromParam(startParams.get('t'))
const startAddr = startParams.get('addr')

const PriceTag = ({ usd: x }: { usd: number }) => <span className="block text-sm font-semibold leading-tight tabular-nums text-stone-900">{usd(x)}</span>

function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="border-b border-stone-200 px-5 py-4">
      <div className="mb-2.5 flex items-center justify-between"><h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">{title}</h2>{aside}</div>
      {children}
    </section>
  )
}

export default function App() {
  const [prop, setProp] = useState<PropertyState>(DEMO)
  const [trees, setTrees] = useState<PlacedTree[]>(!startAddr && startTrees ? startTrees : DEMO_TREES)
  const [chosen, setSpeciesId] = useState<string | null>(null) // null until the user picks a species
  const [selected, setSelected] = useState<string | null>(null)
  const state = prop.source === 'demo' ? 'Texas' : stateOf(prop.label)
  const [mine, setMine] = useState(() => assumptionsFromParam(startParams.get('a')))
  const local = useMemo(() => localAssumptions(state), [state])
  const a = useMemo<Assumptions>(() => ({ ...local, ...mine }), [local, mine])
  const setA = (next: Assumptions) => setMine(Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== local[k as keyof Assumptions])))
  const [plantSize, setPlantSize] = useState<TreeSize>('medium')
  const [year, setYear] = useState(20)
  const [month, setMonth] = useState(7)
  const [hour, setHour] = useState(16) // local mean solar time; shown to the user as clock time
  const [imagery, setImagery] = useState(false)
  const [satellite3d, setSatellite3d] = useState(() => new URLSearchParams(window.location.search).get('look') === 'satellite') // 3D look: false = clean light-grey map style (default), true = satellite photo
  const [editOutline, setEditOutline] = useState(false)
  const [mode, setMode] = useState<'2d' | '3d'>(() => (new URLSearchParams(window.location.search).get('view') === '2d' ? '2d' : '3d'))
  const [spin, setSpin] = useState(false)
  const [focus, setFocus] = useState(false) // 3D "my lot" view: just the chosen house and its lot
  const [resetKey, setResetKey] = useState(0)
  const [tab, setTab] = useState<'results' | 'compare' | 'sources'>('results')
  const cardRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  const [playing, setPlaying] = useState(false)
  const paused = useRef<number | null>(null) // where Play day was paused, so it carries on from there; otherwise it plays the whole day
  const [introOpen, setIntroOpen] = useState(true)
  // "Play the day": sweeps the sun from early morning to evening so you can watch the shadows move across the house.
  useEffect(() => {
    if (!playing) return
    const id = window.setTimeout(() => { if (hour >= 20) setPlaying(false); else setHour(Math.min(20, hour + 0.1)) }, 50)
    return () => window.clearTimeout(id)
  }, [playing, hour])
  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === cardRef.current)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])
  // Shareable link: ?addr=…&at=lat,lng&t=trees&a=assumptions restores a saved property on load.
  const restoring = useRef(!!startAddr)
  const keepView = useRef(!!startAddr && startParams.get('view') === '2d') // a link that asks for the 2D map keeps it for the first address
  useEffect(() => {
    if (!startAddr) return
    const [lat, lng] = (startParams.get('at') ?? '').split(',').map(Number)
    const load = Number.isFinite(lat) && Number.isFinite(lng) && startParams.get('at') ? openPoint({ label: startAddr, point: { lat, lng } }) : searchText(startAddr)
    void load.then(() => { if (startTrees) setTrees(startTrees); restoring.current = false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (restoring.current) return
    const q = new URLSearchParams(window.location.search)
    for (const k of ['addr', 'at', 't', 'a']) q.delete(k)
    if (prop.source !== 'demo') { q.set('addr', prop.label); q.set('at', `${prop.origin.lat.toFixed(6)},${prop.origin.lng.toFixed(6)}`) }
    if (prop.source === 'demo' ? trees !== DEMO_TREES : trees.length) q.set('t', treesToParam(trees))
    const changed = Object.entries(mine).map(([k, v]) => `${k}:${+v.toFixed(6)}`)
    if (changed.length) q.set('a', changed.join(';'))
    const s = q.toString()
    window.history.replaceState(null, '', s ? `?${s}` : window.location.pathname)
  }, [prop.source, prop.label, prop.origin, trees, mine])
  // Short message at the bottom of the map, with Undo when something was removed or refused.
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null)
  useEffect(() => {
    if (!toast) return
    const id = window.setTimeout(() => setToast(null), toast.undo ? 9000 : 4500)
    return () => window.clearTimeout(id)
  }, [toast])
  const toggleFullscreen = () => {
    if (document.fullscreenElement) { void document.exitFullscreen(); return }
    const el = cardRef.current
    if (el?.requestFullscreen) el.requestFullscreen().catch(() => setToast({ text: 'Full screen was refused by the browser.' }))
    else setToast({ text: 'This browser cannot show the map full screen.' })
  }
  const [existing, setExisting] = useState<DetectedTree[]>(DEMO_EXISTING)
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
  const [showExisting, setShowExisting] = useState(true)
  const [treeStatus, setTreeStatus] = useState<string | null>(null)
  const searchToken = useRef(0)
  const visibleExisting = useMemo(() => existing.filter(t => !dismissed.has(t.id)), [existing, dismissed])
  const dismissExisting = (id: string) => {
    if (prop.source === 'demo') { setToast({ text: 'Neighborhood trees are just scenery in the demo. Click open ground on your lot to plant.' }); return }
    setDismissed(s => new Set(s).add(id))
    setToast({ text: 'Existing tree removed from the map.', undo: () => setDismissed(s => { const n = new Set(s); n.delete(id); return n }) })
  }
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const property = useMemo(() => ({ origin: prop.origin, building: prop.building }), [prop.origin, prop.building])
  const dTrees = useDeferredValue(trees)
  const dA = useDeferredValue(a)
  const sim = useMemo(() => simulate(property, dTrees, dA), [property, dTrees, dA])
  const fin = useMemo(() => buildFinance(sim, dA), [sim, dA])
  const be = useMemo(() => breakEven(sim, dA), [sim, dA])
  const yr = Math.min(year, a.analysisYears)
  const roofM = useMemo(() => { if (prop.building.length < 3) return 0; const d = houseDims(prop.building, prop.houseSpec); return d.wallM + d.roofRiseM / 2 }, [prop.building, prop.houseSpec]) // mid-roof height
  // the side of the house that faces the street in its address (else the nearest street): the front door goes there
  const front = useMemo(() => frontDirection(prop.building, prop.label, prop.roads, 1e4), [prop.building, prop.roads, prop.label])
  /** outlines of the driveways and front paths drawn in the 3D map look (a tree is never planted on one) */
  const [yardsOf, setYardsOf] = useState<{ prop: PropertyState; areas: XY[][] } | null>(null)
  const yards = yardsOf && yardsOf.prop === prop ? yardsOf.areas : NO_YARDS
  const view = useMemo(() => shadowsAt(property, trees, a, yr, month, 21, hour, roofM), [property, trees, a, yr, month, hour, roofM])
  const clock = useMemo(() => clockOffset(prop.source === 'demo' ? 'America/Chicago' : timeZoneFor(prop.label, prop.origin), prop.origin.lng, month, 21), [prop.source, prop.label, prop.origin, month])
  const elsewhere = state !== 'Texas'

  /** Load a property at a known point: building outline (+ storeys/height when mapped), neighbours and roads. */
  async function openPoint(g: { label: string; point: LatLng }) {
    const token = ++searchToken.current
    setError(null); setNotice(null)
    try {
      setBusy('Looking up buildings…')
      let building = placeholderFootprint(), source: BuildingSource = 'placeholder'
      let houseSpec = NO_SPEC, neighbors: Building[] = [], roads: Road[] = [], areas: Area[] = [], match: PropertyState['match'] = null, sources: string[] = []
      let roof: RoofForm | undefined
      let lot: XY[] | undefined
      let all: Building[] = [], mapped: { x: number; y: number; crownM?: number; heightM?: number }[] = []
      try {
        const s = await fetchSurroundings(g.point)
        try { // fit each outline to its roof edges in the aerial photo and read its roof form
          const r = await refineBuildings(g.point, s.buildings, s.areas, s.roads)
          if (r.houses) s.sources = [...s.sources.filter(x => !x.startsWith('roof outlines') && !x.startsWith('pools') && !x.startsWith('road lines')),
            ...(r.roadsFitted ? [`road lines and widths fitted to the photo (${r.roadsFitted} roads)`] : []),
            `roof outlines fitted to photo edges (${r.moved} of ${r.houses} adjusted${r.shift ? `, area shifted ${Math.hypot(r.shift.x, r.shift.y).toFixed(1)} m` : ''})`,
            ...(r.pools ? [`pools: ${r.pools} (mapped or seen in the photo)`] : [])]
        } catch { /* photo unavailable: keep the outlines as published */ }
        const want = parseStreetAddress(g.label)
        const house = pickHouse(s.buildings, want)
        roads = s.roads; areas = s.areas; sources = s.sources; all = s.buildings; mapped = s.trees
        if (house) {
          building = house.polygon; source = house.source === 'ornl' ? 'ornl' : 'osm'
          houseSpec = { levels: house.levels, heightM: house.heightM }; roof = house.roof
          neighbors = s.buildings.filter(b => b !== house)
          lot = estimateLot(house.polygon, neighbors.map(b => b.polygon), s.roads)?.polygon
          match = want && house.address && parseStreetAddress(house.address)?.number === want.number ? 'address' : 'nearest'
          if (match === 'nearest') setNotice('No building in the map data carries this exact street address, so the nearest house to the searched point is shown. Check it is yours; use "Edit outline" in 2D to adjust.')
        } else {
          neighbors = s.buildings
          setNotice('No building outline found here. The free map service may be busy, so searching again in a minute can help. For now a dashed placeholder is shown: use "Edit outline" to drag its corners onto your house.')
        }
      } catch (err) {
        setNotice(`Building lookup failed (${(err as Error).message}). A dashed placeholder is shown: use "Edit outline" to fit it.`)
      }
      if (token !== searchToken.current) return
      setProp({ origin: g.point, building, source, label: g.label, lot, lotEstimated: !!lot, houseSpec, neighbors, roads, areas, match, sources, roof })
      setFocus(false) // a found house opens with its street around it; "My lot" shows it alone
      history.current = []; setSpeciesId(null)
      setTrees([]); setSelected(null); setSpotNote(null); setImagery(true); setEditOutline(source === 'placeholder' && mode === '2d')
      if (source !== 'placeholder' && !keepView.current) setMode('3d') // a found house opens straight in the 3D map view (unless the link asked for 2D)
      keepView.current = false
      setExisting([]); setDismissed(new Set()); setShowExisting(true)
      // Existing trees: detected from the aerial photo in the background (the map is already usable meanwhile).
      setTreeStatus('Detecting existing trees from the aerial photo…')
      detectExistingTrees(g.point, all, mapped, roads, building.length > 2 && source !== 'placeholder' ? centroid(building) : undefined)
        .then(t => { if (token === searchToken.current) setExisting(t) })
        .catch(err => { if (token === searchToken.current) setNotice(n => `${n ? n + ' ' : ''}Existing-tree detection unavailable (${(err as Error).message}).`) })
        .finally(() => { if (token === searchToken.current) setTreeStatus(null) })
    } catch (err) {
      setError((err as Error).message)
    } finally { setBusy(null) }
  }

  /** Free-text fallback when no suggestion applies (full geocode on explicit Search only). */
  async function searchText(q: string) {
    setError(null); setNotice(null)
    try {
      setBusy('Finding address…')
      const g = await geocode(q)
      await openPoint(g)
    } catch (err) {
      setError((err as Error).message)
      setBusy(null)
    }
  }

  function loadDemo() {
    searchToken.current++
    setExisting(DEMO_EXISTING); setDismissed(new Set()); setShowExisting(true); setTreeStatus(null)
    setFocus(false); history.current = []; setSpeciesId(null)
    setProp(DEMO); setTrees(DEMO_TREES); setImagery(false); setEditOutline(false); setError(null); setNotice(null); setSelected(null)
  }

  /** Why a tree cannot stand at a point (null = it can). An estimated lot line gets 3 m of slack, since the real one is unknown. */
  const blockedReason = useCallback((p: XY): string | null => {
    const { building: b, lot, neighbors, roads, areas } = prop
    if (b.length > 2 && (pointInPolygon(p, b) || distToLine(p, b, true) < 1)) return 'That is on the house. Pick a spot on open ground.'
    if (roads.some(r => distToLine(p, r.points) < r.widthM / 2)) return 'That is in the road. Pick a spot on your lot.'
    if (yards.some(y => pointInPolygon(p, y) || distToLine(p, y, true) < 0.8)) return 'That is on a driveway or path. Pick a spot on the lawn.'
    if (neighbors.some(n => pointInPolygon(p, n.polygon))) return 'That is another building. Pick a spot on your lot.'
    if (areas.some(r => r.kind !== 'park' && pointInPolygon(p, r.polygon))) return 'That is in the water. Pick a spot on open ground.'
    if (lot && lot.length > 2 && !pointInPolygon(p, lot) && distToLine(p, lot, true) > (prop.lotEstimated ? 3 : 0)) return 'That is outside your lot (the white line).'
    return null
  }, [prop, yards])
  /** One-click placement: searches the lot for the point where one more tree of the chosen species saves the most net energy. */
  const [spotNote, setSpotNote] = useState<{ text: string; use?: string } | null>(null)
  /** The one search behind "Plant at the best shade spot", the species picker and the Compare tab, so they always agree. */
  const searchSpot = useCallback((sid: string, others: PlacedTree[], as: Assumptions) => {
    const { lot, neighbors, roads } = prop, crown = crown20(sid)
    const hc = prop.building.length > 2 ? centroid(prop.building) : { x: 0, y: 0 }
    const near = neighbors.filter(n => Math.hypot(n.polygon[0].x - hc.x, n.polygon[0].y - hc.y) < 80)
    return bestSpot(property, others, sid, as, p => blockedReason(p) === null && (!lot || lot.length < 3 || (pointInPolygon(p, lot) && distToLine(p, lot, true) >= 1))
      && !near.some(n => distToLine(p, n.polygon, true) < 2.5)
      && !roads.some(r => distToLine(p, r.points) < r.widthM / 2 + 1.5)
      && !visibleExisting.some(t => Math.hypot(t.x - p.x, t.y - p.y) < Math.max(4, 0.4 * (t.crownM + crown))), wallFor(sid), plantSize)
  }, [prop, property, blockedReason, visibleExisting, plantSize])
  const lone = useMemo(() => new Map(SPECIES.map(q => [q.id, prop.building.length > 2 ? searchSpot(q.id, [], dA) : null])), [searchSpot, dA, prop.building])
  const spotFor = useCallback((sid: string) => lone.get(sid) ?? null, [lone])
  // a real lot may be too small for the usual first choice: until the user picks, offer the one that fits and saves most
  const speciesId = useMemo(() => {
    if (chosen) return chosen
    if (prop.source === 'demo' || lone.get(SPECIES[0].id)) return SPECIES[0].id
    const fit = SPECIES.filter(q => !q.caution).map(q => ({ id: q.id, k: lone.get(q.id)?.netKWh ?? 0 })).sort((x, y) => y.k - x.k)[0]
    return fit?.k > 0 ? fit.id : SPECIES[0].id
  }, [chosen, lone, prop.source])
  const plantBestSpot = (id: string = speciesId) => {
    const b = prop.building
    const search = (sid: string) => searchSpot(sid, trees, a)
    const sp = SPECIES.find(q => q.id === id)!, name = inText(sp.name)
    const s = search(id)
    if (!s) {
      const alt = SPECIES.filter(q => q.id !== id).map(q => ({ q, s: search(q.id) })).filter(x => x.s && x.s.netKWh >= 5)
        .sort((x, y) => +!!x.q.caution - +!!y.q.caution || y.s!.netKWh - x.s!.netKWh)[0] // a species with a warning comes last
      setSpotNote(alt
        ? { text: `No spot on this lot is clear of the house and the trees already there and also saves a useful amount of energy with a ${name}. A ${inText(alt.q.name)} does${alt.q.caution ? `, but note: ${alt.q.caution.toLowerCase()}` : ''}.`, use: alt.q.id }
        : { text: `No spot on this lot is both clear of the house and other trees and useful for shading it with a ${name}. You can still click the ground to plant one yourself.` })
      return
    }
    if (s.netKWh < 5) { setSpotNote({ text: `${trees.length ? 'Another' : 'A'} ${name} here would save only about ${Math.max(1, Math.round(s.netKWh))} kWh a year, so it is not worth planting for energy savings.` }); return }
    const before = buildFinance(simulate(property, trees, a), a), after = buildFinance(simulate(property, [...trees, { id: 'new', speciesId: id, x: s.x, y: s.y, size: plantSize }], a), a)
    const total = (f: typeof fin, keys: ('coolingSavings' | 'heatingPenalty' | 'investment' | 'maintenance' | 'replacement')[]) => f.rows.reduce((t, r) => t + keys.reduce((k, key) => k + r[key], 0), 0)
    const saves = total(after, ['coolingSavings', 'heatingPenalty']) - total(before, ['coolingSavings', 'heatingPenalty'])
    const costs = total(before, ['investment', 'maintenance', 'replacement']) - total(after, ['investment', 'maintenance', 'replacement'])
    addTree({ x: s.x, y: s.y }, id, 'Planted at the best shade spot.')
    const c = centroid(b), dir = COMPASS[(Math.round(Math.atan2(s.y - c.y, s.x - c.x) / (Math.PI / 4)) + 8) % 8]
    setSpotNote({ text: `Planted ${dir} of the house, ${ft(distToLine(s, b, true))} ft from the wall. Over ${a.analysisYears} years this tree costs about ${usd(costs)} and saves about ${usd(saves)} on bills.` })
  }

  // Every change to the trees can be undone, from the message on the map or with Ctrl+Z.
  const history = useRef<PlacedTree[][]>([])
  const undo = () => { const old = history.current.pop(); if (old) { setTrees(old); setSelected(null); setSpotNote(null); setToast({ text: 'Undone.' }) } }
  const commit = (next: PlacedTree[], text?: string) => {
    history.current = [...history.current.slice(-49), trees]
    setTrees(next); setSpotNote(null)
    if (text) setToast({ text, undo })
  }
  const undoRef = useRef(undo)
  useEffect(() => { undoRef.current = undo })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return
      if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return // typing keeps its own undo
      e.preventDefault(); undoRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  /** Advice about where a tree stands: too near the wall, or growing into another tree. null = fine. */
  const placeWarning = (t: { id?: string; speciesId: string } & XY): string | null => {
    const b = prop.building, need = wallFor(t.speciesId), wall = b.length > 2 ? distToLine(t, b, true) : 99, crown = crown20(t.speciesId)
    if (wall < need - 0.3) return `${ft(wall)} ft from the wall. ${ft(need)} ft or more is safer for roots and branches.`
    const k = trees.findIndex(q => q.id !== t.id && Math.hypot(q.x - t.x, q.y - t.y) < 0.36 * (crown20(q.speciesId) + crown))
    if (k >= 0) return `Close to tree ${k + 1}: they will grow into each other.`
    if (showExisting && visibleExisting.some(q => Math.hypot(q.x - t.x, q.y - t.y) < 0.36 * (q.crownM + crown))) return 'Close to a tree that is already there: they will grow into each other.'
    return null
  }
  const addTree = (p: XY, sid = speciesId, text = 'Planted.') => { const id = `t${nextId++}`; commit([...trees, { id, speciesId: sid, ...p, size: plantSize }], text); setSelected(id) }
  const plantAt = (p: XY) => {
    const why = blockedReason(p)
    if (why) { setToast({ text: why }); return }
    const warn = placeWarning({ speciesId, ...p })
    addTree(p, speciesId, warn ? `Planted. ${warn}` : 'Planted.')
  }
  const moveTree = (id: string, p: XY) => {
    const why = Number.isFinite(p.x) ? blockedReason(p) : null, t = trees.find(q => q.id === id)
    setSelected(id)
    if (why || !t || !Number.isFinite(p.x)) { // a refused move redraws the tree where it was
      if (why) setToast({ text: why })
      setTrees(ts => ts.map(q => (q.id === id ? { ...q } : q)))
      return
    }
    const warn = placeWarning({ id, speciesId: t.speciesId, ...p })
    commit(trees.map(q => (q.id === id ? { ...q, ...p } : q)), warn ? `Moved. ${warn}` : 'Moved.')
  }
  const removeTree = (id: string) => { commit(trees.filter(t => t.id !== id), 'Tree removed.'); setSelected(null) }
  const setTreeSpecies = (id: string, sid: string) => commit(trees.map(t => (t.id === id ? { ...t, speciesId: sid } : t)))
  const setTreeSize = (id: string, size: TreeSize) => commit(trees.map(t => (t.id === id ? { ...t, size } : t)))
  // What each tree adds on its own: the whole plan with it, minus the plan without it.
  const worth = useMemo(() => {
    if (dTrees.length > 12) return new Map<string, { saved: number; cost: number }>()
    const tot = (f: typeof fin) => ({ saved: f.rows.reduce((s, r) => s + r.coolingSavings + r.heatingPenalty, 0), cost: -f.rows.reduce((s, r) => s + r.investment + r.maintenance + r.replacement, 0) })
    const whole = tot(fin)
    return new Map(dTrees.map(t => { const rest = tot(buildFinance(simulate(property, dTrees.filter(q => q !== t), dA), dA)); return [t.id, { saved: whole.saved - rest.saved, cost: whole.cost - rest.cost }] }))
  }, [dTrees, dA, property, fin])
  useEffect(() => { setSpotNote(null) }, [prop.building, a]) // the note quotes figures that no longer hold
  const moveVertex = (i: number, p: XY) => setProp(pr => ({ ...pr, original: pr.original ?? { building: pr.building, source: pr.source }, building: pr.building.map((v, j) => (j === i ? p : v)), source: pr.source === 'osm' || pr.source === 'ornl' ? 'placeholder' : pr.source }))

  const sourceBadge = {
    demo: ['Demo outline', 'Illustrative house shape for the demo lot', 'bg-stone-100 text-stone-700'],
    osm: ['OpenStreetMap footprint', 'Community-mapped building footprint (not verified roof geometry)', 'bg-amber-50 text-amber-800'],
    ornl: [prop.match === 'address' ? 'Address found' : 'Nearest building', 'USA Structures (ORNL/FEMA) outline, aligned to the aerial photo.', prop.match === 'address' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'],
    placeholder: ['Approximate outline', 'Placeholder or hand-adjusted outline, not measured', 'bg-orange-50 text-orange-800'],
  }[prop.source]

  const propertySection = (
          <Section title="Property">
            <AddressSearch busy={!!busy} onPick={s => void openPoint({ label: s.label, point: s.point })} onSubmitText={q => void searchText(q)} />
            {busy && <p className="mt-2 text-xs text-stone-500" role="status">{busy}</p>}
            {!busy && treeStatus && <p className="mt-2 text-xs text-stone-500" role="status">{treeStatus}</p>}
            {error && <p className="mt-2 rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-red-800" role="alert">{error}</p>}
            {notice && <p className="mt-2 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">{notice}</p>}
            <p className="mt-2.5 line-clamp-2 text-xs text-stone-600" title={prop.label}>{prop.label}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span title={sourceBadge[1]} className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${sourceBadge[2]}`}>{sourceBadge[0]}</span>
              {prop.source !== 'demo' && <button onClick={loadDemo} className="text-xs font-medium text-emerald-800 hover:underline">Back to demo lot</button>}
            </div>
            {prop.source !== 'demo' && <p className="mt-1.5 text-xs text-stone-600">The house outline comes from public data and can miss a wing or a garage. Roof, doors, windows and driveway are approximate. <button onClick={() => { setMode('2d'); setImagery(true); setEditOutline(true); setTab('results') }} className="font-medium text-emerald-800 underline">Check the outline on the photo</button></p>}
            <details className="mt-2 text-xs leading-snug text-stone-600">
              <summary className="cursor-pointer font-medium hover:text-stone-700">Where the data comes from</summary>
              {prop.sources.length > 0 && <p className="mt-1" data-testid="data-sources">For this address: {prop.sources.join(' · ')}</p>}
              <p className="mt-1">Suggestions: Photon · lookup: Nominatim · buildings: USA Structures (ORNL/FEMA) + OpenStreetMap · roads: OpenStreetMap · aerial photo: Esri · elevation: AWS Terrain Tiles. Lookups run once when you choose an address.</p>
            </details>
          </Section>
  )

  const treesSection = (
          <Section title={`Your trees (${trees.length})`} aside={trees.length > 0 && <button onClick={() => { commit([], 'All trees removed.'); setSelected(null) }} className="-my-2 py-2 text-xs font-medium text-stone-600 hover:text-red-700">Remove all</button>}>
            {!trees.length && <p className="text-xs text-stone-600">No trees yet. Choose a species, then click the map to plant it. Drag a tree to move it.</p>}
            <ul className="space-y-1.5">
              {trees.map((t, i) => {
                const d = view.trees.find(v => v.id === t.id), w = worth.get(t.id), warn = placeWarning(t)
                const idle = !!w && w.saved < 0.04 * w.cost
                return (
                  <li key={t.id} onClick={() => setSelected(t.id)}
                    className={`rounded-lg border py-0.5 pl-2.5 text-sm ${selected === t.id ? 'border-emerald-700 bg-emerald-50' : 'border-stone-200'}`}>
                    <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-800 text-[11px] font-semibold text-white">{i + 1}</span>
                    <select value={t.speciesId} onChange={e => setTreeSpecies(t.id, e.target.value)} aria-label={`Species of tree ${i + 1}`}
                      className="min-w-0 flex-1 bg-transparent py-1.5 text-base sm:text-sm">
                      {SPECIES.map(sp => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
                    </select>
                    <button onClick={e => { e.stopPropagation(); removeTree(t.id) }} aria-label={`Remove tree ${i + 1}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-stone-500 hover:bg-red-50 hover:text-red-700 lg:h-8 lg:w-8">✕</button>
                    </div>
                    <div className="-mt-0.5 pb-1.5 pl-7 pr-2 text-xs leading-snug tabular-nums text-stone-600">
                      {d && <div>Year {yr}: {ft(d.heightM)} ft tall, {ft(d.canopyM)} ft wide</div>}
                      {(p => p && <div className="flex flex-wrap items-center gap-x-1.5">
                        <select value={t.size ?? 'medium'} onChange={e => setTreeSize(t.id, e.target.value as TreeSize)} aria-label={`Nursery size of tree ${i + 1}`} className="-ml-1 rounded bg-transparent py-1 font-medium text-stone-800 hover:bg-stone-100 lg:py-0">
                          {(Object.keys(SIZES) as TreeSize[]).map(z => <option key={z} value={z}>{SIZES[z].label} ({SIZES[z].pot})</option>)}
                        </select>
                        <span>{usd(p.tree)} tree + {usd(p.labor)} planting</span></div>)((q => q && plantingPrice(q, t.size, a))(SPECIES.find(q => q.id === t.speciesId)))}
                      {w && <div>{a.analysisYears} years: {Math.round(w.saved) < 0 ? <>adds <b className="text-red-700">{usd(-w.saved)}</b> to bills</> : <>saves <b className="text-emerald-800">{usd(w.saved)}</b></>}, costs <b className="text-stone-900">{usd(w.cost)}</b></div>}
                      {idle && <div className="text-amber-800">{Math.round(w.saved) < 0 ? 'Its winter shade costs more than its summer shade saves.' : 'Adds little shade the house does not already have.'} West of the house works best.</div>}
                      {warn && <div className="text-amber-800">{warn}</div>}
                    </div>
                  </li>
                )
              })}
            </ul>
            {sim.warnings.map(w => <p key={w} className="mt-2 text-xs text-amber-800">{w}</p>)}
          </Section>
  )
  const sizePicker = (
    <div className="grid grid-cols-3 gap-1 rounded-lg bg-stone-100 p-1" role="group" aria-label="Nursery size to plant">
      {(Object.keys(SIZES) as TreeSize[]).map(z => (
        <button key={z} aria-pressed={plantSize === z} onClick={() => { setPlantSize(z); setSpotNote(null) }}
          className={`rounded-md px-1 py-2 text-xs leading-tight transition-colors lg:py-1.5 ${plantSize === z ? 'bg-white font-semibold text-stone-900 shadow-sm ring-1 ring-stone-200' : 'text-stone-600 hover:text-stone-900'}`}>
          {SIZES[z].label}<span className="block text-[11px] font-normal text-stone-500">{SIZES[z].pot}, {ft(SIZES[z].heightM)} ft</span></button>
      ))}
    </div>
  )
  const spotMessage = spotNote && (
    <div className="mt-2 text-xs leading-snug text-stone-700" role="status">
      {spotNote.text}
      {spotNote.use && <button onClick={() => { setSpeciesId(spotNote.use!); plantBestSpot(spotNote.use) }} className="ml-1 font-semibold text-emerald-800 underline">Plant a {inText(SPECIES.find(s => s.id === spotNote.use)!.name)} instead</button>}
    </div>
  )

  return (
    <div className="flex min-h-screen flex-col bg-stone-100 text-stone-900 lg:h-screen lg:overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b border-stone-200 bg-white px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2.5">
          <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden><circle cx="13" cy="11" r="9" fill="#2f7d3b" /><rect x="12" y="15" width="2" height="9" rx="1" fill="#5a4632" /><path d="M4 24h18" stroke="#c9c2b6" strokeWidth="2" strokeLinecap="round" /></svg>
          <div>
            <div className="font-display text-[19px] font-semibold leading-tight tracking-tight">Canopy Ledger</div>
            <div className="text-xs leading-tight text-stone-500">What a tree is worth to your home, year by year</div>
          </div>
        </div>
        <nav className="flex gap-1 text-sm" aria-label="Views">
          {([['results', 'Results'], ['compare', 'Compare species'], ['sources', 'Sources & method']] as const).map(([k, l]) => (
            <button key={k} onClick={() => { setTab(k); mainRef.current?.scrollTo({ top: 0 }); window.scrollTo({ top: 0 }) }} aria-current={tab === k ? 'page' : undefined} className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 font-medium sm:px-3 transition-colors ${tab === k ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-100'}`}>{l}</button>
          ))}
        </nav>
        {prop.source === 'demo' && <span className="ml-auto hidden whitespace-nowrap rounded-full bg-stone-900 px-2.5 py-1 text-xs font-semibold text-white sm:inline">DEMO MODE · sample data</span>}
      </header>

      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        <aside className="order-2 w-full shrink-0 border-r border-stone-200 bg-white lg:order-1 lg:h-full lg:w-[360px] lg:overflow-y-auto">
          <div className="hidden lg:block">{propertySection}</div>

          {prop.source !== 'demo' && (
            <Section title={`Existing trees nearby (${visibleExisting.length})`} aside={<label className="flex items-center gap-1.5 text-xs text-stone-500"><input type="checkbox" checked={showExisting} onChange={e => setShowExisting(e.target.checked)} className="accent-emerald-700" />show</label>}>
              {treeStatus && !existing.length
                ? <p className="text-xs text-stone-500">Looking for trees in the aerial photo…</p>
                : <p className="text-xs leading-snug text-stone-600">{existing.length
                  ? 'Found in the aerial photo (green rings). Click one on the map to remove a wrong detection. Display only: not part of the shade or finance numbers.'
                  : 'No existing trees were detected.'}</p>}
              {dismissed.size > 0 && <button onClick={() => setDismissed(new Set())} className="mt-2 text-xs font-medium text-emerald-800 hover:underline">Restore {dismissed.size} removed</button>}
            </Section>
          )}

          <Section title="Plant a tree" aside={<span className="text-xs text-stone-500">or click the map</span>}>
            {sizePicker}
            <p className="mb-2 mt-1.5 text-xs leading-snug text-stone-600">Prices are for {state ?? 'the US on average'}: the tree plus planting. <button onClick={() => { setTab('sources'); mainRef.current?.scrollTo({ top: 0 }); window.scrollTo({ top: 0 }); setTimeout(() => document.getElementById('how-we-price')?.scrollIntoView({ block: 'start' }), 50) }} className="-my-1 py-2 font-medium text-emerald-800 underline">How we price trees</button></p>
            <div className="grid grid-cols-1 gap-1.5" role="group" aria-label="Species to plant">
              {SPECIES.map(sp => (
                <button key={sp.id} aria-pressed={speciesId === sp.id} onClick={() => { setSpeciesId(sp.id); setSpotNote(null) }}
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-sm transition-colors ${speciesId === sp.id ? 'border-emerald-700 bg-emerald-50' : 'border-stone-200 hover:bg-stone-50'}`}>
                  <span className="min-w-0"><span className="block font-medium leading-tight">{sp.name}</span><span className="block truncate text-xs italic leading-tight text-stone-500">{sp.latin}</span>{sp.caution && <span className="block text-[11px] font-medium text-amber-800">{sp.caution}</span>}</span>
                  {prop.building.length > 2 && !treeStatus && !lone.get(sp.id) ? <span className="ml-2 shrink-0 text-right text-[11px] font-medium text-amber-800"><PriceTag usd={plantingPrice(sp, plantSize, a).total} />No good spot</span> : <span className="ml-2 shrink-0 text-right text-[11px] text-stone-500"><PriceTag usd={plantingPrice(sp, plantSize, a).total} />{sp.leaf === 'evergreen' ? 'Green all year' : 'Bare in winter'}</span>}
                </button>
              ))}
            </div>
            <button onClick={() => plantBestSpot()} disabled={prop.building.length < 3} className="mt-2.5 w-full rounded-lg border border-emerald-700 px-3 py-2 text-sm font-medium text-emerald-900 transition-colors hover:bg-emerald-50 disabled:opacity-50">Plant at the best shade spot</button>
            {spotMessage}
          </Section>

          <div className="hidden lg:block">{treesSection}</div>

          <Section title="Assumptions">
            <details>
              <summary className="cursor-pointer text-sm font-medium text-stone-700">Adjust energy, cost and growth inputs</summary>
              <div className="mt-3"><AssumptionsPanel a={a} defaults={local} onChange={setA} /></div>
            </details>
          </Section>
        </aside>

        <main ref={mainRef} className="order-1 min-w-0 flex-1 lg:order-2 lg:h-full lg:overflow-y-auto">
          <div className="space-y-4 p-4">
            {tab === 'results' && prop.source === 'demo' && introOpen && (
              <div className="relative flex flex-wrap items-baseline gap-x-6 gap-y-1 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 pr-10 text-[13px] text-emerald-950">
                <div className="font-display text-base font-semibold">See what a tree is really worth to your house</div>
                <ol className="hidden flex-wrap gap-x-5 gap-y-0.5 sm:flex">
                  <li><b>1.</b> Search your address</li>
                  <li><b>2.</b> Pick a tree and click the ground</li>
                  <li><b>3.</b> Slide the year and time</li>
                </ol>
                <p className="sm:hidden">Search your address, tap the ground to plant a tree, then slide the year and time.</p>
                <button onClick={() => setIntroOpen(false)} aria-label="Dismiss introduction" className="absolute right-1 top-1 rounded px-3 py-2 text-emerald-800 hover:bg-emerald-100">✕</button>
              </div>
            )}
            <div className="rounded-2xl border border-stone-200/80 bg-white shadow-card lg:hidden [&>section]:border-b-0">{propertySection}</div>
            <div ref={cardRef} className={`overflow-hidden rounded-2xl border border-stone-200/80 bg-white shadow-card ${tab === 'results' ? '' : 'hidden'} ${fullscreen ? 'flex flex-col' : ''}`}>
              <div className={`relative ${fullscreen ? 'min-h-0 flex-1' : 'h-[62svh] min-h-[380px] lg:h-[max(380px,calc(100vh-440px))]'}`}>
                {mode === '2d' ? (tab !== 'results' ? null :
                  <MapView origin={prop.origin} building={prop.building} buildingSource={prop.source} lot={prop.lot} roads={prop.roads} areas={prop.areas} neighbors={prop.neighbors} imagery={imagery && prop.source !== 'demo'}
                    trees={trees} shadows={view.trees} selectedTreeId={selected} editOutline={editOutline}
                    existing={showExisting ? visibleExisting : []} onDismissExisting={dismissExisting} canDismiss={prop.source !== 'demo'}
                    onAddTree={plantAt} onMoveTree={moveTree} onSelectTree={setSelected} onMoveVertex={moveVertex} />
                ) : (
                  <Fallback3D onFail={() => { setMode('2d'); setNotice('The 3D view could not start in this browser (it needs WebGL). Showing the 2D map instead.') }}>
                  <Suspense fallback={<div className="flex h-full items-center justify-center text-sm text-stone-500">Loading 3D view…</div>}>
                    <Lot3D origin={prop.origin} building={prop.building} houseSpec={prop.houseSpec} roof={prop.roof} neighbors={prop.neighbors} roads={prop.roads} areas={prop.areas} lot={prop.lot} lotEstimated={prop.lotEstimated} front={front} onYards={areas => setYardsOf({ prop, areas })} focus={focus && !!prop.lot} imagery={satellite3d && prop.source !== 'demo'}
                      trees={trees} dims={view.trees} existing={visibleExisting} showExisting={showExisting} canDismiss={prop.source !== 'demo'} winter={month === 12 || month <= 2} fall={month === 11 ? 0.85 : month === 10 ? 0.25 : 0} blockedReason={blockedReason} onMoveTree={moveTree} onDismissExisting={dismissExisting} sun={view.sun} sunUp={view.sunUp} selectedTreeId={selected}
                      autoRotate={spin} resetKey={resetKey} onAddTree={plantAt} onSelectTree={setSelected}
                      onImageryError={m => { setSatellite3d(false); setNotice(`Satellite ground unavailable in 3D (${m}). Showing the map style.`) }} />
                  </Suspense>
                  </Fallback3D>
                )}
                <div className="absolute left-3 top-3 z-[500] flex overflow-hidden rounded-lg bg-white/95 text-xs font-medium shadow-sm ring-1 ring-stone-200" role="group" aria-label="Map mode">
                  {(['2d', '3d'] as const).map(m => (
                    <button key={m} onClick={() => setMode(m)} aria-pressed={mode === m}
                      className={`px-3.5 py-2.5 lg:px-3 lg:py-1.5 ${mode === m ? 'bg-stone-900 text-white' : 'hover:bg-stone-100'}`}>{m.toUpperCase()}</button>
                  ))}
                </div>
                <div className="pointer-events-none absolute right-3 top-3 z-[500] max-w-[calc(100%-6.5rem)] space-y-1 rounded-lg bg-white/95 px-3 py-2 text-xs shadow-sm ring-1 ring-stone-200">
                  <div className="font-medium text-stone-800">{MONTHS[month - 1]} 21 · {fmtClock(hour + clock)} · year {yr}</div>
                  {view.sunUp
                    ? <div className="hidden tabular-nums text-stone-600 sm:block">Sun {view.sun.elevationDeg.toFixed(0)}° high in the {COMPASS[Math.round((90 - view.sun.azimuthDeg + 360) / 45) % 8]}</div>
                    : <div className="text-stone-600">{view.sun.elevationDeg > -1 ? 'Sun too low to cast shade' : hour < 12 ? 'Before sunrise' : 'After dark'}</div>}
                  <div className="tabular-nums text-stone-600">Sun blocked on roof: <b className="text-stone-900">{pct(view.roofShaded)}</b></div>
                </div>
                {toast && (
                  <div className="absolute inset-x-0 bottom-16 z-[600] flex justify-center px-3" role="status">
                    <div className="flex items-center gap-3 rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-medium text-white shadow-lg">
                      {toast.text}
                      {toast.undo && <button onClick={() => { toast.undo!(); setToast(null) }} className="-my-1 rounded px-2 py-1 font-semibold text-emerald-300 hover:bg-white/10">Undo</button>}
                    </div>
                  </div>
                )}
                {(busy || treeStatus) && (
                  <div className="pointer-events-none absolute inset-x-0 top-14 z-[500] flex justify-center px-3" role="status">
                    <div className="flex items-center gap-2 rounded-full bg-stone-900/90 px-3.5 py-1.5 text-xs font-medium text-white shadow-md">
                      <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none" aria-hidden />
                      {busy ?? treeStatus}
                    </div>
                  </div>
                )}
                <div className={`absolute left-3 z-[1000] max-w-[calc(100%-6.5rem)] flex flex-wrap gap-1.5 ${mode === '2d' ? 'bottom-9 lg:bottom-3' : 'bottom-3'}`}>
                  {mode === '3d' && prop.lot && (
                    <button onClick={() => setFocus(v => !v)} aria-pressed={focus}
                      className={`rounded-lg px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ring-stone-200 ${focus ? 'bg-stone-900 text-white' : 'bg-white/95 hover:bg-white'}`}>{focus ? 'Show neighborhood' : 'My lot'}</button>
                  )}
                  {prop.source !== 'demo' && (mode === '3d'
                    ? <button onClick={() => setSatellite3d(v => !v)} className="rounded-lg bg-white/95 px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ring-stone-200 hover:bg-white">{satellite3d ? 'Map view' : 'Satellite view'}</button>
                    : <button onClick={() => setImagery(v => !v)} className="rounded-lg bg-white/95 px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ring-stone-200 hover:bg-white">{imagery ? 'Schematic view' : 'Satellite view'}</button>)}
                  {mode === '2d' && prop.original && (
                    <button onClick={() => { setProp(pr => (pr.original ? { ...pr, building: pr.original.building, source: pr.original.source, original: undefined } : pr)); setToast({ text: 'Outline put back as it was found.' }) }} className="rounded-lg bg-white/95 px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ring-stone-200 hover:bg-white">Reset outline</button>
                  )}
                  {mode === '2d' ? (
                    <button onClick={() => setEditOutline(v => !v)} className={`rounded-lg px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ${editOutline ? 'bg-orange-600 text-white ring-orange-700' : 'bg-white/95 ring-stone-200 hover:bg-white'}`}>{editOutline ? 'Done editing outline' : 'Edit outline'}</button>
                  ) : (
                    <>
                      <button onClick={() => setSpin(v => !v)} aria-pressed={spin} className={`rounded-lg px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ${spin ? 'bg-stone-900 text-white ring-stone-900' : 'bg-white/95 ring-stone-200 hover:bg-white'}`}>{spin ? 'Stop spinning' : 'Auto-spin'}</button>
                      <button onClick={() => setResetKey(k => k + 1)} className="rounded-lg bg-white/95 px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ring-stone-200 hover:bg-white">Reset view</button>
                      <button onClick={toggleFullscreen} className="rounded-lg bg-white/95 px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ring-stone-200 hover:bg-white">{fullscreen ? 'Exit full screen' : 'Full screen'}</button>
                    </>
                  )}
                </div>
              </div>
              <div className="grid gap-x-6 gap-y-3 border-t border-stone-200 px-4 py-3 md:grid-cols-3">
                <label className="block text-xs text-stone-600">
                  <div className="flex justify-between"><span>Years after planting</span><b className="tabular-nums text-stone-900">Year {yr}</b></div>
                  <input type="range" min={0} max={a.analysisYears} value={yr} onChange={e => setYear(+e.target.value)} className="mt-1 w-full accent-emerald-700" aria-label="Year" />
                </label>
                <label className="block text-xs text-stone-600">
                  <div className="flex justify-between"><span>Date</span><b className="text-stone-900">{MONTHS[month - 1]} 21</b></div>
                  <input type="range" min={1} max={12} value={month} onChange={e => setMonth(+e.target.value)} className="mt-1 w-full accent-emerald-700" aria-label="Month" />
                </label>
                <div className="block text-xs text-stone-600">
                  <div className="flex items-center justify-between"><span className="flex items-center gap-1.5">Time of day
                    <button type="button" onClick={() => { if (playing) paused.current = hour; else if (paused.current !== hour || hour >= 19.75) setHour(5); setPlaying(!playing) }} aria-pressed={playing}
                      className="-my-0.5 w-[5rem] rounded-md border border-stone-300 py-1.5 text-center text-xs lg:py-0.5 font-medium text-stone-700 hover:bg-stone-100">{playing ? '❚❚ Pause' : '▶ Play day'}</button></span>
                    <b className="tabular-nums text-stone-900">{fmtClock(hour + clock)}</b></div>
                  <input type="range" min={5} max={20} step={0.25} value={hour} onChange={e => { setPlaying(false); setHour(+e.target.value) }} className="mt-1 w-full accent-emerald-700" aria-label="Time of day" aria-valuetext={fmtClock(hour + clock)} />
                </div>
              </div>
              {trees.length > 0 && fin.rows[yr] && (
                <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-stone-200 bg-stone-50 px-4 py-2 text-xs tabular-nums text-stone-700" aria-live="off">
                  <span className="font-semibold text-stone-900">Year {yr}</span>
                  {yr > 0 && (v => <span>bills {v < 0 ? 'up' : 'down'} <b className={v < 0 ? 'text-red-700' : 'text-emerald-800'}>{usd(Math.abs(v))}</b></span>)(Math.round(fin.rows[yr].coolingSavings + fin.rows[yr].heatingPenalty))}
                  {yr > 0 && <span>upkeep <b className="text-stone-900">{usd(-fin.rows[yr].maintenance - fin.rows[yr].replacement)}</b></span>}
                  <span>total so far <b className={fin.rows[yr].cumulative < 0 ? 'text-red-700' : 'text-emerald-800'}>{usd(fin.rows[yr].cumulative)}</b></span>
                </div>
              )}
              <div className="border-t border-stone-200 px-4 py-3 lg:hidden">
                <div className="flex gap-2">
                  <select value={speciesId} onChange={e => { setSpeciesId(e.target.value); setSpotNote(null) }} aria-label="Species to plant next" className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-base">
                    {SPECIES.map(sp => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
                  </select>
                  <button onClick={() => plantBestSpot()} disabled={prop.building.length < 3} className="shrink-0 rounded-lg bg-emerald-800 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">Plant at best spot</button>
                </div>
                <div className="mt-2">{sizePicker}</div>
                {spotMessage || <p className="mt-1.5 text-xs leading-snug text-stone-600">{usd(plantingPrice(SPECIES.find(q => q.id === speciesId)!, plantSize, a).total)} planted, at {state ?? 'average US'} prices. Or tap the ground on the map to plant this species.</p>}
              </div>
            </div>

            {tab === 'results' && (
              <>
                <div className="rounded-2xl border border-stone-200/80 bg-white shadow-card lg:hidden [&>section]:border-b-0">{treesSection}</div>
                {elsewhere && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-snug text-amber-950">
                    <b>Cooling, heating and rainfall are still Texas values.</b> Tree prices, planting, upkeep and electricity use {state ? `${state} prices` : 'US average prices'}. Set your own home's energy use and rainfall under Assumptions. The tree species are also Texas ones and may not suit your climate.
                  </p>
                )}
                <Dashboard f={fin} be={be} year={yr} treeCount={sim.validTrees.length} discountRate={a.discountRate} price={a.electricityPrice} />
                {sim.validTrees.length > 0 && <Environment years={sim.years} f={fin} carbonPrice={a.carbonPricePerTonne} year={yr} />}
              </>
            )}
            {tab === 'compare' && (prop.building.length > 2 ? <SpeciesCompare property={property} a={dA} size={plantSize} spotFor={spotFor} /> : <p className="text-sm text-stone-500">A building outline is needed to compare species.</p>)}
            {tab === 'sources' && <div className="rounded-2xl border border-stone-200/80 bg-white shadow-card p-5"><Sources /></div>}

            <footer className="pb-4 text-center text-xs text-stone-500">
              Modeled estimates for planning, not measured results or financial advice.
            </footer>
          </div>
        </main>
      </div>
    </div>
  )
}





