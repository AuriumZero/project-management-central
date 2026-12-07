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
export function slack(tasks: Task[], cal: Calendar | ((t: Task) => Calendar), projectName = ''): Map<string, number> {
  // A program mixes projects on different calendars: each task counts days on its own.
  const c = typeof cal === 'function' ? cal : () => cal
  const result = new Map<string, number>()
  if (!tasks.length) return result
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const kids = (id: string) => childrenOf(tasks, id)
  const leaves = tasks.filter((t) => !kids(t.id).length)
  if (!leaves.length) return result
  // The finish the rest of the plan works back from. A task standing for the
  // whole project would just mirror it, so it doesn't set it.
  const whole = projectWideTasks(tasks, projectName)
  const drivers = leaves.filter((t) => !whole.has(t.id))
  const finish = Math.max(...(drivers.length ? drivers : leaves).map((t) => toDay(t.end)))
  const len = (t: Task) => Math.max(1, duration(t, c(t)))

  // Latest finish each lowest-level task can have without moving the project's finish.
  const lf = new Map(leaves.map((t) => [t.id, finish]))
  const ls = (t: Task) => (t.milestone ? lf.get(t.id)! : addWorkdays(lf.get(t.id)!, -(len(t) - 1), c(t)))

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
      const sc = c(succ)
      const sStart = ls(succ)
      const sFinish = lf.get(succ.id)!
      const fromStart = (latestStart: number) => (pred.milestone ? latestStart : addWorkdays(latestStart, len(pred) - 1, c(pred)))
      const bound =
        type === 'FS' ? addWorkdays(sStart, -(1 + lag), sc)
        : type === 'SS' ? fromStart(addWorkdays(sStart, -lag, sc))
        : type === 'FF' ? addWorkdays(sFinish, -lag, sc)
        : fromStart(addWorkdays(sFinish, -(lag - 1), sc))
      if (bound < lf.get(pred.id)!) {
        lf.set(pred.id, bound)
        changed = true
      }
    }
    if (!changed) break
  }

  for (const t of leaves) result.set(t.id, workdayOffset(toDay(t.end), lf.get(t.id)!, c(t)))
  for (const t of tasks) {
    const k = kids(t.id)
    if (k.length) result.set(t.id, Math.min(...k.map((c) => result.get(c.id) ?? Infinity)))
  }
  // Slack means nothing on a task that stands for the whole project.
  for (const id of whole) result.delete(id)
  return result
}

/**
 * Tasks that stand for the whole project rather than a piece of it, so they
 * never count as critical, just like row 0:
 * - a copy of the project row (ID 0), such as one imported from a file that
 *   listed the project as a task: a top-level task named after the project
 *   and linked to nothing, which would otherwise set a later finish and leave
 *   every real task with slack;
 * - the one top-level task when every other task is its subtask.
 */
export function projectWideTasks(tasks: Task[], projectName = ''): Set<string> {
  const ids = new Set<string>()
  if (tasks.length < 2) return ids
  const linked = new Set(tasks.flatMap((t) => (t.deps.length ? [t.id, ...t.deps.map((d) => d.id)] : [])))
  const same = (a: string) => !!projectName.trim() && a.trim().toLowerCase() === projectName.trim().toLowerCase()
  const tops = tasks.filter((t) => !t.parentId)
  for (const t of tops) {
    const parentOfAll = tops.length === 1 && tasks.every((x) => x.id === t.id || x.parentId === t.id)
    const projectCopy = same(t.name) && !t.milestone && !linked.has(t.id) && !childrenOf(tasks, t.id).length
    if (parentOfAll || projectCopy) ids.add(t.id)
  }
  return ids
}

/**
 * Ids of the tasks on the critical path: unfinished tasks with no slack. As in
 * Microsoft Project, a finished task can't delay anything, so it isn't
 * critical, and neither is a task that stands for the whole project.
 */
export function criticalTasks(tasks: Task[], cal: Calendar | ((t: Task) => Calendar), slackById = slack(tasks, cal), projectName = ''): Set<string> {
  const ids = new Set<string>()
  const whole = projectWideTasks(tasks, projectName)
  for (const t of tasks) if (t.progress < 100 && !whole.has(t.id) && (slackById.get(t.id) ?? 1) <= 0) ids.add(t.id)
  return ids
}
