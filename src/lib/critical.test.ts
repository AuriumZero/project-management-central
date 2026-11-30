import { describe, expect, it } from 'vitest'
import { criticalTasks, slack } from './critical'
import { schedule } from './plan'
import type { Dependency, Task } from './types'

const task = (id: string, start: string, end: string, deps: Dependency[] = [], extra: Partial<Task> = {}): Task =>
  ({ id, name: id, start, end, progress: 0, deps, parentId: '', assignee: '', ...extra })
const fs = (id: string, lag = 0): Dependency => ({ id, type: 'FS', lag })

// 2026-10-05 is a Monday.
describe('critical path', () => {
  it('finds the longest chain and the slack on the shorter one', () => {
    const plan = schedule([
      task('a', '2026-10-05', '2026-10-07'), // 3 days
      task('b', '2026-10-05', '2026-10-09', [fs('a')]), // 5 days, the long branch
      task('c', '2026-10-05', '2026-10-05', [fs('a')]), // 1 day
      task('d', '2026-10-05', '2026-10-05', [fs('b'), fs('c')], { milestone: true }),
    ], 'weekdays')
    expect([...criticalTasks(plan, 'weekdays')].sort()).toEqual(['a', 'b', 'd'])
    expect(slack(plan, 'weekdays').get('c')).toBe(4)
  })

  it('counts slack in working days across a weekend', () => {
    const plan = schedule([task('a', '2026-10-05', '2026-10-09'), task('b', '2026-10-08', '2026-10-08')], 'weekdays')
    // b finishes Thursday; the project finishes Friday.
    expect(slack(plan, 'weekdays').get('b')).toBe(1)
    expect(slack(plan, 'all').get('b')).toBe(1)
    const later = schedule([task('a', '2026-10-05', '2026-10-12'), task('b', '2026-10-08', '2026-10-08')], 'weekdays')
    expect(slack(later, 'weekdays').get('b')).toBe(2) // Fri, Mon
  })

  it('follows start-to-start and finish-to-finish links with lag', () => {
    const plan = schedule([
      task('a', '2026-10-05', '2026-10-09'),
      task('b', '2026-10-05', '2026-10-06', [{ id: 'a', type: 'SS', lag: 1 }]),
      task('c', '2026-10-05', '2026-10-05', [{ id: 'b', type: 'FF', lag: 3 }]),
    ], 'weekdays')
    // b: Tue–Wed, c finishes 3 days after b (Mon 12th) and drives the finish.
    expect(plan.find((t) => t.id === 'c')).toMatchObject({ end: '2026-10-12' })
    expect([...criticalTasks(plan, 'weekdays')].sort()).toEqual(['a', 'b', 'c'])
  })

  it('marks a parent critical through its subtasks and links through parents', () => {
    const plan = schedule([
      task('p', '2026-10-05', '2026-10-05'),
      task('p1', '2026-10-05', '2026-10-06', [], { parentId: 'p' }),
      task('p2', '2026-10-05', '2026-10-07', [], { parentId: 'p' }),
      task('q', '2026-10-05', '2026-10-05', [fs('p')]),
    ], 'weekdays')
    const s = slack(plan, 'weekdays')
    expect(s.get('p2')).toBe(0)
    expect(s.get('p1')).toBe(1)
    expect(s.get('p')).toBe(0)
    expect(s.get('q')).toBe(0)
  })

  it('leaves finished tasks off the critical path', () => {
    const plan = schedule([
      task('a', '2026-10-05', '2026-10-06', [], { progress: 100 }),
      task('b', '2026-10-05', '2026-10-06', [fs('a')]),
    ], 'weekdays')
    expect([...criticalTasks(plan, 'weekdays')]).toEqual(['b'])
  })

  it('handles an empty plan', () => {
    expect(criticalTasks([], 'weekdays').size).toBe(0)
  })
})
