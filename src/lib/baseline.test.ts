import { describe, expect, it } from 'vitest'
import { finishVariance, formatVariance, takeBaseline } from './baseline'
import type { Task } from './types'

const task = (id: string, start: string, end: string): Task =>
  ({ id, name: id, start, end, progress: 0, deps: [], parentId: '', assignee: '' })

describe('baseline', () => {
  it('snapshots dates and measures finish slip in working days', () => {
    const base = takeBaseline([task('a', '2026-10-05', '2026-10-09')], '2026-10-01')
    expect(base).toEqual({ saved: '2026-10-01', tasks: { a: { start: '2026-10-05', end: '2026-10-09' } } })
    // Friday to the next Tuesday is 2 working days late.
    expect(finishVariance(task('a', '2026-10-07', '2026-10-13'), base, 'weekdays')).toBe(2)
    expect(finishVariance(task('a', '2026-10-05', '2026-10-08'), base, 'weekdays')).toBe(-1)
    expect(finishVariance(task('b', '2026-10-05', '2026-10-08'), base, 'weekdays')).toBeNull()
    expect(finishVariance(task('a', '2026-10-05', '2026-10-08'), undefined, 'weekdays')).toBeNull()
  })

  it('describes the slip', () => {
    expect(formatVariance(3)).toBe('3d late')
    expect(formatVariance(-1)).toBe('1d early')
    expect(formatVariance(0)).toBe('on track')
  })
})
