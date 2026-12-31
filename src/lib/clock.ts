// The difference between the time a clock on the wall shows and the model's hour (local mean solar time).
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

// States split between two zones. Counties: National Weather Service county table (weather.gov/gis/Counties, April 2026) and the notes in the
// IANA tz database; the lines inside split counties follow 49 CFR 71. Not covered: single border towns (West Wendover NV) and the Navajo Nation.
type Split = {
  west: string; east: string
  /** counties in the zone that is not the state's in the table above; * = the county itself is split, so the point decides */
  counties: Set<string>
  /** for a label without a county: from this latitude north, west of this longitude is the western zone */
  bands: [lat: number, lng: number][]
}
const SPLIT: Record<string, Split> = {}
const plain = (county: string) => county.toLowerCase().replace(/[^a-z*]/g, '') // "La Porte" is also written "LaPorte"
const split = (state: string, west: string, east: string, counties: string, bands: Split['bands']) => { SPLIT[state] = { west: `America/${west}`, east: `America/${east}`, counties: new Set(counties.split(',').map(plain)), bands } }
split('Texas', 'Denver', 'Chicago', 'El Paso,Hudspeth', [[0, -104.9]])
split('Florida', 'Chicago', 'New_York', 'Escambia,Santa Rosa,Okaloosa,Walton,Holmes,Washington,Jackson,Bay,Calhoun,Gulf*', [[0, -85.4], [30, -85]])
split('Tennessee', 'Chicago', 'New_York', 'Scott,Campbell,Claiborne,Hancock,Hawkins,Sullivan,Johnson,Morgan,Anderson,Union,Grainger,Hamblen,Cocke,Greene,Washington,Unicoi,Carter,Roane,Loudon,Knox,Jefferson,Blount,Sevier,Rhea,Meigs,McMinn,Monroe,Hamilton,Bradley,Polk', [[0, -85.4], [35.3, -85.2], [35.7, -84.9], [36.3, -84.7]])
split('Kentucky', 'Chicago', 'New_York', 'Hancock,Breckinridge,Ohio,Grayson,Butler,Edmonson,Hart,Green,Logan,Warren,Simpson,Allen,Barren,Monroe,Metcalfe,Adair,Russell,Cumberland,Clinton,Fulton,Hickman,Carlisle,Ballard,McCracken,Graves,Livingston,Marshall,Calloway,Crittenden,Lyon,Trigg,Caldwell,Union,Webster,Hopkins,Christian,Henderson,Daviess,McLean,Muhlenberg,Todd', [[0, -85], [37.3, -85.5], [37.5, -86.2], [37.9, -86.4]])
split('Indiana', 'Chicago', 'New_York', 'Starke,Pulaski,La Porte,Dubois,Perry,Lake,Porter,Newton,Jasper,Gibson,Pike,Posey,Vanderburgh,Warrick,Spencer', [[0, -86.5], [38.3, -86.7], [38.5, -88.2], [40.8, -87.1], [40.9, -86.5]])
split('Michigan', 'Chicago', 'New_York', 'Gogebic,Iron,Dickinson,Menominee', [[0, -90], [45, -87.3], [46, -87.6], [46.4, -89.4], [46.6, -89.9]])
split('North Dakota', 'Denver', 'Chicago', 'Golden Valley,Billings,Stark,Slope,Hettinger,Grant,Bowman,Adams,McKenzie*,Dunn*,Sioux*', [[0, -101.3], [46.7, -102.1], [47.57, -104.1]])
split('South Dakota', 'Denver', 'Chicago', 'Corson,Dewey,Harding,Perkins,Butte,Meade,Ziebach,Lawrence,Pennington,Fall River,Custer,Haakon,Oglala Lakota,Jackson,Bennett', [[0, -101.2], [44.8, -100.4]])
split('Nebraska', 'Denver', 'Chicago', 'Dawes,Box Butte,Scotts Bluff,Banner,Morrill,Kimball,Cheyenne,Sioux,Dundy,Sheridan,Garden,Grant,Hooker,Arthur,Deuel,Keith,Perkins,Chase,Cherry*', [[0, -101.3], [41.4, -101.4], [41.7, -100.9]])
split('Kansas', 'Denver', 'Chicago', 'Hamilton,Sherman,Wallace,Greeley', [[0, -102.2], [37.8, -101.6], [38.8, -101.4], [39.6, -102.2]])
split('Idaho', 'Los_Angeles', 'Denver', 'Bonner,Boundary,Kootenai,Benewah,Latah,Shoshone,Nez Perce,Lewis,Clearwater,Idaho*', [[0, -118], [45.45, -114.6]])
split('Oregon', 'Los_Angeles', 'Denver', 'Malheur*', [[0, -116], [42.45, -118.22], [44.3, -116]])

/** The US state named in an address ("…, Plano, Collin County, Texas, 75024, United States" or "…, Texas 75024"), if any. */
export function stateOf(label: string): string | null {
  const parts = label.split(',').map(s => s.replace(/\d{5}(-\d{4})?/g, '').trim())
  for (let i = parts.length - 1; i > 0; i--) if (ZONE_BY_STATE[parts[i]]) return parts[i]
  return null
}

/** US time zone from the state in the address (and in a split state from the county, else from where the point is), else from the longitude. */
export function timeZoneFor(label: string, at: LatLng): string {
  const state = stateOf(label)
  const s = state && SPLIT[state]
  if (s) {
    const county = plain(/([^,]+) County(,|$)/.exec(label)?.[1] ?? '')
    if (county && !s.counties.has(`${county}*`)) return s.counties.has(county) === (ZONE_BY_STATE[state] === s.east) ? s.west : s.east
    return at.lng < s.bands.findLast(b => at.lat >= b[0])![1] ? s.west : s.east
  }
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
