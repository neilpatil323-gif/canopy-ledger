import { useEffect, useMemo, useRef, useState } from 'react'
import { SIZES, SPECIES, type TreeSize } from '../data/species'
import type { Assumptions } from '../lib/assumptions'
import { buildFinance } from '../lib/finance'
import { ft, num, usd } from '../lib/format'
import { distToLine, type XY } from '../lib/geo'
import { ageAt, treeDims } from '../lib/growth'
import { plantingPrice } from '../lib/pricing'
import { lifespanFor, simulate, type Property } from '../lib/simulate'

type Column = [label: string, isNumber?: boolean]

/** Runs one tree of each species, each at its own best allowed spot on this lot (the same search as "Plant at the best shade spot"). */
export default function SpeciesCompare({ property, a, size, spotFor }: { property: Property; a: Assumptions; size: TreeSize; spotFor: (speciesId: string) => XY | null }) {
  const all = useMemo(() => SPECIES.map(sp => {
    const spot = spotFor(sp.id), d = treeDims(sp, ageAt(a.analysisYears, lifespanFor(sp, a)), a.growthMultiplier, size) // a replaced tree starts small again
    const price = plantingPrice(sp, size, a).total
    if (!spot) return { sp, d, price, f: null, lastKWh: 0, ftOff: 0 }
    const f = buildFinance(simulate(property, [{ id: 'cmp', speciesId: sp.id, x: spot.x, y: spot.y, size }], a), a)
    const last = f.rows[f.rows.length - 1]
    return { sp, f, d, price, lastKWh: last.coolingKWh - last.heatingKWh, ftOff: ft(distToLine(spot, property.building, true)) }
  }), [property, a, size, spotFor])
  const fits = all.filter(r => r.f), nets = fits.map(r => r.f!.npv).sort((x, y) => y - x)
  // a badge only when the winner is clearly ahead: these figures are not precise enough to split near-ties
  const clear = nets.length > 1 && nets[0] - nets[1] > 0.12 * Math.abs(nets[1])
  const best = clear ? nets[0] : NaN
  // the hint shows whenever columns are cut off, whatever the screen or text size
  const box = useRef<HTMLDivElement>(null)
  const [cut, setCut] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setCut(el.scrollWidth > el.clientWidth + 1))
    ro.observe(el); ro.observe(el.firstElementChild!)
    return () => ro.disconnect()
  }, [])
  const columns: Column[] = [['Species'], [`Net over ${a.analysisYears} yr`, true], ['To plant', true], [`Energy saved in year ${a.analysisYears}`, true], [`Size in year ${a.analysisYears}`], ['Leaves'], ['Water'], ['CO₂ total', true]]
  return (
    <div className="space-y-3">
      <h2 className="font-display text-lg font-semibold text-stone-900">Compare species</h2>
      <p className="max-w-[75ch] text-sm text-stone-600">One {SIZES[size].label.toLowerCase()} ({SIZES[size].pot}) tree of each kind, planted at <b>its own best spot on this lot</b> and followed for {a.analysisYears} years with your current assumptions. “Net” is bill savings minus all costs, in today’s dollars.
        {!clear && nets.length > 1 && <> The results are only {usd(nets[0] - nets[nets.length - 1])} apart from best to worst, so choose by size, water use and leaves rather than by this figure.</>}</p>
      {cut && <p className="text-xs font-medium text-stone-600">Scroll the table sideways to see every column, up to CO₂. →</p>}
      <div ref={box} tabIndex={cut ? 0 : undefined} role="region" aria-label="Species table" className="overflow-x-auto rounded-2xl border border-stone-200/80 bg-white shadow-card">
        <table className="w-full min-w-[600px] text-sm [--text-xs:0.75rem]">
          <thead className="bg-stone-50 text-left align-bottom text-xs text-stone-600">
            <tr>{columns.map(([h, isNumber]) => <th key={h} scope="col" className={`px-2 py-2 font-medium first:pl-3 last:pr-3 ${isNumber ? 'text-right' : ''}`}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {all.map(({ sp, f, d, price, lastKWh, ftOff }) => (
              <tr key={sp.id} className="border-t border-stone-100 align-top">
                <td className="py-2 pl-3 pr-2">
                  <div className="font-medium text-stone-900">{sp.name}{f && f.npv === best && <span className="mt-0.5 block w-fit whitespace-nowrap rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-semibold text-emerald-800">{best >= 0 ? 'Best result' : 'Closest to break-even'}</span>}</div>
                  <div className="text-xs italic text-stone-600">{sp.latin}{!sp.native && <span className="not-italic"> · not native</span>}</div>
                  {f && <div className="text-xs text-stone-600">{ftOff} ft from the wall</div>}
                  {sp.caution && <div className="mt-0.5 w-fit rounded bg-amber-50 px-1.5 py-0.5 text-xs font-semibold text-amber-800">{sp.caution}</div>}
                </td>
                {f ? <td className={`whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums ${f.npv >= 0 ? 'text-emerald-800' : 'text-red-700'}`}>{usd(f.npv)}</td> : <td className="px-2 py-2 text-right text-xs font-medium text-amber-800">No good spot on this lot</td>}
                <td className="px-2 py-2 text-right tabular-nums">{usd(price)}</td>
                <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{f ? `${num(lastKWh)} kWh` : '–'}</td>
                <td className="px-2 py-2 tabular-nums text-stone-700"><span className="whitespace-nowrap">{ft(d.heightM)} ft tall,</span> <span className="whitespace-nowrap">{ft(d.canopyM)} ft wide</span></td>
                <td className="px-2 py-2 text-stone-700">{sp.leaf === 'evergreen' ? 'Green all year' : 'Bare in winter'}</td>
                <td className="px-2 py-2 capitalize text-stone-700">{sp.water}</td>
                <td className="whitespace-nowrap py-2 pl-2 pr-3 text-right tabular-nums">{f ? `${num(f.totalCO2Kg / 1000, 1)} t` : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {SPECIES.map(sp => (
          <div key={sp.id} className="rounded-2xl border border-stone-200/80 bg-white shadow-card p-3 text-xs text-stone-600">
            <div className="text-sm font-medium text-stone-900">{sp.name}</div>
            <p className="mt-1 max-w-[75ch]">{sp.notes}</p>
            <p className="mt-1 max-w-[75ch]">Growth: {sp.growthLabel}. Typical lifespan used: {sp.lifespanYears} yr.</p>
            {sp.verified.length > 0 && <p className="mt-1.5 w-fit max-w-[75ch] rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-800">Based on a source: {sp.verified.join(', ')}</p>}
            <p className="mt-1.5 w-fit max-w-[75ch] rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800">{sp.verified.length ? 'All other figures for this tree are our planning assumptions' : 'Size, growth and cost figures are our planning assumptions, not yet checked against a source'}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
