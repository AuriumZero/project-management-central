import { finishVariance } from './baseline'
import type { Calendar } from './calendar'
import { formatDay, toDay } from './dates'
import type { Baseline, Task } from './types'

/** Warnings for one task: past its finish, or finishing later than the baseline. */
export interface TaskFlags {
  /** Calendar days since an unfinished task was due, or null. */
  overdue: number | null
  /** Working days an unfinished task now finishes after its baseline finish, or null. */
  slip: number | null
}

export const NO_FLAGS: TaskFlags = { overdue: null, slip: null }

export function taskFlags(task: Task, asOf: number, baseline: Baseline | undefined, cal: Calendar): TaskFlags {
  if (task.progress >= 100) return NO_FLAGS
  const end = toDay(task.end)
  const variance = finishVariance(task, baseline, cal)
  return {
    overdue: end < asOf ? asOf - end : null,
    slip: variance !== null && variance > 0 ? variance : null,
  }
}

export const hasFlags = (f: TaskFlags) => f.overdue !== null || f.slip !== null

const days = (n: number, unit = 'day') => `${n} ${unit}${n === 1 ? '' : 's'}`

/** A sentence for tooltips and screen readers. */
export function describeFlags(task: Task, f: TaskFlags, baseline: Baseline | undefined): string {
  const parts: string[] = []
  if (f.overdue !== null) parts.push(`Overdue: was due ${formatDay(toDay(task.end))}, ${days(f.overdue)} ago, and is ${task.progress}% done`)
  if (f.slip !== null) {
    const was = baseline?.tasks[task.id]
    parts.push(`Slipped ${days(f.slip, 'working day')} from the baseline${was ? ` (was due ${formatDay(toDay(was.end))})` : ''}`)
  }
  return parts.join('. ')
}
