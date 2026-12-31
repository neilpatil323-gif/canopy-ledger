// Key-free data services (community / public-sector); follow their usage policies:
//  - Nominatim: https://operations.osmfoundation.org/policies/nominatim/  (max 1 req/s, NO autocomplete,
//    identify the app — browsers send Referer automatically; attribution "© OpenStreetMap contributors")
//  - Overpass API: https://wiki.openstreetmap.org/wiki/Overpass_API  (fair use; cache results)
import type { RoofForm } from './fitFootprint'
import { M_PER_DEG_LAT, centroid, isValidLatLng, mPerDegLng, pointInPolygon, polygonArea, samplePolygon, toXY, type LatLng, type XY } from './geo'

export type GeocodeResult = { label: string; point: LatLng }

let lastNominatim = 0
const cache = new Map<string, unknown>()

/** GET / POST JSON. Every failure becomes a plain sentence, since these messages reach the page. `signal` lets the caller give up early. */
async function fetchJson(url: string, init: RequestInit = {}, timeoutMs = 15000, signal?: AbortSignal) {
  const ctl = new AbortController(), stop = () => ctl.abort()
  const timer = setTimeout(stop, timeoutMs)
  signal?.addEventListener('abort', stop)
  if (signal?.aborted) stop()
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal })
    if (!res.ok) throw new Error(res.status === 400 || res.status === 414 ? 'The lookup service could not read this text. Type a street address, for example 4648 Jones St, Plano, TX.' : BUSY)
    return await res.json()
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('The lookup timed out. Check your connection and try again.')
    if (e instanceof TypeError) throw new Error('Could not reach the lookup service. Check your connection and try again.')
    if (e instanceof SyntaxError) throw new Error(BUSY) // an HTML error page instead of data
    throw e
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}
const BUSY = 'The free lookup service is busy. Wait a minute and try again.'

type NominatimHit = { lat: string; lon: string; display_name: string; category?: string; type?: string; place_rank?: number }
const NOT_FOUND = 'Address not found. Check the spelling. Only US addresses work.'
const NEED_STREET = 'Add a house number and street, for example 4648 Jones St, Plano, TX.'
/** Is this hit a house, building or street? A city or ZIP is not enough, and junk text can match any mapped thing (emoji once opened a block in Boston). */
function checkHit(h: NominatimHit, q: string): void {
  const { category: c, type: t } = h, rank = h.place_rank ?? 30
  if (c === 'building' || (c === 'place' && (t === 'house' || t === 'plot')) || (c === 'highway' && rank < 30)) return
  // An address can also be mapped on what stands there: "1600 Pennsylvania Ave NW" is an office. It counts when it carries the typed house number.
  const num = parseStreetAddress(q)?.number
  if (num && rank >= 30 && h.display_name.toUpperCase().split(', ').includes(num)) return
  throw new Error(c === 'place' || c === 'boundary' || rank >= 30 ? NEED_STREET : NOT_FOUND)
}

/** Geocode one address on explicit submit (never per keystroke — Nominatim policy forbids autocomplete). */
export async function geocode(address: string): Promise<GeocodeResult> {
  const q = address.trim()
  if (q.length < 5) throw new Error('Enter a full street address, e.g. "1100 Congress Ave, Austin, TX".')
  if (q.length > 200) throw new Error('The search text is too long. Type only the street address, for example 4648 Jones St, Plano, TX.')
  if ((q.match(/[\p{L}\p{N}]/gu) ?? []).length < 4) throw new Error(NOT_FOUND) // emoji and symbols only
  const key = 'geo:' + q.toLowerCase()
  if (cache.has(key)) return cache.get(key) as GeocodeResult
  const wait = 1100 - (Date.now() - lastNominatim)
  if (wait > 0) await new Promise(r => setTimeout(r, wait))
  lastNominatim = Date.now()
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=0&countrycodes=us&q=${encodeURIComponent(q)}`
  // Browsers send Referer automatically (the policy's identification requirement) and forbid setting User-Agent.
  // Outside a browser (tests), identify the app with a generic client name.
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (typeof window === 'undefined') headers['User-Agent'] = 'CanopyLedger/0.1 (hackathon prototype; smoke test)'
  const data = (await fetchJson(url, { headers })) as NominatimHit[]
  if (!Array.isArray(data)) throw new Error(BUSY) // an error body, not "nothing found"
  if (!data.length) throw new Error(NOT_FOUND)
  checkHit(data[0], q)
  const point = { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) }
  if (!isValidLatLng(point)) throw new Error(NOT_FOUND)
  const out = { label: data[0].display_name, point }
  cache.set(key, out)
  return out
}

// ---- Address suggestions (type-ahead) via Photon (komoot), an OpenStreetMap-based search built for autocomplete.
// Public instance = fair use: callers must debounce and abort stale requests (see AddressSearch).
export type Suggestion = { id: string; line1: string; line2: string; label: string; point: LatLng }

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] }
  properties?: { osm_id?: number; osm_key?: string; type?: string; name?: string; housenumber?: string; street?: string; city?: string; district?: string; county?: string; state?: string; postcode?: string; countrycode?: string }
}

export async function suggestAddresses(q: string, signal?: AbortSignal): Promise<Suggestion[]> {
  const text = q.trim()
  if (text.length < 4) return []
  const key = 'sug:' + text.toLowerCase()
  if (cache.has(key)) return cache.get(key) as Suggestion[]
  // lat/lon only bias ranking toward Central Texas (the demo region); results elsewhere in the US still appear.
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(text)}&limit=10&lang=en&lat=30.27&lon=-97.74`
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error('Suggestions are unavailable right now.')
  const data = (await res.json()) as { features?: PhotonFeature[] }
  const seen = new Set<string>()
  const out: Suggestion[] = []
  for (const f of data.features ?? []) {
    const p = f.properties, c = f.geometry?.coordinates
    if (!p || !c || p.countrycode !== 'US') continue
    const point = { lat: c[1], lng: c[0] }
    if (!isValidLatLng(point)) continue
    // a city, ZIP or neighbourhood has no house to open (see NEED_STREET)
    if (!p.street && !p.housenumber && (p.osm_key === 'place' || /^(city|district|locality|county|state|country)$/.test(p.type ?? ''))) continue
    const street = [p.housenumber, p.street].filter(Boolean).join(' ')
    const line1 = street && p.name && p.name !== p.street ? `${p.name} · ${street}` : street || p.name || ''
    const place = p.city ?? p.district ?? p.county ?? ''
    const line2 = [place, [p.state, p.postcode].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    if (!line1) continue
    const label = [line1, line2].filter(Boolean).join(', ')
    if (seen.has(label)) continue
    seen.add(label)
    out.push({ id: `${p.osm_id ?? label}`, line1, line2, label, point })
  }
  // Street addresses (with a house number) first, then other places; keep the list short.
  const result = out.sort((a, b) => Number(/^\d/.test(b.line1)) - Number(/^\d/.test(a.line1))).slice(0, 6)
  cache.set(key, result)
  return result
}

// ---- Surroundings: buildings, roads and mapped trees --------------------------------------------------------------
// Buildings come from TWO open sources and are merged:
//  1. USA Structures (Oak Ridge National Laboratory + FEMA): nationwide footprints that include each building's
//     STREET ADDRESS, so the searched house can be matched exactly. Public ArcGIS feature service, no key.
//  2. OpenStreetMap (Overpass): community footprints; carries `height` / `building:levels` where mapped, plus roads and
//     mapped trees. Used as the fallback if USA Structures is unreachable, and to add buildings the other lacks.

export type Building = {
  id: number
  polygon: XY[]
  /** roof form guessed from the aerial photo (see fitFootprint.roofForm); absent until the photo has been analysed */
  roof?: RoofForm
  /** total height in metres, only when a source has it */
  heightM?: number
  /** storeys, only when OSM has `building:levels` */
  levels?: number
  /** street address of the structure, when the source has one, e.g. "4648 JONES STREET" */
  address?: string
  /** occupancy, e.g. "Residential" / "Commercial" (USA Structures) */
  use?: string
  outbuilding?: boolean
  source: 'ornl' | 'osm'
}
export type Road = { id: number; points: XY[]; widthM: number; /** street name, when mapped (drawn on the road in the map look) */ name?: string; /** the round end of a cul-de-sac: a disc, not a street (no lane lines, no name, never a house's front) */ disc?: boolean }
/** Green space or water from OpenStreetMap, drawn flat under the roads in the map look. */
export type Area = { id: number; kind: 'park' | 'water' | 'pool'; polygon: XY[] }
export type MappedTree = { x: number; y: number; crownM?: number; heightM?: number }
export type Surroundings = {
  buildings: Building[]; roads: Road[]; areas: Area[]; trees: MappedTree[]; sources: string[]
  /** 'matched' = national footprints could be checked against photo-aligned OSM outlines; 'unchecked' = they may sit a few metres off the photo */
  alignment: 'matched' | 'unchecked'
  /** What could not be loaded; empty = complete. 'buildings' = USA Structures (street addresses), 'osm' = OpenStreetMap (parks, water, mapped trees, extra buildings), 'roads' = no street lines from any source */
  missing: Missing[]
}
export type Missing = 'buildings' | 'osm' | 'roads'
export type FootprintResult = { polygon: XY[]; source: 'osm' | 'ornl'; osmId: number; heightM?: number; levels?: number } | null

type OsmEl = { id: number; type: string; lat?: number; lon?: number; geometry?: { lat: number; lon: number }[]; tags?: Record<string, string> }

/** OSM `height` values: "7", "7.5 m", "24'" (feet). Returns metres or undefined. */
export function parseHeight(v: string | undefined): number | undefined {
  if (!v) return undefined
  const m = /^\s*(\d+(?:\.\d+)?)\s*(m|ft|')?\s*$/i.exec(v)
  if (!m) return undefined
  const n = parseFloat(m[1])
  const metres = m[2] && m[2] !== 'm' && m[2] !== 'M' ? n * 0.3048 : n
  return metres > 0 && metres < 200 ? metres : undefined
}

// ---- address matching ("4648 Jones St" == "4648 JONES STREET") ----
// Every spelling of a street ending maps to the one USPS abbreviation, so "Lacey Oak Cove" matches "LACEY OAK CV".
const SUFFIX: Record<string, string> = {}
for (const [std, words] of Object.entries({
  ST: 'STREET STR STRT', AVE: 'AVENUE AV AVEN', DR: 'DRIVE DRV DRIV', RD: 'ROAD', LN: 'LANE', BLVD: 'BOULEVARD BOUL', CT: 'COURT', PL: 'PLACE', CIR: 'CIRCLE CIRCL CRCL',
  PKWY: 'PARKWAY PKY PKWAY', TRL: 'TRAIL TRAILS', HWY: 'HIGHWAY', TER: 'TERRACE TERR', SQ: 'SQUARE', CV: 'COVE', LOOP: 'LP', WAY: 'WY', BND: 'BEND', XING: 'CROSSING',
  PT: 'POINT', RDG: 'RIDGE', HOLW: 'HOLLOW', CRK: 'CREEK', CYN: 'CANYON', FRST: 'FOREST', GRV: 'GROVE', HTS: 'HEIGHTS', MDW: 'MEADOW', MDWS: 'MEADOWS',
  PLZ: 'PLAZA', RNCH: 'RANCH', VLY: 'VALLEY', VW: 'VIEW', VLG: 'VILLAGE', ALY: 'ALLEY', PSGE: 'PASSAGE', ESTS: 'ESTATES', LNDG: 'LANDING', XRD: 'CROSSROAD',
  N: 'NORTH', S: 'SOUTH', E: 'EAST', W: 'WEST', NE: 'NORTHEAST', NW: 'NORTHWEST', SE: 'SOUTHEAST', SW: 'SOUTHWEST',
})) for (const w of words.split(' ')) SUFFIX[w] = std
export const normStreet = (s: string) => s.toUpperCase().replace(/[.,#]/g, ' ').split(/\s+/).filter(Boolean).map(w => SUFFIX[w] ?? w).join(' ')

/** "4648, Jones Street, Plano" / "4648 Jones St, Plano, TX" -> { number: "4648", street: "JONES ST" } */
export function parseStreetAddress(text: string): { number: string; street: string } | null {
  const m = /^\s*(\d+[A-Za-z]?)\s*,?\s+([^,]+)/.exec(text)
  return m ? { number: m[1].toUpperCase(), street: normStreet(m[2]) } : null
}

export function addressMatches(propAddr: string | undefined, want: { number: string; street: string }): boolean {
  if (!propAddr) return false
  const a = parseStreetAddress(propAddr)
  return !!a && a.number === want.number && a.street === want.street
}

const OVERPASS_HEADERS = {
  'Content-Type': 'application/x-www-form-urlencoded',
  Accept: 'application/json',
  ...(typeof window === 'undefined' ? { 'User-Agent': 'CanopyLedger/0.1 (hackathon prototype; smoke test)' } : {}),
}
/** Private ways that are not streets: a house's own driveway, the aisles of a parking lot, a drive-through lane. */
export const isPrivateWay = (t: Record<string, string> | undefined) => /^(driveway|parking_aisle|drive-through|emergency_access)$/.test(t?.service ?? '') || t?.access === 'private' && t?.highway === 'service'
const ROAD_WIDTH: Record<string, number> = { residential: 10, living_street: 7, service: 5.5, unclassified: 9, tertiary: 14, secondary: 17, primary: 21 }
/** Road width in metres: an explicit `width`, else mapped `lanes` (about 3.5 m each, plus verge), else a default by road class. */
function roadWidth(t: Record<string, string>): number {
  const w = parseHeight(t.width)
  if (w) return w
  const lanes = parseFloat(t.lanes ?? '')
  if (lanes >= 1 && lanes <= 10) return Math.max(ROAD_WIDTH[t.highway] ?? 6, lanes * 3.5 + 1.5)
  return ROAD_WIDTH[t.highway] ?? 6
}
const TURN_DIAMETER_M = 21 // paved bulb of an ordinary residential cul-de-sac
const RADIUS_M = 150 // the close-in request, used as a fallback if the wide one fails or times out
const WIDE_M = 380 // how far out buildings, roads and parks load, so the 3D scene runs to the horizon instead of ending in empty ground
const NEAR_AFTER_MS = 10000
/** Try the wide area first; if that source chokes on the bigger request, or is still silent after 10 s, ask for the close-in one too. First answer wins. */
function wide<T>(f: (radiusM: number, signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    let asked = false, failed = 0
    const fail = (e: unknown) => { if (++failed === 2) reject(e) }
    const near = () => {
      if (asked) return
      asked = true
      clearTimeout(timer)
      if (signal.aborted) fail(new Error(BUSY_MAPS))
      else f(RADIUS_M, signal).then(resolve, fail)
    }
    const timer = setTimeout(near, NEAR_AFTER_MS)
    f(WIDE_M, signal).then(v => { clearTimeout(timer); resolve(v) }, e => { near(); fail(e) })
  })
}
// How long a search waits for the map services. The searched house comes first: a stalled service must not hold it up.
const TOTAL_MS = 19000 // never longer than this
const OSM_GRACE_MS = 6000 // for OpenStreetMap once USA Structures has the houses
const STRUCTURES_GRACE_MS = 10000 // for USA Structures once OpenStreetMap has houses: longer, because only it carries most street addresses
const TIGER_GRACE_MS = 4000 // for Census roads once it is clear that OpenStreetMap has none
export const BUSY_MAPS = 'We could not load the houses here because the free map services are busy. Search again in a minute.'
/** ArcGIS reports failures as HTTP 200 with an `error` body: that is not "no buildings here". */
function features<T>(data: { features?: T[]; error?: unknown }): T[] {
  if (!data || data.error || !Array.isArray(data.features)) throw new Error(BUSY_MAPS)
  return data.features
}
const STRUCTURES_URL = 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/USA_Structures_View/FeatureServer/0/query'

function ring(coords: number[][], origin: LatLng): XY[] {
  const pts = coords.map(c => toXY(origin, { lat: c[1], lng: c[0] }))
  if (pts.length > 1 && pts[0].x === pts[pts.length - 1].x && pts[0].y === pts[pts.length - 1].y) pts.pop()
  return pts
}

async function fetchStructures(origin: LatLng, radiusM: number, signal: AbortSignal): Promise<Building[]> {
  const dLat = radiusM / M_PER_DEG_LAT, dLng = radiusM / mPerDegLng(origin.lat)
  const env = [origin.lng - dLng, origin.lat - dLat, origin.lng + dLng, origin.lat + dLat].join(',')
  const url = `${STRUCTURES_URL}?where=1%3D1&geometry=${env}&geometryType=esriGeometryEnvelope&inSR=4326&outSR=4326&spatialRel=esriSpatialRelIntersects` +
    `&outFields=BUILD_ID,OCC_CLS,PRIM_OCC,PROP_ADDR,OUTBLDG,HEIGHT,SQMETERS&returnGeometry=true&f=geojson`
  const data = (await fetchJson(url, {}, 25000, signal)) as {
    features?: { properties: Record<string, string | number | null>; geometry?: { type: string; coordinates: number[][][] | number[][][][] } }[]
  }
  const out: Building[] = []
  for (const f of features(data)) {
    const g = f.geometry
    if (!g) continue
    const outer = g.type === 'MultiPolygon' ? (g.coordinates as number[][][][])[0]?.[0] : (g.coordinates as number[][][])[0]
    if (!outer || outer.length < 4) continue
    const p = f.properties
    const h = typeof p.HEIGHT === 'number' && p.HEIGHT > 1 && p.HEIGHT < 150 ? p.HEIGHT : undefined
    out.push({
      id: Number(p.BUILD_ID) || out.length + 1, polygon: ring(outer, origin), heightM: h,
      address: typeof p.PROP_ADDR === 'string' ? p.PROP_ADDR : undefined,
      use: typeof p.PRIM_OCC === 'string' ? p.PRIM_OCC : typeof p.OCC_CLS === 'string' ? p.OCC_CLS : undefined,
      outbuilding: p.OUTBLDG != null && String(p.OUTBLDG).toLowerCase() !== 'no' && String(p.OUTBLDG) !== '0' && String(p.OUTBLDG) !== '',
      source: 'ornl',
    })
  }
  return out
}

// The public Overpass servers are shared and sometimes busy: try the main one, then a mirror.
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter',
]
async function overpass(query: string, signal: AbortSignal): Promise<{ elements: OsmEl[] }> {
  // Ask every server at once and use the first good answer: a busy or blocked server no longer costs a long timeout.
  return Promise.any(OVERPASS_ENDPOINTS.map(async url => {
    const data = (await fetchJson(url, { method: 'POST', headers: OVERPASS_HEADERS, body: 'data=' + encodeURIComponent(query) }, 25000, signal)) as { elements?: OsmEl[]; remark?: string }
    // A query that ran out of time or memory still answers HTTP 200, with a `remark` and only part of the data (or none).
    if (!Array.isArray(data?.elements) || /error|timed out|out of memory/i.test(data.remark ?? '')) throw new Error(BUSY_MAPS)
    return data as { elements: OsmEl[] }
  }))
}

// US Census TIGER/Line roads (public ArcGIS service, no key, CORS enabled): a second, reliable source of street
// centrelines and names, used when OpenStreetMap can't be reached. Layer 8 = all local roads and above.
const TIGER_ROADS_URL = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer/8/query'
const TIGER_WIDTH: Record<string, number> = { S1100: 21, S1200: 17, S1400: 10, S1640: 5.5, S1730: 4 } // primary, secondary, local, service drive, alley (private roads and parking-lot roads are left out: they are driveways)

async function fetchTigerRoads(origin: LatLng, radiusM: number, signal: AbortSignal): Promise<Road[]> {
  const dLat = radiusM / M_PER_DEG_LAT, dLng = radiusM / mPerDegLng(origin.lat)
  const env = [origin.lng - dLng, origin.lat - dLat, origin.lng + dLng, origin.lat + dLat].join(',')
  const url = `${TIGER_ROADS_URL}?where=1%3D1&geometry=${env}&geometryType=esriGeometryEnvelope&inSR=4326&outSR=4326&spatialRel=esriSpatialRelIntersects` +
    `&outFields=NAME,MTFCC&returnGeometry=true&f=geojson`
  const data = (await fetchJson(url, {}, 25000, signal)) as {
    features?: { properties: Record<string, string | null>; geometry?: { type: string; coordinates: number[][] | number[][][] } }[]
  }
  const out: Road[] = []
  for (const f of features(data)) {
    const width = TIGER_WIDTH[f.properties.MTFCC ?? '']
    const g = f.geometry
    if (!width || !g) continue
    const lines = g.type === 'MultiLineString' ? (g.coordinates as number[][][]) : g.type === 'LineString' ? [g.coordinates as number[][]] : []
    for (const l of lines) {
      if (l.length < 2) continue
      out.push({ id: -(out.length + 1), points: l.map(c => toXY(origin, { lat: c[1], lng: c[0] })), widthM: width, name: f.properties.NAME ?? undefined })
    }
  }
  return out
}

/** OSM tags -> the kind of flat area to paint (parks / green space, water), or null. */
function areaKind(t: Record<string, string>): Area['kind'] | null {
  if (t.leisure === 'swimming_pool' || t.amenity === 'swimming_pool') return 'pool'
  if (t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir' || t.landuse === 'basin') return 'water'
  if (/^(park|garden|playground|pitch|golf_course|nature_reserve|common|dog_park)$/.test(t.leisure ?? '')) return 'park'
  if (/^(grass|recreation_ground|village_green|meadow|forest|cemetery)$/.test(t.landuse ?? '')) return 'park'
  if (t.natural === 'wood' || t.natural === 'scrub' || t.natural === 'grassland') return 'park'
  return null
}

async function fetchOsm(origin: LatLng, radiusM: number, signal: AbortSignal): Promise<{ buildings: Building[]; roads: Road[]; areas: Area[]; trees: MappedTree[] }> {
  const roads = Object.keys(ROAD_WIDTH).join('|')
  const a = `around:${radiusM},${origin.lat},${origin.lng}`
  const query = `[out:json][timeout:25];(way["building"](${a});way["highway"~"^(${roads})$"](${a});node["natural"="tree"](${a});node["highway"="turning_circle"](${a});` +
    `way["leisure"~"^(park|garden|playground|pitch|golf_course|nature_reserve|common|dog_park|swimming_pool)$"](${a});` +
    `way["landuse"~"^(grass|recreation_ground|village_green|meadow|forest|cemetery|reservoir|basin)$"](${a});` +
    `way["natural"~"^(water|wood|scrub|grassland)$"](${a});way["waterway"="riverbank"](${a}););out geom tags;`
  const data = await overpass(query, signal)
  const buildings: Building[] = [], roadsOut: Road[] = [], areasOut: Area[] = [], trees: MappedTree[] = [], turns: XY[] = []
  for (const e of data.elements) {
    if (e.type === 'node' && e.tags?.highway === 'turning_circle' && e.lat != null && e.lon != null) {
      turns.push(toXY(origin, { lat: e.lat, lng: e.lon }))
      continue
    }
    if (e.type === 'node' && e.tags?.natural === 'tree' && e.lat != null && e.lon != null) {
      const p = toXY(origin, { lat: e.lat, lng: e.lon })
      trees.push({ x: p.x, y: p.y, crownM: parseHeight(e.tags.diameter_crown), heightM: parseHeight(e.tags.height) })
      continue
    }
    const pts = (e.geometry ?? []).map(g => toXY(origin, { lat: g.lat, lng: g.lon }))
    if (e.tags?.building && pts.length >= 4) {
      if (pts[0].x === pts[pts.length - 1].x && pts[0].y === pts[pts.length - 1].y) pts.pop()
      const lv = parseFloat(e.tags['building:levels'] ?? '')
      const num = e.tags['addr:housenumber'], st = e.tags['addr:street']
      buildings.push({
        id: e.id, polygon: pts, heightM: parseHeight(e.tags.height), levels: lv > 0 && lv < 60 ? lv : undefined,
        address: num && st ? `${num} ${st}` : undefined, source: 'osm',
      })
    } else if (e.tags?.highway && pts.length >= 2) {
      if (isPrivateWay(e.tags)) continue // a driveway is not a street: no curb, no lane lines, and the lot is not cut around it
      roadsOut.push({ id: e.id, points: pts, widthM: roadWidth(e.tags), name: e.tags.name })
    } else if (e.tags && pts.length >= 4) {
      const kind = areaKind(e.tags)
      if (kind) {
        if (pts[0].x === pts[pts.length - 1].x && pts[0].y === pts[pts.length - 1].y) pts.pop()
        if (pts.length >= 3) areasOut.push({ id: e.id, kind, polygon: pts })
      }
    }
  }
  for (const p of turns) { // a paved disc at the end of the street, lined up with the street that reaches it
    let dir = { x: 1, y: 0 }, best = 4
    for (const r of roadsOut) for (const [end, other] of [[r.points[0], r.points[1]], [r.points[r.points.length - 1], r.points[r.points.length - 2]]]) {
      const d = Math.hypot(end.x - p.x, end.y - p.y), l = Math.hypot(end.x - other.x, end.y - other.y)
      if (d < best && l > 0) { best = d; dir = { x: (end.x - other.x) / l, y: (end.y - other.y) / l } }
    }
    roadsOut.push({ id: -1_000_000 - roadsOut.length, points: [p, { x: p.x + dir.x * 0.05, y: p.y + dir.y * 0.05 }], widthM: TURN_DIAMETER_M, disc: true })
  }
  return { buildings, roads: roadsOut, areas: areasOut, trees }
}

const overlaps = (a: XY[], b: XY[]) => pointInPolygon(centroid(a), b) || pointInPolygon(centroid(b), a)
/** False only when the bounding boxes are apart, so the outlines cannot overlap. Cheap: a wide area compares about a million pairs. */
function boxesMeet(a: XY[], b: XY[]): boolean {
  let ax0 = Infinity, ay0 = Infinity, ax1 = -Infinity, ay1 = -Infinity, bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity
  for (const p of a) { if (p.x < ax0) ax0 = p.x; if (p.x > ax1) ax1 = p.x; if (p.y < ay0) ay0 = p.y; if (p.y > ay1) ay1 = p.y }
  for (const p of b) { if (p.x < bx0) bx0 = p.x; if (p.x > bx1) bx1 = p.x; if (p.y < by0) by0 = p.y; if (p.y > by1) by1 = p.y }
  return ax0 <= bx1 && bx0 <= ax1 && ay0 <= by1 && by0 <= ay1
}
/** Share of `a` (by area) that lies inside `b`. */
export function shareInside(a: XY[], b: XY[]): number {
  if (!boxesMeet(a, b)) return 0
  const s = samplePolygon(a, 120)
  return s.length ? s.filter(p => pointInPolygon(p, b)).length / s.length : 0
}
/** The same building in two sources: most of the smaller one lies inside the other. Works for L and U shapes, where centres can fall outside. */
export const sameBuilding = (a: XY[], b: XY[]) => boxesMeet(a, b) && (polygonArea(a) <= polygonArea(b) ? shareInside(a, b) > 0.5 : shareInside(b, a) > 0.5)

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0 }

/**
 * USA Structures outlines are traced on different (off-nadir) imagery and can sit several metres off the aerial photo
 * we draw, while OpenStreetMap outlines are usually traced on that photo. Where the same building appears in both,
 * the centroid difference measures the offset; if it is large enough to matter and consistent across the area
 * (median of at least 3 pairs, small spread), return it so all USA Structures outlines can be shifted to match.
 */
export function registrationShift(ornl: Building[], osm: Building[]): { x: number; y: number; n: number } | null {
  const dx: number[] = [], dy: number[] = [], centres = osm.map(o => centroid(o.polygon))
  for (const b of ornl) {
    const cb = centroid(b.polygon)
    let best: { d: number; x: number; y: number } | null = null
    for (const [i, ob] of osm.entries()) {
      const co = centres[i], d = Math.hypot(co.x - cb.x, co.y - cb.y)
      if (d < 12 && (!best || d < best.d) && overlaps(b.polygon, ob.polygon)) best = { d, x: co.x - cb.x, y: co.y - cb.y }
    }
    if (best) { dx.push(best.x); dy.push(best.y) }
  }
  if (dx.length < 3) return null
  const mx = median(dx), my = median(dy)
  const spread = median(dx.map((v, i) => Math.hypot(v - mx, dy[i] - my)))
  const mag = Math.hypot(mx, my)
  if (mag < 0.8 || mag > 12 || spread > 2) return null
  return { x: mx, y: my, n: dx.length }
}

/** Buildings + roads + parks/water + mapped trees around `origin`, in local metres. Throws only if both building sources fail. Only complete results are cached, so searching again repairs a partial one. */
export async function fetchSurroundings(origin: LatLng): Promise<Surroundings> {
  const key = `sur4:${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`
  if (cache.has(key)) return cache.get(key) as Surroundings
  // Giving up on a source = aborting its requests; it then settles as null.
  const ctl = { ornl: new AbortController(), osm: new AbortController(), tiger: new AbortController() }
  const timers: ReturnType<typeof setTimeout>[] = []
  const stopIn = (c: AbortController, ms: number) => { timers.push(setTimeout(() => c.abort(), ms)) }
  for (const c of Object.values(ctl)) stopIn(c, TOTAL_MS)
  const tigerP = wide((r, s) => fetchTigerRoads(origin, r, s), ctl.tiger.signal).catch(() => null)
  const [ornl, osm] = await Promise.all([
    wide((r, s) => fetchStructures(origin, r, s), ctl.ornl.signal).then(b => { if (b.length) stopIn(ctl.osm, OSM_GRACE_MS); return b }).catch(() => null),
    wide((r, s) => fetchOsm(origin, r, s), ctl.osm.signal).then(o => { if (o.buildings.length) stopIn(ctl.ornl, STRUCTURES_GRACE_MS); return o }).catch(() => null),
  ])
  // Census roads are only the stand-in: never waited for when OpenStreetMap has streets.
  const needTiger = !osm?.roads.length && !!(ornl || osm)
  if (needTiger) stopIn(ctl.tiger, TIGER_GRACE_MS)
  const tiger = needTiger ? await tigerP : null
  timers.forEach(clearTimeout)
  ctl.tiger.abort()
  if (!ornl && !osm) throw new Error(BUSY_MAPS)
  const missing: Missing[] = [...(ornl ? [] : ['buildings' as const]), ...(osm ? [] : ['osm' as const]), ...(needTiger && !tiger ? ['roads' as const] : [])]
  const sources: string[] = []
  const buildings: Building[] = [...(ornl ?? [])]
  if (ornl?.length) sources.push('USA Structures (ORNL/FEMA)')
  const o = osm ?? { buildings: [], roads: [], areas: [], trees: [] }
  if (osm) sources.push('OpenStreetMap')
  const reg = registrationShift(buildings, o.buildings)
  if (reg) {
    for (const b of buildings) b.polygon = b.polygon.map(p => ({ x: p.x + reg.x, y: p.y + reg.y }))
    sources.push(`footprints aligned to imagery (${Math.hypot(reg.x, reg.y).toFixed(1)} m shift, ${reg.n} matches)`)
  }
  // Where both sources have a building, keep the national outline unless it is clearly the worse one: one blob that merges two
  // houses, or an outline much smaller than the mapped one (a house missing its garage wing).
  const osmLeft = new Set(o.buildings), swapped = new Set<Building>()
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i]
    if (b.source !== 'ornl') continue
    const twins = o.buildings.filter(ob => sameBuilding(b.polygon, ob.polygon))
    if (!twins.length) continue
    for (const t of twins) osmLeft.delete(t)
    const area = polygonArea(b.polygon)
    const merged = twins.length >= 2 && twins.every(t => shareInside(t.polygon, b.polygon) > 0.6) && area > 1.3 * Math.max(...twins.map(t => polygonArea(t.polygon)))
    if (merged) { // one national outline over two real houses: use the two mapped ones; the address goes to the house nearest the searched point
      const near = [...twins].sort((p, q) => { const cp = centroid(p.polygon), cq = centroid(q.polygon); return Math.hypot(cp.x, cp.y) - Math.hypot(cq.x, cq.y) })[0]
      const cn = centroid(near.polygon)
      buildings[i] = { ...twins[0], address: twins[0].address ?? (near === twins[0] && Math.hypot(cn.x, cn.y) < 30 ? b.address : undefined), use: b.use }
      for (const t of twins.slice(1)) buildings.push({ ...t, address: t.address ?? (near === t && Math.hypot(cn.x, cn.y) < 30 ? b.address : undefined), use: b.use })
      continue
    }
    const one = twins.length === 1 ? twins[0] : null
    if (one && !swapped.has(one) && area < 0.7 * polygonArea(one.polygon) && shareInside(b.polygon, one.polygon) > 0.6) { // the mapped outline is the fuller one
      swapped.add(one)
      buildings[i] = { ...one, address: one.address ?? b.address, use: b.use, outbuilding: b.outbuilding, heightM: one.heightM ?? b.heightM }
      continue
    }
    for (const t of twins) { b.heightM ??= t.heightM; b.levels ??= t.levels; b.address ??= t.address } // keep the national outline, borrow mapped height / storeys / address
  }
  buildings.push(...osmLeft)
  const checkable = buildings.filter(b => b.source === 'ornl').length >= 3 && o.buildings.length >= 3
  // Roads: OpenStreetMap when it answered with some (its lines were traced on the same photo); otherwise Census TIGER.
  let roads = o.roads
  if (!roads.length && tiger?.length) { roads = tiger; sources.push('roads: US Census TIGER') }
  const out: Surroundings = { buildings, roads, areas: o.areas, trees: o.trees, sources, alignment: checkable ? 'matched' : 'unchecked', missing }
  if (!missing.length) cache.set(key, out)
  return out
}

/**
 * Choose the searched house. If the address is known, match it exactly against the structure addresses; otherwise take
 * the footprint containing the point, else the nearest plausible house within 60 m (never a shed or a giant building).
 */
export function pickHouse(buildings: Building[], want?: { number: string; street: string } | null): Building | null {
  if (want) {
    const exact = buildings.filter(b => addressMatches(b.address, want)).sort((a, b) => polygonArea(b.polygon) - polygonArea(a.polygon))[0]
    if (exact) return exact
  }
  const candidates = buildings
    .filter(b => !b.outbuilding)
    .map(b => {
      const c = centroid(b.polygon)
      return { b, contains: pointInPolygon({ x: 0, y: 0 }, b.polygon), dist: Math.hypot(c.x, c.y), area: polygonArea(b.polygon) }
    })
    .filter(c => c.area >= 30 && c.area <= 2000 && (c.contains || c.dist <= 60))
    .sort((a, b) => Number(b.contains) - Number(a.contains) || a.dist - b.dist)
  return candidates[0]?.b ?? null
}

/** Footprint at a point (no address): see pickHouse. Null means "no footprint found". */
export async function fetchFootprint(origin: LatLng): Promise<FootprintResult> {
  const best = pickHouse((await fetchSurroundings(origin)).buildings)
  return best ? { polygon: best.polygon, source: best.source, osmId: best.id, heightM: best.heightM, levels: best.levels } : null
}

/** Clearly-labelled placeholder rectangle used when no footprint data exists. */
export function placeholderFootprint(): XY[] {
  return [{ x: -8, y: -6 }, { x: 8, y: -6 }, { x: 8, y: 6 }, { x: -8, y: 6 }]
}

