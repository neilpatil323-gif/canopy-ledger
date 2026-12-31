type Item = { name?: unknown; value?: unknown; color?: string }

/** Small chart tooltip: dark words, the series colour only in the swatch. */
export default function ChartTip({ active, payload, label, show }: { active?: boolean; payload?: readonly Item[]; label?: unknown; show: (v: number) => string }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-lg border border-stone-200 bg-white/95 px-2 py-1 text-xs leading-snug text-stone-900 shadow-card">
      <div className="font-semibold">Year {String(label)}</div>
      {payload.map(p => (
        <div key={String(p.name)} className="flex items-baseline gap-1.5">
          <span aria-hidden className="h-2 w-2 shrink-0 rounded-xs" style={{ background: p.color }} />
          <span>{String(p.name)}: <b className="whitespace-nowrap font-semibold tabular-nums">{show(Number(p.value))}</b></span>
        </div>
      ))}
    </div>
  )
}
