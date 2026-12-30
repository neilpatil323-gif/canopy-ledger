export const usd = (n: number, digits = 0) =>
  (Math.round(n * 10 ** digits) < 0 ? '−' : '') + '$' + Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })
export const num = (n: number, digits = 0) => n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })
export const pct = (n: number, digits = 0) => (n * 100).toFixed(digits) + '%'
export const ft = (m: number) => Math.round(m * 3.281)
