import { describe, expect, it } from 'vitest'
import { toDay } from './dates'
import { statusChoices, statusPatch, tidyStatus, workStatus } from './workStatus'
import type { Task } from './types'

const asOf = toDay('2026-12-02')
const task = (start: string, extra: Partial<Task> = {}): Task =>
  ({ id: 't', name: 't', start, end: start, progress: 0, deps: [], parentId: '', assignee: '', ...extra })

describe('workStatus', () => {
  it('follows the dates and % complete', () => {
    expect(workStatus(task('2026-12-10'), asOf)).toBe('scheduled')
    expect(workStatus(task('2026-12-02'), asOf)).toBe('not-started')
    expect(workStatus(task('2026-11-20', { progress: 30 }), asOf)).toBe('in-progress')
    expect(workStatus(task('2026-11-20', { progress: 100, status: 'on-hold' }), asOf)).toBe('complete')
  })

  it('honours a status set by hand', () => {
    expect(workStatus(task('2026-12-10', { status: 'in-progress' }), asOf)).toBe('in-progress')
    expect(workStatus(task('2026-11-20', { progress: 40, status: 'on-hold' }), asOf)).toBe('on-hold')
  })

  it('rolls a parent up from its subtasks', () => {
    const parent = task('2026-11-20', { id: 'p' })
    const kid = (id: string, extra: Partial<Task>) => task('2026-12-10', { id, parentId: 'p', ...extra })
    const of = (...kids: Task[]) => workStatus(parent, asOf, [parent, ...kids])
    expect(of(kid('a', {}), kid('b', {}))).toBe('scheduled')
    expect(of(kid('a', { start: '2026-12-01' }), kid('b', {}))).toBe('not-started')
    expect(of(kid('a', { progress: 100 }), kid('b', {}))).toBe('in-progress')
    expect(of(kid('a', { progress: 100 }), kid('b', { status: 'on-hold' }))).toBe('on-hold')
    expect(of(kid('a', { progress: 100 }), kid('b', { progress: 100 }))).toBe('complete')
  })
})

describe('changing status', () => {
  it('offers Scheduled before the start and Not started after it', () => {
    expect(statusChoices(task('2026-12-10'), asOf).map(([s]) => s)).toEqual(['scheduled', 'in-progress', 'on-hold', 'complete'])
    expect(statusChoices(task('2026-12-01'), asOf).map(([s]) => s)).toEqual(['not-started', 'in-progress', 'on-hold', 'complete'])
  })

  it('sets % complete to match', () => {
    const half = task('2026-11-20', { progress: 50 })
    const done = task('2026-11-20', { progress: 100 })
    expect(statusPatch(half, 'complete')).toEqual({ progress: 100, status: undefined })
    expect(statusPatch(half, 'on-hold')).toEqual({ progress: 50, status: 'on-hold' })
    expect(statusPatch(half, 'in-progress')).toEqual({ progress: 50, status: undefined })
    expect(statusPatch(half, 'not-started')).toEqual({ progress: 0, status: undefined })
    expect(statusPatch(done, 'in-progress')).toEqual({ progress: 0, status: 'in-progress' })
  })

  it('drops a hand-set status once % complete covers it', () => {
    expect(tidyStatus(task('2026-11-20', { progress: 100, status: 'on-hold' }))).not.toHaveProperty('status')
    expect(tidyStatus(task('2026-11-20', { progress: 10, status: 'in-progress' }))).not.toHaveProperty('status')
    expect(tidyStatus(task('2026-11-20', { progress: 10, status: 'on-hold' })).status).toBe('on-hold')
  })
})
