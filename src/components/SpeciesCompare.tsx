import { useMemo } from 'react'
import { SIZES, SPECIES, type TreeSize } from '../data/species'
import type { Assumptions } from '../lib/assumptions'
import { buildFinance } from '../lib/finance'
import { ft, num, usd } from '../lib/format'
import { distToLine, type XY } from '../lib/geo'
import { treeDims } from '../lib/growth'
import { simulate, type Property } from '../lib/simulate'

/** Runs one tree of each species, each at its own best allowed spot on this lot (the same search as "Plant at the best shade spot"). */
export default function SpeciesCompare({ property, a, size, spotFor }: { property: Property; a: Assumptions; size: TreeSize; spotFor: (speciesId: string) => XY | null }) {
  const all = useMemo(() => SPECIES.map(sp => {
    const spot = spotFor(sp.id), d = treeDims(sp, a.analysisYears, a.growthMultiplier, size)
    if (!spot) return { sp, d, f: null, lastKWh: 0, ftOff: 0 }
    const f = buildFinance(simulate(property, [{ id: 'cmp', speciesId: sp.id, x: spot.x, y: spot.y, size }], a), a)
    const last = f.rows[f.rows.length - 1]
    return { sp, f, d, lastKWh: last.coolingKWh - last.heatingKWh, ftOff: ft(distToLine(spot, property.building, true)) }
  }), [property, a, size, spotFor])
  const fits = all.filter(r => r.f), nets = fits.map(r => r.f!.npv).sort((x, y) => y - x)
  // a badge only when the winner is clearly ahead: these figures are not precise enough to split near-ties
  const clear = nets.length > 1 && nets[0] - nets[1] > 0.12 * Math.abs(nets[1])
  const best = clear ? nets[0] : NaN
  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">One {SIZES[size].label.toLowerCase()} ({SIZES[size].pot}) tree of each kind, planted at <b>its own best spot on this lot</b> and followed for {a.analysisYears} years with your current assumptions. “Net” is bill savings minus all costs, in today’s dollars.
        {!clear && nets.length > 1 && <> The results are only {usd(nets[0] - nets[nets.length - 1])} apart from best to worst, so choose by size, water use and leaves rather than by this figure.</>}</p>
      <p className="text-xs text-stone-500 sm:hidden">Swipe the table sideways to see size, leaves, water and CO₂.</p>
      <div className="overflow-x-auto rounded-2xl border border-stone-200/80 bg-white shadow-card">
        <table className="w-full min-w-[680px] text-sm">
          <thead className="bg-stone-50 text-left text-xs text-stone-500">
            <tr>{['Species', `Net over ${a.analysisYears} yr`, 'To plant', `Energy saved in year ${a.analysisYears}`, `Size in year ${a.analysisYears}`, 'Leaf', 'Water', 'CO₂ total'].map(h => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {all.map(({ sp, f, d, lastKWh, ftOff }) => (
              <tr key={sp.id} className="border-t border-stone-100 align-top">
                <td className="px-3 py-2">
                  <div className="font-medium text-stone-900">{sp.name}{f && f.npv === best && <span className="mt-0.5 block w-fit whitespace-nowrap rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800">{best >= 0 ? 'Best result' : 'Closest to break-even'}</span>}</div>
                  <div className="text-xs italic text-stone-500">{sp.latin}{!sp.native && <span className="not-italic"> · not native</span>}</div>
                  {f && <div className="text-xs text-stone-500">{ftOff} ft from the wall</div>}
                  {sp.caution && <div className="mt-0.5 w-fit rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">{sp.caution}</div>}
                </td>
                {f ? <td className={`whitespace-nowrap px-3 py-2 font-semibold tabular-nums ${f.npv >= 0 ? 'text-emerald-800' : 'text-red-700'}`}>{usd(f.npv)}</td> : <td className="px-3 py-2 text-xs font-medium text-amber-800">No good spot on this lot</td>}
                <td className="px-3 py-2 tabular-nums">{f ? usd(f.initialInvestment) : '–'}</td>
                <td className="px-3 py-2 tabular-nums">{f ? `${num(lastKWh)} kWh` : '–'}</td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums text-stone-700">{ft(d.heightM)} ft tall, {ft(d.canopyM)} ft wide</td>
                <td className="px-3 py-2 capitalize text-stone-700">{sp.leaf}</td>
                <td className="px-3 py-2 capitalize text-stone-700">{sp.water}</td>
                <td className="px-3 py-2 tabular-nums">{f ? `${num(f.totalCO2Kg / 1000, 1)} t` : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {SPECIES.map(sp => (
          <div key={sp.id} className="rounded-2xl border border-stone-200/80 bg-white shadow-card p-3 text-xs text-stone-600">
            <div className="text-sm font-medium text-stone-900">{sp.name}</div>
            <p className="mt-1">{sp.notes}</p>
            <p className="mt-1 text-stone-500">Growth: {sp.growthLabel}. Typical lifespan used: {sp.lifespanYears} yr.</p>
            <p className={`mt-1.5 inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${sp.verified.length ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
              {sp.verified.length ? `Source-checked: ${sp.verified.join(', ')}` : 'Size, growth and cost figures are planning assumptions, not yet source-checked'}
            </p>
          </div>
        ))}
      </div>
    </div>
  )
}
