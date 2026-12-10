import { describe, expect, it } from 'vitest'
import { dashboard } from './dashboard'
import { toDay } from './dates'
import { byDate, countdown, isDueSoon, raidDate, raidTiming, reportDate } from './raidDates'
import { describeChange, editRisk, orderRisks } from './riskHistory'
import { parseBackup, seedState } from './storage'
import { statusReport } from './statusReport'
import type { Project, Risk, Task } from './types'

const asOf = toDay('2026-12-10')
const risk = (id: string, extra: Partial<Risk> = {}): Risk =>
  ({ id, name: id, kind: 'risk', impact: 'medium', likelihood: 50, notes: '', ...extra })
const task = (id: string, start: string): Task =>
  ({ id, name: `Task ${id}`, start, end: start, progress: 0, deps: [], parentId: '', assignee: '' })
const project = (risks: Risk[], tasks: Task[] = [task('t1', '2026-12-20')]): Project => ({
  id: 'p', name: 'Office move', key: 'OM', description: '', tasks, tickets: [], risks, seq: 0,
  view: 'risks', zoom: 'day', workWeek: 'weekdays',
})

describe('RAID key dates', () => {
  it("dates a dependency by its waiting task's start until it is given its own date", () => {
    const tasks = [task('t1', '2026-12-20')]
    const dep = risk('d', { kind: 'dependency', task: 't1' })
    expect(raidDate(dep, tasks)).toEqual({ day: toDay('2026-12-20'), fromTask: true })
    expect(raidDate({ ...dep, due: '2026-12-15' }, tasks)).toEqual({ day: toDay('2026-12-15'), fromTask: false })
    // Only dependencies follow a task, and a deleted task leaves no date.
    expect(raidDate({ ...dep, kind: 'decision' }, tasks)).toBeNull()
    expect(raidDate(dep, [])).toBeNull()
  })

  it('counts down to deadlines and flags them once passed; a risk window opens instead', () => {
    const t = (r: Risk) => {
      const timing = raidTiming(r, asOf)
      return timing && [timing.state, countdown(timing, r.kind)]
    }
    expect(t(risk('a', { kind: 'decision', due: '2026-12-07' }))).toEqual(['overdue', '3 days overdue'])
    expect(t(risk('b', { kind: 'issue', due: '2026-12-09' }))).toEqual(['overdue', '1 day overdue'])
    expect(t(risk('c', { kind: 'assumption', due: '2026-12-10' }))).toEqual(['soon', 'due today'])
    expect(t(risk('d', { kind: 'dependency', due: '2026-12-11' }))).toEqual(['soon', 'tomorrow'])
    expect(t(risk('e', { kind: 'decision', due: '2026-12-24' }))).toEqual(['soon', 'in 14 days'])
    expect(t(risk('f', { kind: 'decision', due: '2026-12-25' }))).toEqual(['later', 'in 15 days'])
    expect(t(risk('g', { due: '2026-12-08' }))).toEqual(['live', 'window open 2 days'])
    expect(t(risk('h', { due: '2026-12-10' }))).toEqual(['soon', 'window opens today'])
    // Closed entries and undated ones have no countdown.
    expect(t(risk('i', { kind: 'issue', due: '2026-12-01', closed: '2026-12-02' }))).toBeNull()
    expect(t(risk('j'))).toBeNull()
  })

  it("counts a risk whose window opened a while ago as not due soon, but an overdue deadline always", () => {
    expect(isDueSoon(risk('a', { due: '2026-11-01' }), asOf)).toBe(false)
    expect(isDueSoon(risk('b', { due: '2026-12-12' }), asOf)).toBe(true)
    expect(isDueSoon(risk('c', { kind: 'issue', due: '2026-01-01' }), asOf)).toBe(true)
  })

  it('sorts soonest first with undated entries last, in the log order', () => {
    const risks = [risk('none1'), risk('late', { due: '2027-01-01' }), risk('none2'), risk('early', { kind: 'issue', due: '2026-12-01' })]
    expect(byDate(risks).map((r) => r.id)).toEqual(['early', 'late', 'none1', 'none2'])
    expect(orderRisks(risks, 'due').map((r) => r.id)).toEqual(['early', 'late', 'none1', 'none2'])
  })

  it('records date changes in the history', () => {
    let r = editRisk(risk('a', { kind: 'decision' }), { due: '2026-12-14' }, '2026-12-10')
    r = editRisk(r, { due: '2026-12-18' }, '2026-12-11')
    expect(r.history?.map(describeChange)).toEqual(['Date: none → Dec 14, 2026', 'Date: Dec 14, 2026 → Dec 18, 2026'])
  })

  it('words the date for reports, shouting when overdue', () => {
    const tasks = [task('t1', '2026-12-20')]
    expect(reportDate(risk('a', { kind: 'decision', due: '2026-12-14' }), asOf)).toBe('decide by Dec 14, in 4 days')
    expect(reportDate(risk('b', { kind: 'issue', due: '2026-12-09' }), asOf)).toBe('resolve by Dec 9, 1 DAY OVERDUE')
    expect(reportDate(risk('c', { kind: 'dependency', task: 't1' }), asOf, tasks)).toBe('needed by Dec 20 for Task t1, in 10 days')
    expect(reportDate(risk('d', { due: '2027-01-15' }), asOf)).toBe('watch from Jan 15, 2027, in 36 days')
    expect(reportDate(risk('e'), asOf)).toBe('')
  })

  it('puts dated decisions first on the dashboard and lists other dates coming up', () => {
    const p = project([
      risk('undated', { kind: 'decision', impact: 'high' }),
      risk('soon', { kind: 'decision', impact: 'low', due: '2026-12-12' }),
      risk('dep', { kind: 'dependency', task: 't1' }),
      risk('issue', { kind: 'issue', due: '2026-12-08' }),
      risk('far', { kind: 'assumption', due: '2027-03-01' }),
      risk('watch', { due: '2026-12-15' }),
      risk('closed', { kind: 'issue', due: '2026-12-01', closed: '2026-12-02' }),
    ])
    const d = dashboard(p, asOf)
    expect(d.decisions.map((r) => r.id)).toEqual(['soon', 'dep', 'undated'])
    expect(d.raidDue.map((r) => r.id)).toEqual(['issue', 'watch'])
  })

  it('ranks every dashboard card by what matters soonest, then by severity', () => {
    const p = project([
      risk('big', { impact: 'high', likelihood: 90 }),
      risk('window open', { impact: 'low', likelihood: 20, due: '2026-11-01' }),
      risk('opens soon', { impact: 'low', likelihood: 20, due: '2026-12-15' }),
      risk('late issue', { kind: 'issue', impact: 'low', likelihood: 100, due: '2026-12-09' }),
      risk('far', { impact: 'high', likelihood: 30, due: '2027-06-01' }),
      risk('dec later', { kind: 'decision', impact: 'high', due: '2027-01-20' }),
      risk('dec late', { kind: 'decision', impact: 'low', due: '2026-12-01' }),
      risk('dep soon', { kind: 'dependency', impact: 'medium', task: 't1' }),
      risk('dec soon', { kind: 'decision', impact: 'medium', due: '2026-12-20' }),
      risk('dec undated', { kind: 'decision', impact: 'high' }),
      risk('i1', { kind: 'issue', impact: 'medium', likelihood: 100, due: '2026-12-12' }),
      risk('i2', { kind: 'issue', impact: 'high', likelihood: 100, due: '2026-12-12' }),
    ])
    const d = dashboard(p, asOf, { milestones: 5, tickets: 6, risks: 9, decisions: 5, raidDue: 9, lookahead: 14 })
    // Overdue, then due soon or a window open (soonest first, the more severe first on one day), then by severity.
    expect(d.risks.map((r) => r.id)).toEqual(['late issue', 'window open', 'i2', 'i1', 'opens soon', 'big', 'far'])
    // On the same day a decision comes before a dependency (the dependency follows Task t1's start, Dec 20).
    expect(d.decisions.map((r) => r.id)).toEqual(['dec late', 'dec soon', 'dep soon', 'dec later', 'dec undated'])
    expect(d.raidDue.map((r) => r.id)).toEqual(['late issue', 'i2', 'i1', 'opens soon'])
  })

  it('lists items due soon at the head of the RAID part of the status report', () => {
    const p = project([
      risk('Pick a vendor', { kind: 'decision', due: '2026-12-12' }),
      risk('Fix the lift', { kind: 'issue', due: '2026-12-08' }),
      risk('Later', { kind: 'issue', due: '2027-02-01' }),
    ], [task('t1', '2026-12-09')])
    const text = statusReport(p, { scope: '', asOf, raid: { issue: true, decision: true } })
    expect(text).toContain('RAID ITEMS DUE IN THE NEXT 14 DAYS\n• Issue: Fix the lift, resolve by Dec 8, 2 DAYS OVERDUE\n• Decision: Pick a vendor, decide by Dec 12, in 2 days\n\nISSUES')
    expect(text).toContain('• Later (medium impact, resolve by Feb 1, 2027, in 53 days)')
    // Types left out of the report are left out of the list too.
    expect(statusReport(p, { scope: '', asOf, raid: { issue: true } })).not.toContain('Pick a vendor')
  })

  it('keeps dates and waiting tasks through a save, dropping links to tasks that are gone', () => {
    const p = project([
      risk('a', { kind: 'decision', due: '2026-12-14' }),
      risk('b', { kind: 'dependency', task: 't1' }),
      risk('c', { kind: 'dependency', task: 'gone' }),
      risk('d', { due: 'soon' as string }),
    ])
    const state = parseBackup(JSON.stringify({ v: 3, current: 'p', projects: [p] }))
    if (typeof state === 'string') throw new Error(state)
    const back = state.projects[0].risks
    expect(back.map((r) => [r.due, r.task])).toEqual([['2026-12-14', undefined], [undefined, 't1'], [undefined, undefined], [undefined, undefined]])
  })

  it('gives the sample a date on each entry', () => {
    const { risks, tasks } = seedState(asOf).projects[0]
    expect(risks.every((r) => raidDate(r, tasks))).toBe(true)
    expect(risks.some((r) => raidTiming(r, asOf, tasks)?.state === 'overdue')).toBe(true)
  })
})
