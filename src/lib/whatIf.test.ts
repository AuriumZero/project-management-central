import { describe, expect, it } from 'vitest'
import { toDay } from './dates'
import { linkProgram } from './program'
import type { AppState, Project, Task } from './types'
import { compareTrial, describeAction, formatShift, slipTask, trialState, trialSummary } from './whatIf'
import { reducer } from '../state/reducer'

const task = (id: string, start: string, end: string, extra: Partial<Task> = {}): Task =>
  ({ id, name: id.toUpperCase(), start, end, progress: 0, deps: [], parentId: '', assignee: '', ...extra })
const fs = (id: string) => ({ id, type: 'FS' as const, lag: 0 })
const project = (id: string, key: string, tasks: Task[], extra: Partial<Project> = {}): Project =>
  ({ id, name: key, key, description: '', tasks, tickets: [], risks: [], seq: 0, view: 'gantt', zoom: 'day', workWeek: 'weekdays', ...extra })

// 2026-03-02 is a Monday. A then B set the finish; C runs alongside with slack.
const plan = project('p', 'WEB', [
  task('a', '2026-03-02', '2026-03-06'),
  task('b', '2026-03-09', '2026-03-13', { deps: [fs('a')] }),
  task('c', '2026-03-02', '2026-03-03'),
  task('m', '2026-03-16', '2026-03-16', { milestone: true, deps: [fs('b'), fs('c')] }),
], { baseline: { saved: '2026-02-27', tasks: { m: { start: '2026-03-16', end: '2026-03-16' } } } })
// Another project waits on the milestone.
const other = project('q', 'APP', [task('x', '2026-03-17', '2026-03-20', { waitsOn: [{ project: 'p', task: 'm', lag: 0 }] })])
const state: AppState = linkProgram({ v: 3, current: 'p', projects: [plan, other] })

describe('slipTask', () => {
  it('moves the start by working days and can lengthen the task', () => {
    const changes = slipTask(plan, 'c', 3, 2)
    expect(changes.map((c) => c.label)).toEqual(['Slip C by 3 working days', 'Lengthen C to 4 working days'])
    const p = trialState(state, changes).projects[0]
    expect(p.tasks.find((t) => t.id === 'c')).toMatchObject({ start: '2026-03-05', end: '2026-03-10' })
  })

  it('does nothing for zero, and never lengthens a milestone', () => {
    expect(slipTask(plan, 'c', 0, 0)).toEqual([])
    expect(slipTask(plan, 'm', 0, 3)).toEqual([])
    expect(slipTask(plan, 'nope', 2, 0)).toEqual([])
  })
})

describe('compareTrial', () => {
  it('reports no change for an empty trial', () => {
    const r = compareTrial(state, state)
    expect(r.days).toBe(0)
    expect(r.moved).toEqual([])
    expect(r.critical).toBe(3)
  })

  it('a slip inside the slack moves nothing else', () => {
    const r = compareTrial(state, trialState(state, slipTask(plan, 'c', 5, 0)))
    expect(r.days).toBe(0)
    expect(r.moved.map((m) => m.task.id)).toEqual(['c'])
    expect(r.nowCritical).toEqual([])
    expect(r.others).toEqual([])
  })

  it('a slip past the slack moves the finish, the critical path and the projects waiting', () => {
    const after = trialState(state, slipTask(plan, 'c', 9, 0))
    const r = compareTrial(state, after)
    expect([r.before, r.after]).toEqual([toDay('2026-03-16'), toDay('2026-03-17')])
    expect(r.days).toBe(1)
    expect(r.baseline).toEqual({ before: 0, after: 1 })
    expect(r.nowCritical.map((t) => t.id)).toEqual(['c'])
    expect(r.noLongerCritical.map((t) => t.id).sort()).toEqual(['a', 'b'])
    expect(r.moved.map((m) => [m.task.id, m.finish])).toEqual([['c', 9], ['m', 1]])
    expect(r.others.map((o) => [o.project.key, o.days])).toEqual([['APP', 1]])
    // The real plan is untouched.
    expect(state.projects[0].tasks.find((t) => t.id === 'm')!.start).toBe('2026-03-16')
    expect(trialSummary(slipTask(plan, 'c', 9, 0), r)).toContain('Finish: Mar 16 → Mar 17 (1 working day later).')
  })

  it('applies as one step that matches the preview', () => {
    const changes = slipTask(plan, 'b', 2, 1)
    const applied = reducer(state, { type: 'batch', actions: changes.map((c) => c.action) })
    expect(applied.projects).toEqual(trialState(state, changes).projects)
  })
})

describe('describeAction', () => {
  it('names edits made on the chart', () => {
    expect(describeAction({ type: 'updateTask', id: 'a', patch: { start: '2026-03-04' } }, plan)).toBe('Move A to start Mar 4')
    expect(describeAction({ type: 'updateTask', id: 'a', patch: { days: 7 } }, plan)).toBe('Make A 7 working days')
    expect(describeAction({ type: 'shiftTask', id: 'b', start: 2, end: 2 }, plan)).toBe('Drag B')
    expect(describeAction({ type: 'addLink', from: 'c', to: 'b' }, plan)).toBe('Link C to B')
  })

  it('formats shifts', () => {
    expect([formatShift(2), formatShift(-1), formatShift(0)]).toEqual(['2 working days later', '1 working day earlier', 'no change'])
  })
})
