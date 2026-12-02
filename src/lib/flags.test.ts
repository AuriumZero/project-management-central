import { describe, expect, it } from 'vitest'
import { takeBaseline } from './baseline'
import { toDay } from './dates'
import { describeFlags, hasFlags, taskFlags } from './flags'
import type { Task } from './types'

const asOf = toDay('2026-12-02') // a Wednesday
const task = (start: string, end: string, extra: Partial<Task> = {}): Task =>
  ({ id: 't', name: 't', start, end, progress: 0, deps: [], parentId: '', assignee: '', ...extra })

describe('taskFlags', () => {
  it('flags an unfinished task past its finish', () => {
    const t = task('2026-11-23', '2026-11-27', { progress: 40 })
    const f = taskFlags(t, asOf, undefined, 'weekdays')
    expect(f).toEqual({ overdue: 5, slip: null })
    expect(describeFlags(t, f, undefined)).toBe('Overdue: was due Nov 27, 5 days ago, and is 40% done')
  })

  it('does not flag a task due today or one that is done', () => {
    expect(hasFlags(taskFlags(task('2026-12-01', '2026-12-02'), asOf, undefined, 'weekdays'))).toBe(false)
    expect(hasFlags(taskFlags(task('2026-11-01', '2026-11-05', { progress: 100 }), asOf, undefined, 'weekdays'))).toBe(false)
  })

  it('flags a finish later than the baseline in working days', () => {
    const t = task('2026-12-07', '2026-12-14')
    const base = takeBaseline([task('2026-12-03', '2026-12-10')], '2026-11-20')
    const f = taskFlags(t, asOf, base, 'weekdays')
    expect(f).toEqual({ overdue: null, slip: 2 })
    expect(describeFlags(t, f, base)).toBe('Slipped 2 working days from the baseline (was due Dec 10)')
    // Earlier than the baseline is fine.
    expect(taskFlags(task('2026-12-03', '2026-12-08'), asOf, base, 'weekdays').slip).toBeNull()
  })
})
