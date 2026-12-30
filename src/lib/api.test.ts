import { describe, expect, it } from 'vitest'
import { parseHeight } from './api'

describe('parseHeight (OSM height tag)', () => {
  it('parses metres, with or without unit', () => {
    expect(parseHeight('7')).toBe(7)
    expect(parseHeight('7.5 m')).toBe(7.5)
    expect(parseHeight(' 12m ')).toBe(12)
  })
  it('converts feet', () => {
    expect(parseHeight("24'")).toBeCloseTo(7.3152, 3)
    expect(parseHeight('30 ft')).toBeCloseTo(9.144, 3)
  })
  it('rejects junk and implausible values', () => {
    expect(parseHeight(undefined)).toBeUndefined()
    expect(parseHeight('tall')).toBeUndefined()
    expect(parseHeight('0')).toBeUndefined()
    expect(parseHeight('900')).toBeUndefined()
  })
})
