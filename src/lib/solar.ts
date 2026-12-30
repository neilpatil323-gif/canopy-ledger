// suncalc v2 (mourner): all angles in degrees, azimuth clockwise from north, refraction-corrected altitude.
import { getPosition } from 'suncalc'
import type { XY } from './geo'

export type SunPosition = {
  /** degrees above horizon */
  elevationDeg: number
  /** compass bearing of the sun, degrees clockwise from true north */
  azimuthDeg: number
}

/**
 * Sun position for a date and a *local mean solar time* hour (12 = sun near due south/north).
 * Uses SunCalc (algorithms from Astronomy Answers / Meeus). Mean solar time ignores the
 * equation of time (±16 min), which is acceptable for a shade-planning tool.
 */
export function sunPosition(lat: number, lng: number, month: number, day: number, solarHour: number, year = 2026): SunPosition {
  const utcMs = Date.UTC(year, month - 1, day, 0, 0, 0) + (solarHour - lng / 15) * 3_600_000
  const p = getPosition(new Date(utcMs), lat, lng)
  return { elevationDeg: p.altitude, azimuthDeg: ((p.azimuth % 360) + 360) % 360 }
}

/** Minimum sun elevation for which shadows are computed (very low sun -> unbounded shadows, negligible irradiance). */
export const MIN_ELEVATION_DEG = 5

/**
 * Horizontal shadow displacement per metre of object height, in local (east, north) metres.
 * Shadow points away from the sun. Returns null when the sun is below MIN_ELEVATION_DEG.
 */
export function shadowVector(sun: SunPosition): XY | null {
  if (sun.elevationDeg < MIN_ELEVATION_DEG) return null
  const az = (sun.azimuthDeg * Math.PI) / 180
  const len = 1 / Math.tan((sun.elevationDeg * Math.PI) / 180)
  return { x: -Math.sin(az) * len, y: -Math.cos(az) * len }
}
