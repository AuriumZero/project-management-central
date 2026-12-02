import { toDay } from './dates'
import type { Task } from './types'

/**
 * Where a task stands. Most of it follows from the dates and % complete:
 * Complete at 100%, In progress above 0%, and at 0% Scheduled while the start
 * is still ahead, Not started once it has come. In progress at 0% and On hold
 * are set by hand (`Task.status`).
 */
export type WorkStatus = 'not-started' | 'scheduled' | 'in-progress' | 'on-hold' | 'complete'

export const WORK_STATUSES: ReadonlyArray<readonly [WorkStatus, string]> = [
  ['not-started', 'Not started'],
  ['scheduled', 'Scheduled'],
  ['in-progress', 'In progress'],
  ['on-hold', 'On hold'],
  ['complete', 'Complete'],
]

export const WORK_STATUS_NAME = Object.fromEntries(WORK_STATUSES) as Record<WorkStatus, string>

function leafStatus(task: Task, asOf: number): WorkStatus {
  if (task.progress >= 100) return 'complete'
  if (task.status === 'on-hold') return 'on-hold'
  if (task.progress > 0 || task.status === 'in-progress') return 'in-progress'
  return toDay(task.start) > asOf ? 'scheduled' : 'not-started'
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

/** The statuses to offer for a task: Scheduled or Not started, whichever its start date allows. */
export function statusChoices(task: Task, asOf: number): ReadonlyArray<readonly [WorkStatus, string]> {
  const waiting: WorkStatus = toDay(task.start) > asOf ? 'scheduled' : 'not-started'
  return WORK_STATUSES.filter(([s]) => s !== (waiting === 'scheduled' ? 'not-started' : 'scheduled'))
}

/**
 * The change to make when a status is picked. Complete sets 100%; going back
 * from 100% to anything else starts again from 0%; otherwise % is kept.
 */
export function statusPatch(task: Task, to: WorkStatus): Pick<Task, 'progress' | 'status'> {
  const reopened = task.progress >= 100 ? 0 : task.progress
  switch (to) {
    case 'complete': return { progress: 100, status: undefined }
    case 'on-hold': return { progress: reopened, status: 'on-hold' }
    case 'in-progress': return { progress: reopened, status: reopened > 0 ? undefined : 'in-progress' }
    default: return { progress: 0, status: undefined }
  }
}

/** Drops a hand-set status that % complete now says for itself, or contradicts. */
export function tidyStatus(task: Task): Task {
  if (!('status' in task)) return task
  const stale = !task.status || task.progress >= 100 || (task.status === 'in-progress' && task.progress > 0)
  if (!stale) return task
  const { status: _status, ...rest } = task
  return rest
}
