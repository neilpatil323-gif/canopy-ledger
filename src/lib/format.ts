/** The minus is joined to the $ (U+2060), so a line break can never split "−" from its amount. */
export const usd = (n: number, digits = 0) =>
  (Math.round(n * 10 ** digits) < 0 ? '−\u2060' : '') + '$' + Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })
export const num = (n: number, digits = 0) => n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })
export const pct = (n: number, digits = 0) => (n * 100).toFixed(digits) + '%'
export const ft = (m: number) => Math.round(m * 3.281)

/** A whole year between 0 and `last`, safe to use as a row index (12.5, −3 or NaN would read past the rows). */
export const wholeYear = (year: number, last: number) => Math.max(0, Math.min(last, Math.round(year) || 0))

/** Round axis steps (1, 2, 2.5 or 5 × 10ⁿ) that always include zero. Whole numbers only: labels show no decimals, so a step of 2.5 would read "$3, $5, $8". */
export function niceTicks(values: number[], target = 5): number[] {
  const lo = Math.min(0, ...values), hi = Math.max(0, ...values), raw = Math.max((hi - lo) / target, 1), p = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= raw && Number.isInteger(s))!
  const out: number[] = []
  for (let v = Math.floor(lo / step) * step; v < hi + step - 1e-9; v += step) out.push(v)
  return out.length > 1 ? out : [0, step] // all zero: still a real axis
}
