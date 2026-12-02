import { describe, expect, it } from 'vitest'
import { closeRisk, describeChange, editRisk, orderRisks, reopenRisk } from './riskHistory'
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
  ]
  it('sorts by type, then impact, then likelihood', () => {
    expect(orderRisks(log, 'triage').map((r) => r.id)).toEqual(['c', 'd', 'b', 'a'])
  })
  it('sorts by impact × likelihood', () => {
    expect(orderRisks(log, 'exposure').map((r) => r.id)).toEqual(['a', 'd', 'c', 'b'])
  })
  it('keeps your own order otherwise', () => {
    expect(orderRisks(log, 'own')).toBe(log)
  })
})
