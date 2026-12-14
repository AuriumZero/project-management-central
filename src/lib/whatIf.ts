import { addWorkdays, calendarOf, workdayOffset } from './calendar'
import { criticalTasks } from './critical'
import { formatDay, fromDay, toDay } from './dates'
import { childrenOf, duration, projectSummary } from './plan'
import type { AppState, Project, Task } from './types'
import { currentProject, reducer } from '../state/reducer'
import type { Action } from '../state/reducer'

// Schedule what-if: changes are tried out as a list of ordinary reducer
// actions played over the real plan, so the preview schedules exactly as the
// real change would, links to other projects included. Nothing is saved
// until the list is applied as one step.

/** One change tried out, with what to call it in the list. */
export interface TrialChange {
  action: Action
  label: string
}

const name = (t: Task | undefined) => t?.name.trim() || 'Untitled task'
const short = (day: number) => formatDay(day, { month: 'short', day: 'numeric' })
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * The changes that slip a task: its start moves `delay` working days later
 * (a parent moves with its subtasks) and its length grows by `extra` working
 * days. Negative numbers pull it in. Returns nothing when there's nothing to do.
 */
export function slipTask(project: Project, taskId: string, delay: number, extra: number): TrialChange[] {
  const task = project.tasks.find((t) => t.id === taskId)
  if (!task) return []
  const cal = calendarOf(project)
  const out: TrialChange[] = []
  const parent = childrenOf(project.tasks, task.id).length > 0
  if (delay) {
    const start = fromDay(addWorkdays(toDay(task.start), delay, cal))
    out.push({ action: { type: 'updateTask', id: task.id, patch: { start } }, label: `${delay > 0 ? 'Slip' : 'Pull in'} ${name(task)} by ${plural(Math.abs(delay), 'working day')}` })
  }
  if (extra && !parent && !task.milestone) {
    const days = Math.max(1, duration(task, cal) + extra)
    out.push({ action: { type: 'updateTask', id: task.id, patch: { days } }, label: `${extra > 0 ? 'Lengthen' : 'Shorten'} ${name(task)} to ${plural(days, 'working day')}` })
  }
  return out
}

/** Words for an edit made on the chart or in the task dialog while trying things out. */
export function describeAction(action: Action, project: Project): string {
  const task = (id: string) => project.tasks.find((t) => t.id === id)
  switch (action.type) {
    case 'updateTask': {
      const { start, end, days, deps, assignee, name: newName } = action.patch
      const t = name(task(action.id))
      if (start) return `Move ${t} to start ${short(toDay(start))}`
      if (end) return `Move ${t}'s finish to ${short(toDay(end))}`
      if (days) return `Make ${t} ${plural(days, 'working day')}`
      if (deps) return `Change ${t}'s predecessors`
      if (assignee !== undefined) return `Assign ${t} to ${assignee || 'nobody'}`
      if (newName) return `Rename ${t} to ${newName}`
      return `Edit ${t}`
    }
    case 'shiftTask': return action.start === action.end ? `Drag ${name(task(action.id))}` : `Resize ${name(task(action.id))}`
    case 'saveTask': return task(action.task.id) ? `Edit ${name(action.task)}` : `Add ${name(action.task)}`
    case 'addLink': return `Link ${name(task(action.from))} to ${name(task(action.to))}`
    case 'deleteTask': return `Delete ${name(task(action.id))}`
    case 'unpinTask': return `Let ${name(task(action.id))} follow its predecessors`
    case 'batch': return `Paste into ${plural(action.actions.length, 'row')}`
    default: return 'Change the plan'
  }
}

/** Actions that only change what's on screen; they act on the real plan, not the trial. */
export const VIEW_ACTIONS = new Set<Action['type']>(['selectProject', 'openProgram', 'setView', 'setZoom', 'toggleCollapse'])

/** The plan with the trial changes made, scheduled as they would be for real. */
export function trialState(state: AppState, changes: readonly TrialChange[]): AppState {
  return changes.reduce((s, c) => reducer(s, c.action), state)
}

/** One task that moves, in working days (positive is later). */
export interface Moved {
  task: Task
  start: number
  finish: number
}

/** A project whose finish the trial changes. */
export interface ProjectShift {
  project: Project
  before: number
  after: number
  /** Working days later (positive) or earlier, on that project's calendar. */
  days: number
}

export interface WhatIfResult {
  /** Finish of the project, now and with the changes; null with no tasks. */
  before: number | null
  after: number | null
  /** Working days the finish moves. */
  days: number
  /** Working days the finish would be from the baseline's, now and with the changes. */
  baseline: { before: number; after: number } | null
  /** Unfinished tasks that join or leave the critical path. */
  nowCritical: Task[]
  noLongerCritical: Task[]
  /** Critical tasks with the changes. */
  critical: number
  /** Tasks whose dates change, biggest slip first. */
  moved: Moved[]
  /** Other projects in the program whose finish moves. */
  others: ProjectShift[]
}

const finishOf = (p: Project) => projectSummary(p.tasks)?.end ?? null

/** What the trial does to the current project's finish, its critical path, and the rest of the program. */
export function compareTrial(before: AppState, after: AppState): WhatIfResult {
  const was = currentProject(before)!
  const now = after.projects.find((p) => p.id === was.id) ?? was
  const cal = calendarOf(now)
  const b = finishOf(was)
  const a = finishOf(now)
  const days = b !== null && a !== null ? workdayOffset(b, a, cal) : 0
  const baseEnds = was.baseline ? Object.values(was.baseline.tasks).map((d) => toDay(d.end)) : []
  const baseEnd = baseEnds.length ? Math.max(...baseEnds) : null
  const baseline = baseEnd !== null && b !== null && a !== null
    ? { before: workdayOffset(baseEnd, b, cal), after: workdayOffset(baseEnd, a, cal) }
    : null

  const critBefore = criticalTasks(was.tasks, calendarOf(was), undefined, was.name)
  const critAfter = criticalTasks(now.tasks, cal, undefined, now.name)
  // A parent is critical through its subtasks, so list the lowest-level tasks only.
  const leaf = (t: Task) => !childrenOf(now.tasks, t.id).length
  const nowCritical = now.tasks.filter((t) => leaf(t) && critAfter.has(t.id) && !critBefore.has(t.id))
  const noLongerCritical = now.tasks.filter((t) => leaf(t) && critBefore.has(t.id) && !critAfter.has(t.id))

  const old = new Map(was.tasks.map((t) => [t.id, t]))
  const moved: Moved[] = now.tasks.flatMap((t) => {
    const o = old.get(t.id)
    if (!o || (o.start === t.start && o.end === t.end) || !leaf(t)) return []
    return [{ task: t, start: workdayOffset(toDay(o.start), toDay(t.start), cal), finish: workdayOffset(toDay(o.end), toDay(t.end), cal) }]
  }).sort((x, y) => y.finish - x.finish || y.start - x.start)

  const others: ProjectShift[] = after.projects.flatMap((p) => {
    const q = before.projects.find((x) => x.id === p.id)
    if (!q || p.id === was.id) return []
    const pb = finishOf(q)
    const pa = finishOf(p)
    if (pb === null || pa === null || pb === pa) return []
    return [{ project: p, before: pb, after: pa, days: workdayOffset(pb, pa, calendarOf(p)) }]
  })

  return { before: b, after: a, days, baseline, nowCritical, noLongerCritical, critical: [...critAfter].filter((id) => leaf(now.tasks.find((t) => t.id === id)!)).length, moved, others }
}

/** `+3 working days`, `2 working days earlier` or `no change`. */
export function formatShift(days: number): string {
  if (days > 0) return `${plural(days, 'working day')} later`
  if (days < 0) return `${plural(-days, 'working day')} earlier`
  return 'no change'
}

/** A description for a change request raised from the trial. */
export function trialSummary(changes: readonly TrialChange[], r: WhatIfResult): string {
  const effects = [
    r.before !== null && r.after !== null ? `Finish: ${short(r.before)} → ${short(r.after)} (${formatShift(r.days)}).` : '',
    r.nowCritical.length ? `Becomes critical: ${r.nowCritical.map(name).join(', ')}.` : '',
    ...r.others.map((o) => `${o.project.name.trim() || o.project.key} finishes ${short(o.before)} → ${short(o.after)} (${formatShift(o.days)}).`),
  ].filter(Boolean)
  return ['Tried out in the schedule what-if:', ...changes.map((c) => `- ${c.label}`), '', ...effects].join('\n').trim()
}
