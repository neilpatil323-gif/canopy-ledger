import { lazy, memo, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import AddressSearch from './components/AddressSearch'
import Fallback3D from './components/Fallback3D'
import AssumptionsPanel from './components/AssumptionsPanel'
import Sources from './components/Sources'
import SpeciesCompareRaw from './components/SpeciesCompare'
import { SIZES, SPECIES, type TreeSize } from './data/species'
import { geocode, type GeocodeResult } from './lib/api'
import type { Assumptions } from './lib/assumptions'
import { DEMO_BUILDING, DEMO_EXISTING, DEMO_LABEL, DEMO_LOT, DEMO_NEIGHBORS, DEMO_ORIGIN, DEMO_ROADS, DEMO_TREES } from './lib/demo'
import { outlineOf, ownOutline, stepBefore, treeSteps, type Edit } from './lib/edits'
import { detectExistingTrees } from './lib/existingTrees'
import { frontDirection } from './lib/front'
import { cm, outlineProblem, pointCm, readLink, writeLink, type Link } from './lib/link'
import { carryTrees, isStandIn, loadProperty, NO_SPEC, shortAddress, type Loaded, type PropertyState } from './lib/loadProperty'
import { breakEven, buildFinance } from './lib/finance'
import { clockOffset, fmtClock, stateOf, timeZoneFor } from './lib/clock'
import { ft, pct, usd } from './lib/format'
import { part } from './lib/part'
import { localAssumptions, plantingPrice } from './lib/pricing'
import { houseDims } from './lib/houseDims'
import { centroid, distToLine, type XY } from './lib/geo'
import { background } from './lib/background'
import { shadowsAt, simulate, withoutTree, type PlacedTree } from './lib/simulate'
import { blockedAt, crown20, insideHouse, treeAt, treesOutside, wallFor, type BestPlanting, type Ground } from './lib/spots'
import { usePlan, useSpots } from './lib/usePlan'
import type { DetectedTree } from './lib/trees'

const SpeciesCompare = memo(SpeciesCompareRaw) // does not depend on the time of day
const Results = part('figures and charts', 'flex min-h-[40rem] justify-center rounded-2xl border border-stone-200/80 bg-white p-8 text-center text-sm text-stone-600 shadow-card', () => import('./components/Results'))
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
/** Starting 3D keeps a slow computer busy for seconds, so the figures are drawn first, unless their download takes long. */
const painted = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r))))
const figuresFirst = Promise.race([Results.preload().then(painted), wait(2000)]) // a tab in the background paints nothing
const MapView = part('2D map', 'flex h-full items-center justify-center px-8 text-center text-sm text-stone-600', () => import('./components/MapView'))
let no3DCode = false // the 3D code itself did not download (which says nothing about WebGL)
/** React keeps a failed download for good, so another try needs a new component. */
const lazyLot3D = () => lazy(() => figuresFirst.then(() => import('./components/Lot3D')).then(m => { no3DCode = false; return m }, e => { no3DCode = true; throw e }))

const NO_3D_CODE = 'The 3D view could not be downloaded, so the 2D map is shown. Check your connection.'

/** A message in the Property panel; `retry` puts a "Try again" button after it. */
type Notice = { text: string; retry?: () => void }
const DEMO: PropertyState = {
  origin: DEMO_ORIGIN, building: DEMO_BUILDING, source: 'demo', label: DEMO_LABEL, lot: DEMO_LOT,
  houseSpec: NO_SPEC, neighbors: DEMO_NEIGHBORS, roads: DEMO_ROADS, areas: [], match: null, sources: [],
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const NO_YARDS: XY[][] = []
const sameOutlines = (p: XY[][], q: XY[][]) => p.length === q.length && p.every((o, i) => o.length === q[i].length && o.every((v, j) => v.x === q[i][j].x && v.y === q[i][j].y))
/** Species name inside a sentence: "live oak", but "Chinese pistache" and "Shumard oak". */
const inText = (name: string) => (/^(Chinese|Shumard|Lacey)/.test(name) ? name : name.toLowerCase())
const COMPASS = ['east', 'northeast', 'north', 'northwest', 'west', 'southwest', 'south', 'southeast']
let nextId = 1
const newTreeId = () => `t${nextId++}`
const newVisitId = () => Date.now() + Math.random()
const start = readLink(window.location.search, newTreeId)

const NoticeLine = ({ n, className, role }: { n: Notice; className: string; role: 'alert' | 'status' }) => (
  <p className={`mt-2 rounded-md px-2.5 py-1.5 text-xs ${className}`} role={role}>{n.text}{n.retry && <button onClick={n.retry} className="-my-1.5 ml-1.5 py-1.5 font-semibold underline">Try again</button>}</p>
)
const PriceTag = ({ usd: x }: { usd: number }) => <span className="block text-sm font-semibold leading-tight tabular-nums text-stone-900">{usd(x)}</span>

type ToastText = { text: string; undo?: () => void }
/** The short message with Undo. The box around it stays in the page, so screen readers hear a new text; only the message itself takes clicks. */
const Toast = ({ toast, undoRef, className }: { toast: ToastText | null; undoRef: React.Ref<HTMLButtonElement>; className: string }) => (
  <div className={`pointer-events-none flex justify-center ${className}`} role="status">
    {toast && (
      <div className="pointer-events-auto flex items-center gap-3 rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-medium text-white shadow-lg">
        {toast.text}
        {toast.undo && <button ref={undoRef} onClick={toast.undo} className="-my-1 rounded px-2 py-1 font-semibold text-emerald-300 hover:bg-white/10">Undo</button>}
      </div>
    )}
  </div>
)

/** True once `on` has lasted a moment, so a quick update does not flash. */
function useLasting(on: boolean) {
  const [lasting, setLasting] = useState(false)
  useEffect(() => { const id = window.setTimeout(() => setLasting(on), on ? 150 : 0); return () => window.clearTimeout(id) }, [on])
  return on && lasting
}
/** Shown beside figures that are being worked out again. */
const Updating = ({ on, className = '' }: { on: boolean; className?: string }) => (on ? <span className={`text-xs font-medium text-amber-800 ${className}`}>Updating…</span> : null)

function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="border-b border-stone-200 px-5 py-4">
      <div className="mb-2.5 flex items-center justify-between"><h2 className="text-xs font-semibold uppercase tracking-wide text-stone-600">{title}</h2>{aside}</div>
      {children}
    </section>
  )
}

export default function App() {
  const [prop, setProp] = useState<PropertyState>(() => (!start.addr && start.outline ? { ...DEMO, ...ownOutline(DEMO, start.outline) } : DEMO))
  const [trees, setTrees] = useState<PlacedTree[]>((!start.addr && start.trees) || DEMO_TREES)
  const [chosen, setSpeciesId] = useState<string | null>(null) // null until the user picks a species
  const [selected, setSelected] = useState<string | null>(null)
  const state = prop.source === 'demo' ? 'Texas' : stateOf(prop.label)
  const [mine, setMine] = useState(start.mine)
  const local = useMemo(() => localAssumptions(state), [state])
  const a = useMemo<Assumptions>(() => ({ ...local, ...mine }), [local, mine])
  const setA = (next: Assumptions) => setMine(Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== local[k as keyof Assumptions])))
  const [plantSize, setPlantSize] = useState<TreeSize>('medium')
  const [year, setYear] = useState(20)
  const [month, setMonth] = useState(7)
  const [setTo, setHour] = useState(17.5) // time on the clock, so it stays the same when the date changes; the sun needs solar time, see `clock`
  const [dayFrom, dayTo] = prop.origin.lat > 50 ? [0, 24] : [4, 22.5] // sunrise to sunset in June, from Maine to western North Dakota; Alaska has light nearly all night
  const hour = Math.min(dayTo, Math.max(dayFrom, setTo))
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
  const [chipAt, setChipAt] = useState<HTMLElement | null>(null), [creditAt, setCreditAt] = useState<HTMLElement | null>(null) // where the 3D view puts its house and lot chip and its map credit, in line with what else lies on the map
  const undoButton = useRef<HTMLButtonElement>(null)
  const [playing, setPlaying] = useState(false)
  const paused = useRef<number | null>(null) // where Play day was paused, so it carries on from there; otherwise it plays the whole day
  const [introOpen, setIntroOpen] = useState(true)
  // "Play the day": sweeps the sun from early morning to evening so you can watch the shadows move across the house.
  useEffect(() => {
    if (!playing) return
    const id = window.setTimeout(() => { if (hour >= dayTo) setPlaying(false); else setHour(Math.min(dayTo, hour + 0.1)) }, 50)
    return () => window.clearTimeout(id)
  }, [playing, hour, dayTo])
  // The 2D map steps in when 3D cannot run, so its code is fetched too, but after everything the page opens with.
  useEffect(() => {
    let id = 0
    const later = () => { id = window.setTimeout(() => void MapView.preload(), 3000) }
    if (document.readyState === 'complete') later(); else window.addEventListener('load', later, { once: true })
    return () => { window.clearTimeout(id); window.removeEventListener('load', later) }
  }, [])
  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === cardRef.current)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])
  // Shareable link: ?addr=…&at=lat,lng&o=outline&t=trees&a=assumptions restores a saved property on load.
  const link = useRef<(Link & { addr: string; back?: boolean }) | null>(start.addr ? { ...start, addr: start.addr } : null) // until its address has loaded; the page address stays as it is meanwhile. `back` = reached with Back or Forward
  const keepView = useRef(!!start.addr && new URLSearchParams(window.location.search).get('view') === '2d') // a link that asks for the 2D map keeps it for the first address
  const started = useRef(false) // StrictMode runs effects twice, and two loads of one link got in each other's way
  const openLink = (l: Link & { addr: string }) => void (l.point ? openPoint({ label: l.addr, point: l.point }, true) : searchText(l.addr))
  useEffect(() => {
    if (!link.current || started.current) return
    started.current = true
    openLink(link.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Short message at the bottom of the map, with Undo when something was changed.
  const [toast, setToast] = useState<ToastText | null>(null)
  // It sits above the map buttons; when those are scrolled out of view, at the bottom of the window.
  const mapButtons = useRef<HTMLDivElement>(null)
  const [buttonsSeen, setButtonsSeen] = useState(true)
  useEffect(() => {
    const seen = new IntersectionObserver(([e]) => setButtonsSeen(e.isIntersecting), { rootMargin: '-120px 0px 0px' }) // room for the message above them
    seen.observe(mapButtons.current!)
    return () => seen.disconnect()
  }, [])
  const toggleFullscreen = () => {
    if (document.fullscreenElement) { void document.exitFullscreen(); return }
    const el = cardRef.current
    if (el?.requestFullscreen) el.requestFullscreen().catch(() => setToast({ text: 'Full screen was refused by the browser.' }))
    else setToast({ text: 'This browser cannot show the map full screen.' })
  }
  const [existing, setExisting] = useState<DetectedTree[]>(DEMO_EXISTING)
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set())
  const [showExisting, setShowExisting] = useState(true)
  const [treeStatus, setTreeStatus] = useState<string | null>(null)
  const [treesUnknown, setTreesUnknown] = useState(false) // no photo to look for them in, which is not the same as no trees
  const searchToken = useRef(0), treeToken = useRef(0) // the newest search, and the newest look for existing trees: only those may change the page
  const visibleExisting = useMemo(() => existing.filter(t => !dismissed.has(t.id)), [existing, dismissed])
  const dismissExisting = (id: string) => {
    if (prop.source === 'demo') { setToast({ text: 'Neighborhood trees are just scenery in the demo. Tap or click open ground on your lot to plant.' }); return }
    commit({ dismissed: new Set(dismissed).add(id) }, 'Existing tree removed from the map.')
  }
  const [spotNote, setSpotNote] = useState<{ text: string; use?: string } | null>(null)
  const history = useRef<Edit[]>([]) // what Undo takes back, newest last
  const unfinishedLook = useRef<(() => void) | null>(null) // starts the current look again: for a place that was left before it was done
  const [busy, setBusy] = useState<{ name: string; step: string } | null>(null)
  const [error, setError] = useState<Notice | null>(null)
  const [notices, setNotices] = useState<Notice[]>([])
  const addNotice = (text: string, retry?: () => void) => setNotices(ns => [...ns.filter(n => n.text !== text), { text, retry }])
  const [box, setBox] = useState<{ n: number; text?: string }>({ n: 0 }) // the search box: a new text only goes into an empty one, a new `n` starts it afresh
  const [Lot3D, setLot3D] = useState(lazyLot3D)
  const [kept3d, setKept3d] = useState(mode === '3d') // once opened, the 3D view stays (hidden behind the 2D map), so going back to it takes no time
  if (mode === '3d' && !kept3d) setKept3d(true)
  const drawn = (prop.original ?? prop).source === 'placeholder' // no house was found: the outline is the user's own work
  const standIn = drawn && (!prop.original || editOutline) // not fitted yet ("Done editing" ends it): no 3D house, best spot or money until then
  // The page address follows every change. Another place gets its own entry in the browser history, so Back returns to the one before.
  const visit = useRef<number>(window.history.state?.visit ?? newVisitId()), newEntry = useRef(false)
  const ownTrees = prop.source === 'demo' ? trees !== DEMO_TREES : trees.length > 0
  useEffect(() => {
    if (link.current) return
    const q = writeLink(window.location.search, prop, ownTrees ? trees : null, mine, standIn), url = q ? `?${q}` : window.location.pathname
    if (newEntry.current) window.history.pushState({ visit: visit.current }, '', url)
    else window.history.replaceState({ visit: visit.current }, '', url)
    newEntry.current = false
  }, [prop, trees, ownTrees, mine, standIn])

  const property = useMemo(() => ({ origin: prop.origin, building: prop.building }), [prop.origin, prop.building])
  const dA = useDeferredValue(a)
  // Shade is worked out in the background and only from the inputs it depends on; money is quick and follows every step of a slider.
  const { growthMultiplier, lifespanOverride, analysisYears, baseCoolingKWh, maxCoolingReduction, baseHeatingKWh, maxHeatingPenalty } = a
  const growth = useMemo(() => ({ growthMultiplier, lifespanOverride }), [growthMultiplier, lifespanOverride])
  const shadeA = useMemo(() => ({ ...growth, analysisYears }), [growth, analysisYears])
  const spotA = useMemo(() => ({ ...growth, baseCoolingKWh, maxCoolingReduction, baseHeatingKWh, maxHeatingPenalty }), [growth, baseCoolingKWh, maxCoolingReduction, baseHeatingKWh, maxHeatingPenalty])
  const counted = useMemo(() => treesOutside(prop.building, trees), [prop.building, trees]) // a tree inside the house outline is not part of the plan
  const { plan, pending } = usePlan(property, counted, shadeA)
  const planA = useMemo(() => ({ ...dA, ...plan.a }), [dA, plan]) // never mixes new tree growth with old shade
  const sim = useMemo(() => simulate(plan.property, plan.trees, planA, plan.shade), [plan, planA])
  const fin = useMemo(() => buildFinance(sim, planA), [sim, planA])
  const be = useMemo(() => breakEven(sim, planA), [sim, planA])
  const updating = useLasting(pending || dA !== a)
  const waiting = !!toast?.undo && (pending || dA !== a) // whether to undo is decided on the new figures, so the time starts when they are there
  useEffect(() => {
    if (!toast || waiting) return
    const id = window.setTimeout(() => setToast(null), toast.undo ? 9000 : 4500)
    return () => window.clearTimeout(id)
  }, [toast, waiting])
  const yr = Math.min(year, a.analysisYears)
  const chartYr = useDeferredValue(yr) // the charts redraw after the slider and the map
  const roofM = useMemo(() => { if (prop.building.length < 3) return 0; const d = houseDims(prop.building, prop.houseSpec); return d.wallM + d.roofRiseM / 2 }, [prop.building, prop.houseSpec]) // mid-roof height
  // the side of the house that faces the street in its address (else the nearest street): the front door goes there
  const front = useMemo(() => frontDirection(prop.building, prop.label, prop.roads, 1e4), [prop.building, prop.roads, prop.label])
  /** Outlines of the driveways and front paths (a tree is never planted on one), and what they were made for. `sure`: not just missing because the satellite look draws none. */
  const [yardsOf, setYardsOf] = useState<{ prop: PropertyState; trees: DetectedTree[]; areas: XY[][]; sure: boolean } | null>(null)
  const yards = yardsOf && yardsOf.prop.origin === prop.origin ? yardsOf.areas : NO_YARDS // after an outline edit the old ones hold until the new ones are there
  const learnYards = (areas: XY[][], sure: boolean) => setYardsOf(o => {
    const here = o?.prop === prop ? o : null
    if (here && !areas.length && !sure) return here // the known ones still hold
    const same = here && sameOutlines(here.areas, areas)
    return same && here.sure === sure && here.trees === existing ? here : { prop, trees: existing, areas: same ? here.areas : areas, sure }
  })
  // The 3D view reports them. In 2D its code works them out in the background, loaded only then.
  const needYards = mode === '2d' && !standIn && prop.building.length > 2 && !(yardsOf?.prop === prop && yardsOf.trees === existing && yardsOf.sure)
  useEffect(() => {
    if (!needYards) return
    let off = false
    const id = window.setTimeout(() => {
      import('./components/yardAreas').then(m => m.yardAreas({ ...prop, front, detected: existing }, () => off))
        .catch(() => []) // not downloaded: go on without them, as before
        .then(areas => { if (areas && !off) learnYards(areas, true) })
    }, 50)
    return () => { off = true; window.clearTimeout(id) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needYards, prop, front, existing])
  /** hours the clock is ahead of solar time */
  const clock = useMemo(() => clockOffset(prop.source === 'demo' ? 'America/Chicago' : timeZoneFor(prop.label, prop.origin), prop.origin.lng, month, 21), [prop.source, prop.label, prop.origin, month])
  const view = useMemo(() => {
    const at = (ts: PlacedTree[]) => shadowsAt(property, ts, growth, yr, month, 21, hour - clock, roofM), all = at(trees)
    return counted === trees ? all : { ...all, roofShaded: at(counted).roofShaded, trees: all.trees.map(t => (counted.some(q => q.id === t.id) ? t : { ...t, poly: [], roofPoly: [] })) }
  }, [property, trees, counted, growth, yr, month, hour, clock, roofM])
  const elsewhere = state !== 'Texas'

  /** What the page shows now. A load takes seconds, so it looks here when it is done and not at what was there when it began. */
  const shown = { prop, trees, mine, chosen, existing, dismissed, treesUnknown, notices, mode, imagery, editOutline }
  const latest = useRef(shown)
  useEffect(() => { latest.current = shown })
  const snapshot = () => ({ ...latest.current, steps: history.current, look: unfinishedLook.current })
  type Snapshot = ReturnType<typeof snapshot>
  const visits = useRef(new Map<number, Snapshot>()) // the places opened since the page was loaded, by their entry in the browser history
  /** Keep the place on the page for Back and Forward. false = this entry belongs to a link that never opened: its address is all there is to it. */
  const keepVisit = () => { if (link.current) return false; visits.current.set(visit.current, snapshot()); return true }
  /** The next change of the page address becomes a new entry in the browser history. */
  const startVisit = () => { visit.current = newVisitId(); newEntry.current = true }
  /** The search box follows the place Back or Forward leads to, instead of keeping the last search. */
  const showInBox = (text?: string) => setBox(b => ({ n: b.n + 1, text }))
  function restore(old: Snapshot) {
    searchToken.current++; treeToken.current++; link.current = null; unfinishedLook.current = null
    setBusy(null); setError(null); setNotices(old.notices); setTreeStatus(null)
    setProp(old.prop); setTrees(old.trees); setMine(old.mine); setSpeciesId(old.chosen); setExisting(old.existing); setDismissed(old.dismissed); setTreesUnknown(old.treesUnknown)
    setMode(old.mode); setImagery(old.imagery); setEditOutline(old.editOutline); setSelected(null); setSpotNote(null); setFocus(false)
    showInBox(old.prop.source === 'demo' ? undefined : old.prop.label)
    history.current = old.steps
    old.look?.()
  }
  /** Another place takes over the page: say that the trees planted here are gone, and offer the way back. */
  function offerBack(old: Snapshot, kept: boolean, text = `Your ${old.trees.length === 1 ? 'tree' : `${old.trees.length} trees`} stayed at ${old.prop.source === 'demo' ? 'the demo lot' : shortAddress(old.prop.label)}.`) {
    setToast({ text, undo: () => { if (kept) window.history.back(); else restore(old); setToast({ text: 'Undone.' }) } })
  }
  const onBack = (e: PopStateEvent) => {
    keepVisit()
    visit.current = e.state?.visit ?? newVisitId(); newEntry.current = false
    setToast(t => (t?.undo ? null : t)) // it was about the place just left
    const old = visits.current.get(visit.current)
    if (old) { restore(old); return }
    const l = readLink(window.location.search, newTreeId) // opened before the page was reloaded: load it again
    showInBox(l.addr ?? undefined)
    if (l.addr) { link.current = { ...l, addr: l.addr, back: true }; keepView.current = false; openLink(link.current) }
    else { showDemo(l); setMine(l.mine) }
  }
  const onBackRef = useRef(onBack)
  useEffect(() => { onBackRef.current = onBack })
  useEffect(() => {
    const on = (e: PopStateEvent) => onBackRef.current(e)
    window.addEventListener('popstate', on)
    return () => window.removeEventListener('popstate', on)
  }, [])

  /** Load the property at a known point and show it. */
  async function openPoint(at: GeocodeResult, fromLink = false) {
    const g = { ...at, point: pointCm(at.point) } // as the link will have it
    const token = ++searchToken.current, isLatest = () => token === searchToken.current
    const again = () => void openPoint(g, !!link.current && fromLink)
    setError(null)
    let r: Loaded
    try { r = await loadProperty(g, step => { if (isLatest()) setBusy({ name: shortAddress(g.label), step }) }, fromLink && !!link.current?.outline) } catch {
      if (isLatest()) { setBusy(null); setError({ text: 'This address could not be loaded.', retry: again }) }
      return
    }
    if (!isLatest()) return
    setBusy(null)
    const saved = fromLink ? link.current : null, known = !isStandIn(r.prop)
    if (saved?.outline) r.prop = { ...r.prop, ...ownOutline(r.prop, saved.outline) }
    const old = snapshot(), found = !isStandIn(r.prop) && (known || !saved?.draft), had = !isStandIn(old.prop)
    const kept = saved || old.prop.source === 'demo' ? null : carryTrees(old.trees, old.prop.origin, g.point) // the same address again keeps its trees
    if (kept && had && !found) { setError({ text: 'Loading this address again did not find the house, so nothing was changed.', retry: again }); return }
    const another = !saved && (!kept || !!link.current), back = another && keepVisit()
    if (another) startVisit()
    if (kept ? old.prop.original : old.trees.length && old.trees !== DEMO_TREES && !saved?.back) offerBack(old, back, kept ? 'The outline was loaded again, without your changes.' : undefined)
    else setToast(null) // it was about what is no longer there
    const next = saved?.trees || (kept === old.trees ? kept : kept?.map(t => ({ ...t, ...cm(t) }))) || []
    if (saved?.back) setMine(saved.mine)
    link.current = null
    setProp(r.prop); setNotices(r.notes.map(n => ({ text: n.text, retry: n.retry ? again : undefined })))
    setFocus(false) // a found house opens with its street around it; "My lot" shows it alone
    history.current = next === old.trees ? treeSteps(old.steps) : []
    if (!kept) setSpeciesId(null)
    setTrees(next); setSelected(null); setSpotNote(null); setImagery(true); setEditOutline(!found)
    if (!fromLink && !kept) keepView.current = false
    // a found house opens straight in the 3D map view, unless the link asked for 2D or this house was open already; without one, its outline is fitted on the photo
    if (!found) setMode('2d')
    else { if (!keepView.current && !(kept && (old.prop.original ?? old.prop).source !== 'placeholder')) setMode('3d'); keepView.current = false }
    setExisting([]); setDismissed(new Set()); setShowExisting(true); setTreesUnknown(false)
    lookForTrees(g, r, known, again)
  }

  /** Existing trees: detected from the aerial photo in the background (the map is already usable meanwhile). */
  function lookForTrees(g: GeocodeResult, r: Loaded, known: boolean, again: () => void) {
    const look = ++treeToken.current, isNewest = () => look === treeToken.current
    unfinishedLook.current = () => lookForTrees(g, r, known, again)
    setTreeStatus('Detecting existing trees from the aerial photo…')
    detectExistingTrees(g.point, r.all, r.mapped, r.prop.roads, known ? centroid((r.prop.original ?? r.prop).building) : undefined)
      .then(t => {
        if (!isNewest()) return
        setExisting(t); setTreesUnknown(r.photo === 'gaps' && !t.length)
        if (r.photo === 'down') addNotice('The aerial photo came too late to check the roof outlines against it, so they are less exact.', again)
      })
      .catch(() => { if (isNewest()) { setTreesUnknown(true); addNotice(`The aerial photo did not load, so the trees already there are unknown${known ? ' and the outlines could not be checked against it' : ''}.`, again) } })
      .finally(() => { if (isNewest()) { setTreeStatus(null); unfinishedLook.current = null } })
  }

  /** Free-text fallback when no suggestion applies (full geocode on explicit Search only). */
  async function searchText(q: string) {
    const token = ++searchToken.current, fromLink = q.trim() === link.current?.addr
    setError(null); setBusy({ name: shortAddress(q), step: 'Step 1 of 3: finding the address' })
    try {
      const g = await geocode(q)
      if (token === searchToken.current) await openPoint(g, fromLink)
    } catch (err) {
      if (token !== searchToken.current) return
      setBusy(null)
      if (fromLink) setBox(b => ({ ...b, text: q }))
      setError(fromLink ? { text: `The address in this link could not be opened. ${(err as Error).message}`, retry: () => void searchText(q) } : { text: (err as Error).message })
    }
  }

  function loadDemo() {
    const old = snapshot(), back = keepVisit()
    startVisit()
    if (old.trees.length) offerBack(old, back)
    else setToast(null)
    showDemo()
  }
  function showDemo(l?: Link) {
    searchToken.current++; treeToken.current++; link.current = null; unfinishedLook.current = null
    setExisting(DEMO_EXISTING); setDismissed(new Set()); setShowExisting(true); setTreeStatus(null); setTreesUnknown(false)
    setFocus(false); history.current = []; setSpeciesId(null)
    setProp(l?.outline ? { ...DEMO, ...ownOutline(DEMO, l.outline) } : DEMO); setTrees(l?.trees ?? DEMO_TREES); setImagery(false); setEditOutline(false); setError(null); setNotices([]); setBusy(null); setSelected(null)
  }

  const ground = useMemo<Ground>(() => ({ property, lot: prop.lot, lotEstimated: prop.lotEstimated, neighbors: prop.neighbors, roads: prop.roads, areas: prop.areas, yards }), [prop, property, yards])
  /** Why a tree cannot stand at a point (null = it can). */
  const blockedReason = useCallback((p: XY) => blockedAt(ground, p), [ground])
  const site = useMemo(() => ({ ...ground, existing: visibleExisting }), [ground, visibleExisting])
  // each species' best spot on the bare lot, searched once the existing trees and the driveways are known
  const settled = prop.building.length > 2 && !standIn && !treeStatus && yardsOf?.prop === prop && !needYards
  const { spots: lone, pending: searching } = useSpots(settled ? site : null, spotA, plantSize, prop.origin)
  const spotsUpdating = useLasting(searching)
  const spotFor = useCallback((sid: string) => lone.get(sid) ?? null, [lone])
  // a real lot may be too small for the usual first choice: until the user picks, offer the one that fits and saves most
  const speciesId = useMemo(() => {
    if (chosen) return chosen
    if (prop.source === 'demo' || lone.get(SPECIES[0].id)) return SPECIES[0].id
    const fit = SPECIES.filter(q => !q.caution).map(q => ({ id: q.id, k: lone.get(q.id)?.netKWh ?? 0 })).sort((x, y) => y.k - x.k)[0]
    return fit?.k > 0 ? fit.id : SPECIES[0].id
  }, [chosen, lone, prop.source])
  const [finding, setFinding] = useState(false)
  const dropFind = useRef<(() => void) | null>(null)
  useEffect(() => () => { dropFind.current?.(); dropFind.current = null; setFinding(false) }, [trees, prop, a, plantSize]) // the answer would be for a plan that is gone
  /** One-click placement: searches the lot for the point where one more tree of the chosen species saves the most net energy. */
  const plantBestSpot = (id: string = speciesId) => {
    dropFind.current?.()
    setFinding(true); setSpotNote(null)
    dropFind.current = background<'best'>({ kind: 'best', site, sid: id, trees: counted, a: { ...spotA, ...shadeA }, size: plantSize }, r => { setFinding(false); plantFound(id, r) })
  }
  const plantFound = (id: string, r: BestPlanting) => {
    const b = prop.building
    const sp = SPECIES.find(q => q.id === id)!, name = inText(sp.name)
    const s = r.spot
    if (!s) {
      const alt = SPECIES.find(q => q.id === r.alt)
      setSpotNote(alt
        ? { text: `No spot on this lot is clear of the house and the trees already there and also saves a useful amount of energy with a ${name}. A ${inText(alt.name)} does${alt.caution ? `, but note: ${alt.caution[0].toLowerCase()}${alt.caution.slice(1)}` : ''}.`, use: alt.id }
        : { text: `No spot on this lot is both clear of the house and other trees and useful for shading it with a ${name}. You can still tap or click the ground to plant one yourself.` })
      return
    }
    if (s.netKWh < 5) { setSpotNote({ text: `${counted.length ? 'Another' : 'A'} ${name} here would save only about ${Math.max(1, Math.round(s.netKWh))} kWh a year, so it is not worth planting for energy savings.` }); return }
    const next = simulate(property, [...counted, { id: 'new', speciesId: id, x: s.x, y: s.y, size: plantSize }], a, r.shade)
    const before = buildFinance(withoutTree(next, r.shade, next.validTrees.length - 1), a), after = buildFinance(next, a)
    const total = (f: typeof fin, keys: ('coolingSavings' | 'heatingPenalty' | 'investment' | 'maintenance' | 'replacement')[]) => f.rows.reduce((t, r) => t + keys.reduce((k, key) => k + r[key], 0), 0)
    const saves = total(after, ['coolingSavings', 'heatingPenalty']) - total(before, ['coolingSavings', 'heatingPenalty'])
    const costs = total(before, ['investment', 'maintenance', 'replacement']) - total(after, ['investment', 'maintenance', 'replacement'])
    addTree({ x: s.x, y: s.y }, id, 'Planted at the best shade spot.')
    const c = centroid(b), dir = COMPASS[(Math.round(Math.atan2(s.y - c.y, s.x - c.x) / (Math.PI / 4)) + 8) % 8]
    setSpotNote({ text: `Planted ${dir} of the house, ${ft(distToLine(s, b, true))} ft from the wall. Over ${a.analysisYears} years this tree costs about ${usd(costs)} and saves about ${usd(saves)} on bills.${prop.lot || prop.roads.length ? '' : ' Streets and lot lines are not known here, so check the spot on the photo.'}` })
  }

  // Every change to the trees, the outline and the existing trees is one step that can be undone, from the message on the map or with Ctrl+Z.
  const apply = (e: Edit) => {
    if (e.trees) setTrees(e.trees)
    if (e.outline) { const o = e.outline; setProp(pr => ({ ...pr, ...o })) }
    if (e.dismissed) setDismissed(e.dismissed)
  }
  /** Takes back the newest step. A message passes the step it is about, and never takes back another one. */
  const undo = (step = history.current.at(-1)) => {
    if (!step || step !== history.current.at(-1)) return
    history.current = history.current.slice(0, -1)
    apply(step); setSelected(null); setSpotNote(null); setToast({ text: 'Undone.' })
    if (step.outline?.source === 'placeholder' && !step.outline.original) { setMode('2d'); setEditOutline(true) } // back to the stand-in, which has to be fitted first
  }
  const commit = (edit: Edit, text: string) => {
    const step = stepBefore(edit, { trees, outline: outlineOf(prop), dismissed })
    history.current = [...history.current.slice(-49), step]
    apply(edit); setSpotNote(null)
    setToast({ text, undo: () => undo(step) })
  }
  const undoRef = useRef(undo)
  useEffect(() => { undoRef.current = undo })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return
      if (e.target instanceof HTMLInputElement && !/^(range|checkbox)$/.test(e.target.type)) return // typing keeps its own undo
      e.preventDefault(); undoRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  /** Advice about where a tree stands: inside the house, too near the wall, or growing into another tree. null = fine. */
  const placeWarning = (t: { id?: string; speciesId: string } & XY): string | null => {
    if (!standIn && insideHouse(prop.building, t)) return 'This tree is inside the house outline. Its savings and its cost are not counted until it stands outside.'
    const b = prop.building, need = wallFor(t.speciesId), wall = b.length > 2 && !standIn ? distToLine(t, b, true) : 99, crown = crown20(t.speciesId)
    if (wall < need - 0.3) return `${ft(wall)} ft from the wall. ${ft(need)} ft or more is safer for roots and branches.`
    const k = trees.findIndex(q => q.id !== t.id && Math.hypot(q.x - t.x, q.y - t.y) < 0.36 * (crown20(q.speciesId) + crown))
    if (k >= 0) return `Close to tree ${k + 1}: they will grow into each other.`
    if (showExisting && visibleExisting.some(q => Math.hypot(q.x - t.x, q.y - t.y) < 0.36 * (q.crownM + crown))) return 'Close to a tree that is already there: they will grow into each other.'
    return null
  }
  const addTree = (p: XY, sid = speciesId, text = 'Planted.') => { const id = newTreeId(); commit({ trees: [...trees, { id, speciesId: sid, ...cm(p), size: plantSize }] }, text); setSelected(id) }
  const plantAt = (p: XY) => {
    const k = treeAt(trees, p)
    if (k >= 0) { setSelected(trees[k].id); setToast({ text: `Tree ${k + 1} already stands here, so it was selected instead.` }); return } // a double click, for one
    const why = blockedReason(p)
    if (why) { setToast({ text: why }); return }
    const warn = placeWarning({ speciesId, ...p })
    addTree(p, speciesId, warn ? `Planted. ${warn}` : 'Planted.')
  }
  const moveTree = (id: string, p: XY) => {
    const k = treeAt(trees, p, id), t = trees.find(q => q.id === id)
    const why = !Number.isFinite(p.x) ? null : k >= 0 ? `Tree ${k + 1} already stands there. Pick another spot.` : blockedReason(p)
    setSelected(id)
    if (why || !t || !Number.isFinite(p.x)) { // a refused move redraws the tree where it was
      if (why) setToast({ text: why })
      setTrees(ts => ts.map(q => (q.id === id ? { ...q } : q)))
      return
    }
    const warn = placeWarning({ id, speciesId: t.speciesId, ...p })
    commit({ trees: trees.map(q => (q.id === id ? { ...q, ...cm(p) } : q)) }, warn ? `Moved. ${warn}` : 'Moved.')
  }
  const removeTree = (id: string) => { commit({ trees: trees.filter(t => t.id !== id) }, 'Tree removed.'); setSelected(null) }
  /** The button pressed is gone with its tree: the keyboard goes on at the next tree's remove button, else at Undo, else at the list. */
  const focusAfterRemoval = (e: React.MouseEvent<HTMLElement>, i = 0) => {
    if (e.detail) return // a mouse or a finger
    const list = e.currentTarget.closest('section')?.querySelector('ul')
    requestAnimationFrame(() => {
      const next = [...(list?.querySelectorAll<HTMLElement>('[data-remove]') ?? [])]
      if (next.length) { next[Math.min(i, next.length - 1)].focus(); return }
      undoButton.current?.focus()
      if (document.activeElement !== undoButton.current) list?.focus() // the message has gone already
    })
  }
  const setTreeSpecies = (id: string, sid: string) => commit({ trees: trees.map(t => (t.id === id ? { ...t, speciesId: sid } : t)) }, 'Species changed.')
  const setTreeSize = (id: string, size: TreeSize) => commit({ trees: trees.map(t => (t.id === id ? { ...t, size } : t)) }, 'Size changed.')
  // What each tree adds on its own: the whole plan with it, minus the plan without it.
  const worth = useMemo(() => {
    const tot = (f: typeof fin) => ({ saved: f.rows.reduce((s, r) => s + r.coolingSavings + r.heatingPenalty, 0), cost: -f.rows.reduce((s, r) => s + r.investment + r.maintenance + r.replacement, 0) })
    const whole = tot(fin)
    return new Map(sim.validTrees.map((t, i) => { const rest = tot(buildFinance(withoutTree(sim, plan.shade, i), planA)); return [t.id, { saved: whole.saved - rest.saved, cost: whole.cost - rest.cost }] }))
  }, [sim, plan, planA, fin])
  // Shade that two trees give is lost only when both go, so it is in neither tree's own figure and the figures do not add up to the total.
  const savedByAll = useMemo(() => fin.rows.reduce((s, r) => s + r.coolingSavings + r.heatingPenalty, 0), [fin])
  const shared = useMemo(() => savedByAll - [...worth.values()].reduce((s, w) => s + w.saved, 0), [savedByAll, worth])
  const inHouse = standIn ? [] : trees.flatMap((t, i) => (counted.includes(t) ? [] : [i + 1]))
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setSpotNote(null) }, [prop.building, a]) // the note quotes figures that no longer hold
  const moveVertex = (i: number, p: XY) => {
    const outline = ownOutline(prop, prop.building.map((v, j) => (j === i ? p : v))), why = outlineProblem(outline.building)
    const k = standIn ? -1 : trees.findIndex(t => insideHouse(outline.building, t))
    commit({ outline }, `Corner moved.${why ? ` The outline ${why}, so the link does not keep it.` : ''}${k >= 0 ? ` Tree ${k + 1} is now inside the house outline and is not counted.` : ''}`)
  }

  const sourceBadge = {
    demo: ['Demo outline', 'Made-up house for the demo lot', 'bg-stone-100 text-stone-700'],
    osm: ['OpenStreetMap outline', 'House outline drawn by OpenStreetMap volunteers. The roof shape is not checked.', 'bg-amber-50 text-amber-800'],
    ornl: [prop.match === 'address' ? 'Address found' : 'Nearest building', 'House outline from US government building data (USA Structures), fitted to the aerial photo.', prop.match === 'address' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'],
    placeholder: standIn ? ['No house outline yet', 'The dashed outline is only a stand-in to drag onto your house', 'bg-orange-50 text-orange-800'] : ['Approximate outline', 'Hand-adjusted outline, not measured', 'bg-orange-50 text-orange-800'],
  }[prop.source]

  const propertySection = (
          <Section title="Property">
            <AddressSearch key={box.n} busy={!!busy} onPick={s => void openPoint({ label: s.label, point: s.point })} onSubmitText={q => void searchText(q)} initialText={box.text} />
            {busy && <p className="mt-2 text-xs text-stone-600" role="status">Looking up {busy.name}. {busy.step}…</p>}
            {!busy && treeStatus && <p className="mt-2 text-xs text-stone-600" role="status">{treeStatus}</p>}
            {error && <NoticeLine n={error} role="alert" className="bg-red-50 text-red-800" />}
            {!busy && notices.map(n => <NoticeLine key={n.text} n={n} role="status" className="bg-amber-50 text-amber-900" />)}
            <p className="mt-2.5 wrap-break-word text-xs text-stone-600">{prop.label}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span title={sourceBadge[1]} className={`rounded px-1.5 py-0.5 text-[0.75rem] font-semibold ${sourceBadge[2]}`}>{sourceBadge[0]}</span>
              {prop.source !== 'demo' && <button onClick={loadDemo} className="text-xs font-medium text-emerald-800 hover:underline">Back to demo lot</button>}
            </div>
            {prop.source !== 'demo' && !drawn && <p className="mt-1.5 text-xs text-stone-600">The house outline comes from public data and can miss a wing or a garage. Roof, doors, windows and driveway are approximate. <button onClick={() => { setMode('2d'); setImagery(true); setEditOutline(true); setTab('results') }} className="text-left font-medium text-emerald-800 underline">Check the outline on the photo</button></p>}
            <details className="mt-2 text-xs leading-snug text-stone-600">
              <summary className="cursor-pointer font-medium hover:text-stone-700">Where the data comes from</summary>
              {prop.sources.length > 0 && <p className="mt-1" data-testid="data-sources">For this address: {prop.sources.join(' · ')}</p>}
              <p className="mt-1">Suggestions: Photon · lookup: Nominatim · buildings: USA Structures (ORNL/FEMA) + OpenStreetMap · roads: OpenStreetMap, or US Census TIGER · aerial photo: Esri · elevation: AWS Terrain Tiles. Lookups run once when you choose an address.</p>
            </details>
          </Section>
  )

  const treesSection = (
          <Section title={`Your trees (${trees.length})`} aside={trees.length > 0 && <span className="flex items-center gap-3"><Updating on={updating} /><button onClick={e => { commit({ trees: [] }, 'All trees removed.'); setSelected(null); focusAfterRemoval(e) }} className="-my-2 py-2 text-xs font-medium text-stone-600 hover:text-red-700">Remove all</button></span>}>
            {!trees.length && <p className="text-xs text-stone-600">No trees yet. Choose a tree, then tap or click the map to plant it. Drag a tree to move it.</p>}
            <ul tabIndex={-1} aria-label="Your trees" className="space-y-1.5">
              {trees.map((t, i) => {
                const d = view.trees.find(v => v.id === t.id), w = standIn ? undefined : worth.get(t.id), warn = placeWarning(t)
                const idle = !!w && w.saved < 0.04 * w.cost
                return (
                  <li key={t.id} onClick={() => setSelected(t.id)}
                    className={`rounded-lg border py-0.5 pl-2.5 text-sm ${selected === t.id ? 'border-emerald-700 bg-emerald-50' : 'border-stone-200'}`}>
                    <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-800 text-[0.75rem] font-semibold text-white">{i + 1}</span>
                    <select value={t.speciesId} onChange={e => setTreeSpecies(t.id, e.target.value)} aria-label={`Species of tree ${i + 1}`}
                      className="min-w-0 flex-1 bg-transparent py-1.5 text-base sm:text-sm">
                      {SPECIES.map(sp => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
                    </select>
                    <button data-remove onClick={e => { e.stopPropagation(); removeTree(t.id); focusAfterRemoval(e, i) }} aria-label={`Remove tree ${i + 1}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-stone-600 hover:bg-red-50 hover:text-red-700 lg:h-8 lg:w-8">✕</button>
                    </div>
                    <div className="-mt-0.5 pb-1.5 pl-7 pr-2 text-xs leading-snug tabular-nums text-stone-600">
                      {d && <div>Year {yr}: {ft(d.heightM)} ft tall, {ft(d.canopyM)} ft wide</div>}
                      {(p => p && <div className="flex flex-wrap items-center gap-x-1.5">
                        <select value={t.size ?? 'medium'} onChange={e => setTreeSize(t.id, e.target.value as TreeSize)} aria-label={`Nursery size of tree ${i + 1}`} className="-ml-1 rounded bg-transparent py-1 font-medium text-stone-800 hover:bg-stone-100 lg:py-0">
                          {(Object.keys(SIZES) as TreeSize[]).map(z => <option key={z} value={z}>{SIZES[z].label} ({SIZES[z].pot})</option>)}
                        </select>
                        <span>{usd(p.tree)} tree + {usd(p.labor)} planting</span></div>)((q => q && plantingPrice(q, t.size, a))(SPECIES.find(q => q.id === t.speciesId)))}
                      {w && <div className={updating ? 'opacity-60' : ''}>{planA.analysisYears} years: {Math.round(w.saved) < 0 ? <>adds <b className="text-red-700">{usd(-w.saved)}</b> to bills</> : <>saves <b className="text-emerald-800">{usd(w.saved)}</b></>}, costs <b className="text-stone-900">{usd(w.cost)}</b></div>}
                      {idle && !updating && <div className="text-amber-800">{Math.round(w.saved) < 0 ? 'Its winter shade costs more than its summer shade saves.' : 'Adds little shade the house does not already have.'} West of the house works best.</div>}
                      {warn && <div className="text-amber-800">{warn}</div>}
                    </div>
                  </li>
                )
              })}
            </ul>
            {!standIn && Math.abs(shared) >= 1 && <p className={`mt-2 text-xs leading-snug tabular-nums text-stone-600 ${updating ? 'opacity-60' : ''}`}>{usd(Math.abs(shared))} more {shared > 0 ? 'in savings' : 'on heating bills'} comes from shade that two or more trees give, so it is not in any one tree’s figure. All together they {savedByAll < 0 ? `add ${usd(-savedByAll)} to bills` : `save ${usd(savedByAll)}`}.</p>}
            {!standIn && sim.warnings.map(w => <p key={w} className="mt-2 text-xs text-amber-800">{w}</p>)}
          </Section>
  )
  const sizePicker = (
    <div className="grid grid-cols-3 gap-1 rounded-lg bg-stone-100 p-1" role="group" aria-label="Nursery size to plant">
      {(Object.keys(SIZES) as TreeSize[]).map(z => (
        <button key={z} aria-pressed={plantSize === z} onClick={() => { setPlantSize(z); setSpotNote(null) }}
          className={`rounded-md px-1 py-2 text-xs leading-tight transition-colors lg:py-1.5 ${plantSize === z ? 'bg-white font-semibold text-stone-900 shadow-sm ring-1 ring-stone-200' : 'text-stone-600 hover:text-stone-900'}`}>
          {SIZES[z].label}<span className="block text-[0.75rem] font-normal text-stone-600">{SIZES[z].pot}, {ft(SIZES[z].heightM)} ft</span></button>
      ))}
    </div>
  )
  const spotMessage = finding ? <p className="mt-2 text-xs text-stone-600" role="status">Searching your lot…</p> : spotNote && (
    <div className="mt-2 text-xs leading-snug text-stone-700" role="status">
      {spotNote.text}
      {spotNote.use && <button onClick={() => { setSpeciesId(spotNote.use!); plantBestSpot(spotNote.use) }} className="ml-1 font-semibold text-emerald-800 underline">Plant a {inText(SPECIES.find(s => s.id === spotNote.use)!.name)} instead</button>}
    </div>
  )

  const dim = `transition-opacity ${busy ? 'pointer-events-none opacity-40' : ''}` // the house on the page is about to be replaced

  return (
    <div className="flex min-h-screen flex-col bg-stone-100 text-stone-900 lg:h-screen lg:overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b border-stone-200 bg-white px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2.5">
          <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden><circle cx="13" cy="11" r="9" fill="#2f7d3b" /><rect x="12" y="15" width="2" height="9" rx="1" fill="#5a4632" /><path d="M4 24h18" stroke="#c9c2b6" strokeWidth="2" strokeLinecap="round" /></svg>
          <div>
            <h1 className="font-display text-[1.1875rem] font-semibold leading-tight tracking-tight">Canopy Ledger</h1>
            <div className="text-xs leading-tight text-stone-600">What a tree is worth to your home, year by year</div>
          </div>
        </div>
        <nav className="flex flex-wrap gap-1 text-sm" aria-label="Views">
          {([['results', 'Results', ''], ['compare', 'Compare', ' species'], ['sources', 'Sources', ' & method']] as const).map(([k, l, more]) => (
            <button key={k} onClick={() => { setTab(k); mainRef.current?.scrollTo({ top: 0 }); window.scrollTo({ top: 0 }) }} aria-current={tab === k ? 'page' : undefined} className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 font-medium sm:px-3 transition-colors ${tab === k ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-100'}`}>{l}{more && <span className="hidden lg:inline">{more}</span>}</button>
          ))}
        </nav>
        {prop.source === 'demo' && <span className="ml-auto hidden whitespace-nowrap rounded-full bg-stone-900 px-2.5 py-1 text-xs font-semibold text-white md:inline">DEMO MODE<span className="hidden lg:inline"> · sample data</span></span>}
      </header>

      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        <aside className="order-2 w-full shrink-0 border-r border-stone-200 bg-white lg:order-1 lg:h-full lg:w-[22.5rem] lg:overflow-y-auto">
          <div className="hidden lg:block">{propertySection}</div>

          {prop.source !== 'demo' && (
            <Section title={`Existing trees nearby (${treesUnknown ? 'unknown' : visibleExisting.length})`} aside={<label className="flex items-center gap-1.5 text-xs text-stone-600"><input type="checkbox" checked={showExisting} onChange={e => setShowExisting(e.target.checked)} className="accent-emerald-700" />show</label>}>
              {treeStatus && !existing.length
                ? <p className="text-xs text-stone-600">Looking for trees in the aerial photo…</p>
                : <p className="text-xs leading-snug text-stone-600">{existing.length
                  ? 'Found in the aerial photo (green rings). If one is not really there, tap or click it on the map to remove it. These trees are only shown: they do not change the savings.'
                  : treesUnknown ? 'The aerial photo did not load, so trees that already stand here are not shown.' : 'No existing trees were detected.'}</p>}
              {dismissed.size > 0 && <button onClick={() => commit({ dismissed: new Set() }, 'Removed trees put back on the map.')} className="mt-2 text-xs font-medium text-emerald-800 hover:underline">Restore {dismissed.size} removed</button>}
            </Section>
          )}

          <Section title="Plant a tree" aside={<span className="text-xs text-stone-600">or pick a spot on the map</span>}>
            {sizePicker}
            <p className="mb-2 mt-1.5 text-xs leading-snug text-stone-600">Prices are for {state ?? 'the US on average'}: the tree plus planting. <button onClick={() => { setTab('sources'); mainRef.current?.scrollTo({ top: 0 }); window.scrollTo({ top: 0 }); setTimeout(() => document.getElementById('how-we-price')?.scrollIntoView({ block: 'start' }), 50) }} className="-my-1 py-2 font-medium text-emerald-800 underline">How we price trees</button></p>
            <div className="grid grid-cols-1 gap-1.5" role="group" aria-label="Species to plant">
              {SPECIES.map(sp => (
                <button key={sp.id} aria-pressed={speciesId === sp.id} onClick={() => { setSpeciesId(sp.id); setSpotNote(null) }}
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-sm transition-colors ${speciesId === sp.id ? 'border-emerald-700 bg-emerald-50' : 'border-stone-200 hover:bg-stone-50'}`}>
                  <span className="min-w-0"><span className="block font-medium leading-tight">{sp.name}</span><span className="block truncate pr-0.5 text-xs italic leading-tight text-stone-600">{sp.latin}</span>{sp.caution && <span className="block text-xs font-medium text-amber-800">{sp.caution}</span>}</span>
                  {prop.building.length > 2 && !treeStatus && lone.get(sp.id) === null ? <span className="ml-2 shrink-0 text-right text-[0.75rem] font-medium text-amber-800"><PriceTag usd={plantingPrice(sp, plantSize, a).total} />No good spot</span> : <span className="ml-2 shrink-0 text-right text-[0.75rem] text-stone-600"><PriceTag usd={plantingPrice(sp, plantSize, a).total} />{sp.leaf === 'evergreen' ? 'Green all year' : 'Bare in winter'}</span>}
                </button>
              ))}
            </div>
            <button onClick={() => plantBestSpot()} disabled={prop.building.length < 3 || standIn || finding} className="mt-2.5 w-full rounded-lg border border-emerald-700 px-3 py-2 text-sm font-medium text-emerald-900 transition-colors hover:bg-emerald-50 disabled:opacity-50">Plant at the best shade spot</button>
            {spotMessage}
          </Section>

          <div className={`hidden lg:block ${dim}`}>{treesSection}</div>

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
              <div className="relative flex flex-wrap items-baseline gap-x-6 gap-y-1 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 pr-10 text-[0.8125rem] text-emerald-950">
                <div className="font-display text-base font-semibold">See what a tree is really worth to your house</div>
                <ol className="hidden flex-wrap gap-x-5 gap-y-0.5 sm:flex">
                  <li><b>1.</b> Search your address</li>
                  <li><b>2.</b> Pick a tree and tap or click the ground</li>
                  <li><b>3.</b> Slide the year and time</li>
                </ol>
                <p className="sm:hidden">Search your address, tap the ground to plant a tree, then slide the year and time.</p>
                <button onClick={() => setIntroOpen(false)} aria-label="Dismiss introduction" className="absolute right-1 top-1 rounded px-3 py-2 text-emerald-800 hover:bg-emerald-100">✕</button>
              </div>
            )}
            <div className="rounded-2xl border border-stone-200/80 bg-white shadow-card lg:hidden [&>section]:border-b-0">{propertySection}</div>
            <div ref={cardRef} className={`rounded-2xl border border-stone-200/80 bg-white shadow-card ${tab === 'results' ? '' : 'hidden'} ${fullscreen ? 'flex flex-col overflow-y-auto' : 'overflow-hidden'}`}>
              {/* never as high as the window, so there is always something beside the map to scroll the page by */}
              <div className={`relative min-h-[min(23.75rem,75svh)] max-lg:[--text-xs:0.75rem] ${fullscreen ? 'flex-1' : 'h-[62svh] lg:h-[calc(100vh-440px)]'}`}>
                <div className={`h-full ${dim}`}>
                {mode === '2d' && tab === 'results' && (
                  <MapView origin={prop.origin} building={prop.building} buildingSource={prop.source} lot={prop.lot} roads={prop.roads} areas={prop.areas} neighbors={prop.neighbors} yards={yards} imagery={imagery && prop.source !== 'demo'}
                    trees={trees} shadows={view.trees} selectedTreeId={selected} editOutline={editOutline}
                    existing={showExisting ? visibleExisting : []} onDismissExisting={dismissExisting} canDismiss={prop.source !== 'demo'}
                    onAddTree={plantAt} onMoveTree={moveTree} onSelectTree={setSelected} onMoveVertex={moveVertex} />
                )}
                {kept3d && (
                  <div className={mode === '3d' ? 'h-full' : 'hidden'}>
                  <Fallback3D onFail={() => {
                    setMode('2d'); setKept3d(false)
                    if (!no3DCode) { addNotice('The 3D view could not start in this browser (it needs WebGL). Showing the 2D map instead.'); return }
                    setLot3D(lazyLot3D)
                    addNotice(NO_3D_CODE, () => { setNotices(ns => ns.filter(n => n.text !== NO_3D_CODE)); setMode('3d') })
                  }}>
                  <Suspense fallback={<div className="flex h-full items-center justify-center text-sm text-stone-600">Loading 3D view…</div>}>
                    <Lot3D chipAt={chipAt} creditAt={creditAt} hidden={mode === '2d'} detected={existing} origin={prop.origin} building={prop.building} houseSpec={prop.houseSpec} roof={prop.roof} neighbors={prop.neighbors} roads={prop.roads} areas={prop.areas} lot={prop.lot} lotEstimated={prop.lotEstimated} front={front} onYards={areas => learnYards(areas, !!areas.length || !satellite3d || prop.source === 'demo') /* the satellite look draws none */} focus={focus && !!prop.lot} imagery={satellite3d && prop.source !== 'demo'}
                      trees={trees} dims={view.trees} existing={visibleExisting} showExisting={showExisting} treesUnknown={treesUnknown} canDismiss={prop.source !== 'demo'} winter={month === 12 || month <= 2} fall={month === 11 ? 0.85 : month === 10 ? 0.25 : 0} blockedReason={blockedReason} onMoveTree={moveTree} onDismissExisting={dismissExisting} sun={view.sun} sunUp={view.sunUp} selectedTreeId={selected}
                      autoRotate={spin} resetKey={resetKey} onAddTree={plantAt} onSelectTree={setSelected}
                      onLost={() => { setMode('2d'); setKept3d(false); addNotice('The graphics card stopped the 3D view. Showing the 2D map instead.') }}
                      onImageryError={() => { setSatellite3d(false); addNotice('The satellite photo could not be loaded, so the map style is shown.') }} />
                  </Suspense>
                  </Fallback3D>
                  </div>
                )}
                </div>
                {/* the top of the map: the switch, the date and under them the chip, which ends above the map's buttons */}
                <div className="pointer-events-none absolute inset-x-3 bottom-36 top-3 z-[500] grid grid-cols-[auto_1fr] grid-rows-[auto_minmax(2rem,1fr)] items-start gap-x-3 gap-y-1.5 max-[18rem]:gap-x-2 max-sm:[@media(max-height:30rem)]:bottom-24 sm:bottom-20 lg:bottom-14">
                <div className="pointer-events-auto flex justify-self-start rounded-lg bg-white/95 text-xs font-medium shadow-sm ring-1 ring-stone-200" role="group" aria-label="Map mode">
                  {(['2d', '3d'] as const).map(m => (
                    <button key={m} onClick={() => { if (m === '3d' && standIn) setToast({ text: 'First drag the corners onto your house and press “Done editing outline”. Then 3D can show it.' }); else setMode(m) }} aria-pressed={mode === m}
                      className={`relative px-3.5 py-2.5 first:rounded-l-lg last:rounded-r-lg focus-visible:z-10 lg:px-3 lg:py-1.5 ${mode === m ? 'bg-stone-900 text-white' : 'hover:bg-stone-100'}`}>{m.toUpperCase()}</button>
                  ))}
                </div>
                <div className={`justify-self-end space-y-1 rounded-lg bg-white/95 px-3 py-2 text-xs max-[18rem]:px-2 lg:row-span-2 shadow-sm ring-1 ring-stone-200 ${fullscreen ? 'lg:text-lg' : ''}`}>
                  <div className="font-medium text-stone-800">{MONTHS[month - 1]} 21 · {fmtClock(hour)} · year {yr}</div>
                  {view.sunUp
                    ? <div className="hidden tabular-nums text-stone-600 sm:block">Sun {view.sun.elevationDeg.toFixed(0)}° high in the {COMPASS[Math.round((90 - view.sun.azimuthDeg + 360) / 45) % 8]}</div>
                    : <div className="text-stone-600">{view.sun.elevationDeg > -1 ? 'Sun too low to cast shade' : hour < 12 ? 'Before sunrise' : 'After dark'}</div>}
                  {!standIn && view.sunUp && <div className="tabular-nums text-stone-600">Sun blocked on roof: <b className="text-stone-900">{pct(view.roofShaded)}</b></div>}
                </div>
                <div ref={setChipAt} className={`col-span-2 h-full min-h-0 max-w-80 lg:col-span-1 ${mode === '2d' ? 'hidden' : dim}`} />
                </div>
                {(busy || treeStatus) && (
                  <div className={`pointer-events-none absolute inset-x-0 z-[500] flex justify-center px-3 ${busy ? 'top-1/2 -translate-y-1/2' : 'top-28 min-[87.5rem]:top-14'}`} role="status">
                    <div className={`flex min-w-0 items-center gap-2 bg-stone-900/90 px-3.5 text-xs font-medium text-white shadow-md ${busy ? 'gap-3 rounded-xl py-2.5' : 'rounded-full py-1.5'}`}>
                      <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none" aria-hidden />
                      {busy ? <span className="min-w-0"><span className="block truncate text-sm">Looking up {busy.name}</span><span className="block font-normal text-stone-300">{busy.step}…</span></span> : treeStatus}
                    </div>
                  </div>
                )}
                {/* bottom left: the message above the buttons. The compass, the zoom buttons and the map credits keep the bottom right; on a phone the 3D credit has its own line above the buttons. */}
                <div className={`pointer-events-none absolute inset-x-3 z-[1000] flex flex-col gap-2 max-[18rem]:gap-1 max-sm:[@media(max-height:30rem)]:gap-1 ${mode === '2d' ? 'bottom-20 min-[15rem]:bottom-16 min-[20rem]:bottom-13 min-[25rem]:bottom-9 min-[87.5rem]:bottom-3' : 'bottom-3'}`}>
                {tab === 'results' && <Toast toast={toast} undoRef={undoButton} className={!buttonsSeen ? 'fixed inset-x-3 bottom-4' : mode === '2d' ? 'pr-10' : 'max-[18rem]:fixed max-[18rem]:inset-x-3 max-[18rem]:bottom-4 max-sm:[@media(max-height:30rem)]:fixed max-sm:[@media(max-height:30rem)]:inset-x-3 max-sm:[@media(max-height:30rem)]:bottom-4 sm:pr-60 min-[87.5rem]:pr-0' /* no room for it on a very small map */} />}
                <div ref={setCreditAt} className={mode === '2d' ? 'hidden' : 'flex justify-end empty:hidden sm:absolute sm:bottom-[5.125rem] sm:right-0 min-[87.5rem]:-bottom-3 min-[87.5rem]:right-21'} />
                <div ref={mapButtons} className={`flex max-w-[calc(100%-5rem)] flex-wrap content-end gap-1.5 *:pointer-events-auto ${mode === '2d' ? '' : 'max-sm:min-h-20 max-[18rem]:max-w-none max-[18rem]:*:px-2 max-[18rem]:*:py-1' /* the credit and the message go above the compass, which very large text leaves no room for */}`}>
                  {mode === '3d' && prop.lot && (
                    <button onClick={() => setFocus(v => !v)} aria-pressed={focus}
                      className={`rounded-lg px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ring-stone-200 ${focus ? 'bg-stone-900 text-white' : 'bg-white/95 hover:bg-white'}`}>{focus ? 'Show neighborhood' : 'My lot'}</button>
                  )}
                  {prop.source !== 'demo' && (mode === '3d'
                    ? <button onClick={() => setSatellite3d(v => !v)} className="rounded-lg bg-white/95 px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ring-stone-200 hover:bg-white">{satellite3d ? 'Map view' : 'Satellite view'}</button>
                    : <button onClick={() => setImagery(v => !v)} className="rounded-lg bg-white/95 px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ring-stone-200 hover:bg-white">{imagery ? 'Schematic view' : 'Satellite view'}</button>)}
                  {mode === '2d' && prop.original && (
                    <button onClick={() => commit({ outline: { ...prop.original!, original: undefined } }, 'Outline put back as it was found.')} className="rounded-lg bg-white/95 px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ring-stone-200 hover:bg-white">Reset outline</button>
                  )}
                  {mode === '2d' ? (
                    <button onClick={() => setEditOutline(v => !v)} className={`rounded-lg px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ${editOutline ? 'bg-orange-600 text-white ring-orange-700' : 'bg-white/95 ring-stone-200 hover:bg-white'}`}>{editOutline ? 'Done editing outline' : 'Edit outline'}</button>
                  ) : (
                    <>
                      <button onClick={() => setSpin(v => !v)} aria-pressed={spin} className={`rounded-lg px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ${spin ? 'bg-stone-900 text-white ring-stone-900' : 'bg-white/95 ring-stone-200 hover:bg-white'}`}>{spin ? 'Stop spinning' : 'Auto-spin'}</button>
                      <button onClick={() => setResetKey(k => k + 1)} className="rounded-lg bg-white/95 px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ring-stone-200 hover:bg-white">Reset view</button>
                    </>
                  )}
                  {(mode === '3d' || fullscreen) && <button onClick={toggleFullscreen} className="rounded-lg bg-white/95 px-3 py-2.5 text-xs font-medium shadow-sm lg:px-2.5 lg:py-1.5 ring-1 ring-stone-200 hover:bg-white">{fullscreen ? 'Exit full screen' : 'Full screen'}</button>}
                </div>
                </div>
              </div>
              <div className={`@container border-t border-stone-200 text-xs text-stone-600 max-lg:[--text-xs:0.75rem] ${fullscreen ? 'lg:text-lg' : ''}`}>
              <div className="grid gap-x-6 gap-y-3 whitespace-nowrap px-4 py-3 max-[18rem]:whitespace-normal @min-[37rem]:grid-cols-3 @min-[37rem]:[&>*>div]:min-h-[2.35em]">
                <label className="block">
                  <div className="flex items-center justify-between"><span>Years after planting</span><b className="tabular-nums text-stone-900">Year {yr}</b></div>
                  <input type="range" min={0} max={a.analysisYears} value={yr} onChange={e => setYear(+e.target.value)} className="mt-1 w-full accent-emerald-700" aria-label="Year" />
                </label>
                <label className="block">
                  <div className="flex items-center justify-between"><span>Date</span><b className="text-stone-900">{MONTHS[month - 1]} 21</b></div>
                  <input type="range" min={1} max={12} value={month} onChange={e => setMonth(+e.target.value)} className="mt-1 w-full accent-emerald-700" aria-label="Month" />
                </label>
                <div>
                  <div className="flex items-center justify-between"><span className="flex items-center gap-1.5"><span>Time<span className="@min-[37rem]:hidden @min-[50rem]:inline"> of day</span></span>
                    <button type="button" onClick={() => { if (playing) paused.current = hour; else if (paused.current !== hour || hour >= dayTo - 0.25) setHour(dayFrom); setPlaying(!playing) }} aria-pressed={playing}
                      className="-my-0.5 w-[6.7em] rounded-md border border-stone-300 py-1.5 text-center lg:py-0.5 font-medium text-stone-700 hover:bg-stone-100">{playing ? '❚❚ Pause' : '▶ Play day'}</button></span>
                    <b className="tabular-nums text-stone-900">{fmtClock(hour)}</b></div>
                  <input type="range" min={dayFrom} max={dayTo} step={0.25} value={hour} onChange={e => { setPlaying(false); setHour(+e.target.value) }} className="mt-1 w-full accent-emerald-700" aria-label="Time of day" aria-valuetext={fmtClock(hour)} />
                </div>
              </div>
              </div>
              {counted.length > 0 && !standIn && fin.rows[yr] && (
                <div className={`${dim} flex flex-wrap gap-x-5 gap-y-1 border-t border-stone-200 bg-stone-50 px-4 py-2 text-xs tabular-nums text-stone-700`} aria-live="off">
                  <span className="font-semibold text-stone-900">Year {yr}</span>
                  {yr > 0 && (v => <span>bills {v < 0 ? 'up' : 'down'} <b className={v < 0 ? 'text-red-700' : 'text-emerald-800'}>{usd(Math.abs(v))}</b></span>)(Math.round(fin.rows[yr].coolingSavings + fin.rows[yr].heatingPenalty))}
                  {yr > 0 && <span>upkeep <b className="text-stone-900">{usd(-fin.rows[yr].maintenance - fin.rows[yr].replacement)}</b></span>}
                  <span>total so far <b className={fin.rows[yr].cumulative < 0 ? 'text-red-700' : 'text-emerald-800'}>{usd(fin.rows[yr].cumulative)}</b></span>
                  <Updating on={updating} className="ml-auto" />
                </div>
              )}
              <div className="border-t border-stone-200 px-4 py-3 lg:hidden">
                <div className="flex gap-2">
                  <select value={speciesId} onChange={e => { setSpeciesId(e.target.value); setSpotNote(null) }} aria-label="Species to plant next" className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-base">
                    {SPECIES.map(sp => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
                  </select>
                  <button onClick={() => plantBestSpot()} disabled={prop.building.length < 3 || standIn || finding} className="w-36 shrink-0 rounded-lg bg-emerald-800 px-3 py-2 text-sm font-medium leading-tight text-white disabled:opacity-50">Plant at the best shade spot</button>
                </div>
                <div className="mt-2">{sizePicker}</div>
                {spotMessage || <p className="mt-1.5 text-xs leading-snug text-stone-600">{usd(plantingPrice(SPECIES.find(q => q.id === speciesId)!, plantSize, a).total)} planted, at {state ?? 'average US'} prices. Or tap the ground on the map to plant this species.</p>}
              </div>
            </div>

            {tab === 'results' && (
              <>
                <div className={`${dim} rounded-2xl border border-stone-200/80 bg-white shadow-card lg:hidden [&>section]:border-b-0`}>{treesSection}</div>
                {elsewhere && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-snug text-amber-950">
                    <b>Cooling, heating and rainfall are still Texas values.</b> Tree prices, planting, upkeep and electricity use {state ? `${state} prices` : 'US average prices'}. Set your own home's energy use and rainfall under Assumptions. The tree species are also Texas ones and may not suit your climate.
                  </p>
                )}
                {inHouse.length > 0 && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-snug text-amber-950" role="status">
                    <b>{inHouse.length > 1 ? `Trees ${inHouse.slice(0, -1).join(', ')} and ${inHouse.at(-1)} are` : `Tree ${inHouse[0]} is`} inside the house outline and not counted below,</b> neither the savings nor the cost. Move {inHouse.length > 1 ? 'them' : 'it'} outside, or correct the outline.
                  </p>
                )}
                {standIn ? (
                  <div className={`${dim} rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center`}>
                    <div className="text-sm font-medium text-stone-800">No savings to show yet</div>
                    <p className="mt-1 text-sm text-stone-600">They depend on where your house stands. {editOutline ? 'Drag the corners of the dashed outline onto it in the photo, then press “Done editing outline”.' : <button onClick={() => { setMode('2d'); setImagery(true); setEditOutline(true) }} className="font-medium text-emerald-800 underline">Fit the outline to your house</button>}</p>
                  </div>
                ) : (
                  <div className={`space-y-4 ${busy ? dim : updating ? 'opacity-70' : ''}`} aria-busy={updating || !!busy}>
                    <Results f={fin} be={be} year={chartYr} treeCount={sim.validTrees.length} discountRate={planA.discountRate} price={planA.electricityPrice} pending={updating} years={sim.years} carbonPrice={planA.carbonPricePerTonne} />
                  </div>
                )}
              </>
            )}
            {tab === 'compare' && (standIn ? <p className="text-sm text-stone-600">Fit the dashed outline to your house first (Results, 2D). The comparison depends on where the house stands.</p> : prop.building.length > 2 ? (lone.size
              ? <><Updating on={spotsUpdating || updating} /><SpeciesCompare property={property} a={dA} size={plantSize} spotFor={spotFor} /></>
              : <p className="text-sm text-stone-600" role="status">Searching your lot for the best spot of each species…</p>) : <p className="text-sm text-stone-600">A building outline is needed to compare species.</p>)}
            {tab === 'sources' && <div className="rounded-2xl border border-stone-200/80 bg-white shadow-card p-5"><Sources /></div>}

            <footer className="pb-4 text-center text-xs text-stone-600">
              Modeled estimates for planning, not measured results or financial advice.
            </footer>
          </div>
        </main>
      </div>
      {tab !== 'results' && <Toast toast={toast} undoRef={undoButton} className="fixed inset-x-3 bottom-4 z-[1000]" />}
    </div>
  )
}





