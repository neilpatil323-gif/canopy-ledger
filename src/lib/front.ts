import { normStreet, parseStreetAddress, type Road } from './api'
import { centroid, type XY } from './geo'

/** Nearest point on any of the roads to c: unit vector towards it and the distance, or null if none within maxM. */
function towards(c: XY, roads: Road[], maxM: number): { dir: XY; d: number } | null {
  let best = maxM, dir: XY | null = null
  for (const r of roads) for (let i = 0; i + 1 < r.points.length; i++) {
    const a = r.points[i], b = r.points[i + 1], dx = b.x - a.x, dy = b.y - a.y
    const t = Math.min(1, Math.max(0, ((c.x - a.x) * dx + (c.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
    const vx = a.x + t * dx - c.x, vy = a.y + t * dy - c.y, d = Math.hypot(vx, vy)
    if (d > 0 && d < best) { best = d; dir = { x: vx / d, y: vy / d } }
  }
  return dir ? { dir, d: best } : null
}

/**
 * Direction (x east, y north) from a house to the street its front door and garage face. The street named in the house's
 * own address wins, so a house on a corner or backing onto a main road still faces the right way. Without a match, the
 * nearest ordinary street (not a highway, an access road or a cul-de-sac disc) is used, and only then any road at all.
 */
const DIRECTIONS = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW'])
/** Street name without a leading or trailing compass word, so "WILD IRIS RUN" and "South Wild Iris Run" are the same street. */
function core(name: string): string {
  const t = normStreet(name).split(' ')
  while (t.length > 2 && DIRECTIONS.has(t[0])) t.shift()
  while (t.length > 2 && DIRECTIONS.has(t[t.length - 1])) t.pop()
  return t.join(' ')
}

export function frontDirection(poly: XY[], address: string | undefined, roads: Road[], maxM = 60): XY | undefined {
  if (poly.length < 3) return undefined
  const c = centroid(poly), want = address ? parseStreetAddress(address)?.street : undefined
  const streets = roads.filter(r => !r.disc)
  const wantCore = want ? core(want) : '', named = want ? streets.filter(r => r.name && core(r.name) === wantCore) : []
  return (towards(c, named, maxM * 1.5) ?? towards(c, streets.filter(r => r.widthM >= 7 && r.widthM < 14), maxM) ?? towards(c, streets, maxM))?.dir
}
