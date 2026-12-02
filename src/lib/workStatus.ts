import { toDay } from './dates'
import type { Task } from './types'

/**
 * Where a task stands. You pick it in the Status column; until you do, it
 * follows the dates and % complete: Scheduled while the start is ahead, Not
 * started once it has come, In progress above 0%. Complete always means 100%.
 */
export type WorkStatus = 'not-started' | 'scheduled' | 'in-progress' | 'on-hold' | 'complete'

export const WORK_STATUSES: ReadonlyArray<readonly [WorkStatus, string]> = [
  ['scheduled', 'Scheduled'],
  ['not-started', 'Not started'],
  ['in-progress', 'In progress'],
  ['on-hold', 'On hold'],
  ['complete', 'Complete'],
]

export const WORK_STATUS_NAME = Object.fromEntries(WORK_STATUSES) as Record<WorkStatus, string>

/** What the dates and % complete say, for a task with no status picked. */
function impliedStatus(task: Task, asOf: number): WorkStatus {
  if (task.progress >= 100) return 'complete'
  if (task.progress > 0) return 'in-progress'
  return toDay(task.start) > asOf ? 'scheduled' : 'not-started'
}

function leafStatus(task: Task, asOf: number): WorkStatus {
  if (task.progress >= 100) return 'complete'
  return task.status ?? impliedStatus(task, asOf)
}

/** A task's status on `asOf`. A parent's comes from its subtasks. */
export function workStatus(task: Task, asOf: number, tasks: Task[] = []): WorkStatus {
  const kids = tasks.filter((t) => t.parentId === task.id)
  if (!kids.length) return leafStatus(task, asOf)
  const all = kids.map((k) => leafStatus(k, asOf))
  const open = all.filter((s) => s !== 'complete')
  if (!open.length) return 'complete'
  if (open.every((s) => s === 'on-hold')) return 'on-hold'
  // Some work done, or some under way: the parent is under way.
  if (open.length < all.length || open.includes('in-progress')) return 'in-progress'
  return open.includes('not-started') ? 'not-started' : 'scheduled'
}

/**
 * The change to make when a status is picked. Complete sets 100%. Scheduled
 * and Not started mean nothing is done yet, so they set 0%. In progress and
 * On hold keep the % unless the task was complete, which reopens it at 0%.
 */
export function statusPatch(task: Task, to: WorkStatus): Pick<Task, 'progress' | 'status'> {
  if (to === 'complete') return { progress: 100, status: undefined }
  const keep = to === 'in-progress' || to === 'on-hold'
  return { progress: keep && task.progress < 100 ? task.progress : 0, status: to }
}

/**
 * Keeps a picked status honest when % complete changes: 100% is Complete, and
 * work logged on a Scheduled or Not started task makes it In progress.
 */
export function tidyStatus(task: Task): Task {
  if (!('status' in task)) return task
  const keep = task.status && task.progress < 100
  if (keep && (task.progress === 0 || task.status === 'in-progress' || task.status === 'on-hold')) return task
  const { status: _status, ...rest } = task
  return keep ? { ...rest, status: 'in-progress' } : rest
}
