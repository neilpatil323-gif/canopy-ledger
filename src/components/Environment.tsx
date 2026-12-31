import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { FinanceSummary } from '../lib/finance'
import { niceTicks, num, usd, wholeYear } from '../lib/format'
import type { YearResult } from '../lib/simulate'
import { axisProps, bigFigure, GRID, tipBox, yAxisProps } from './chartStyle'
import ChartTip from './ChartTip'

const C3 = '#00b894'

type Point = { year: number; co2: number; storm: number }

function MiniChart({ data, dataKey, name, unit, color }: { data: Point[]; dataKey: 'co2' | 'storm'; name: string; unit: string; color: string }) {
  const ticks = niceTicks(data.map(d => d[dataKey]), 4)
  return (
    <ResponsiveContainer width="100%" height={160}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap={2}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="year" {...axisProps} />
        <YAxis {...yAxisProps} ticks={ticks} domain={[ticks[0], ticks[ticks.length - 1]]} tickFormatter={v => num(v)} />
        <Tooltip content={<ChartTip show={v => `${num(v)} ${unit}`} />} wrapperStyle={tipBox} position={{ y: 0 }} isAnimationActive={false} cursor={{ fill: '#f3f3f3' }} />
        <Bar dataKey={dataKey} name={name} fill={color} radius={[4, 4, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  )
}

export default function Environment({ years, f, carbonPrice, year }: { years: YearResult[]; f: FinanceSummary; carbonPrice: number; year: number }) {
  const data = years.slice(1).map(y => ({ year: y.year, co2: Math.round(y.co2Kg), storm: Math.round(y.stormwaterGal) }))
  const y = years[wholeYear(year, years.length - 1)]
  return (
    <div className="rounded-2xl border border-stone-200/80 bg-white shadow-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-stone-800">Environmental benefits <span className="font-normal text-stone-600">· good for the community, not counted in your dollars above</span></h3>
        <span className="text-sm text-stone-600 lg:text-xs">Year {y.year}: {num(y.canopyAreaM2 * 10.764)} ft² canopy</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div><div className={`${bigFigure} text-stone-900`}>{num(f.totalCO2Kg / 1000, 1)} t</div><div className="text-sm text-stone-600 lg:text-xs">CO₂ absorbed (gross), whole period</div></div>
        <div><div className={`${bigFigure} text-stone-900`}>{num(f.totalStormwaterGal)} gal</div><div className="text-sm text-stone-600 lg:text-xs">Rainfall caught by leaves, whole period</div></div>
      </div>
      {carbonPrice > 0 && <div className="mt-2 max-w-[75ch] text-sm text-stone-600 lg:text-xs">At ${carbonPrice}/t CO₂ that carbon is worth {usd(f.carbonSocietalValue)} to society. This is not cash to you.</div>}
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <figure className="min-w-0"><figcaption className="mb-1 text-sm text-stone-600 lg:text-xs">CO₂ absorbed per year (kg)</figcaption><MiniChart data={data} dataKey="co2" name="CO₂ absorbed" unit="kg" color={C3} /></figure>
        <figure className="min-w-0"><figcaption className="mb-1 text-sm text-stone-600 lg:text-xs">Rainfall caught by leaves per year (gal)</figcaption><MiniChart data={data} dataKey="storm" name="Rain caught" unit="gal" color="#257de0" /></figure>
      </div>
      <p className="mt-2 max-w-[75ch] text-sm leading-snug text-stone-600 lg:text-xs">Planning estimates scaled from canopy area. The coefficients are assumptions and are listed under Sources & method. A street-level i-Tree assessment will be more accurate.</p>
    </div>
  )
}
