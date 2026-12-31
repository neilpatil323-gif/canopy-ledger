import { describe, expect, it } from 'vitest'
import type { Suggestion } from './api'
import { TEXT_ROW, current, enterChoice, isExact, rowsFor } from './suggest'

const S = (line1: string, line2: string): Suggestion => ({ id: line1 + line2, line1, line2, label: `${line1}, ${line2}`, point: { lat: 33, lng: -96 } })
const sausage = S('4648 Jones Sausage Road', 'Garner, North Carolina 27529')
const plano = S('4648 Jones Street', 'Plano, Texas 75024')

describe('address suggestions', () => {
  it('ignores suggestions fetched for older text, so Enter looks up what was typed', () => {
    const old = { q: '4648 jones', items: [sausage], note: null }, text = '4648 jones st, plano, tx'
    expect(current('4648 jones ', old)).toBe(old)
    expect(current(text, old)).toBeNull()
    expect(enterChoice(text, rowsFor(text, current(text, old)?.items ?? []), -1)).toBeNull()
    expect(enterChoice(text, rowsFor(text, [sausage]), -1)).toBeNull() // even if the service still offers it
  })
  it('opens a row on Enter only when reached with the arrows or exactly the typed address', () => {
    const rows = rowsFor('4648 jones', [sausage, plano])
    expect(enterChoice('4648 jones', rows, -1)).toBeNull()
    expect(enterChoice('4648 jones', rows, 1)).toBe(sausage)
    expect(enterChoice('4648 jones', rows, 0)?.id).toBe(TEXT_ROW)
    for (const t of ['4648 Jones St, Plano, TX', '4648 jones street plano texas', '4648 jones st, plano, tx 75024', '4648 Jones St., Plano, TX, USA']) expect(enterChoice(t, [sausage, plano], -1), t).toBe(plano)
    for (const t of ['4648 jones st', '4648 jones st, plano', '4648 jones st, austin, tx', '4649 jones st, plano, tx', '4648 jones ct, plano, tx', '4648 jones st, plano, tx 75001']) expect(enterChoice(t, [sausage, plano], -1), t).toBeNull()
  })
  it('hides the exact-address row only when number and street match', () => {
    const first = (t: string, items: Suggestion[]) => rowsFor(t, items)[0]?.id
    expect(first('4648 jones', [sausage])).toBe(TEXT_ROW)
    expect(first('4648 jones st, plano, tx', [sausage])).toBe(TEXT_ROW)
    expect(first('4648 jones st', [sausage, plano])).toBe(sausage.id)
    expect(first('4648 jones st, pla', [plano])).toBe(plano.id)
    expect(first('4648 jones st, austin', [plano])).toBe(TEXT_ROW) // same street name in another city
    expect(first('texas capitol', [plano])).toBe(plano.id)
  })
  it('reads states written in two words, and named places', () => {
    expect(isExact('10 main st, charleston, wv', S('10 Main Street', 'Charleston, West Virginia 25301'))).toBe(true)
    expect(isExact('10 main st, charleston, va', S('10 Main Street', 'Charleston, West Virginia 25301'))).toBe(false)
    expect(isExact('10 main st, new york, ny', S('Old Hall · 10 Main Street', 'New York, New York 10001'))).toBe(true)
    expect(isExact('10 main st', S('10 Main Street', ''))).toBe(false)
  })
})
