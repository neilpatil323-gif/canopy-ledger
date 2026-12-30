import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { FinanceSummary } from '../lib/finance'
import { num, usd } from '../lib/format'

// Validated default categorical slots (dataviz reference palette, light surface).
const C1 = '#257de0'
const C2 = '#d9541e'
const INK2 = '#666666'
const GRID = '#ececec'

type BE = { electricityPrice: number | null; maintenancePerTreeYear: number | null }

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'pos' | 'neg' }) {
  return (
    <div className="rounded-2xl border border-stone-200/80 bg-white shadow-card px-4 py-3">
      <div className="text-xs font-medium uppercase tracking-wide text-stone-500">{label}</div>
      <div className={`mt-1 font-display text-2xl font-semibold tabular-nums tracking-tight sm:text-[28px] ${tone === 'neg' ? 'text-red-700' : tone === 'pos' ? 'text-emerald-800' : 'text-stone-900'}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-stone-500">{sub}</div>}
    </div>
  )
}

const axisProps = { tick: { fill: INK2, fontSize: 11 }, tickLine: false, axisLine: { stroke: GRID }, minTickGap: 14 }

/** Round axis steps (1, 2, 2.5 or 5 × 10ⁿ) that always include zero. */
function niceTicks(values: number[], target = 5): number[] {
  const lo = Math.min(0, ...values), hi = Math.max(0, ...values), raw = (hi - lo) / target || 1, p = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= raw)!
  const out: number[] = []
  for (let v = Math.floor(lo / step) * step; v < hi + step - 1e-9; v += step) out.push(Math.round(v * 100) / 100)
  return out
}

export default function Dashboard({ f, be, year, treeCount, discountRate, price }: { f: FinanceSummary; be: BE; year: number; treeCount: number; discountRate: number; price: number }) {
  const [showTable, setShowTable] = useState(false)
  const horizon = f.rows.length - 1
  if (!treeCount) {
    return (
      <div className="rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center">
        <div className="text-sm font-medium text-stone-800">No trees placed yet</div>
        <p className="mt-1 text-sm text-stone-500">Pick a species on the left, then click on the map to plant it, or press “Plant at the best shade spot”. Results update instantly.</p>
      </div>
    )
  }
  const bars = f.rows.slice(1).map(r => ({
    year: r.year,
    Benefits: Math.round(r.coolingSavings),
    Costs: Math.round(r.maintenance + r.replacement + r.heatingPenalty),
  }))
  const cum = f.rows.map(r => ({ year: r.year, Cumulative: Math.round(r.cumulative) }))
  const yr = f.rows[Math.min(year, horizon)]
  const cumTicks = niceTicks(cum.map(c => c.Cumulative)), barTicks = niceTicks(bars.flatMap(b => [b.Benefits, b.Costs]))
  const positive = f.npv >= 0
  // money in and out over the whole period, in the plain terms a bill-payer uses (undiscounted)
  const saved = f.rows.reduce((s, r) => s + r.coolingSavings + r.heatingPenalty, 0)
  const spent = -f.rows.reduce((s, r) => s + r.investment + r.maintenance + r.replacement, 0)
  const sum = (k: 'investment' | 'maintenance' | 'replacement') => -f.rows.reduce((s, r) => s + r[k], 0)
  const costParts = `${usd(sum('investment'))} planting + ${usd(sum('maintenance'))} upkeep${sum('replacement') > 0 ? ` + ${usd(sum('replacement'))} replacing trees` : ''}`
  const worse = Math.round(saved) < 0 // winter shade costs more than summer shade saves
  const times = be.electricityPrice !== null && price > 0 ? be.electricityPrice / price : null
  const paysBack = f.paybackYear !== null
  const headline = positive ? `Pays for itself${paysBack ? ` by year ${Math.ceil(f.paybackYear!)}` : ''}`
    : paysBack ? `Savings cover the cost by year ${Math.ceil(f.paybackYear!)}, but slowly`
      : `Bill savings alone don’t cover the cost in ${horizon} years`

  return (
    <div className="space-y-4">
      <div className={`flex items-start gap-3 rounded-xl border px-4 py-2 ${positive ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
        <span aria-hidden className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ${positive ? 'bg-emerald-700' : 'bg-amber-700'}`}>{positive ? '✓' : '!'}</span>
        <div>
          <div className={`text-sm font-semibold ${positive ? 'text-emerald-900' : 'text-amber-900'}`}>{headline}</div>
          <div className="mt-0.5 text-xs text-stone-700">
            Over {horizon} years you would spend about <b>{usd(spent)}</b> and {worse ? <>your energy bills would go <b>up</b> by about <b>{usd(-saved)}</b>, because the trees shade the house more in winter than on summer afternoons.</> : <>save about <b>{usd(saved)}</b> on energy bills.</>}
            {!positive && paysBack && <> Counting that money later is worth less than money now ({(discountRate * 100).toFixed(1)}% a year), it still falls short.</>}
            {' '}Comfort, property value and environmental benefits are not counted.
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={`${worse ? 'Added to' : 'Saved on'} bills · ${horizon} yr`} value={usd(Math.abs(saved))} tone={worse ? 'neg' : undefined} sub={worse ? 'extra winter heating, minus less cooling' : 'less cooling, minus extra winter heating'} />
        <Kpi label={`Total cost · ${horizon} yr`} value={usd(spent)} sub={costParts} />
        <Kpi label="Payback" value={paysBack ? `Year ${f.paybackYear!.toFixed(1)}` : `Not in ${horizon} yr`} sub="when savings overtake all costs so far" tone={paysBack ? undefined : 'neg'} />
        <Kpi label="Net in today’s dollars" value={usd(f.npv)} tone={positive ? 'pos' : 'neg'} sub={`savings minus costs; later money counts ${(discountRate * 100).toFixed(1)}% less a year`} />
      </div>

      <div className="rounded-2xl border border-stone-200/80 bg-white shadow-card p-4 text-sm leading-relaxed text-stone-700">
        Shade {f.totalKWhSaved < 0 ? 'adds' : 'saves'} <b>{num(Math.abs(f.totalKWhSaved))} kWh</b> over {horizon} years, counting extra winter heating. Mature trees save the most energy, so most of the benefit arrives late.{' '}
        {times !== null && (times > 20 || worse)
          ? <>No realistic electricity price would make {treeCount > 1 ? 'these trees' : 'this tree'} pay for {treeCount > 1 ? 'themselves' : 'itself'} on energy alone</>
          : be.electricityPrice !== null && <>To break even on energy alone, electricity would have to cost <b>${be.electricityPrice.toFixed(2)}/kWh</b>{times !== null && times > 1.2 && <>, about {times < 3 ? times.toFixed(1) : Math.round(times)} times the ${price.toFixed(2)} assumed here</>}</>}
        {be.electricityPrice !== null && be.maintenancePerTreeYear !== null && <>, or with upkeep of <b>{usd(be.maintenancePerTreeYear)} per tree a year</b> (doing your own watering and light pruning)</>}
        {be.electricityPrice !== null && '.'}
        <div className="mt-2 text-xs text-stone-600">Year {yr.year}: {num(yr.coolingKWh)} kWh of cooling saved, {num(yr.heatingKWh)} kWh of extra winter heating. Modeled estimates, not measured results.</div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <figure className="rounded-2xl border border-stone-200/80 bg-white shadow-card p-4">
          <figcaption className="mb-2 text-sm font-medium text-stone-800">Running total <span className="font-normal text-stone-500">· savings minus costs so far, in dollars</span></figcaption>
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={cum} margin={{ top: 18, right: 12, left: 4, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="year" {...axisProps} />
              <YAxis {...axisProps} minTickGap={0} width={56} ticks={cumTicks} domain={[cumTicks[0], cumTicks[cumTicks.length - 1]]} tickFormatter={v => usd(v)} />
              <ReferenceLine y={0} stroke="#57534e" label={{ value: 'break-even', position: 'insideBottomRight', fontSize: 11, fill: '#57534e' }} />
              <ReferenceLine x={year} stroke={INK2} strokeDasharray="3 3" />
              <Tooltip formatter={v => usd(Number(v))} labelFormatter={l => `Year ${l}`} />
              <Line type="monotone" dataKey="Cumulative" stroke={C1} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </figure>
        <figure className="rounded-2xl border border-stone-200/80 bg-white shadow-card p-4">
          <figcaption className="mb-2 text-sm font-medium text-stone-800">Each year <span className="font-normal text-stone-500">· what you save and what you spend, in dollars</span></figcaption>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={bars} stackOffset="sign" margin={{ top: 8, right: 12, left: 4, bottom: 0 }} barCategoryGap={2}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="year" {...axisProps} />
              <YAxis {...axisProps} minTickGap={0} ticks={barTicks} domain={[barTicks[0], barTicks[barTicks.length - 1]]} width={48} tickFormatter={v => usd(v)} />
              <ReferenceLine y={0} stroke="#999" />
              <Tooltip formatter={v => usd(Number(v))} labelFormatter={l => `Year ${l}`} cursor={{ fill: '#f3f3f3' }} />
              <Legend iconType="square" wrapperStyle={{ fontSize: 12, color: INK2 }} />
              <Bar dataKey="Benefits" name="Cooling savings" stackId="s" fill={C1} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              <Bar dataKey="Costs" name="Upkeep, replacing trees & winter heating" stackId="s" fill={C2} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </figure>
      </div>

      <button onClick={() => setShowTable(s => !s)} className="text-sm font-medium text-emerald-800 hover:underline">
        {showTable ? 'Hide' : 'Show'} year-by-year table
      </button>
      {showTable && (
        <div className="max-h-80 overflow-auto rounded-2xl border border-stone-200/80 bg-white shadow-card">
          <table className="w-full text-right text-xs tabular-nums">
            <thead className="sticky top-0 bg-stone-50 text-stone-500">
              <tr>{['Year', 'Planting', 'Upkeep', 'Replacing', 'Cooling saved', 'Extra heating', 'Net', 'Total so far', 'Net, today’s $'].map(h => <th key={h} className="px-2 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {f.rows.map(r => (
                <tr key={r.year} className={`border-t border-stone-100 ${r.year === year ? 'bg-emerald-50' : ''}`}>
                  <td className="px-2 py-1">{r.year}</td>
                  {[r.investment, r.maintenance, r.replacement, r.coolingSavings, r.heatingPenalty, r.net, r.cumulative, r.discountedNet].map((v, i) => <td key={i} className="px-2 py-1">{usd(v)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
