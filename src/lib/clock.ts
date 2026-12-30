// Turns the model's hour (local mean solar time) into the time a clock on the wall shows.
import type { LatLng } from './geo'

const ZONE_BY_STATE: Record<string, string> = {}
const add = (zone: string, states: string) => { for (const s of states.split(',')) ZONE_BY_STATE[s] = zone }
add('America/New_York', 'Connecticut,Delaware,District of Columbia,Florida,Georgia,Indiana,Kentucky,Maine,Maryland,Massachusetts,Michigan,New Hampshire,New Jersey,New York,North Carolina,Ohio,Pennsylvania,Rhode Island,South Carolina,Vermont,Virginia,West Virginia')
add('America/Chicago', 'Alabama,Arkansas,Illinois,Iowa,Kansas,Louisiana,Minnesota,Mississippi,Missouri,Nebraska,North Dakota,Oklahoma,South Dakota,Tennessee,Texas,Wisconsin')
add('America/Denver', 'Colorado,Idaho,Montana,New Mexico,Utah,Wyoming')
add('America/Phoenix', 'Arizona')
add('America/Los_Angeles', 'California,Nevada,Oregon,Washington')
add('America/Anchorage', 'Alaska')
add('Pacific/Honolulu', 'Hawaii')

/** The US state named in an address ("…, Plano, Collin County, Texas, 75024, United States" or "…, Texas 75024"), if any. */
export function stateOf(label: string): string | null {
  const parts = label.split(',').map(s => s.replace(/\d{5}(-\d{4})?/g, '').trim())
  for (let i = parts.length - 1; i > 0; i--) if (ZONE_BY_STATE[parts[i]]) return parts[i]
  return null
}

/** US time zone from the state in the address, else from the longitude (states split between two zones use the larger part). */
export function timeZoneFor(label: string, at: LatLng): string {
  const state = stateOf(label)
  if (state) return ZONE_BY_STATE[state]
  if (at.lng > -86.5) return 'America/New_York'
  if (at.lng > -102) return 'America/Chicago'
  return at.lng > -114.5 ? 'America/Denver' : 'America/Los_Angeles'
}

/** Hours to add to local mean solar time to get clock time on a date (time zone, longitude and daylight saving included). */
export function clockOffset(zone: string, lng: number, month: number, day: number, year = 2026): number {
  const noon = new Date(Date.UTC(year, month - 1, day, 18))
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric' })
  const p = Object.fromEntries(fmt.formatToParts(noon).map(x => [x.type, x.value]))
  const utcOffset = (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour) - noon.getTime()) / 3_600_000
  return utcOffset - lng / 15
}

/** "5:30 pm", to the nearest 5 minutes. */
export function fmtClock(h: number): string {
  const m = (((Math.round((h * 60) / 5) * 5) % 1440) + 1440) % 1440, hh = Math.floor(m / 60)
  return `${hh % 12 || 12}:${String(m % 60).padStart(2, '0')} ${hh < 12 ? 'am' : 'pm'}`
}
