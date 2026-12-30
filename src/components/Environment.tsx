import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { FinanceSummary } from '../lib/finance'
import { num, usd } from '../lib/format'
import type { YearResult } from '../lib/simulate'

const C3 = '#00b894'
const INK2 = '#666666'
const GRID = '#ececec'
const axisProps = { tick: { fill: INK2, fontSize: 11 }, tickLine: false, axisLine: { stroke: GRID }, minTickGap: 14 }

function MiniChart({ data, dataKey, unit, color }: { data: object[]; dataKey: string; unit: string; color: string }) {
  return (
    <ResponsiveContainer width="100%" height={160}>
      <BarChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }} barCategoryGap={2}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="year" {...axisProps} />
        <YAxis {...axisProps} minTickGap={0} width={48} tickFormatter={v => num(v)} />
        <Tooltip formatter={v => `${num(Number(v))} ${unit}`} labelFormatter={l => `Year ${l}`} cursor={{ fill: '#f3f3f3' }} />
        <Bar dataKey={dataKey} fill={color} radius={[4, 4, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  )
}

export default function Environment({ years, f, carbonPrice, year }: { years: YearResult[]; f: FinanceSummary; carbonPrice: number; year: number }) {
  const data = years.slice(1).map(y => ({ year: y.year, co2: Math.round(y.co2Kg), storm: Math.round(y.stormwaterGal) }))
  const y = years[Math.min(year, years.length - 1)]
  return (
    <div className="rounded-2xl border border-stone-200/80 bg-white shadow-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-stone-800">Environmental benefits <span className="font-normal text-stone-500">· good for the community, not counted in your dollars above</span></h3>
        <span className="text-xs text-stone-500">Year {y.year}: {num(y.canopyAreaM2 * 10.764)} ft² canopy</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
        <div><div className="text-2xl font-semibold tabular-nums text-stone-900">{num(f.totalCO2Kg / 1000, 1)} t</div><div className="text-xs text-stone-500">CO₂ absorbed (gross), whole period</div></div>
        <div><div className="text-2xl font-semibold tabular-nums text-stone-900">{num(f.totalStormwaterGal)} gal</div><div className="text-xs text-stone-500">rainfall caught by leaves</div></div>
      </div>
      {carbonPrice > 0 && <div className="mt-2 text-xs text-stone-600">At ${carbonPrice}/t CO₂ that carbon is worth {usd(f.carbonSocietalValue)} to society. This is not cash to you.</div>}
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <figure><figcaption className="text-xs text-stone-500">CO₂ absorbed per year (kg)</figcaption><MiniChart data={data} dataKey="co2" unit="kg" color={C3} /></figure>
        <figure><figcaption className="text-xs text-stone-500">Rainfall caught by leaves per year (gal)</figcaption><MiniChart data={data} dataKey="storm" unit="gal" color="#257de0" /></figure>
      </div>
      <p className="mt-2 text-xs leading-snug text-stone-500">Planning estimates scaled from canopy area. The coefficients are assumptions and are listed under Sources & method. A street-level i-Tree assessment will be more accurate.</p>
    </div>
  )
}
