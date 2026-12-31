import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Circle, MapContainer, Marker, Pane, Polygon, Polyline, TileLayer, Tooltip, ZoomControl, useMap, useMapEvents } from 'react-leaflet'
import { getSpecies } from '../data/species'
import { toLatLng, toXY, type LatLng, type XY } from '../lib/geo'
import type { DetectedTree } from '../lib/trees'
import type { Area, Road } from '../lib/api'
import type { PlacedTree } from '../lib/simulate'
import { placeStreetNames } from '../lib/streetNames'

export type BuildingSource = 'demo' | 'osm' | 'ornl' | 'placeholder'

type ShadowView = { id: string; poly: XY[]; roofPoly: XY[]; opacity: number; canopyM: number; heightM: number }

type Props = {
  origin: LatLng
  building: XY[]
  buildingSource: BuildingSource
  lot?: XY[]
  imagery: boolean
  roads: Road[]
  areas?: Area[]
  neighbors: { polygon: XY[] }[]
  /** outlines of the driveways and front paths (no tree can stand there) */
  yards?: XY[][]
  trees: PlacedTree[]
  shadows: ShadowView[]
  selectedTreeId: string | null
  editOutline: boolean
  existing: DetectedTree[]
  onDismissExisting: (id: string) => void
  canDismiss: boolean
  onAddTree: (p: XY) => void
  onMoveTree: (id: string, p: XY) => void
  onSelectTree: (id: string | null) => void
  onMoveVertex: (i: number, p: XY) => void
}

/** Frames the lot (or the house when there is no lot) whenever a property is loaded; editing the outline does not move the map. */
function Recenter({ origin, frame }: { origin: LatLng; frame: XY[] }) {
  const map = useMap()
  useEffect(() => {
    if (frame.length < 3) { map.setView([origin.lat, origin.lng], 20, { animate: false }); return }
    const b = L.latLngBounds(frame.map(q => { const g = toLatLng(origin, q); return [g.lat, g.lng] as [number, number] }))
    map.setView(b.getCenter(), Math.min(20, map.getBoundsZoom(b.pad(0.1))), { animate: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin.lat, origin.lng, map])
  return null
}

function ClickToPlant({ origin, onAdd, disabled }: { origin: LatLng; onAdd: (p: XY) => void; disabled: boolean }) {
  useMapEvents({ click(e) { if (!disabled) onAdd(toXY(origin, { lat: e.latlng.lat, lng: e.latlng.lng })) } })
  return null
}

/** Streets, water and neighbouring houses behind the schematic view, so the lot is not floating on an empty grid. */
function Surroundings({ ll, origin, roads, areas, neighbors }: { ll: (p: XY) => [number, number]; origin: LatLng } & Pick<Props, 'roads' | 'areas' | 'neighbors'>) {
  const map = useMap(), [zoom, setZoom] = useState(map.getZoom())
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) })
  const px = 2 ** zoom * 256 / (40075016.7 * Math.cos((origin.lat * Math.PI) / 180)) // pixels per metre
  const fill = { park: '#cfe3bd', water: '#b9d9ea', pool: '#a9d8ee' }
  return (
    <Pane name="surroundings" style={{ zIndex: 350 }}>
      {areas?.map(a => <Polygon key={'a' + a.id} positions={a.polygon.map(ll)} interactive={false} pathOptions={{ stroke: false, fillColor: fill[a.kind], fillOpacity: 1 }} />)}
      {[['#f4f3ee', 1.2], ['#b9bdbb', 0]].map(([color, edge]) => roads.map(r => (
        <Polyline key={color + String(r.id)} positions={r.points.map(ll)} interactive={false} pathOptions={{ color: color as string, weight: (r.widthM + (edge as number)) * px, lineCap: 'round', lineJoin: 'round' }} />
      )))}
      {roads.map(r => <Polyline key={'mid' + r.id} positions={r.points.map(ll)} interactive={false} pathOptions={{ color: '#ffffff', weight: Math.max(1, 0.14 * px), dashArray: `${3 * px} ${6 * px}`, lineCap: 'butt' }} />)}
      {neighbors.map((n, i) => <Polygon key={'n' + i} positions={n.polygon.map(ll)} interactive={false} pathOptions={{ color: '#b5b1a6', weight: 1, fillColor: '#d9d6ce', fillOpacity: 1 }} />)}
    </Pane>
  )
}

/** One name per street, placed again after every move or zoom so it stays in view, straight and clear of the other names. */
function StreetNames({ ll, roads }: { ll: (p: XY) => [number, number]; roads: Road[] }) {
  const map = useMap(), [view, setView] = useState(0)
  useMapEvents({ moveend: () => setView(v => v + 1) })
  const names = useMemo(() => {
    const { x: w, y: h } = map.getSize(), px = (q: XY) => map.latLngToContainerPoint(ll(q))
    return placeStreetNames(roads.filter(r => !r.disc).map(r => ({ name: r.name, points: r.points.map(px) })),
      { left: 8, top: 14, right: w - 8, bottom: h - 30 }, px({ x: 0, y: 0 }), n => n.length * 7.5 + 12,
      // the mode switch, the sun panel, the buttons and the zoom control lie over the corners of the map
      [{ left: 0, top: 0, right: 118, bottom: 54 }, { left: w - 192, top: 0, right: w, bottom: 90 }, { left: 0, top: h - 86, right: 330, bottom: h }, { left: w - 56, top: h - 116, right: w, bottom: h }])
      .map(n => ({ name: n.name, at: map.containerPointToLatLng([n.x, n.y]), icon: L.divIcon({ className: 'street-name', html: `<span style="transform:translate(-50%,-50%) rotate(${n.angle.toFixed(1)}deg)">${n.name.replace(/[&<>]/g, c => `&#${c.charCodeAt(0)};`)}</span>`, iconSize: [0, 0] }) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, roads, view])
  return <Pane name="street-names" style={{ zIndex: 590, pointerEvents: 'none' }}>{names.map(n => <Marker key={n.name} position={n.at} icon={n.icon} interactive={false} keyboard={false} />)}</Pane>
}

const OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors'
/** Credit for the drawn roads and outlines (a licence condition); the photo's credit comes with its tiles. The demo lot is made up. */
function Credit({ text }: { text: string }) {
  const map = useMap()
  useEffect(() => { map.attributionControl?.addAttribution(text); return () => { map.attributionControl?.removeAttribution(text) } }, [map, text])
  return null
}

/** MapContainer reads its className only once, so the drawn ground is switched here. */
function Ground({ schematic }: { schematic: boolean }) {
  const map = useMap()
  useEffect(() => { map.getContainer().classList.toggle('schematic', schematic) }, [map, schematic])
  return null
}

function Photo() {
  const [failed, setFailed] = useState(false)
  const check = (e: L.LeafletEvent) => { // failed only when not one tile has a picture; the next tile that loads clears it
    const tiles = [...((e.target as L.TileLayer).getContainer()?.querySelectorAll('img') ?? [])]
    setFailed(tiles.length > 0 && !tiles.some(t => t.naturalWidth > 0))
  }
  return (
    <>
      <TileLayer
        url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
        attribution="Photo © Esri, Maxar, Earthstar Geographics, GIS User Community"
        maxNativeZoom={19}
        maxZoom={22}
        eventHandlers={{ load: check, tileload: () => setFailed(false) }}
      />
      {failed && <div className="map-note" role="status">The aerial photo could not be loaded</div>}
    </>
  )
}

// A tooltip near the side of the map moves inwards instead of being cut off; its arrow stays on the pin.
type TooltipInside = L.Tooltip & { _map: L.Map; _container: HTMLElement; _setPosition: (pos: L.Point) => void }
const setTooltip = (L.Tooltip.prototype as TooltipInside)._setPosition
L.Tooltip.include({
  _setPosition(this: TooltipInside, pos: L.Point) {
    setTooltip.call(this, pos)
    const el = this._container, left = this._map.layerPointToContainerPoint(L.DomUtil.getPosition(el)).x
    const shift = this.options.direction === 'top' ? Math.max(6 - left, Math.min(0, this._map.getSize().x - 6 - left - el.offsetWidth)) : 0
    el.style.marginLeft = shift ? `${shift}px` : ''
    el.style.setProperty('--shift', `${shift}px`)
  },
})

const treeIcons = new Map<string, L.DivIcon>()
/** The same icon object for the same look: a new one makes Leaflet rebuild the pin, which cancels a drag in progress. */
const trunkIcon = (n: number, selected: boolean) => {
  const key = `${n}${selected}`, icon = treeIcons.get(key) ?? L.divIcon({ className: 'pin-box', html: `<div class="tree-pin${selected ? ' is-selected' : ''}">${n}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] })
  treeIcons.set(key, icon)
  return icon
}
const vertexIcon = L.divIcon({ className: 'pin-box', html: '<div class="vertex-pin"></div>', iconSize: [14, 14], iconAnchor: [7, 7] })
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }

/** A pin that is dragged with the mouse or moved with the arrow keys (0.5 m a press, 2 m with Shift). The parent hears of a run of presses once. */
function Pin({ origin, at, icon, label, pressed, onSelect, onMove, children }: { origin: LatLng; /** a new object puts the pin (back) there; the same one leaves a drag alone */ at: XY; icon: L.DivIcon; label: string; pressed?: boolean; onSelect?: () => void; onMove: (p: XY) => void; children?: ReactNode }) {
  const map = useMap(), marker = useRef<L.Marker>(null), cb = useRef({ onSelect, onMove }), pending = useRef(0)
  const position = useMemo(() => { const q = toLatLng(origin, at); return L.latLng(q.lat, q.lng) }, [origin, at])
  const here = () => { const q = marker.current!.getLatLng(); return toXY(origin, { lat: q.lat, lng: q.lng }) }
  const hereRef = useRef(here)
  useEffect(() => { cb.current = { onSelect, onMove }; hereRef.current = here })
  useEffect(() => {
    const el = marker.current?.getElement()
    el?.setAttribute('aria-label', label)
    if (pressed !== undefined) el?.setAttribute('aria-pressed', String(pressed))
  }, [label, pressed])
  useEffect(() => {
    const m = marker.current, el = m?.getElement()
    if (!m || !el) return
    const flush = () => { if (pending.current) { clearTimeout(pending.current); pending.current = 0; cb.current.onMove(hereRef.current()) } }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Shift') return
      const dir = ARROWS[e.key]
      if (!dir || e.ctrlKey || e.metaKey || e.altKey) {
        flush() // so Ctrl+Z takes back the move just made
        if ((e.key === 'Enter' || e.key === ' ') && cb.current.onSelect) { e.preventDefault(); e.stopPropagation(); cb.current.onSelect() }
        return
      }
      e.preventDefault(); e.stopPropagation() // neither the page nor the map scrolls
      if (el.classList.contains('leaflet-drag-target')) return // held by the mouse
      const step = e.shiftKey ? 2 : 0.5, p = hereRef.current(), q = toLatLng(origin, { x: p.x + dir[0] * step, y: p.y + dir[1] * step })
      m.setLatLng([q.lat, q.lng])
      map.panInside(m.getLatLng(), { padding: [30, 30], animate: false })
      clearTimeout(pending.current)
      pending.current = window.setTimeout(flush, 400)
    }
    el.addEventListener('keydown', onKey)
    el.addEventListener('blur', flush)
    return () => { el.removeEventListener('keydown', onKey); el.removeEventListener('blur', flush); clearTimeout(pending.current); pending.current = 0 }
  }, [map, origin])
  return (
    <Marker ref={marker} position={position} draggable icon={icon}
      eventHandlers={{
        click: () => onSelect?.(),
        dragstart: () => { clearTimeout(pending.current); pending.current = 0 }, // the drop reports the final place
        dragend: () => onMove(here()),
      }}>
      {children}
    </Marker>
  )
}

export default function MapView(p: Props) {
  const ll = (pt: XY): [number, number] => { const q = toLatLng(p.origin, pt); return [q.lat, q.lng] }
  const buildingLL = useMemo(() => p.building.map(ll), [p.building, p.origin]) // eslint-disable-line react-hooks/exhaustive-deps
  const dims = new Map(p.shadows.map(s => [s.id, s]))
  const lot = p.lot && p.lot.length > 2 ? p.lot.map(ll) : null
  const census = p.roads.some(r => r.id < 0 && !r.disc) // roads from the fallback source have negative ids

  return (
    <MapContainer center={[p.origin.lat, p.origin.lng]} zoom={20} maxZoom={22} className="h-full w-full" zoomControl={false}>
      <Ground schematic={!p.imagery} />
      <ZoomControl position="bottomright" />
      <Recenter origin={p.origin} frame={p.lot && p.lot.length > 2 ? p.lot : p.building} />
      <ClickToPlant origin={p.origin} onAdd={p.onAddTree} disabled={p.editOutline} />
      {p.buildingSource !== 'demo' && <Credit text={`${OSM}, USA Structures${census && !p.imagery ? ', roads US Census' : ''}`} />}
      {p.imagery && <Photo key={`${p.origin.lat},${p.origin.lng}`} />}
      {!p.imagery && <Surroundings ll={ll} origin={p.origin} roads={p.roads} areas={p.areas} neighbors={p.neighbors} />}
      {!p.imagery && <StreetNames key={`${p.origin.lat},${p.origin.lng}`} ll={ll} roads={p.roads} />}
      <Pane name="lot" style={{ zIndex: 360 }}>
        {lot && !p.imagery && <Polygon positions={lot} interactive={false} pathOptions={{ stroke: false, fillColor: '#dfe8d3', fillOpacity: 1 }} />}
      </Pane>
      <Pane name="yards" style={{ zIndex: 370 }}>
        {p.yards?.map((y, i) => <Polygon key={i} positions={y.map(ll)} interactive={false}
          pathOptions={p.imagery ? { color: '#ffffff', weight: 1, opacity: 0.6, fill: false } : { color: '#b9bdbb', weight: 1, opacity: 1, fill: true, fillColor: '#dfe0dc', fillOpacity: 1 }} />)}
      </Pane>
      <Pane name="lot-line" style={{ zIndex: 380 }}>
        {lot && [['#33402f', 4.5, 0.6], ['#ffffff', 2.5, 1]].map(([color, weight, opacity]) => ( // white with a dark edge, so it shows on lawn, road and photo
          <Polygon key={color} positions={lot} interactive={false} pathOptions={{ color: color as string, weight: weight as number, opacity: opacity as number, fill: false }} />
        ))}
      </Pane>

      {p.shadows.filter(s => s.poly.length > 2).map(s => (
        <Polygon key={'sh' + s.id} positions={s.poly.map(ll)} interactive={false}
          pathOptions={{ stroke: false, fillColor: '#1d2a33', fillOpacity: 0.42 * s.opacity }} />
      ))}

      {buildingLL.length > 2 && (
        <Polygon positions={buildingLL} interactive={false}
          pathOptions={{
            color: p.buildingSource === 'osm' ? '#f2a600' : '#f47230', weight: 2.5,
            dashArray: p.buildingSource === 'placeholder' ? '6 5' : undefined,
            fillColor: p.imagery ? '#f2a600' : '#c9c2b6', fillOpacity: p.imagery ? 0.12 : 0.95,
          }} />
      )}

      {p.shadows.filter(s => s.roofPoly.length > 2).map(s => ( // the shade that falls on the roof itself, drawn over the house
        <Polygon key={'rs' + s.id} positions={s.roofPoly.map(ll)} interactive={false} pathOptions={{ stroke: false, fillColor: '#1d2a33', fillOpacity: 0.5 * s.opacity }} />
      ))}

      {p.existing.map(t => (
        <Circle key={'x' + t.id} center={ll(t)} radius={t.crownM / 2}
          eventHandlers={{ click: e => { L.DomEvent.stopPropagation(e); p.onDismissExisting(t.id) } }}
          pathOptions={{ color: '#9be000', weight: 2, dashArray: '4 3', fillColor: '#3fbf5a', fillOpacity: 0.35 }}>
          <Tooltip direction="top">Existing tree{p.canDismiss ? ' (detected)' : ''} · {(t.crownM * 3.281).toFixed(0)} ft crown, ~{(t.heightM * 3.281).toFixed(0)} ft tall (estimated).{p.canDismiss ? ' Tap or click to remove.' : ''}</Tooltip>
        </Circle>
      ))}

      {p.trees.map(t => {
        const sp = getSpecies(t.speciesId)
        const d = dims.get(t.id)
        if (!sp) return null
        return (
          <Circle key={'c' + t.id} center={ll(t)} radius={(d?.canopyM ?? 1.2) / 2} interactive={false}
            pathOptions={{ color: t.id === p.selectedTreeId ? '#ffffff' : '#1e5631', weight: t.id === p.selectedTreeId ? 2 : 1, fillColor: '#2f7d3b', fillOpacity: 0.55 }} />
        )
      })}

      {p.trees.map((t, i) => {
        const sp = getSpecies(t.speciesId)
        const d = dims.get(t.id)
        if (!sp) return null
        return (
          <Pin key={'m' + t.id} origin={p.origin} at={t} icon={trunkIcon(i + 1, t.id === p.selectedTreeId)} label={`Tree ${i + 1}, ${/^(Chinese|Shumard|Lacey)/.test(sp.name) ? sp.name : sp.name.toLowerCase()}`} pressed={t.id === p.selectedTreeId}
            onSelect={() => p.onSelectTree(t.id)} onMove={q => p.onMoveTree(t.id, q)}>
            <Tooltip direction="top" offset={[0, -12]}>
              {sp.name}{d ? ` · ${(d.heightM * 3.281).toFixed(0)} ft tall, ${(d.canopyM * 3.281).toFixed(0)} ft wide` : ''}
            </Tooltip>
          </Pin>
        )
      })}

      {p.editOutline && p.building.map((v, i) => (
        <Pin key={'v' + i} origin={p.origin} at={v} icon={vertexIcon} label={`House corner ${i + 1} of ${p.building.length}`} onMove={q => p.onMoveVertex(i, q)} />
      ))}
    </MapContainer>
  )
}

