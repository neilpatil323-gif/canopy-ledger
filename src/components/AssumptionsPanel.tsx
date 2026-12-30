import { useState } from 'react'
import type { Assumptions } from '../lib/assumptions'

type Field = { key: keyof Assumptions; label: string; unit: string; min: number; max: number; step: number; scale?: number; group: string }

const FIELDS: Field[] = [
  { group: 'Energy', key: 'electricityPrice', label: 'Electricity price', unit: '$/kWh', min: 0.05, max: 0.6, step: 0.01 },
  { group: 'Energy', key: 'electricityEscalation', label: 'Electricity price growth', unit: '%/yr', min: 0, max: 8, step: 0.5, scale: 100 },
  { group: 'Energy', key: 'baseCoolingKWh', label: 'Home cooling use', unit: 'kWh/yr', min: 500, max: 12000, step: 100 },
  { group: 'Energy', key: 'maxCoolingReduction', label: 'Max cooling cut, fully shaded roof', unit: '%', min: 0, max: 40, step: 1, scale: 100 },
  { group: 'Energy', key: 'baseHeatingKWh', label: 'Home heating use (electric-equiv.)', unit: 'kWh/yr', min: 0, max: 10000, step: 100 },
  { group: 'Energy', key: 'maxHeatingPenalty', label: 'Max heating increase, fully shaded roof', unit: '%', min: 0, max: 30, step: 1, scale: 100 },
  { group: 'Costs', key: 'treePriceMultiplier', label: 'Tree price level (1 = Texas)', unit: '×', min: 0.25, max: 4, step: 0.05 },
  { group: 'Costs', key: 'installCostPerTree', label: 'Planting a 15 gal tree', unit: '$', min: 0, max: 1000, step: 10 },
  { group: 'Costs', key: 'maintenancePerTreeYear', label: 'Maintenance per tree', unit: '$/yr', min: 0, max: 300, step: 5 },
  { group: 'Costs', key: 'costInflation', label: 'Cost inflation', unit: '%/yr', min: 0, max: 8, step: 0.5, scale: 100 },
  { group: 'Finance', key: 'discountRate', label: 'Discount rate', unit: '%', min: 0, max: 15, step: 0.5, scale: 100 },
  { group: 'Finance', key: 'analysisYears', label: 'Analysis period', unit: 'yr', min: 5, max: 50, step: 1 },
  { group: 'Trees', key: 'growthMultiplier', label: 'Growth rate multiplier', unit: '×', min: 0.3, max: 2, step: 0.05 },
  { group: 'Trees', key: 'lifespanOverride', label: 'Tree lifespan (0 = by species)', unit: 'yr', min: 0, max: 200, step: 5 },
  { group: 'Environment', key: 'annualRainfallMM', label: 'Annual rainfall', unit: 'in', min: 4, max: 80, step: 1, scale: 1 / 25.4 },
  { group: 'Environment', key: 'co2PerM2CanopyKg', label: 'CO₂ taken up per ft² of canopy', unit: 'lb/yr', min: 0, max: 0.6, step: 0.01, scale: 0.204816 },
  { group: 'Environment', key: 'carbonPricePerTonne', label: 'Social value of carbon (display only)', unit: '$/t', min: 0, max: 300, step: 5 },
]

/** Number box that lets you finish typing: the value is applied (kept in range, with a note) on Enter or when you leave it. */
function NumberBox({ f, value, onCommit }: { f: Field; value: number; onCommit: (x: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [limited, setLimited] = useState(false)
  const commit = () => {
    if (draft === null) return
    const x = parseFloat(draft.replace(/[,$%\s]/g, '')) // "1,500" and "$0.15" are fine
    setDraft(null)
    if (!Number.isFinite(x)) return
    const y = Math.min(Math.max(x, f.min), f.max)
    setLimited(y !== x)
    onCommit(y)
  }
  return (
    <span className="relative flex items-center gap-1">
      {limited && <span role="status" className="absolute bottom-full right-0 z-10 mb-0.5 whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-900">Allowed: {f.min.toLocaleString()} to {f.max.toLocaleString()}</span>}
      <input type="text" inputMode="decimal" value={draft ?? String(+value.toFixed(2))} aria-label={`${f.label} (${f.unit})`}
        onFocus={e => { setLimited(false); e.target.select() }} onChange={e => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setDraft(null) }}
        className="w-20 rounded border border-stone-300 px-1.5 py-1 text-right tabular-nums text-stone-800 focus:border-emerald-600 focus:outline-none" />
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
          <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-stone-500">{g}</legend>
          <div className="space-y-2.5">
            {FIELDS.filter(f => f.group === g).map(f => {
              const s = f.scale ?? 1
              const v = (a[f.key] as number) * s
              const set = (x: number) => { if (Number.isFinite(x)) onChange({ ...a, [f.key]: Math.min(Math.max(x, f.min), f.max) / s }) }
              const isDefault = a[f.key] === defaults[f.key]
              return (
                <div key={f.key}>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className={isDefault ? 'text-stone-600' : 'font-medium text-emerald-800'}>{f.label}</span>
                    <NumberBox f={f} value={v} onCommit={set} />
                  </div>
                  <input type="range" min={f.min} max={f.max} step={f.step} value={v} onChange={e => set(parseFloat(e.target.value))}
                    className="mt-1 w-full accent-emerald-700" aria-label={f.label} />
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
