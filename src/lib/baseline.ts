import { workdayOffset } from './calendar'
import type { Calendar } from './calendar'
import { toDay } from './dates'
import type { Baseline, ISODate, Task } from './types'

/** A snapshot of every task's dates. */
export function takeBaseline(tasks: Task[], saved: ISODate): Baseline {
  return { saved, tasks: Object.fromEntries(tasks.map((t) => [t.id, { start: t.start, end: t.end }])) }
}

/**
 * How many working days a task finishes after (positive) or before (negative)
 * its baseline finish, or null when the baseline doesn't have it.
 */
export function finishVariance(task: Task, baseline: Baseline | undefined, cal: Calendar): number | null {
  const was = baseline?.tasks[task.id]
  if (!was) return null
  return workdayOffset(toDay(was.end), toDay(task.end), cal)
}

/** `+3d late`, `2d early` or `on track`. */
export function formatVariance(days: number): string {
  if (days > 0) return `${days}d late`
  if (days < 0) return `${-days}d early`
  return 'on track'
}
