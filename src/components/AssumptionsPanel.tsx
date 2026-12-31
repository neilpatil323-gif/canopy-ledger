import { useState } from 'react'
import { SPECIES } from '../data/species'
import { ASSUMPTION_LIMITS, cleanAssumptions, type Assumptions, type Limit } from '../lib/assumptions'

type Row = { key: keyof Assumptions; label: string; unit: string; group: string; note?: string }
type Field = Row & Limit

const upkeep = SPECIES.map(s => s.maintenanceFactor)

const ROWS: Row[] = [
  { group: 'Energy', key: 'electricityPrice', label: 'Electricity price', unit: '$/kWh' },
  { group: 'Energy', key: 'electricityEscalation', label: 'Electricity price growth', unit: '%/yr' },
  { group: 'Energy', key: 'baseCoolingKWh', label: 'Home cooling use', unit: 'kWh/yr' },
  { group: 'Energy', key: 'maxCoolingReduction', label: 'Max cooling cut, fully shaded roof', unit: '%' },
  { group: 'Energy', key: 'baseHeatingKWh', label: 'Home heating use, as electricity', unit: 'kWh/yr' },
  { group: 'Energy', key: 'maxHeatingPenalty', label: 'Max heating increase, fully shaded roof', unit: '%' },
  { group: 'Costs', key: 'treePriceMultiplier', label: 'Tree price level (1 = Texas)', unit: '×' },
  { group: 'Costs', key: 'installCostPerTree', label: 'Planting a 15 gal tree', unit: '$' },
  { group: 'Costs', key: 'maintenancePerTreeYear', label: 'Upkeep per tree', unit: '$/yr', note: `Then multiplied by ${Math.min(...upkeep)} to ${Math.max(...upkeep)}, depending on the species.` },
  { group: 'Costs', key: 'costInflation', label: 'Cost inflation', unit: '%/yr' },
  { group: 'Finance', key: 'discountRate', label: 'How much less later money counts, per year', unit: '%' },
  { group: 'Finance', key: 'analysisYears', label: 'Years to look ahead', unit: 'yr' },
  { group: 'Trees', key: 'growthMultiplier', label: 'Growth speed (1 = normal)', unit: '×' },
  { group: 'Trees', key: 'lifespanOverride', label: 'Tree lifespan (0 = by species)', unit: 'yr' },
  { group: 'Environment', key: 'annualRainfallMM', label: 'Annual rainfall', unit: 'in' },
  { group: 'Environment', key: 'co2PerM2CanopyKg', label: 'CO₂ taken up per ft² of canopy', unit: 'lb/yr' },
  { group: 'Environment', key: 'carbonPricePerTonne', label: 'Social value of carbon (display only)', unit: '$/t' },
]
const FIELDS: Field[] = ROWS.map(r => ({ ...r, ...ASSUMPTION_LIMITS[r.key] }))

/** Number box that lets you finish typing: the value is applied (kept in range, with a note) on Enter or when you leave it. */
function NumberBox({ f, value, onCommit }: { f: Field; value: number; onCommit: (x: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const x = parseFloat(draft.replace(/[,$%\s]/g, '')) // "1,500" and "$0.15" are fine
    setDraft(null)
    if (!Number.isFinite(x)) return
    setHint(x < f.min || x > f.max ? `Allowed: ${f.min.toLocaleString()} to ${f.max.toLocaleString()}` : f.whole && !Number.isInteger(x) ? 'Rounded to whole years' : null)
    onCommit(x)
  }
  return (
    <span className="relative flex items-center gap-1">
      {hint && <span role="status" className="absolute bottom-full right-0 z-10 mb-0.5 whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">{hint}</span>}
      {/* 16 px on phones: iOS zooms the page into any smaller input */}
      <input type="text" inputMode="decimal" value={draft ?? String(+value.toFixed(2))} aria-label={`${f.label} (${f.unit})`}
        onFocus={e => { setHint(null); e.target.select() }} onChange={e => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setDraft(null) }}
        className="w-20 rounded border border-stone-300 px-1.5 py-1 text-right text-base tabular-nums text-stone-800 focus:border-emerald-600 focus:outline-none lg:text-xs" />
      <span className="w-12 text-stone-600">{f.unit}</span>
    </span>
  )
}

export default function AssumptionsPanel({ a, defaults, onChange }: { a: Assumptions; /** the values for this area */ defaults: Assumptions; onChange: (a: Assumptions) => void }) {
  const groups = [...new Set(FIELDS.map(f => f.group))]
  const changed = FIELDS.some(f => a[f.key] !== defaults[f.key])
  return (
    <div className="space-y-4">
      {groups.map(g => (
        <fieldset key={g}>
          <legend className="mb-1.5 text-xs font-semibold text-stone-800">{g}</legend>
          <div className="space-y-2.5">
            {FIELDS.filter(f => f.group === g).map(f => {
              const s = f.scale ?? 1
              const v = a[f.key] * s
              const set = (x: number) => onChange({ ...a, ...cleanAssumptions({ [f.key]: x / s }) })
              const isDefault = a[f.key] === defaults[f.key]
              return (
                <div key={f.key}>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className={isDefault ? 'text-stone-600' : 'font-medium text-emerald-800'}>{f.label}</span>
                    <NumberBox f={f} value={v} onCommit={set} />
                  </div>
                  <input type="range" min={f.min} max={f.max} step={f.step} value={v} onChange={e => set(parseFloat(e.target.value))}
                    className="mt-1 w-full accent-emerald-700" aria-label={f.label} />
                  {f.note && <p className="text-xs text-stone-600">{f.note}</p>}
                </div>
              )
            })}
          </div>
        </fieldset>
      ))}
      <button disabled={!changed} onClick={() => onChange(defaults)}
        className="w-full rounded-lg border border-stone-200 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40">
        Reset to defaults
      </button>
    </div>
  )
}
