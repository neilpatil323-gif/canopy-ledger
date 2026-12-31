import { describe, expect, it } from 'vitest'
import { niceTicks, usd, wholeYear } from './format'

describe('format', () => {
  it('joins the minus sign to the amount', () => {
    expect(usd(-2725)).toBe('−\u2060$2,725')
    expect(usd(-0.4)).toBe('$0')
    expect(usd(2725)).toBe('$2,725')
  })
  it('turns any year into a safe row index', () => {
    expect([12.5, -3, NaN, 99, 7].map(y => wholeYear(y, 12))).toEqual([12, 0, 0, 12, 7])
  })
  it('gives axis steps that are true when shown without decimals', () => {
    expect(niceTicks([0, 11])).toEqual([0, 5, 10, 15])
    expect(niceTicks([0, 2])).toEqual([0, 1, 2])
    expect(niceTicks([-60, 60])).toEqual([-75, -50, -25, 0, 25, 50, 75])
    expect(niceTicks([0, 0])).toEqual([0, 1])
    for (const hi of [1, 3, 9, 12, 37, 480, 5587]) for (const t of niceTicks([-hi / 3, hi])) expect(Number.isInteger(t)).toBe(true)
  })
})
