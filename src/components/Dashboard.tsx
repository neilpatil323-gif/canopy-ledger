import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { FinanceSummary } from '../lib/finance'
import { niceTicks, num, usd, wholeYear } from '../lib/format'
import { axisProps, axisText, bigFigure, GRID, INK2, tipBox, yAxisProps } from './chartStyle'
import ChartTip from './ChartTip'

// Validated default categorical slots (dataviz reference palette, light surface).
const C1 = '#257de0'
const C2 = '#d9541e'

type BE = { electricityPrice: number | null; maintenancePerTreeYear: number | null }

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'pos' | 'neg' }) {
  return (
    <div className="rounded-2xl border border-stone-200/80 bg-white shadow-card px-4 py-3">
      <div className="text-xs font-medium uppercase tracking-wide text-stone-600">{label}</div>
      <div className={`mt-1 ${bigFigure} ${tone === 'neg' ? 'text-red-700' : tone === 'pos' ? 'text-emerald-800' : 'text-stone-900'}`}>{value}</div>
      {sub && <div className="mt-0.5 text-sm leading-snug text-stone-600 lg:text-xs">{sub}</div>}
    </div>
  )
}

const Key = ({ color, children }: { color: string; children: React.ReactNode }) => <span className="flex items-baseline gap-1.5"><span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-xs" style={{ background: color }} /><span>{children}</span></span>
/** Sits on the card's top edge beside the heading, so it can come and go without moving anything. */
const Updating = () => <span className="absolute -top-2.5 right-3 rounded-full border border-stone-300 bg-white px-2 py-px text-xs font-medium text-stone-700">Updating…</span>

/** `pending`: newer figures are being worked out; the ones shown are the last finished ones. */
export default function Dashboard({ f, be, year, treeCount, discountRate, price, pending = false }: { f: FinanceSummary; be: BE; year: number; treeCount: number; discountRate: number; price: number; pending?: boolean }) {
  const [showTable, setShowTable] = useState(false)
  const horizon = f.rows.length - 1
  if (!treeCount) {
    return (
      <div aria-busy={pending} className="relative rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center">
        {pending && <Updating />}
        <div className="text-sm font-medium text-stone-800">No trees placed yet</div>
        <p className="mt-1 text-sm text-stone-600">Choose a tree, then click or tap the map, or press “Plant at the best shade spot”.</p>
      </div>
    )
  }
  const bars = f.rows.slice(1).map(r => ({
    year: r.year,
    Benefits: Math.round(r.coolingSavings),
    Costs: Math.round(r.maintenance + r.replacement + r.heatingPenalty),
  }))
  const cum = f.rows.map(r => ({ year: r.year, Cumulative: Math.round(r.cumulative) }))
  const yr = f.rows[wholeYear(year, horizon)]
  const cumTicks = niceTicks(cum.map(c => c.Cumulative)), barTicks = niceTicks(bars.flatMap(b => [b.Benefits, b.Costs]))
  // money in and out over the whole period, in the plain terms a bill-payer uses (undiscounted)
  const saved = f.rows.reduce((s, r) => s + r.coolingSavings + r.heatingPenalty, 0)
  const spent = -f.rows.reduce((s, r) => s + r.investment + r.maintenance + r.replacement, 0)
  const sum = (k: 'investment' | 'replacement') => Math.round(-f.rows.reduce((s, r) => s + r[k], 0))
  // upkeep takes the rounding difference, so the parts add up to the total on the card
  const planting = sum('investment'), replacing = sum('replacement'), upkeep = Math.max(0, Math.round(spent) - planting - replacing)
  const costParts = `${usd(planting)} planting + ${usd(upkeep)} upkeep${replacing > 0 ? ` + ${usd(replacing)} replacing trees` : ''}`
  const worse = Math.round(saved) < 0 // winter shade costs more than summer shade saves
  const times = be.electricityPrice !== null && price > 0 ? be.electricityPrice / price : null
  const paysBack = f.paybackYear !== null, paidIn = Math.ceil(f.paybackYear ?? 0)
  const total = f.rows[horizon].cumulative
  // savings caught up once, but later costs push the running total below zero again
  const undone = paysBack && Math.round(total) < 0
  const undoneBy = f.rows.some(r => r.year >= paidIn && r.replacement < 0) ? 'replacing trees later undoes it' : 'later costs undo it'
  const positive = f.npv >= 0 && !undone
  const headline = undone ? `Savings catch up with the cost in year ${paidIn}, but ${undoneBy}`
    : positive ? `Pays for itself${paysBack ? ` by year ${paidIn}` : ''}`
      : paysBack ? `Savings cover the cost by year ${paidIn}, but slowly`
        : `Bill savings alone don’t cover the cost in ${horizon} years`
  const these = treeCount > 1 ? 'these trees' : 'this tree', self = treeCount > 1 ? 'themselves' : 'itself'
  const upkeepLimit = be.maintenancePerTreeYear !== null && <b>{usd(be.maintenancePerTreeYear)} per tree a year</b>

  return (
    <div aria-busy={pending} className="space-y-4">
      <div className={`relative flex items-start gap-3 rounded-xl border px-4 py-3 ${positive ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
        {pending && <Updating />}
        <span aria-hidden className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ${positive ? 'bg-emerald-700' : 'bg-amber-700'}`}>{positive ? '✓' : '!'}</span>
        <div className="min-w-0">
          <h3 className={`font-display text-lg font-semibold leading-snug ${positive ? 'text-emerald-900' : 'text-amber-900'}`}>{headline}</h3>
          <div className="mt-0.5 max-w-[75ch] text-sm text-stone-700">
            Over {horizon} years you would spend about <b>{usd(spent)}</b> and {worse ? <>your energy bills would go <b>up</b> by about <b>{usd(-saved)}</b>, because the trees shade the house more in winter than on summer afternoons.</> : <>save about <b>{usd(saved)}</b> on energy bills.</>}
            {undone ? <> The running total ends at <b>{usd(total)}</b>.</>
              : !positive && paysBack && <> Counting that money later is worth less than money now ({(discountRate * 100).toFixed(1)}% a year), it still falls short.</>}
            {' '}Comfort, property value and environmental benefits are not counted.
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi label={`${worse ? 'Added to' : 'Saved on'} bills · ${horizon} yr`} value={usd(Math.abs(saved))} tone={worse ? 'neg' : undefined} sub={worse ? 'extra winter heating, minus less cooling' : 'less cooling, minus extra winter heating'} />
        <Kpi label={`Total cost · ${horizon} yr`} value={usd(spent)} sub={costParts} />
        <Kpi label="Payback" value={paysBack ? `Year ${f.paybackYear!.toFixed(1)}` : `Not in ${horizon} yr`} sub={undone ? `when savings first overtake costs, but ${undoneBy}` : 'when savings overtake all costs so far'} tone={paysBack && !undone ? undefined : 'neg'} />
        <Kpi label="Net in today’s dollars" value={usd(f.npv)} tone={f.npv >= 0 ? 'pos' : 'neg'} sub={`savings minus costs; later money counts ${(discountRate * 100).toFixed(1)}% less a year`} />
      </div>

      <div className="rounded-2xl border border-stone-200/80 bg-white shadow-card p-4 text-sm leading-relaxed text-stone-700">
        <p className="max-w-[75ch]">
          Shade {f.totalKWhSaved < 0 ? 'adds' : 'saves'} <b>{num(Math.abs(f.totalKWhSaved))} kWh</b> over {horizon} years, counting extra winter heating.{f.totalKWhSaved >= 0 && ' Mature trees save the most energy, so most of the benefit arrives late.'}{' '}
          {be.electricityPrice !== null && (f.npv >= 0
            ? <>At the ${price.toFixed(2)}/kWh assumed here the savings more than cover the costs in today’s dollars. {treeCount > 1 ? 'These trees' : 'This tree'} would still break even with electricity down to <b>${be.electricityPrice.toFixed(2)}/kWh</b>{upkeepLimit && <>, or with upkeep up to {upkeepLimit}</>}.</>
            : times !== null && (times > 20 || worse)
              ? <>No realistic electricity price would make {these} pay for {self} on energy alone{upkeepLimit && <>; upkeep would have to fall to {upkeepLimit} (doing your own watering and light pruning)</>}.</>
              : <>To break even on energy alone, electricity would have to cost <b>${be.electricityPrice.toFixed(2)}/kWh</b>{times !== null && times > 1.2 && <>, about {times < 3 ? times.toFixed(1) : Math.round(times)} times the ${price.toFixed(2)} assumed here</>}{upkeepLimit && <>, or upkeep would have to fall to {upkeepLimit} (doing your own watering and light pruning)</>}.</>)}
        </p>
        <p className="mt-2 max-w-[75ch] text-stone-600 lg:text-xs">Year {yr.year}: {num(yr.coolingKWh)} kWh of cooling saved, {num(yr.heatingKWh)} kWh of extra winter heating. Modeled estimates, not measured results.</p>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <figure className="min-w-0 rounded-2xl border border-stone-200/80 bg-white shadow-card p-4">
          <figcaption className="mb-2 text-sm font-medium text-stone-800">Running total <span className="font-normal text-stone-600">· savings minus costs so far, in dollars</span></figcaption>
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={cum} margin={{ top: 18, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="year" {...axisProps} />
              <YAxis {...yAxisProps} ticks={cumTicks} domain={[cumTicks[0], cumTicks[cumTicks.length - 1]]} tickFormatter={v => usd(v)} />
              <ReferenceLine y={0} stroke={INK2} label={{ value: 'break-even', position: 'insideBottomRight', ...axisText }} />
              <ReferenceLine x={yr.year} stroke={INK2} strokeDasharray="3 3" />
              <Tooltip content={<ChartTip show={usd} />} wrapperStyle={tipBox} position={{ y: 0 }} isAnimationActive={false} />
              <Line type="monotone" dataKey="Cumulative" name="Total so far" stroke={C1} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </figure>
        <figure className="min-w-0 rounded-2xl border border-stone-200/80 bg-white shadow-card p-4">
          <figcaption className="mb-2 text-sm font-medium text-stone-800">Each year <span className="font-normal text-stone-600">· what you save and what you spend, in dollars</span></figcaption>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={bars} stackOffset="sign" margin={{ top: 8, right: 12, left: 0, bottom: 0 }} barCategoryGap={2}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="year" {...axisProps} />
              <YAxis {...yAxisProps} ticks={barTicks} domain={[barTicks[0], barTicks[barTicks.length - 1]]} tickFormatter={v => usd(v)} />
              <ReferenceLine y={0} stroke="#999" />
              <Tooltip content={<ChartTip show={usd} />} wrapperStyle={tipBox} position={{ y: 0 }} isAnimationActive={false} cursor={{ fill: '#f3f3f3' }} />
              <Bar dataKey="Benefits" name="Cooling savings" stackId="s" fill={C1} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              <Bar dataKey="Costs" name="Costs" stackId="s" fill={C2} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
          <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[0.8125rem] leading-snug text-stone-800">
            <Key color={C1}>Cooling savings</Key><Key color={C2}>Costs: upkeep, replacing trees, winter heating</Key>
          </div>
        </figure>
      </div>

      <button onClick={() => setShowTable(s => !s)} aria-expanded={showTable} className="text-sm font-medium text-emerald-800 hover:underline">
        {showTable ? 'Hide' : 'Show'} year-by-year table
      </button>
      {showTable && (
        <div>
          <p className="mb-2 text-sm text-stone-600 md:hidden">Swipe the table sideways to see every column.</p>
          <div className="max-h-80 overflow-auto rounded-2xl border border-stone-200/80 bg-white shadow-card">
            <table className="w-full text-right text-xs tabular-nums">
              <thead className="sticky top-0 z-10 bg-stone-50 text-stone-600">
                <tr>{['Year', 'Total so far', 'Planting', 'Upkeep', 'Replacing', 'Cooling saved', 'Extra heating', 'Net', 'Net, today’s $'].map((h, i) => <th key={h} className={`px-2 py-2 font-medium ${i ? '' : 'sticky left-0 bg-stone-50'}`}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {f.rows.map(r => (
                  <tr key={r.year} className={`border-t border-stone-100 ${r.year === yr.year ? 'bg-emerald-50' : 'bg-white'}`}>
                    <td className="sticky left-0 bg-inherit px-2 py-1 font-medium">{r.year}</td>
                    {[r.cumulative, r.investment, r.maintenance, r.replacement, r.coolingSavings, r.heatingPenalty, r.net, r.discountedNet].map((v, i) => <td key={i} className="whitespace-nowrap px-2 py-1">{usd(v)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
