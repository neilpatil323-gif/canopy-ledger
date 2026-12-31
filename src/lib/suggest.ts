// Which rows the address box shows, and what Enter opens. Pure logic, so a list fetched for older text can never win.
import { normStreet, parseStreetAddress, type Suggestion } from './api'

/** What one lookup returned, together with the text it was made for. */
export type Fetched = { q: string; items: Suggestion[]; note: string | null }

export const TEXT_ROW = '__text'

const ABBR: Record<string, string> = {}
for (const s of ('AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,'
  + 'KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,'
  + 'NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,'
  + 'WI Wisconsin,WY Wyoming').split(',')) ABBR[normStreet(s.slice(3))] = s.slice(0, 2)
const STATE_END = new RegExp(`\\b(${Object.keys(ABBR).join('|')})( \\d{5})?$`)

/** One spelling for a whole address, with or without commas: "4648 Jones Street, Plano, Texas 75024" -> "4648 JONES ST PLANO TX 75024". */
const plain = (s: string) => normStreet(s.replace(/,/g, ' ')).replace(/ (USA|US|UNITED STATES)$/, '').replace(STATE_END, (_, st: string, zip?: string) => ABBR[st] + (zip ?? ''))
const noZip = (s: string) => s.replace(/ \d{5}$/, '')
/** "Name · 4648 Jones Street" -> "4648 Jones Street" */
const streetPart = (s: Suggestion) => s.line1.split(' · ').pop()!

/** The lookup's result, only while the box still holds the text it was made for. */
export const current = (text: string, f: Fetched | null) => (f && f.q === text.trim() ? f : null)

/** The typed number and street are this suggestion's, and nothing typed after them contradicts its city, state or ZIP. */
function sameStreetAddress(text: string, s: Suggestion): boolean {
  const own = streetPart(s), t = plain(text) + ' '
  return !!parseStreetAddress(own) && t.startsWith(plain(own) + ' ') && `${plain(`${own}, ${s.line2}`)} `.startsWith(t.trimEnd())
}

/** Number, street, city and state all typed, and all this suggestion's (a ZIP may be left out). */
export function isExact(text: string, s: Suggestion): boolean {
  const own = streetPart(s), full = plain(`${own}, ${s.line2}`), t = plain(text)
  return !!parseStreetAddress(own) && / [A-Z]{2}( \d{5})?$/.test(full) && noZip(full) !== plain(own) && (t === full || t === noZip(full))
}

/** Typed a house number? Offer a row that looks up exactly that text, since the type-ahead index lacks many house numbers. */
export function rowsFor(text: string, items: Suggestion[]): Suggestion[] {
  const t = text.trim()
  if (t.length < 6 || !parseStreetAddress(t) || items.some(s => sameStreetAddress(t, s))) return items
  return [{ id: TEXT_ROW, line1: t, line2: 'Look up this exact address', label: t, point: { lat: 0, lng: 0 } }, ...items]
}

/** What Enter or Search opens: the row reached with the arrow keys, else a row that is exactly the typed address, else null (look up the text). */
export const enterChoice = (text: string, rows: Suggestion[], active: number): Suggestion | null =>
  rows[active] ?? rows.find(s => s.id !== TEXT_ROW && isExact(text, s)) ?? null
