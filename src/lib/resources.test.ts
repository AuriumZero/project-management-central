import { describe, expect, it } from 'vitest'
import { toDay } from './dates'
import {
  assignments, capacityOf, describeOverload, loadOn, overloads, peopleIn, resources, taskOverloads, unassigned, weeklyLoad, weekStart, withCapacity,
} from './resources'
import { parseBackup } from './storage'
import type { AppState, Project, Task } from './types'
import { reducer } from '../state/reducer'

const task = (id: string, start: string, end: string, assignee: string, extra: Partial<Task> = {}): Task =>
  ({ id, name: id, start, end, progress: 0, deps: [], parentId: '', assignee, ...extra })
const project = (id: string, key: string, tasks: Task[]): Project =>
  ({ id, name: key, key, description: '', tasks, tickets: [], risks: [], seq: 0, view: 'gantt', zoom: 'day', workWeek: 'weekdays' })

// 2026-03-02 is a Monday.
const web = project('web', 'WEB', [
  task('design', '2026-03-02', '2026-03-06', 'Priya'),
  task('build', '2026-03-09', '2026-03-13', 'Alex, Priya', { allocation: 50 }),
  task('done', '2026-03-02', '2026-03-13', 'Priya', { progress: 100 }),
  task('launch', '2026-03-16', '2026-03-16', 'Priya', { milestone: true }),
  task('qa', '2026-03-16', '2026-03-20', ''),
])
const app = project('app', 'APP', [
  task('research', '2026-03-05', '2026-03-10', 'priya ', { allocation: 50 }),
])
const state: AppState = { v: 3, current: 'web', projects: [web, app] }

describe('peopleIn', () => {
  it('splits shared tasks and drops repeats and blanks', () => {
    expect(peopleIn('Priya')).toEqual(['Priya'])
    expect(peopleIn('Alex, Priya & Sam')).toEqual(['Alex', 'Priya', 'Sam'])
    expect(peopleIn(' Alex ;  alex , ')).toEqual(['Alex'])
    expect(peopleIn('')).toEqual([])
  })
})

describe('assignments', () => {
  it('books unfinished, assigned, lowest-level work that takes time', () => {
    const list = assignments(state.projects).map((a) => `${a.task.id}:${a.person}:${a.allocation}`)
    expect(list).toEqual(['design:Priya:100', 'build:Alex:50', 'build:Priya:50', 'research:priya:50'])
  })

  it('lists unfinished tasks nobody is on', () => {
    expect(unassigned(state.projects).map((x) => x.task.id)).toEqual(['qa'])
  })

  it('skips parents, which roll up from their subtasks', () => {
    const p = project('p', 'P', [task('parent', '2026-03-02', '2026-03-06', 'Sam'), task('kid', '2026-03-02', '2026-03-06', 'Sam', { parentId: 'parent' })])
    expect(assignments([p]).map((a) => a.task.id)).toEqual(['kid'])
  })
})

describe('resources', () => {
  it('matches names across projects whatever their case', () => {
    const rs = resources(state)
    expect(rs.map((r) => `${r.name}:${r.work.length}`)).toEqual(['Alex:1', 'Priya:3'])
  })

  it('counts load on working days only', () => {
    const priya = resources(state).find((r) => r.name === 'Priya')!
    expect(loadOn(priya.work, toDay('2026-03-04')).load).toBe(100)
    expect(loadOn(priya.work, toDay('2026-03-05')).load).toBe(150)
    // Saturday
    expect(loadOn(priya.work, toDay('2026-03-07')).load).toBe(0)
    expect(loadOn(priya.work, toDay('2026-03-09')).load).toBe(100)
  })
})

describe('overloads', () => {
  it('finds runs of over-booked days across projects, bridging weekends', () => {
    const list = overloads(state)
    expect(list).toHaveLength(1)
    const o = list[0]
    expect(o.person).toBe('Priya')
    expect([o.from, o.to]).toEqual([toDay('2026-03-05'), toDay('2026-03-06')])
    expect(o.peak).toBe(150)
    expect(o.days).toBe(2)
    expect(o.work.map((a) => a.task.id).sort()).toEqual(['design', 'research'])
    expect(describeOverload(o, 'web')).toBe('Priya is booked 150% (capacity 100%) Mar 5 – Mar 6: design, research (APP)')
  })

  it('a weekend between over-booked days does not split the run', () => {
    const p = project('p', 'P', [task('a', '2026-03-05', '2026-03-10', 'Sam'), task('b', '2026-03-05', '2026-03-10', 'Sam')])
    const [o] = overloads({ projects: [p] })
    expect([o.from, o.to, o.days]).toEqual([toDay('2026-03-05'), toDay('2026-03-10'), 4])
  })

  it('respects a lower or higher capacity', () => {
    expect(overloads({ ...state, people: [{ name: 'PRIYA', capacity: 150 }] })).toEqual([])
    const part = overloads({ ...state, people: [{ name: 'Alex', capacity: 40 }] })
    expect(part.map((o) => o.person)).toEqual(['Priya', 'Alex'])
  })

  it('only looks from a given day on', () => {
    expect(overloads(state, toDay('2026-03-09'))).toEqual([])
  })

  it('maps each task to the runs it is part of', () => {
    const byTask = taskOverloads(overloads(state))
    expect([...byTask.keys()].sort()).toEqual(['app::research', 'web::design'])
  })
})

describe('weeklyLoad', () => {
  it('gives each week its busiest day and the days over', () => {
    const priya = resources(state).find((r) => r.name === 'Priya')!
    const w = weekStart(toDay('2026-03-04'))
    expect(w).toBe(toDay('2026-03-02'))
    const [first, second, third] = weeklyLoad(priya.work, 100, [w, w + 7, w + 14])
    expect([first.peak, first.over]).toEqual([150, 2])
    expect([second.peak, second.over]).toEqual([100, 0])
    expect(third.peak).toBe(0)
  })
})

describe('capacity', () => {
  it('is full time unless set, and 100 clears it', () => {
    expect(capacityOf(state, 'Priya')).toBe(100)
    const people = withCapacity(undefined, 'Priya', 50)
    expect(people).toEqual([{ name: 'Priya', capacity: 50 }])
    expect(capacityOf({ people }, 'priya')).toBe(50)
    expect(withCapacity(people, 'PRIYA', 100)).toBeUndefined()
  })

  it('is set through the reducer, which keeps the rest of the state', () => {
    const next = reducer(state, { type: 'setCapacity', name: 'Alex', capacity: 60 })
    expect(next.people).toEqual([{ name: 'Alex', capacity: 60 }])
    expect(next.projects).toBe(state.projects)
    expect(reducer(next, { type: 'setCapacity', name: 'alex', capacity: 100 }).people).toBeUndefined()
  })

  it('survives a save and load, with allocations', () => {
    const saved = JSON.stringify({ ...state, people: [{ name: 'Alex', capacity: 60 }, { name: '', capacity: 10 }] })
    const loaded = parseBackup(saved) as AppState
    expect(loaded.people).toEqual([{ name: 'Alex', capacity: 60 }])
    expect(loaded.projects[0].tasks.find((t) => t.id === 'build')!.allocation).toBe(50)
    expect(loaded.projects[0].tasks.find((t) => t.id === 'design')!.allocation).toBeUndefined()
  })
})
