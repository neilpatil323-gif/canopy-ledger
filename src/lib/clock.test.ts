import { getTimes } from 'suncalc'
import { describe, expect, it } from 'vitest'
import { clockOffset, timeZoneFor } from './clock'
import { sunPosition } from './solar'

const NY = 'America/New_York', CH = 'America/Chicago', DE = 'America/Denver', LA = 'America/Los_Angeles'

describe('time zone of an address', () => {
  // without a county (as the address suggestions write it) and with one (as the full search does)
  const towns: [string, string, string, number, number, string][] = [
    ['El Paso', 'El Paso', 'Texas', 31.76, -106.49, DE], ['Sierra Blanca', 'Hudspeth', 'Texas', 31.17, -105.36, DE], ['Van Horn', 'Culberson', 'Texas', 31.04, -104.83, CH], ['Plano', 'Collin', 'Texas', 33.02, -96.7, CH],
    ['Knoxville', 'Knox', 'Tennessee', 35.96, -83.92, NY], ['Chattanooga', 'Hamilton', 'Tennessee', 35.05, -85.31, NY], ['Nashville', 'Davidson', 'Tennessee', 36.16, -86.78, CH], ['Crossville', 'Cumberland', 'Tennessee', 35.95, -85.03, CH],
    ['Pensacola', 'Escambia', 'Florida', 30.42, -87.22, CH], ['Panama City', 'Bay', 'Florida', 30.16, -85.66, CH], ['Tallahassee', 'Leon', 'Florida', 30.44, -84.28, NY], ['Port St. Joe', 'Gulf', 'Florida', 29.81, -85.3, NY], ['Wewahitchka', 'Gulf', 'Florida', 30.11, -85.2, CH],
    ['Bowling Green', 'Warren', 'Kentucky', 36.99, -86.44, CH], ['Paducah', 'McCracken', 'Kentucky', 37.08, -88.6, CH], ['Louisville', 'Jefferson', 'Kentucky', 38.25, -85.76, NY], ['Elizabethtown', 'Hardin', 'Kentucky', 37.7, -85.86, NY],
    ['Gary', 'Lake', 'Indiana', 41.59, -87.35, CH], ['Michigan City', 'LaPorte', 'Indiana', 41.71, -86.9, CH], ['Evansville', 'Vanderburgh', 'Indiana', 37.97, -87.57, CH], ['South Bend', 'St. Joseph', 'Indiana', 41.68, -86.25, NY], ['Indianapolis', 'Marion', 'Indiana', 39.77, -86.16, NY],
    ['Iron Mountain', 'Dickinson', 'Michigan', 45.82, -88.07, CH], ['Ironwood', 'Gogebic', 'Michigan', 46.45, -90.17, CH], ['Marquette', 'Marquette', 'Michigan', 46.54, -87.4, NY], ['Detroit', 'Wayne', 'Michigan', 42.33, -83.05, NY],
    ['Dickinson', 'Stark', 'North Dakota', 46.88, -102.79, DE], ['Bismarck', 'Burleigh', 'North Dakota', 46.81, -100.78, CH], ['Watford City', 'McKenzie', 'North Dakota', 47.8, -103.28, CH],
    ['Rapid City', 'Pennington', 'South Dakota', 44.08, -103.23, DE], ['Fort Pierre', 'Stanley', 'South Dakota', 44.35, -100.37, CH], ['Sioux Falls', 'Minnehaha', 'South Dakota', 43.55, -96.73, CH],
    ['Scottsbluff', 'Scotts Bluff', 'Nebraska', 41.87, -103.66, DE], ['Valentine', 'Cherry', 'Nebraska', 42.87, -100.55, CH], ['Omaha', 'Douglas', 'Nebraska', 41.26, -95.93, CH],
    ['Goodland', 'Sherman', 'Kansas', 39.35, -101.71, DE], ['Dodge City', 'Ford', 'Kansas', 37.75, -100.02, CH],
    ['Coeur d’Alene', 'Kootenai', 'Idaho', 47.68, -116.78, LA], ['Grangeville', 'Idaho', 'Idaho', 45.93, -116.12, LA], ['Boise', 'Ada', 'Idaho', 43.62, -116.2, DE],
    ['Ontario', 'Malheur', 'Oregon', 44.03, -116.96, DE], ['McDermitt', 'Malheur', 'Oregon', 42.0, -117.72, LA], ['Portland', 'Multnomah', 'Oregon', 45.52, -122.68, LA],
    ['Phoenix', 'Maricopa', 'Arizona', 33.45, -112.07, 'America/Phoenix'], ['Colorado Springs', 'El Paso', 'Colorado', 38.83, -104.82, DE],
  ]
  it.each(towns)('%s, %s County, %s', (town, county, state, lat, lng, zone) => {
    expect(timeZoneFor(`1 Main Street, ${town}, ${state} 12345`, { lat, lng })).toBe(zone)
    expect(timeZoneFor(`1, Main Street, ${town}, ${county} County, ${state}, 12345, United States`, { lat, lng })).toBe(zone)
  })
})

describe('sun at a clock time', () => {
  const places: [string, number, number, string][] = [
    ['El Paso, Texas', 31.76, -106.49, DE], ['Knoxville, Tennessee', 35.96, -83.92, NY], ['Pensacola, Florida', 30.42, -87.22, CH],
    ['Plano, Texas', 33.02, -96.7, CH], ['Phoenix, Arizona', 33.45, -112.07, 'America/Phoenix'], ['Seattle, Washington', 47.61, -122.33, LA],
    // the earliest sunrise and the latest sunset by the clock in the lower 48 have to be on the slider (4 am to 10:30 pm)
    ['Lubec, Maine', 44.86, -66.98, NY], ['Crosby, North Dakota', 48.91, -103.29, CH], ['Honolulu, Hawaii', 21.31, -157.86, 'Pacific/Honolulu'],
  ]
  const wall = (d: Date, timeZone: string) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(d).map(x => [x.type, +x.value]))
    return p.hour + p.minute / 60 + p.second / 3600
  }
  it.each(places.flatMap(p => [1, 6].map(month => [...p, month] as const)))('%s: is on the horizon at sunrise and sunset (%d, %d, %s, month %d)', (town, lat, lng, zone, month) => {
    const at = timeZoneFor(`1 Main St, ${town} 12345`, { lat, lng })
    expect(at).toBe(zone)
    const { sunrise, sunset } = getTimes(new Date(Date.UTC(2026, month - 1, 21, 12) - (lng / 15) * 3_600_000), lat, lng)
    for (const t of [sunrise!, sunset!]) {
      const h = wall(t, zone)
      expect(h).toBeGreaterThan(4)
      expect(h).toBeLessThan(22.5)
      const sun = sunPosition(lat, lng, month, 21, h - clockOffset(at, lng, month, 21))
      expect(Math.abs(sun.elevationDeg)).toBeLessThan(0.5) // an hour's error would be 9° or more
      expect(sun.azimuthDeg < 180).toBe(t === sunrise)
    }
  })
})
