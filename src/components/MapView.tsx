import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useMemo, useState } from 'react'
import { Circle, MapContainer, Marker, Pane, Polygon, Polyline, TileLayer, Tooltip, ZoomControl, useMap, useMapEvents } from 'react-leaflet'
import { getSpecies } from '../data/species'
import { toLatLng, toXY, type LatLng, type XY } from '../lib/geo'
import type { DetectedTree } from '../lib/trees'
import type { Area, Road } from '../lib/api'
import type { PlacedTree } from '../lib/simulate'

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

const trunkIcon = (label: string, n: number, selected: boolean) => L.divIcon({
  className: '',
  html: `<div class="tree-pin${selected ? ' is-selected' : ''}" role="button" aria-label="Tree: ${label}">${n}</div>`,
  iconSize: [26, 26],
  iconAnchor: [13, 13],
})
const vertexIcon = L.divIcon({ className: '', html: '<div class="vertex-pin"></div>', iconSize: [14, 14], iconAnchor: [7, 7] })

export default function MapView(p: Props) {
  const ll = (pt: XY): [number, number] => { const q = toLatLng(p.origin, pt); return [q.lat, q.lng] }
  const buildingLL = useMemo(() => p.building.map(ll), [p.building, p.origin]) // eslint-disable-line react-hooks/exhaustive-deps
  const dims = new Map(p.shadows.map(s => [s.id, s]))

  return (
    <MapContainer center={[p.origin.lat, p.origin.lng]} zoom={20} maxZoom={22} className={`h-full w-full ${p.imagery ? '' : 'schematic'}`} zoomControl={false}>
      <ZoomControl position="bottomright" />
      <Recenter origin={p.origin} frame={p.lot && p.lot.length > 2 ? p.lot : p.building} />
      <ClickToPlant origin={p.origin} onAdd={p.onAddTree} disabled={p.editOutline} />
      {p.imagery && (
        <TileLayer
          url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
          attribution="Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community"
          maxNativeZoom={19}
          maxZoom={22}
        />
      )}
      {!p.imagery && <Surroundings ll={ll} origin={p.origin} roads={p.roads} areas={p.areas} neighbors={p.neighbors} />}
      {p.lot && <Polygon positions={p.lot.map(ll)} pathOptions={{ color: '#7c8a6e', weight: 1, dashArray: '4 4', fillColor: '#dfe8d3', fillOpacity: p.imagery ? 0 : 1 }} interactive={false} />}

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
          <Tooltip direction="top">Existing tree{p.canDismiss ? ' (detected)' : ''} · {(t.crownM * 3.281).toFixed(0)} ft crown, ~{(t.heightM * 3.281).toFixed(0)} ft tall (estimated).{p.canDismiss ? ' Click to remove.' : ''}</Tooltip>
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
          <Marker key={'m' + t.id} position={ll(t)} draggable icon={trunkIcon(sp.name, i + 1, t.id === p.selectedTreeId)}
            eventHandlers={{
              click: () => p.onSelectTree(t.id),
              dragend: e => { const q = (e.target as L.Marker).getLatLng(); p.onMoveTree(t.id, toXY(p.origin, { lat: q.lat, lng: q.lng })) },
            }}>
            <Tooltip direction="top" offset={[0, -12]}>
              {sp.name}{d ? ` · ${(d.heightM * 3.281).toFixed(0)} ft tall, ${(d.canopyM * 3.281).toFixed(0)} ft wide` : ''}
            </Tooltip>
          </Marker>
        )
      })}

      {p.editOutline && buildingLL.map((v, i) => (
        <Marker key={'v' + i} position={v} draggable icon={vertexIcon}
          eventHandlers={{ dragend: e => { const q = (e.target as L.Marker).getLatLng(); p.onMoveVertex(i, toXY(p.origin, { lat: q.lat, lng: q.lng })) } }} />
      ))}
    </MapContainer>
  )
}

