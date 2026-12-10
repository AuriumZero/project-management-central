import { formatDay, toDay } from './dates'
import type { Risk, RiskKind, Task } from './types'

// The one date that matters for each type of RAID entry, and how close it is.
// Pure, so the log, the dashboards and the reports all agree.

/** What the date means for each type. */
export const DATE_LABEL: Record<RiskKind, string> = {
  risk: 'Watch from',
  assumption: 'Check by',
  issue: 'Resolve by',
  decision: 'Decide by',
  dependency: 'Needed by',
}

/** Longer wording for tooltips. */
export const DATE_HINT: Record<RiskKind, string> = {
  risk: 'When the risk could start to hit (optional)',
  assumption: 'When it should be confirmed (optional)',
  issue: 'When it needs to be resolved',
  decision: 'When the decision has to be made, or work is held up',
  dependency: 'When it has to arrive. Link it to the task that waits on it and it follows that task\'s start',
}

/** Days ahead that count as "due soon" on the dashboards and in the log. */
export const SOON_DAYS = 14

/** A risk's date opens a window to watch; every other type's date is a deadline. */
export const isDeadline = (kind: RiskKind) => kind !== 'risk'

export interface RaidDate {
  /** Day number of the date. */
  day: number
  /** Whether it comes from the start of the dependency's waiting task, rather than a date typed in. */
  fromTask: boolean
}

/**
 * The entry's date: the one typed in, or for a dependency linked to a task and
 * with no date of its own, that task's start. Null when it has neither.
 */
export function raidDate(r: Risk, tasks: readonly Task[] = []): RaidDate | null {
  if (r.due) return { day: toDay(r.due), fromTask: false }
  if (r.kind === 'dependency' && r.task) {
    const t = tasks.find((x) => x.id === r.task)
    if (t) return { day: toDay(t.start), fromTask: true }
  }
  return null
}

/** The task a dependency is needed for, if it is linked to one that still exists. */
export const waitingTask = (r: Risk, tasks: readonly Task[]) => (r.kind === 'dependency' && r.task ? tasks.find((t) => t.id === r.task) : undefined)

/**
 * `overdue`: an open deadline that has passed. `live`: a risk whose watch
 * window has opened. `soon`: within `SOON_DAYS`. `later`: further off.
 */
export type DateState = 'overdue' | 'live' | 'soon' | 'later'

export interface RaidTiming extends RaidDate {
  /** Calendar days from `asOf` to the date: negative once it has passed. */
  days: number
  state: DateState
}

/** How close an open entry's date is. Null for closed entries and entries with no date. */
export function raidTiming(r: Risk, asOf: number, tasks: readonly Task[] = [], soon = SOON_DAYS): RaidTiming | null {
  if (r.closed) return null
  const date = raidDate(r, tasks)
  if (!date) return null
  const days = date.day - asOf
  const state: DateState = days < 0 ? (isDeadline(r.kind) ? 'overdue' : 'live') : days <= soon ? 'soon' : 'later'
  return { ...date, days, state }
}

const plural = (n: number) => `${n} day${n === 1 ? '' : 's'}`

/**
 * The countdown: `3 days overdue`, `due today`, `in 5 days`, `window open 2 days`.
 * A risk's window opening today reads `window opens today`.
 */
export function countdown(t: RaidTiming, kind: RiskKind): string {
  if (t.state === 'overdue') return `${plural(-t.days)} overdue`
  if (t.state === 'live') return `window open ${plural(-t.days)}`
  if (t.days === 0) return isDeadline(kind) ? 'due today' : 'window opens today'
  if (t.days === 1) return 'tomorrow'
  return `in ${plural(t.days)}`
}

/** `Decide by Dec 14`, with the year when it isn't `year`. */
export function dateText(kind: RiskKind, day: number, year?: number): string {
  const y = new Date(day * 86_400_000).getUTCFullYear()
  return `${DATE_LABEL[kind]} ${formatDay(day, year === undefined || y !== year ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' })}`
}

/**
 * Whether an open entry needs attention soon: a deadline that has passed or
 * falls within `soon` days, or a risk whose window opens within `soon` days
 * (a window that opened long ago isn't news).
 */
export function isDueSoon(r: Risk, asOf: number, tasks: readonly Task[] = [], soon = SOON_DAYS): boolean {
  const t = raidTiming(r, asOf, tasks, soon)
  return !!t && (t.state === 'overdue' || t.state === 'soon')
}

/** Soonest date first (overdue first of all); entries with no date keep their order at the end. */
export function byDate(risks: Risk[], tasks: readonly Task[] = []): Risk[] {
  const at = new Map(risks.map((r, i) => [r.id, i]))
  const key = (r: Risk) => raidDate(r, tasks)?.day ?? Infinity
  return [...risks].sort((a, b) => {
    const x = key(a)
    const y = key(b)
    return x === y ? at.get(a.id)! - at.get(b.id)! : x < y ? -1 : 1
  })
}

/**
 * The date for a report line: `decide by Dec 14, in 4 days`, or
 * `resolve by Dec 9, 1 DAY OVERDUE`. Empty when the entry has no date.
 */
export function reportDate(r: Risk, asOf: number, tasks: readonly Task[] = []): string {
  const t = raidTiming(r, asOf, tasks)
  if (!t) return ''
  const year = new Date(asOf * 86_400_000).getUTCFullYear()
  const when = countdown(t, r.kind)
  const task = t.fromTask ? waitingTask(r, tasks) : undefined
  const text = dateText(r.kind, t.day, year)
  return `${text[0].toLowerCase()}${text.slice(1)}${task ? ` for ${task.name.trim() || 'Untitled task'}` : ''}, ${t.state === 'overdue' ? when.toUpperCase() : when}`
}

const IMPACT_WEIGHT = { low: 1, medium: 2, high: 3 } as const
const KIND_ORDER: readonly RiskKind[] = ['risk', 'assumption', 'issue', 'decision', 'dependency']

/**
 * How bad it would be: impact × likelihood. Decisions and dependencies have
 * no likelihood, so they count as certain.
 */
export const severity = (r: Risk) =>
  IMPACT_WEIGHT[r.impact] * (r.kind === 'decision' || r.kind === 'dependency' ? 100 : r.likelihood)

/**
 * How pressing an open entry is: 0 a deadline that has passed, 1 a date within
 * `soon` days or a risk whose window is open, 2 a later date or none.
 */
export function urgencyTier(r: Risk, asOf: number, tasks: readonly Task[] = [], soon = SOON_DAYS): 0 | 1 | 2 {
  const t = raidTiming(r, asOf, tasks, soon)
  if (!t) return 2
  return t.state === 'overdue' ? 0 : t.state === 'later' ? 2 : 1
}

/** An entry with the plan its dates are read against, so entries from several projects can be ranked together. */
export interface Placed { r: Risk; tasks: readonly Task[] }

/**
 * Orders by what matters soonest: overdue first, then due soon (each soonest
 * date first, the more severe first on the same day), then the rest by
 * severity, sooner dates first on a tie. Then RAID order (decisions before
 * dependencies), and ties after that keep the order given.
 */
export function compareUrgency(asOf: number, soon = SOON_DAYS) {
  return (a: Placed, b: Placed): number => {
    const ta = urgencyTier(a.r, asOf, a.tasks, soon)
    const tb = urgencyTier(b.r, asOf, b.tasks, soon)
    if (ta !== tb) return ta - tb
    const da = raidDate(a.r, a.tasks)?.day ?? Infinity
    const db = raidDate(b.r, b.tasks)?.day ?? Infinity
    const byDay = da === db ? 0 : da < db ? -1 : 1
    const bySeverity = severity(b.r) - severity(a.r)
    const byKind = KIND_ORDER.indexOf(a.r.kind) - KIND_ORDER.indexOf(b.r.kind)
    return (ta < 2 ? byDay || bySeverity : bySeverity || byDay) || byKind
  }
}

/** Entries of one project ranked by `compareUrgency`. */
export function byUrgency(risks: Risk[], asOf: number, tasks: readonly Task[] = [], soon = SOON_DAYS): Risk[] {
  const cmp = compareUrgency(asOf, soon)
  return risks.map((r, i) => ({ r, tasks, i })).sort((a, b) => cmp(a, b) || a.i - b.i).map((x) => x.r)
}
