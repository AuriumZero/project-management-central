import { addWorkdays, workdayOffset } from './calendar'
import type { Calendar } from './calendar'
import { toDay } from './dates'
import { childrenOf, duration } from './plan'
import type { Task } from './types'

/**
 * Total slack for every task, in working days: how far it can slip before it
 * delays the project's finish. Works backwards from the last finish through
 * the links (the "backward pass" of the critical path method), on a plan that
 * `schedule()` has already placed. A parent gets its least slack subtask's.
 */
export function slack(tasks: Task[], cal: Calendar): Map<string, number> {
  const result = new Map<string, number>()
  if (!tasks.length) return result
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const kids = (id: string) => childrenOf(tasks, id)
  const leaves = tasks.filter((t) => !kids(t.id).length)
  if (!leaves.length) return result
  const finish = Math.max(...leaves.map((t) => toDay(t.end)))
  const len = (t: Task) => Math.max(1, duration(t, cal))

  // Latest finish each lowest-level task can have without moving the project's finish.
  const lf = new Map(leaves.map((t) => [t.id, finish]))
  const ls = (t: Task) => (t.milestone ? lf.get(t.id)! : addWorkdays(lf.get(t.id)!, -(len(t) - 1), cal))

  // Every link as lowest-level pairs. A link to a parent applies to each subtask.
  // A link from a parent's finish holds back every subtask (any of them can
  // push the finish out); one from its start, only the subtasks that start first.
  const pairs: { pred: Task; succ: Task; type: Task['deps'][number]['type']; lag: number }[] = []
  for (const t of tasks) {
    const succs = kids(t.id).length ? kids(t.id) : [t]
    for (const dep of t.deps) {
      const p = byId.get(dep.id)
      if (!p) continue
      const pk = kids(p.id)
      const usesFinish = dep.type === 'FS' || dep.type === 'FF'
      const preds = pk.length ? (usesFinish ? pk : pk.filter((k) => k.start === p.start)) : [p]
      for (const pred of preds) for (const succ of succs) pairs.push({ pred, succ, type: dep.type, lag: dep.lag })
    }
  }

  const limit = leaves.length * 4 + 10
  for (let pass = 0; pass < limit; pass++) {
    let changed = false
    for (const { pred, succ, type, lag } of pairs) {
      const sStart = ls(succ)
      const sFinish = lf.get(succ.id)!
      const fromStart = (latestStart: number) => (pred.milestone ? latestStart : addWorkdays(latestStart, len(pred) - 1, cal))
      const bound =
        type === 'FS' ? addWorkdays(sStart, -(1 + lag), cal)
        : type === 'SS' ? fromStart(addWorkdays(sStart, -lag, cal))
        : type === 'FF' ? addWorkdays(sFinish, -lag, cal)
        : fromStart(addWorkdays(sFinish, -(lag - 1), cal))
      if (bound < lf.get(pred.id)!) {
        lf.set(pred.id, bound)
        changed = true
      }
    }
    if (!changed) break
  }

  for (const t of leaves) result.set(t.id, workdayOffset(toDay(t.end), lf.get(t.id)!, cal))
  for (const t of tasks) {
    const k = kids(t.id)
    if (k.length) result.set(t.id, Math.min(...k.map((c) => result.get(c.id) ?? Infinity)))
  }
  return result
}

/**
 * Ids of the tasks on the critical path: unfinished tasks with no slack. As in
 * Microsoft Project, a finished task can't delay anything, so it isn't critical.
 */
export function criticalTasks(tasks: Task[], cal: Calendar, slackById = slack(tasks, cal)): Set<string> {
  const ids = new Set<string>()
  for (const t of tasks) if (t.progress < 100 && (slackById.get(t.id) ?? 1) <= 0) ids.add(t.id)
  return ids
}
