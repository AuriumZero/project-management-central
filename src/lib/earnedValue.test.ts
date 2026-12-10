import { describe, expect, it } from 'vitest'
import { fromDay, toDay } from './dates'
import { earnedValue, figures, hasEarnedValue, indexState, plannedShare, programEarnedValue, pvCurve, scheduleVerdict, costVerdict } from './earnedValue'
import { takeBaseline } from './baseline'
import { seedState } from './storage'
import type { AppState, BudgetLine, Project, Task } from './types'

const START = toDay('2026-03-02')
const D = (n: number) => fromDay(START + n)
const task = (id: string, start: number, end: number, progress: number, extra: Partial<Task> = {}): Task =>
  ({ id, name: id, start: D(start), end: D(end), progress, deps: [], parentId: '', assignee: '', ...extra })
const line = (id: string, approved: number, spent: number, tasks?: string[]): BudgetLine =>
  ({ id, ref: `PO-${id}`, kind: 'po', vendor: '', approved, committed: 0, spent, ...(tasks ? { tasks } : {}) })
// Every day counts, so the arithmetic is easy to follow.
const project = (tasks: Task[], budget: BudgetLine[], extra: Partial<Project> = {}): Project =>
  ({ id: 'p', name: 'Test', key: 'T', description: '', tasks, tickets: [], risks: [], seq: 0, view: 'gantt', zoom: 'day', workWeek: 'all', budget, ...extra })

describe('earnedValue', () => {
  it('spreads a line over its tasks by length and earns by % complete', () => {
    // A runs 10 days and is half done; B runs 10 days after it, not started.
    const p = project([task('a', 0, 9, 50), task('b', 10, 19, 0)], [line('1', 10000, 6000, ['a', 'b'])])
    const ev = earnedValue(p, START + 4) // end of A's fifth day
    expect(ev.tasks.map((t) => [t.task.id, t.budget])).toEqual([['a', 5000], ['b', 5000]])
    expect(ev).toMatchObject({ bac: 10000, pv: 2500, ev: 2500, ac: 6000, cv: -3500, sv: 0 })
    expect(ev.spi).toBe(1)
    expect(ev.cpi).toBeCloseTo(0.4167, 4)
    expect(ev.eac).toBe(24000)
    expect(ev.vac).toBe(-14000)
    expect(ev.cost).toBe('poor')
    expect(ev.schedule).toBe('good')
    expect(ev.basis).toBe('current')
  })

  it('weights by length, lets a parent cover its subtasks, and spreads an unlinked line over the whole plan', () => {
    const p = project([
      task('ph', 0, 14, 0),
      task('a', 0, 4, 100, { parentId: 'ph' }),
      task('b', 5, 14, 0, { parentId: 'ph' }),
      task('m', 15, 15, 0, { milestone: true }),
    ], [line('1', 3000, 0, ['ph']), line('2', 1500, 0)])
    const ev = earnedValue(p, START + 30)
    const share = new Map(ev.tasks.map((t) => [t.task.id, t.budget]))
    // Line 1: a is 5 days, b is 10. Line 2 goes on the same two leaves; the milestone takes no time.
    expect(share.get('a')).toBe(1000 + 500)
    expect(share.get('b')).toBe(2000 + 1000)
    expect(share.has('m')).toBe(false)
    expect(ev.lines.map((l) => [l.tasks, l.wholePlan])).toEqual([[2, false], [2, true]])
    expect(ev.ev).toBe(1500)
    expect(ev.pv).toBe(4500)
  })

  it('plans against the baseline dates, so a slipped task shows as behind', () => {
    const tasks = [task('a', 0, 9, 50)]
    const baseline = takeBaseline([task('a', -5, 4, 0)], D(-10)) // was due to finish on day 4
    const ev = earnedValue(project(tasks, [line('1', 1000, 500, ['a'])], { baseline }), START + 4)
    expect(ev.basis).toBe('baseline')
    expect(ev.pv).toBe(1000)
    expect(ev.ev).toBe(500)
    expect(ev.spi).toBe(0.5)
    expect(ev.schedule).toBe('poor')
    // Half the work was planned by the end of day -1, five days ago.
    expect(ev.earnedSchedule).toEqual({ day: START - 1, behind: 5 })
    expect(scheduleVerdict(ev)).toBe('Behind schedule: 50% of the work planned by now is done, about 5 working days behind the plan.')
  })

  it('needs approved money and tasks to say anything', () => {
    expect(hasEarnedValue(earnedValue(project([], [line('1', 1000, 0)]), START))).toBe(false)
    const ev = earnedValue(project([task('a', 0, 1, 0)], [line('1', 1000, 0)]), START - 5)
    expect(ev.cpi).toBeNull()
    expect(ev.spi).toBeNull()
    expect(ev.eac).toBeNull()
    expect(costVerdict(ev)).toMatch(/Nothing spent yet/)
  })

  it('draws planned value rising to the budget', () => {
    const p = project([task('a', 0, 9, 0)], [line('1', 1000, 0, ['a'])])
    const ev = earnedValue(p, START)
    const curve = pvCurve(p, ev)
    expect(curve[0].pv).toBe(0)
    expect(curve[curve.length - 1].pv).toBe(1000)
    expect(curve.every((pt, i) => i === 0 || pt.pv >= curve[i - 1].pv)).toBe(true)
  })
})

describe('helpers', () => {
  it('spreads a task evenly over its working days', () => {
    expect(plannedShare(10, 19, 9, 'all')).toBe(0)
    expect(plannedShare(10, 19, 14, 'all')).toBe(0.5)
    expect(plannedShare(10, 19, 19, 'all')).toBe(1)
  })

  it('grades indices: 0.95 and up on track, under 0.85 poor', () => {
    expect([1.1, 0.95, 0.9, 0.85, 0.84, null].map(indexState)).toEqual(['good', 'good', 'watch', 'watch', 'poor', 'none'])
  })

  it('works out the to-complete index', () => {
    expect(figures(1000, 500, 400, 500).tcpi).toBeCloseTo(600 / 500)
  })
})

describe('the sample and the program', () => {
  it('works out the sample project, which has spent more than it has earned', () => {
    const asOf = toDay('2026-12-11')
    const ev = earnedValue(seedState(asOf).projects[0], asOf)
    expect(ev.bac).toBe(61000)
    expect(ev.ac).toBe(21600)
    expect(ev.basis).toBe('baseline')
    expect(ev.cost).toBe('watch')
    expect(ev.schedule).toBe('poor')
    expect(ev.earnedSchedule!.behind).toBe(2)
  })

  it('adds projects up before working out the indices', () => {
    const a = project([task('a', 0, 9, 100)], [line('1', 1000, 2000, ['a'])])
    const b = project([task('b', 0, 9, 0)], [line('2', 3000, 0, ['b'])], { id: 'q' })
    const state: AppState = { v: 3, current: 'p', projects: [a, b] }
    const p = programEarnedValue(state, START + 20)
    expect(p).toMatchObject({ bac: 4000, pv: 4000, ev: 1000, ac: 2000, cpi: 0.5, spi: 0.25 })
    expect(p.byProject).toHaveLength(2)
  })
})
