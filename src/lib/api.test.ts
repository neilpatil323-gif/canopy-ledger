import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUSY_MAPS, fetchSurroundings, geocode, parseHeight, registrationShift, sameBuilding, shareInside, suggestAddresses, type Building, type Surroundings } from './api'
import { centroid, pointInPolygon, polygonArea, samplePolygon, type XY } from './geo'

describe('parseHeight (OSM height tag)', () => {
  it('parses metres, with or without unit', () => {
    expect(parseHeight('7')).toBe(7)
    expect(parseHeight('7.5 m')).toBe(7.5)
    expect(parseHeight(' 12m ')).toBe(12)
  })
  it('converts feet', () => {
    expect(parseHeight("24'")).toBeCloseTo(7.3152, 3)
    expect(parseHeight('30 ft')).toBeCloseTo(9.144, 3)
  })
  it('rejects junk and implausible values', () => {
    expect(parseHeight(undefined)).toBeUndefined()
    expect(parseHeight('tall')).toBeUndefined()
    expect(parseHeight('0')).toBeUndefined()
    expect(parseHeight('900')).toBeUndefined()
  })
})

// ---- mocked network: each service answers after `ms`, or never; an aborted request rejects like the browser's fetch ----
type Reply = { ms?: number; status?: number; body?: unknown; text?: string } | 'hang' | 'offline'
type Req = { url: string; radius: 'wide' | 'near' }
let calls: Req[] = []
const service = (url: string) => /nominatim/.test(url) ? 'geo' : /photon/.test(url) ? 'photon' : /USA_Structures/.test(url) ? 'ornl' : /tigerweb/.test(url) ? 'tiger' : 'osm'
function mock(reply: (service: string, r: Req) => Reply) {
  vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => new Promise((resolve, reject) => {
    const body = decodeURIComponent(String(init.body ?? '')), env = /geometry=([-\d.,]+)&/.exec(url)?.[1].split(',').map(Number)
    const req: Req = { url, radius: body.includes('around:150') || (env && env[3] - env[1] < 0.004) ? 'near' : 'wide' }
    calls.push(req)
    const r = reply(service(url), req)
    const abort = () => reject(new DOMException('aborted', 'AbortError'))
    if (init.signal?.aborted) return abort()
    init.signal?.addEventListener('abort', abort)
    if (r === 'hang') return
    if (r === 'offline') return reject(new TypeError('Failed to fetch'))
    setTimeout(() => resolve(new Response(r.text ?? JSON.stringify(r.body), { status: r.status ?? 200 })), r.ms ?? 100)
  }))
}
const at = { lat: 33, lng: -96 }
let n = 0
const place = () => ({ lat: at.lat + ++n * 0.01, lng: at.lng }) // a new spot per test: results are cached per point
const box = (o: { lat: number; lng: number }, dx: number) => { const s = 0.0001, x = o.lng + dx; return [[x, o.lat], [x + s, o.lat], [x + s, o.lat + s], [x, o.lat + s], [x, o.lat]] }
const ornlOk = (o: typeof at) => ({ body: { features: [{ properties: { BUILD_ID: 1, PROP_ADDR: '4648 JONES STREET' }, geometry: { type: 'Polygon', coordinates: [box(o, 0)] } }] } })
const osmOk = (o: typeof at, roads = true) => ({ body: { elements: [
  { id: 5, type: 'way', tags: { building: 'yes' }, geometry: box(o, 0.001).map(([lon, lat]) => ({ lat, lon })) },
  ...(roads ? [{ id: 6, type: 'way', tags: { highway: 'residential', name: 'Jones Street' }, geometry: [{ lat: o.lat, lon: o.lng - 0.001 }, { lat: o.lat, lon: o.lng + 0.001 }] }] : []),
] } })
const tigerOk = (o: typeof at) => ({ body: { features: [{ properties: { NAME: 'Jones St', MTFCC: 'S1400' }, geometry: { type: 'LineString', coordinates: [[o.lng - 0.001, o.lat], [o.lng + 0.001, o.lat]] } }] } })
/** Runs a search on the fake clock: what came back, and after how many seconds. */
async function timed<T>(start: () => Promise<T>): Promise<{ value?: T; error?: string; s: number }> {
  const t0 = Date.now()
  let out: { value?: T; error?: string; s: number } | null = null
  start().then(value => { out = { value, s: (Date.now() - t0) / 1000 } }, (e: Error) => { out = { error: e.message, s: (Date.now() - t0) / 1000 } })
  for (let i = 0; i < 1200 && !out; i++) await vi.advanceTimersByTimeAsync(100)
  return out!
}
beforeEach(() => { calls = []; vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('fetchSurroundings: slow and broken services', () => {
  const summary = (s?: Surroundings) => s && { buildings: s.buildings.length, roads: s.roads.length, missing: s.missing }

  it('everything answers: complete, cached, and not held up by a hanging TIGER', async () => {
    const o = place()
    mock(s => s === 'tiger' ? 'hang' : s === 'ornl' ? ornlOk(o) : { ...osmOk(o), ms: 900 })
    const r = await timed(() => fetchSurroundings(o))
    expect(summary(r.value)).toEqual({ buildings: 2, roads: 1, missing: [] })
    expect(r.s).toBeLessThan(1.5)
    const before = calls.length
    expect(await fetchSurroundings(o)).toBe(r.value)
    expect(calls.length).toBe(before)
  })
  it('a stalled Overpass costs about 6 s after the houses arrived; Census roads stand in; searching again recovers', async () => {
    const o = place()
    mock(s => s === 'osm' ? 'hang' : s === 'ornl' ? { ...ornlOk(o), ms: 1000 } : tigerOk(o))
    const r = await timed(() => fetchSurroundings(o))
    expect(summary(r.value)).toEqual({ buildings: 1, roads: 1, missing: ['osm'] })
    expect(r.s).toBeGreaterThan(6); expect(r.s).toBeLessThan(8)
    mock(s => s === 'osm' ? osmOk(o) : s === 'ornl' ? ornlOk(o) : tigerOk(o))
    const again = await timed(() => fetchSurroundings(o))
    expect(summary(again.value)).toEqual({ buildings: 2, roads: 1, missing: [] })
  })
  it('a slow but working Overpass is still used', async () => {
    const o = place()
    mock(s => s === 'osm' ? { ...osmOk(o), ms: 5500 } : s === 'ornl' ? ornlOk(o) : 'hang')
    expect(summary((await timed(() => fetchSurroundings(o))).value)).toEqual({ buildings: 2, roads: 1, missing: [] })
    const p = place() // without USA Structures it gets longer
    mock(s => s === 'osm' ? { ...osmOk(p), ms: 14000 } : s === 'ornl' ? { status: 500 } : tigerOk(p))
    expect(summary((await timed(() => fetchSurroundings(p))).value)).toEqual({ buildings: 1, roads: 1, missing: ['buildings'] })
  })
  it('Overpass and TIGER both hang: the houses still arrive', async () => {
    const o = place()
    mock(s => s === 'ornl' ? ornlOk(o) : 'hang')
    const r = await timed(() => fetchSurroundings(o))
    expect(summary(r.value)).toEqual({ buildings: 1, roads: 0, missing: ['osm', 'roads'] })
    expect(r.s).toBeLessThan(11)
  })
  it('everything hangs: a plain message within 20 s', async () => {
    const o = place()
    mock(() => 'hang')
    const r = await timed(() => fetchSurroundings(o))
    expect(r.error).toBe('We could not load the houses here because the free map services are busy. Search again in a minute.')
    expect(r.s).toBeLessThan(20)
  })
  it('error bodies sent as HTTP 200 are failures, not empty places', async () => {
    const o = place()
    mock(s => s === 'osm' ? { body: { elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 26 seconds.' } } : { body: { error: { code: 500, message: 'Error performing query' } } })
    expect((await timed(() => fetchSurroundings(o))).error).toBe(BUSY_MAPS)
    mock(s => s === 'osm' ? osmOk(o) : s === 'ornl' ? { body: { error: { code: 504 } } } : tigerOk(o))
    expect(summary((await timed(() => fetchSurroundings(o))).value)?.missing).toEqual(['buildings'])
    mock(s => s === 'osm' ? osmOk(o) : s === 'ornl' ? ornlOk(o) : tigerOk(o))
    expect(summary((await timed(() => fetchSurroundings(o))).value)).toEqual({ buildings: 2, roads: 1, missing: [] })
  })
  it('one good Overpass server is enough, whatever the others say', async () => {
    const o = place()
    mock((s, r) => s === 'ornl' ? ornlOk(o) : s === 'tiger' ? 'hang' : /mail\.ru/.test(r.url) ? { ...osmOk(o), ms: 2000 } : /kumi/.test(r.url) ? { text: '<html>busy</html>' } : { body: { elements: [], remark: 'runtime error: out of memory' } })
    expect(summary((await timed(() => fetchSurroundings(o))).value)).toEqual({ buildings: 2, roads: 1, missing: [] })
  })
  it('falls back to the close-in request when the wide one fails or stays silent', async () => {
    for (const bad of [{ status: 504 }, 'hang'] as Reply[]) {
      const o = place()
      mock((s, r) => s === 'tiger' ? 'hang' : r.radius === 'wide' ? bad : s === 'ornl' ? ornlOk(o) : osmOk(o))
      const r = await timed(() => fetchSurroundings(o))
      expect(summary(r.value)).toEqual({ buildings: 2, roads: 1, missing: [] })
      expect(r.s).toBeLessThan(bad === 'hang' ? 11 : 1)
    }
  })
  it('a place without buildings or roads is a complete answer', async () => {
    const o = place()
    mock(s => ({ body: s === 'osm' ? { elements: [] } : { features: [] } }))
    expect(summary((await timed(() => fetchSurroundings(o))).value)).toEqual({ buildings: 0, roads: 0, missing: [] })
  })
})

describe('geocode', () => {
  const hit = (category: string, type: string, place_rank: number, display_name: string) => ({ body: [{ lat: '33.09', lon: '-96.79', category, type, place_rank, display_name }] })
  const ask = async (q: string, r: Reply) => { mock(() => r); return timed(() => geocode(q)) }
  it('accepts a house, a building, a street, and an address mapped on an office', async () => {
    expect((await ask('4648 Jones St, Plano, TX', hit('place', 'house', 30, '4648, Jones Street, Plano, Texas'))).value?.label).toContain('4648')
    expect((await ask('1069 S Butte Lane, Gilbert', hit('building', 'yes', 30, '1069, South Butte Lane, Gilbert'))).value).toBeTruthy()
    expect((await ask('99999 Jones St, Plano', hit('highway', 'residential', 26, 'Jones Street, Plano, Texas'))).value).toBeTruthy()
    expect((await ask('1600 Pennsylvania Ave NW, Washington', hit('office', 'government', 30, 'White House, 1600, Pennsylvania Avenue Northwest'))).value).toBeTruthy()
  })
  it('a city or ZIP asks for the street', async () => {
    const msg = 'Add a house number and street, for example 4648 Jones St, Plano, TX.'
    expect((await ask('Plano, TX', hit('boundary', 'administrative', 16, 'Plano, Collin County, Texas'))).error).toBe(msg)
    expect((await ask('75024', hit('place', 'postcode', 21, '75024, Plano, Texas'))).error).toBe(msg)
  })
  it('junk never opens a random place', async () => {
    const msg = 'Address not found. Check the spelling. Only US addresses work.'
    expect((await ask('🏠🌳 <b>#$%&*()</b> 😀😀', hit('landuse', 'commercial', 24, 'Block B, Back Bay, Boston'))).error).toBe(msg)
    expect(calls.length).toBe(0) // not even sent
    expect((await ask('some junk here', hit('landuse', 'commercial', 24, 'Block B, Back Bay, Boston'))).error).toBe(msg)
    expect((await ask('10 Downing Street, London', { body: [] })).error).toBe(msg)
  })
  it('failures read as plain sentences', async () => {
    expect((await ask('x'.repeat(2700), { status: 400 })).error).toMatch(/^The search text is too long\./)
    for (const [i, r] of ([{ status: 400 }, { status: 503 }, { status: 429 }, { text: '<html>' }, { body: { error: 'x' } }, 'offline', 'hang'] as Reply[]).entries()) {
      const { error } = await ask(`${i} Failing Street`, r)
      expect(error).toMatch(/lookup/)
      expect(error).not.toMatch(/HTTP|token|promise|JSON|fetch/i)
    }
  })
})

describe('suggestAddresses', () => {
  it('leaves out cities and ZIPs, which have no house to open', async () => {
    const f = (properties: object) => ({ geometry: { coordinates: [-96.7, 33] }, properties: { countrycode: 'US', state: 'Texas', ...properties } })
    mock(() => ({ body: { features: [f({ type: 'city', osm_key: 'place', name: 'Plano' }), f({ type: 'other', osm_key: 'place', name: '75024', city: 'Plano' }),
      f({ type: 'street', osm_key: 'highway', name: 'Plano Drive', city: 'Leander' }), f({ type: 'house', osm_key: 'place', housenumber: '4648', street: 'Jones Street', city: 'Plano' })] } }))
    expect((await timed(() => suggestAddresses('plano tx'))).value?.map(s => s.line1)).toEqual(['4648 Jones Street', 'Plano Drive'])
  })
})

describe('bounding-box shortcut gives the same answers as before', () => {
  const oldShare = (a: XY[], b: XY[]) => { const s = samplePolygon(a, 120); return s.length ? s.filter(p => pointInPolygon(p, b)).length / s.length : 0 }
  const oldSame = (a: XY[], b: XY[]) => polygonArea(a) <= polygonArea(b) ? oldShare(a, b) > 0.5 : oldShare(b, a) > 0.5
  const oldOverlaps = (a: XY[], b: XY[]) => pointInPolygon(centroid(a), b) || pointInPolygon(centroid(b), a)
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const shape = (cx: number, cy: number): XY[] => { const k = 4 + Math.floor(rnd() * 6), r = 3 + rnd() * 12; return Array.from({ length: k }, (_, i) => { const t = (i / k) * 2 * Math.PI, q = r * (0.5 + rnd() * 0.5); return { x: cx + q * Math.cos(t), y: cy + q * Math.sin(t) } }) }
  it('on random outlines', () => {
    const a = Array.from({ length: 150 }, () => shape(rnd() * 120, rnd() * 120))
    const b = a.map((p, i) => i % 2 ? shape(rnd() * 120, rnd() * 120) : p.map(q => ({ x: q.x + rnd() * 3, y: q.y + rnd() * 3 })))
    let same = 0
    for (const p of a) for (const q of b) {
      const was = oldSame(p, q)
      if (was) same++
      if (sameBuilding(p, q) !== was || shareInside(p, q) !== oldShare(p, q)) throw new Error('differs')
    }
    expect(same).toBeGreaterThan(50)
  })
  it('the photo offset too', () => {
    for (let k = 0; k < 20; k++) {
      const osm: Building[] = Array.from({ length: 40 }, (_, id) => ({ id, polygon: shape(rnd() * 200, rnd() * 200), source: 'osm' }))
      const ornl: Building[] = osm.map(o => ({ ...o, polygon: o.polygon.map(p => ({ x: p.x + 2 + rnd(), y: p.y - 3 })), source: 'ornl' }))
      // the original pairing, written out: the nearest overlapping outline within 12 m
      const d = ornl.flatMap(b => { const c = centroid(b.polygon); const near = osm.filter(o => oldOverlaps(b.polygon, o.polygon)).map(o => { const q = centroid(o.polygon); return { d: Math.hypot(q.x - c.x, q.y - c.y), x: q.x - c.x } }).filter(o => o.d < 12).sort((p, q) => p.d - q.d); return near.slice(0, 1) })
      const xs = d.map(o => o.x).sort((p, q) => p - q), m = xs.length >> 1, r = registrationShift(ornl, osm)
      expect(r?.n).toBe(d.length)
      expect(r?.x).toBeCloseTo(xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2, 9)
    }
  })
})
