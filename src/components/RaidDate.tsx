import { countdown, dateText, raidTiming, waitingTask } from '../lib/raidDates'
import type { Risk, Task } from '../lib/types'

/**
 * An entry's key date and countdown for the dashboards, e.g. `Decide by Dec 14,
 * in 4 days`, red once overdue. Nothing when it has no date.
 */
export function DueNote({ risk, tasks, asOf }: { risk: Risk; tasks: readonly Task[]; asOf: number }) {
  const t = raidTiming(risk, asOf, tasks)
  if (!t) return null
  const year = new Date(asOf * 86_400_000).getUTCFullYear()
  const task = t.fromTask ? waitingTask(risk, tasks) : undefined
  return (
    <span className={`due-note ${t.state}`}>
      {dateText(risk.kind, t.day, year)}{task ? ` for ${task.name.trim() || 'Untitled task'}` : ''}, {countdown(t, risk.kind)}
    </span>
  )
}
