import { useEffect, useId, useRef, useState } from 'react'
import { suggestAddresses, type Suggestion } from '../lib/api'
import { TEXT_ROW, current, enterChoice, rowsFor, type Fetched } from '../lib/suggest'

type Props = {
  busy: boolean
  /** user picked a suggestion (or pressed Search with exactly its address typed) */
  onPick: (s: Suggestion) => void
  /** user pressed Search with free text and no suggestion applies: fall back to a full geocode */
  onSubmitText: (q: string) => void
  /** puts this text in the box whenever it changes (e.g. the address of a link that failed to load); never overwrites what the user typed */
  initialText?: string
}

/** Address box with a type-ahead dropdown (WAI-ARIA combobox). Requests are debounced and stale ones aborted. */
export default function AddressSearch({ busy, onPick, onSubmitText, initialText }: Props) {
  const [text, setText] = useState(initialText ?? '')
  const [fetched, setFetched] = useState<Fetched | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1) // row reached with the arrow keys; the mouse only tints a row, so Enter never opens one it rests on
  const [loading, setLoading] = useState(false)
  const pending = useRef<() => void>(() => {}) // cancels the waiting timer and request
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId() // unique per copy: the page holds one for wide and one for narrow screens

  const [prefill, setPrefill] = useState(initialText)
  if (initialText !== prefill) {
    setPrefill(initialText)
    if (initialText && (!text.trim() || text === prefill)) setText(initialText)
  }

  function cancel() { pending.current(); setLoading(false) }

  /** Look up suggestions once typing pauses. Started by typing only, so a picked or submitted address never reopens the list. */
  function schedule(v: string) {
    cancel()
    const q = v.trim()
    if (q.length < 4) return
    const ctl = new AbortController()
    const show = (items: Suggestion[], note: string | null) => {
      setFetched({ q, items, note }); setActive(-1)
      setOpen(document.activeElement === input.current) // moved on meanwhile? the list waits until the box has focus again
    }
    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        const r = await suggestAddresses(q, ctl.signal)
        if (!ctl.signal.aborted) show(r, r.length ? null : 'No suggestions. Press Search to look up exactly what you typed.')
      } catch {
        if (!ctl.signal.aborted) show([], 'Suggestions are unavailable. Press Search to look up what you typed.')
      } finally { if (!ctl.signal.aborted) setLoading(false) }
    }, 320)
    pending.current = () => { clearTimeout(timer); ctl.abort() }
  }
  useEffect(() => () => pending.current(), [])

  useEffect(() => {
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [])

  const now = current(text, fetched)
  const rows = rowsFor(text, now?.items ?? []), note = now?.note
  const listed = open && rows.length > 0

  function finish() { cancel(); setOpen(false); setFetched(null); setActive(-1) }

  function pick(s: Suggestion) {
    finish()
    if (s.id === TEXT_ROW) return onSubmitText(s.label)
    setText(s.label)
    onPick(s)
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const s = enterChoice(text, rows, listed ? active : -1)
    if (s) return pick(s)
    finish()
    onSubmitText(text)
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive(a => (rows.length ? (a + 1) % rows.length : -1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); setActive(a => (rows.length ? (a <= 0 ? rows.length - 1 : a - 1) : -1)) }
    else if (e.key === 'Escape') { cancel(); setOpen(false); setActive(-1) }
  }

  return (
    <div ref={box} className="relative">
      <form onSubmit={submit} className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <input ref={input}
            value={text} onKeyDown={onKey} onFocus={() => now && setOpen(true)}
            onChange={e => {
              const v = e.target.value
              setText(v); setActive(-1); schedule(v)
              if (v.trim().length < 4) { setFetched(null); setOpen(false) }
            }}
            placeholder="Search a street address…" aria-label="Street address" autoComplete="off" spellCheck={false} maxLength={200}
            role="combobox" aria-expanded={listed} aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={listed && active >= 0 ? `${listId}-${active}` : undefined}
            className="w-full rounded-lg border border-stone-300 px-3 py-2 pr-8 text-base placeholder:text-stone-600 focus:border-emerald-700 focus:outline-none lg:text-sm" />
          {loading && <span className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin rounded-full border-2 border-stone-300 border-t-emerald-700" aria-hidden />}
        </div>
        <button disabled={busy} className="rounded-lg bg-emerald-800 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-50">Search</button>
      </form>

      {open && (rows.length > 0 || note) && (
        <div className="absolute left-0 right-0 top-full z-[1000] mt-1 max-h-72 overflow-auto rounded-lg border border-stone-200 bg-white py-1 shadow-lg">
          {rows.length > 0 && (
            <ul id={listId} role="listbox" aria-label="Address suggestions">
              {rows.map((s, i) => (
                <li key={s.id + i} id={`${listId}-${i}`} role="option" aria-selected={i === active}
                  ref={i === active ? el => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                  onMouseDown={e => { e.preventDefault(); pick(s) }}
                  className={`cursor-pointer px-3 py-2 ${i === active ? 'bg-emerald-100' : 'hover:bg-emerald-50'}`}>
                  <div className="truncate text-sm font-medium text-stone-900">{s.line1}</div>
                  {s.line2 && <div className="truncate text-xs text-stone-600">{s.line2}</div>}
                </li>
              ))}
            </ul>
          )}
          {note && <p className="px-3 py-2 text-xs text-stone-600" role="status">{note}</p>}
          <p className="border-t border-stone-100 px-3 py-1 text-xs text-stone-600">Suggestions by Photon · © OpenStreetMap contributors</p>
        </div>
      )}
    </div>
  )
}
