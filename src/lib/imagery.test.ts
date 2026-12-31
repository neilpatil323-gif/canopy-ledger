import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Building, Road } from './api'
import { loadMosaic, unpackMosaic, touchesGap } from './imagery'
import { applyRefine, refineJob, refineSteps, runRefineJob } from './photoFit'
import { sampleRoofRgb } from './roofColor'
import { findTrees } from './trees'

// A stand-in for the browser's pictures: `answer` decides for each request whether it loads, fails or never answers.
let answer: (url: string) => 'ok' | 'fail' | 'never'
let asked: string[] = [], drawn = 0
class FakeImage {
  onload?: () => void; onerror?: () => void
  set src(url: string) {
    if (!url) return
    asked.push(url)
    const a = answer(url)
    if (a !== 'never') setTimeout(() => (a === 'ok' ? this.onload : this.onerror)?.(), 50)
  }
}
let lat = 30 // every test looks at another place, so none sees another's photo
const place = () => ({ lat: lat += 0.01, lng: -97 })

beforeEach(() => {
  vi.useFakeTimers()
  asked = []; drawn = 0; answer = () => 'ok'
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('Image', FakeImage)
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => { drawn++ }, fillRect: () => {} }) }) })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('loadMosaic', () => {
  it('shares one request between early and repeated calls, and keeps a whole photo', async () => {
    const at = place(), a = loadMosaic(at), b = loadMosaic({ ...at })
    expect(a).toBe(b)
    await vi.advanceTimersByTimeAsync(60)
    expect((await a).missing).toBe(0)
    expect(asked).toHaveLength(81)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(loadMosaic(at)).toBe(a)
  })

  it('does not wait forever for a tile that never answers: asks again, then goes on without it', async () => {
    let stuck = ''
    answer = url => { stuck ||= url; return url.startsWith(stuck) ? 'never' : 'ok' }
    const at = place(), p = loadMosaic(at)
    await vi.advanceTimersByTimeAsync(7200)
    const m = await p
    expect(asked).toHaveLength(82)
    expect(m.missing).toBe(1)
    expect(m.gaps).toEqual([{ x0: 0, y0: 0, x1: 256, y1: 256 }])
    expect(loadMosaic(at)).toBe(p) // the rest of the same search sees the same photo
    await vi.advanceTimersByTimeAsync(9000)
    expect(loadMosaic(at)).not.toBe(p) // a later search loads it afresh
  })

  it('asks once more for tiles that failed', async () => {
    answer = url => (url.includes('retry') || !/[05]$/.test(url) ? 'ok' : 'fail')
    const p = loadMosaic(place())
    await vi.advanceTimersByTimeAsync(200)
    expect((await p).missing).toBe(0)
    expect(drawn).toBe(81)
  })

  it('says so plainly when most of the photo fails, and can be tried again', async () => {
    answer = () => 'fail'
    const at = place(), p = loadMosaic(at), told = expect(p).rejects.toThrow('The aerial photo could not be loaded.')
    await vi.advanceTimersByTimeAsync(200)
    await told
    answer = () => 'ok'
    const again = loadMosaic(at)
    await vi.advanceTimersByTimeAsync(200)
    expect((await again).missing).toBe(0)
  })

  it('keeps only the last two photos', async () => {
    const [a, b, c] = [place(), place(), place()], first = loadMosaic(a), second = loadMosaic(b)
    void loadMosaic(c)
    await vi.advanceTimersByTimeAsync(200)
    expect(loadMosaic(b)).toBe(second)
    expect(loadMosaic(a)).not.toBe(first)
    await vi.advanceTimersByTimeAsync(200)
  })
})

/** 100 m square photo at 0.25 m/px: pale lawn, dark 16 x 12 m roofs, a grey street, green crowns. Optionally the right half is missing. */
const HOUSES = [[-30, 25], [-10, 25], [30, 25], [-30, -25], [-10, -25], [30, -25]], CROWNS = [[-40, 40], [38, 40]]
function photo(half = false) {
  const W = 400, data = new Uint8ClampedArray(W * W * 4)
  for (let py = 0; py < W; py++) for (let px = 0; px < W; px++) {
    const x = px / 4 - 50, y = 50 - py / 4
    const c = HOUSES.some(([a, b]) => Math.abs(x - a) <= 8 && Math.abs(y - b) <= 6) ? [90, 70, 70]
      : Math.abs(y - 1) <= 5 ? [120, 120, 124]
        : CROWNS.some(([a, b]) => Math.hypot(x - a, y - b) < 4) ? ((px >> 1) + (py >> 1)) % 2 ? [40, 80, 30] : [20, 45, 15] : [190, 200, 170]
    data.set([...c, 255], (py * W + px) * 4)
  }
  return unpackMosaic({ tl: { x: -50, y: 50 }, br: { x: 50, y: -50 }, gaps: half ? [{ x0: 200, y0: 0, x1: 400, y1: 400 }] : [], img: { data, width: W, height: W } as unknown as ImageData })
}
const buildings = (dx = 1.2): Building[] => HOUSES.map(([a, b], i) => ({
  id: i + 1, source: 'osm', polygon: [[-8, -6], [8, -6], [8, 6], [-8, 6]].map(([x, y]) => ({ x: a + x + dx, y: b + y })),
}) as unknown as Building)
const roads = (): Road[] => [{ id: 1, widthM: 10, points: [{ x: -26, y: 0 }, { x: 26, y: 0 }] }, { id: 2, widthM: 10, points: [{ x: 5, y: 0 }, { x: 45, y: 0 }] }]
const onPage = (m: ReturnType<typeof photo>, b: Building[], r: Road[]) => { const g = refineSteps(m, b, [], r); let s = g.next(); while (!s.done) s = g.next(); return s.value }

describe('photo fitting', () => {
  it('gives the same result through the worker as on the page', () => {
    const b1 = buildings(), r1 = roads(), b2 = buildings(), r2 = roads()
    const stats = onPage(photo(), b1, r1)
    const a = structuredClone(runRefineJob(photo(), structuredClone(refineJob(b2, [], r2))))
    applyRefine(a, b2, [], r2)
    expect(stats.moved).toBeGreaterThan(0)
    expect(a.stats).toEqual(stats); expect(b2).toEqual(b1); expect(r2).toEqual(r1)
    expect(runRefineJob(photo(), structuredClone(refineJob(b2, [], r2))).stats.houses).toBe(0) // once only
  })

  it('leaves what is under a missing tile as published, and fits it when the photo is whole', () => {
    const b = buildings(), r = roads(), before = structuredClone(b)
    applyRefine(runRefineJob(photo(true), structuredClone(refineJob(b, [], r))), b, [], r)
    expect(b[0].polygon).not.toEqual(before[0].polygon)
    expect(b[2]).toEqual(before[2])
    expect(r[1].points[0].y).toBe(0)
    onPage(photo(), b, r)
    expect(b[2].polygon).not.toEqual(before[2].polygon)
    expect(b[2].roof).toBeDefined()
    expect(r[1].points[0].y).toBeCloseTo(1, 0)
  })

  it('finds no tree and no roof colour where the photo is missing', () => {
    const whole = findTrees(photo(), {}), part = findTrees(photo(true), {})
    expect(whole.map(t => Math.sign(t.x)).sort()).toEqual([-1, 1])
    expect(part).toHaveLength(1)
    expect(part[0].x).toBeLessThan(0)
    const [left, , right] = buildings(0)
    expect(sampleRoofRgb(photo(true), left.polygon)).toEqual([90, 70, 70])
    expect(sampleRoofRgb(photo(true), right.polygon)).toBeNull()
    expect(touchesGap(photo(true), left.polygon)).toBe(false)
  })
})
