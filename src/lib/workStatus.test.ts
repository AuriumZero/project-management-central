import { describe, expect, it } from 'vitest'
import { toDay } from './dates'
import { statusPatch, tidyStatus, workStatus } from './workStatus'
import type { Task } from './types'

const asOf = toDay('2026-12-02')
const task = (start: string, extra: Partial<Task> = {}): Task =>
  ({ id: 't', name: 't', start, end: start, progress: 0, deps: [], parentId: '', assignee: '', ...extra })

describe('workStatus', () => {
  it('follows the dates and % complete until a status is picked', () => {
    expect(workStatus(task('2026-12-10'), asOf)).toBe('scheduled')
    expect(workStatus(task('2026-12-02'), asOf)).toBe('not-started')
    expect(workStatus(task('2026-11-20', { progress: 30 }), asOf)).toBe('in-progress')
    expect(workStatus(task('2026-11-20', { progress: 100 }), asOf)).toBe('complete')
  })

  it('shows the status you picked', () => {
    expect(workStatus(task('2026-12-10', { status: 'in-progress' }), asOf)).toBe('in-progress')
    expect(workStatus(task('2026-11-20', { status: 'scheduled' }), asOf)).toBe('scheduled')
    expect(workStatus(task('2026-12-10', { status: 'not-started' }), asOf)).toBe('not-started')
    expect(workStatus(task('2026-11-20', { progress: 40, status: 'on-hold' }), asOf)).toBe('on-hold')
  })

  it('rolls a parent up from its subtasks', () => {
    const parent = task('2026-11-20', { id: 'p' })
    const kid = (id: string, extra: Partial<Task>) => task('2026-12-10', { id, parentId: 'p', ...extra })
    const of = (...kids: Task[]) => workStatus(parent, asOf, [parent, ...kids])
    expect(of(kid('a', {}), kid('b', {}))).toBe('scheduled')
    expect(of(kid('a', { status: 'not-started' }), kid('b', {}))).toBe('not-started')
    expect(of(kid('a', { progress: 100 }), kid('b', {}))).toBe('in-progress')
    expect(of(kid('a', { progress: 100 }), kid('b', { status: 'on-hold' }))).toBe('on-hold')
    expect(of(kid('a', { progress: 100 }), kid('b', { progress: 100 }))).toBe('complete')
  })
})

describe('picking a status', () => {
  it('sets % complete to match', () => {
    const half = task('2026-11-20', { progress: 50 })
    const done = task('2026-11-20', { progress: 100 })
    expect(statusPatch(half, 'complete')).toEqual({ progress: 100, status: undefined })
    expect(statusPatch(half, 'on-hold')).toEqual({ progress: 50, status: 'on-hold' })
    expect(statusPatch(half, 'in-progress')).toEqual({ progress: 50, status: 'in-progress' })
    expect(statusPatch(half, 'scheduled')).toEqual({ progress: 0, status: 'scheduled' })
    expect(statusPatch(done, 'in-progress')).toEqual({ progress: 0, status: 'in-progress' })
  })

  it('keeps the status in step when % complete changes', () => {
    expect(tidyStatus(task('2026-11-20', { progress: 100, status: 'on-hold' }))).not.toHaveProperty('status')
    expect(tidyStatus(task('2026-11-20', { progress: 10, status: 'scheduled' })).status).toBe('in-progress')
    expect(tidyStatus(task('2026-11-20', { progress: 10, status: 'on-hold' })).status).toBe('on-hold')
    expect(tidyStatus(task('2026-11-20', { progress: 0, status: 'scheduled' })).status).toBe('scheduled')
  })
})
