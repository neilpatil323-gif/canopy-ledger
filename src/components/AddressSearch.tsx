import { useEffect, useId, useRef, useState } from 'react'
import { parseStreetAddress, suggestAddresses, type Suggestion } from '../lib/api'

type Props = {
  busy: boolean
  /** user picked a suggestion (or pressed Search while suggestions were showing) */
  onPick: (s: Suggestion) => void
  /** user pressed Search with free text and no suggestion applies: fall back to a full geocode */
  onSubmitText: (q: string) => void
}

/** Address box with a type-ahead dropdown (WAI-ARIA combobox). Requests are debounced and stale ones aborted. */
export default function AddressSearch({ busy, onPick, onSubmitText }: Props) {
  const [text, setText] = useState('')
  const [items, setItems] = useState<Suggestion[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [loading, setLoading] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const justPicked = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  const listId = useId()

  useEffect(() => {
    if (justPicked.current) { justPicked.current = false; return }
    if (text.trim().length < 4) return
    const ctl = new AbortController()
    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        const r = await suggestAddresses(text, ctl.signal)
        setItems(r); setActive(-1); setOpen(true)
        setNote(r.length ? null : 'No suggestions. Press Search to look up exactly what you typed.')
      } catch (e) {
        if ((e as Error).name !== 'AbortError') { setItems([]); setNote('Suggestions are unavailable. Press Search to look up what you typed.'); setOpen(true) }
      } finally { if (!ctl.signal.aborted) setLoading(false) }
    }, 320)
    return () => { clearTimeout(timer); ctl.abort() }
  }, [text])

  useEffect(() => {
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [])

  /** Typed a house number? Always offer a row that looks up exactly that text (the type-ahead index lacks many house numbers). */
  const typed = parseStreetAddress(text)
  const exactRow: Suggestion | null = typed && text.trim().length >= 6
    ? { id: '__text', line1: text.trim(), line2: 'Look up this exact address', label: text.trim(), point: { lat: 0, lng: 0 } }
    : null
  const rows = exactRow && !items.some(s => s.line1.toUpperCase().startsWith(typed!.number)) ? [exactRow, ...items] : items

  function pick(s: Suggestion) {
    if (s.id === '__text') { setOpen(false); setItems([]); onSubmitText(s.label); return }
    justPicked.current = true
    setText(s.label); setOpen(false); setItems([]); setActive(-1)
    onPick(s)
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (active >= 0 && rows[active]) return pick(rows[active])
    if (rows.length && open) return pick(rows[0])
    setOpen(false)
    onSubmitText(text)
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive(a => (rows.length ? (a + 1) % rows.length : -1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => (rows.length ? (a <= 0 ? rows.length - 1 : a - 1) : -1)) }
    else if (e.key === 'Escape') setOpen(false)
  }

  return (
    <div ref={box} className="relative">
      <form onSubmit={submit} className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <input
            value={text} onKeyDown={onKey} onFocus={() => (items.length || note) && setOpen(true)}
            onChange={e => {
              const v = e.target.value
              setText(v)
              if (v.trim().length < 4) { setItems([]); setOpen(false); setNote(null); setLoading(false) }
            }}
            placeholder="Search a street address…" aria-label="Street address" autoComplete="off" spellCheck={false}
            role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
            className="w-full rounded-lg border border-stone-300 px-3 py-2 pr-8 text-sm focus:border-emerald-700 focus:outline-none" />
          {loading && <span className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin rounded-full border-2 border-stone-300 border-t-emerald-700" aria-hidden />}
        </div>
        <button disabled={busy} className="rounded-lg bg-emerald-800 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-50">Search</button>
      </form>

      {open && (rows.length > 0 || note) && (
        <ul id={listId} role="listbox" className="absolute left-0 right-0 top-full z-[1000] mt-1 max-h-72 overflow-auto rounded-lg border border-stone-200 bg-white py-1 shadow-lg">
          {rows.map((s, i) => (
            <li key={s.id + i} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              onMouseDown={e => { e.preventDefault(); pick(s) }} onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 ${i === active ? 'bg-emerald-50' : ''}`}>
              <div className="truncate text-sm font-medium text-stone-900">{s.line1}</div>
              {s.line2 && <div className="truncate text-xs text-stone-500">{s.line2}</div>}
            </li>
          ))}
          {note && <li className="px-3 py-2 text-xs text-stone-500" role="presentation">{note}</li>}
          <li className="border-t border-stone-100 px-3 py-1 text-[11px] text-stone-400" role="presentation">Suggestions by Photon · © OpenStreetMap contributors</li>
        </ul>
      )}
    </div>
  )
}

