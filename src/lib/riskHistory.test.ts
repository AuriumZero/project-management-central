import { describe, expect, it } from 'vitest'
import { closeRisk, describeChange, editRisk, orderRisks, raidIds, reopenRisk } from './riskHistory'
import type { Risk } from './types'

const risk = (id: string, extra: Partial<Risk> = {}): Risk =>
  ({ id, name: id, kind: 'risk', impact: 'medium', likelihood: 50, notes: '', ...extra })

describe('risk history', () => {
  it('records changes to type, impact, likelihood and name, but not notes', () => {
    let r = editRisk(risk('a'), { impact: 'high' }, '2026-12-01')
    r = editRisk(r, { notes: 'Chased supplier' }, '2026-12-01')
    r = editRisk(r, { likelihood: 70 }, '2026-12-02')
    expect(r.history?.map(describeChange)).toEqual(['Impact: Medium → High', 'Likelihood: 50% → 70%'])
  })

  it('folds same-day edits to one field together, dropping ones that cancel out', () => {
    let r = editRisk(risk('a'), { likelihood: 60 }, '2026-12-02')
    r = editRisk(r, { likelihood: 80 }, '2026-12-02')
    expect(r.history?.map(describeChange)).toEqual(['Likelihood: 50% → 80%'])
    r = editRisk(r, { likelihood: 50 }, '2026-12-02')
    expect(r).not.toHaveProperty('history')
  })

  it('leaves history alone for edits without a date, such as a paste', () => {
    expect(editRisk(risk('a'), { impact: 'low' })).not.toHaveProperty('history')
  })

  it('closes with a resolution and reopens, keeping both in the history', () => {
    const closed = closeRisk(risk('a'), '2026-12-02', ' Supplier confirmed the date ')
    expect(closed).toMatchObject({ closed: '2026-12-02', resolution: 'Supplier confirmed the date' })
    const open = reopenRisk(closed, '2026-12-05')
    expect(open).not.toHaveProperty('closed')
    expect(open).not.toHaveProperty('resolution')
    expect(open.history?.map((c) => `${c.on} ${describeChange(c)}`)).toEqual([
      '2026-12-02 Closed: Supplier confirmed the date', '2026-12-05 Reopened',
    ])
  })
})

describe('orderRisks', () => {
  const log = [
    risk('a', { impact: 'medium', likelihood: 90 }),
    risk('b', { impact: 'high', likelihood: 30 }),
    risk('c', { kind: 'issue', impact: 'low', likelihood: 100 }),
    risk('d', { impact: 'high', likelihood: 60 }),
    risk('e', { kind: 'decision', impact: 'high', likelihood: 50 }),
    risk('f', { kind: 'assumption', impact: 'low', likelihood: 20 }),
  ]
  it('sorts by type in RAID order, then impact, then likelihood', () => {
    expect(orderRisks(log, 'triage').map((r) => r.id)).toEqual(['d', 'b', 'a', 'f', 'c', 'e'])
  })
  it('sorts by impact, then type', () => {
    expect(orderRisks(log, 'impact').map((r) => r.id)).toEqual(['d', 'b', 'e', 'a', 'f', 'c'])
  })
  it('sorts by impact × likelihood, with decisions last', () => {
    expect(orderRisks(log, 'exposure').map((r) => r.id)).toEqual(['a', 'd', 'c', 'b', 'f', 'e'])
  })
  it('keeps your own order otherwise', () => {
    expect(orderRisks(log, 'own')).toBe(log)
  })
})

describe('raidIds', () => {
  it('numbers each type separately, with its letter', () => {
    const log = [risk('a'), risk('b', { kind: 'issue' }), risk('c'), risk('d', { kind: 'assumption' }), risk('e', { kind: 'decision' }), risk('f', { kind: 'issue' }), risk('g', { kind: 'dependency' })]
    expect([...raidIds(log).values()]).toEqual(['R1', 'I1', 'R2', 'A1', 'D1', 'I2', 'Dep1'])
  })

  it('records a change of type by its name', () => {
    const r = editRisk(risk('a'), { kind: 'assumption' }, '2026-12-03')
    expect(r.history?.map(describeChange)).toEqual(['Type: Risk → Assumption'])
  })
})
