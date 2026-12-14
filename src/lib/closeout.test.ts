import { describe, expect, it } from 'vitest'
import { takeBaseline } from './baseline'
import { addWorkdays } from './calendar'
import {
  checklistOf, checklistProgress, checkState, closeProject, finalVariance, orderLessons, programLessons, reopenProject, STANDARD_CHECKLIST, tallyLessons, tickItem,
} from './closeout'
import { fromDay, toDay } from './dates'
import { parseBackup, seedState } from './storage'
import type { AppState, Lesson, Project, Task } from './types'

const ASOF = toDay('2026-12-14') // a Monday

const lesson = (id: string, kind: Lesson['kind'], area: Lesson['area'], logged: string, title = id): Lesson =>
  ({ id, title, kind, area, detail: '', action: '', by: '', logged })

function project(tasks: Task[], extra: Partial<Project> = {}): Project {
  return { id: 'p', name: 'P', key: 'P', description: '', tasks, tickets: [], risks: [], seq: 0, view: 'closeout', zoom: 'day', workWeek: 'weekdays', ...extra }
}
const task = (id: string, start: string, end: string, extra: Partial<Task> = {}): Task =>
  ({ id, name: id, start, end, progress: 100, deps: [], parentId: '', assignee: '', ...extra })

describe('closure checklist', () => {
  it('starts from the standard list and ticks steps off on a date', () => {
    const p = seedState(ASOF).projects[0]
    expect(checklistOf(p).map((i) => i.id)).toEqual(STANDARD_CHECKLIST.map((i) => i.id))
    const closeout = tickItem(p, 'handover', '2026-12-14')
    expect(closeout.checklist.find((i) => i.id === 'handover')!.done).toBe('2026-12-14')
    const ticked = { ...p, closeout }
    expect(checklistProgress(ticked)).toEqual({ done: 1, total: STANDARD_CHECKLIST.length })
    expect(tickItem(ticked, 'handover', null).checklist.find((i) => i.id === 'handover')!.done).toBeUndefined()
  })

  it('reads the standard steps from the project data', () => {
    const p = seedState(ASOF).projects[0]
    expect(checkState(p, 'tickets')).toMatchObject({ ok: false, view: 'board' })
    expect(checkState(p, 'tickets').text).toMatch(/^\d+ tickets? still open$/)
    expect(checkState(p, 'raid').text).toBe('6 RAID items still open')
    expect(checkState(p, 'changes').text).toBe('2 change requests waiting')
    expect(checkState(p, 'budget')).toMatchObject({ ok: false, text: '$24,100 committed but not yet spent' })
    expect(checkState(p, 'lessons')).toMatchObject({ ok: false, text: 'No lessons logged yet' })
    const done = { ...p, tickets: p.tickets.map((t) => ({ ...t, status: 'done' as const })), lessons: [lesson('l', 'keep', 'process', '2026-12-01')] }
    expect(checkState(done, 'tickets')).toMatchObject({ ok: true, text: 'No open tickets' })
    expect(checkState(done, 'lessons')).toMatchObject({ ok: true, text: '1 lesson logged' })
  })

  it('closes and reopens, keeping the checklist and note', () => {
    const p = seedState(ASOF).projects[0]
    const closed = { ...p, closeout: closeProject({ ...p, closeout: tickItem(p, 'team', '2026-12-10') }, '2026-12-12', '  Live and handed to IT ops. ') }
    expect(closed.closeout).toMatchObject({ closed: '2026-12-12', summary: 'Live and handed to IT ops.' })
    const reopened = reopenProject(closed)
    expect(reopened.closed).toBeUndefined()
    expect(reopened.summary).toBe('Live and handed to IT ops.')
    expect(reopened.checklist.find((i) => i.id === 'team')!.done).toBe('2026-12-10')
  })
})

describe('final variance', () => {
  it('compares start, finish, duration, milestones and task finishes with the baseline', () => {
    const tasks = [
      task('a', '2026-11-02', '2026-11-06'),
      task('b', '2026-11-09', '2026-11-13'),
      task('m', '2026-11-13', '2026-11-13', { milestone: true }),
    ]
    const baseline = takeBaseline(tasks, '2026-11-01')
    // b finished 3 working days late, the milestone 3 late, and c was added later and isn't finished.
    const late = (t: Task) => ({ ...t, end: fromDay(addWorkdays(toDay(t.end), 3, 'weekdays')) })
    const now = [tasks[0], late(tasks[1]), late(tasks[2]), task('c', '2026-11-16', '2026-11-18', { progress: 50 })]
    const v = finalVariance(project(now, { baseline }), baseline)!
    expect(v.startSlip).toBe(0)
    expect(v.finishSlip).toBe(3) // b and c end Nov 18; the baseline ended Nov 13
    expect(v.duration).toBe(13)
    expect(v.plannedDuration).toBe(10)
    expect([v.late, v.onTime, v.early, v.added, v.unfinished]).toEqual([2, 1, 0, 1, 1])
    expect(v.slips.map((s) => [s.task.id, s.finish])).toEqual([['b', 3], ['m', 3]])
    expect(v.milestones.map((m) => [m.task.id, m.finish])).toEqual([['m', 3]])
  })

  it('works without a baseline', () => {
    const v = finalVariance(project([task('a', '2026-11-02', '2026-11-06')]), undefined)!
    expect(v.finishSlip).toBeNull()
    expect(v.added).toBe(1)
    expect(finalVariance(project([]), undefined)).toBeNull()
  })

  it('counts budget and approved changes in the sample', () => {
    const p = seedState(ASOF).projects[0]
    const v = finalVariance(p, p.baseline)!
    expect(v.budget).toMatchObject({ approved: 61000 })
    expect(v.approvedChanges).toEqual({ count: 1, cost: 3000, days: 2 })
  })
})

describe('lessons learned', () => {
  it('orders newest first and tallies areas', () => {
    const list = [lesson('a', 'keep', 'process', '2026-12-01'), lesson('b', 'change', 'vendors', '2026-12-05'), lesson('c', 'change', 'vendors', '2026-11-20')]
    expect(orderLessons(list).map((l) => l.id)).toEqual(['b', 'a', 'c'])
    expect(tallyLessons(list)).toEqual([{ area: 'vendors', keep: 0, change: 2 }, { area: 'process', keep: 1, change: 0 }])
  })

  it('rolls lessons and close-out up across the program', () => {
    const base = seedState(ASOF).projects[0]
    const state: AppState = {
      v: 3, current: 'a',
      projects: [
        { ...base, id: 'a', lessons: [lesson('a1', 'change', 'vendors', '2026-12-01')], closeout: closeProject(base, '2026-12-10', '') },
        { ...project([]), id: 'b', lessons: [lesson('b1', 'change', 'vendors', '2026-12-03'), lesson('b2', 'keep', 'communication', '2026-12-02')] },
      ],
    }
    const r = programLessons(state)
    expect(r.lessons.map((x) => x.lesson.id)).toEqual(['b1', 'b2', 'a1'])
    expect(r.areas[0]).toEqual({ area: 'vendors', keep: 0, change: 2, projects: 2 })
    expect(r.projects.map((p) => [p.project.id, p.closed ?? null, p.lessons])).toEqual([['a', '2026-12-10', 1], ['b', null, 2]])
  })

  it('survives a save and load', () => {
    const base = seedState(ASOF)
    const p = base.projects[0]
    const state: AppState = { ...base, projects: [{ ...p, lessons: [lesson('x', 'keep', 'tools', '2026-12-01', 'Good')], closeout: closeProject({ ...p, closeout: tickItem(p, 'tickets', '2026-12-02') }, '2026-12-03', 'Done') }] }
    const loaded = parseBackup(JSON.stringify(state)) as AppState
    expect(loaded.projects[0].lessons).toEqual(state.projects[0].lessons)
    expect(loaded.projects[0].closeout).toEqual(state.projects[0].closeout)
    const junk = parseBackup(JSON.stringify({ ...state, projects: [{ ...p, lessons: [{ kind: 'nope', area: 'nope' }], closeout: { checklist: 'no' } }] })) as AppState
    expect(junk.projects[0].lessons![0]).toMatchObject({ kind: 'change', area: 'process', title: '' })
    expect(junk.projects[0].closeout).toBeUndefined()
  })
})
