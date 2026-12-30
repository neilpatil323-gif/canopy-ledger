// Live network smoke test (skipped unless LIVE=1). Uses a public landmark, never a private home.
import { describe, expect, it } from 'vitest'
import { fetchFootprint, fetchSurroundings, geocode, suggestAddresses } from './api'
import { polygonArea } from './geo'

describe.skipIf(!process.env.LIVE)('live services', () => {
  it('geocodes a public address and finds a footprint', async () => {
    const g = await geocode('1100 Congress Ave, Austin, TX 78701')
    expect(g.point.lat).toBeCloseTo(30.27, 1)
    const fp = await fetchFootprint(g.point)
    console.log('label:', g.label, '| footprint:', fp ? `${fp.polygon.length} pts, ${polygonArea(fp.polygon).toFixed(0)} m²` : 'none (expected: capitol is > 2000 m², filtered)')
  }, 40000)
  it('suggests addresses as you type and loads surroundings', async () => {
    const s = await suggestAddresses('700 Congress Ave Austin')
    console.log('suggestions:', s.map(x => x.label))
    expect(s.length).toBeGreaterThan(0)
    expect(s[0].point.lat).toBeCloseTo(30.27, 1)
    expect(await suggestAddresses('ab')).toEqual([])
    const sur = await fetchSurroundings(s[0].point)
    console.log('buildings:', sur.buildings.length, 'roads:', sur.roads.length, 'with levels:', sur.buildings.filter(b => b.levels).length, 'with height:', sur.buildings.filter(b => b.heightM).length)
    expect(sur.buildings.length + sur.roads.length).toBeGreaterThan(0)
  }, 60000)
  it('rejects nonsense addresses with a readable error', async () => {
    await expect(geocode('zzqx nowhere 99999 qqq')).rejects.toThrow(/not found|busy|reach|timed/i)
    await expect(geocode('ab')).rejects.toThrow(/full street address/)
  }, 40000)
})
