import { calendarOf, workdaysBetween } from './calendar'
import type { Calendar } from './calendar'
import { projectWideTasks } from './critical'
import { toDay } from './dates'
import { childrenOf } from './plan'
import type { AppState, BudgetLine, Project, Task } from './types'

// Earned value from the budget and the plan. Pure, and judged as of a day.
//
// Assumptions, also shown on the Earned value panel:
// - Budget at completion (BAC) is the approved amount of every budget line.
// - Each line's approved amount is spread over the tasks it pays for (a parent
//   covers its subtasks), weighted by each task's baselined length in working
//   days. A line linked to no task is spread over the whole plan the same way.
// - Planned value (PV) assumes each task's share is earned evenly over its
//   baselined working days. Tasks with no baseline dates use today's dates.
// - Earned value (EV) is each task's share times its % complete.
// - Actual cost (AC) is what has been spent (invoiced or paid). Committed money
//   isn't a cost until it's spent, so it doesn't count.

export interface EvTask {
  task: Task
  /** This task's share of the budget. */
  budget: number
  /** The dates PV is spread over: the baseline's, or today's plan's. */
  start: number
  end: number
  baselined: boolean
  /** Share of the work planned to be done by the as-of day, 0–1. */
  planned: number
  pv: number
  ev: number
}

export interface EvFigures {
  bac: number
  pv: number
  ev: number
  ac: number
  /** EV − AC: negative means the work done cost more than planned. */
  cv: number
  /** EV − PV: negative means less work is done than planned by now. */
  sv: number
  /** Cost performance index, EV / AC. Null before any spend. */
  cpi: number | null
  /** Schedule performance index, EV / PV. Null before any work was planned. */
  spi: number | null
  /** Estimate at completion, BAC / CPI: what the whole thing will cost at this efficiency. */
  eac: number | null
  /** Estimate to complete, EAC − AC. */
  etc: number | null
  /** Variance at completion, BAC − EAC: negative is the expected overrun. */
  vac: number | null
  /** To-complete performance index, (BAC − EV) / (BAC − AC): the efficiency needed on the rest to land on budget. */
  tcpi: number | null
}

export interface EvLine extends EvFigures {
  line: BudgetLine
  /** How many tasks the line's money is spread over. */
  tasks: number
  /** True when the line names no tasks, so it is spread over the whole plan. */
  wholePlan: boolean
}

export type EvState = 'good' | 'watch' | 'poor' | 'none'

export interface EarnedValue extends EvFigures {
  asOf: number
  tasks: EvTask[]
  lines: EvLine[]
  /** Where the PV dates came from. */
  basis: 'baseline' | 'current' | 'mixed'
  /** Lines with an approved amount but no tasks to spread it over. */
  unplaced: number
  cost: EvState
  schedule: EvState
  /**
   * Earned schedule: the day by which the plan expected the work done so far.
   * `behind` is the working days from it to the as-of day (negative is ahead).
   */
  earnedSchedule: { day: number; behind: number } | null
  /** Plan start and end over the baselined (or current) dates. */
  span: [number, number] | null
}

/** Index at or above this is on track. */
export const GOOD_INDEX = 0.95
/** Index below this is poor. */
export const POOR_INDEX = 0.85

export const EV_STATE_NAMES: Record<EvState, string> = { good: 'On track', watch: 'Watch', poor: 'Poor', none: 'Not enough data' }

export function indexState(i: number | null): EvState {
  if (i === null) return 'none'
  return i >= GOOD_INDEX ? 'good' : i >= POOR_INDEX ? 'watch' : 'poor'
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** The four EV numbers turned into indices and forecasts. */
export function figures(bac: number, pv: number, ev: number, ac: number): EvFigures {
  const cpi = ac > 0 ? ev / ac : null
  const spi = pv > 0 ? ev / pv : null
  const eac = cpi ? round2(bac / cpi) : null
  const tcpi = bac - ac > 0 ? (bac - ev) / (bac - ac) : null
  return {
    bac: round2(bac), pv: round2(pv), ev: round2(ev), ac: round2(ac),
    cv: round2(ev - ac), sv: round2(ev - pv),
    cpi, spi, eac,
    etc: eac === null ? null : round2(eac - ac),
    vac: eac === null ? null : round2(bac - eac),
    tcpi,
  }
}

/** The leaf tasks a line's money goes to: the tasks named, a parent's subtasks, or the whole plan. */
function leavesFor(project: Project, ids: string[] | undefined, whole: Set<string>): Task[] {
  const tasks = project.tasks
  const isLeaf = (t: Task) => !whole.has(t.id) && !childrenOf(tasks, t.id).length
  let picked: Task[]
  if (ids?.length) {
    const named = new Set(ids)
    picked = tasks.filter((t) => isLeaf(t) && (named.has(t.id) || named.has(t.parentId)))
  } else {
    picked = tasks.filter(isLeaf)
  }
  // Milestones take no time, so they only get money when nothing else is named.
  const work = picked.filter((t) => !t.milestone)
  return work.length ? work : picked
}

/** The dates a task's planned value is spread over: its baseline's, else its current ones. */
function plannedDates(task: Task, project: Project): { start: number; end: number; baselined: boolean } {
  const b = project.baseline?.tasks[task.id]
  return b ? { start: toDay(b.start), end: toDay(b.end), baselined: true } : { start: toDay(task.start), end: toDay(task.end), baselined: false }
}

/** Share of a task planned to be done by the end of `day`, spread evenly over its working days. */
export function plannedShare(start: number, end: number, day: number, cal: Calendar): number {
  if (day < start) return 0
  if (day >= end) return 1
  const total = workdaysBetween(start, end, cal)
  return total > 0 ? Math.min(1, workdaysBetween(start, day, cal) / total) : 1
}

/** A project's earned value as of a day. */
export function earnedValue(project: Project, asOf: number): EarnedValue {
  const cal = calendarOf(project)
  const whole = projectWideTasks(project.tasks, project.name)
  const lines = project.budget ?? []
  const shares = new Map<string, number>()
  const perLine: { line: BudgetLine; split: { task: Task; amount: number }[] }[] = []
  let unplaced = 0
  for (const line of lines) {
    const leaves = leavesFor(project, line.tasks, whole)
    if (!leaves.length) {
      if (line.approved > 0) unplaced++
      perLine.push({ line, split: [] })
      continue
    }
    const weights = leaves.map((t) => {
      const d = plannedDates(t, project)
      return t.milestone ? 1 : Math.max(1, workdaysBetween(d.start, d.end, cal))
    })
    const sum = weights.reduce((s, w) => s + w, 0)
    const split = leaves.map((task, i) => ({ task, amount: (line.approved * weights[i]) / sum }))
    for (const { task, amount } of split) shares.set(task.id, (shares.get(task.id) ?? 0) + amount)
    perLine.push({ line, split })
  }

  const tasks: EvTask[] = project.tasks.filter((t) => shares.has(t.id)).map((task) => {
    const d = plannedDates(task, project)
    const budget = shares.get(task.id)!
    const planned = plannedShare(d.start, d.end, asOf, cal)
    return { task, budget: round2(budget), ...d, planned, pv: round2(budget * planned), ev: round2((budget * Math.min(100, task.progress)) / 100) }
  })
  const byTask = new Map(tasks.map((t) => [t.task.id, t]))

  const bac = lines.reduce((s, l) => s + l.approved, 0)
  const ac = lines.reduce((s, l) => s + l.spent, 0)
  const pv = [...shares.entries()].reduce((s, [id, amount]) => s + amount * byTask.get(id)!.planned, 0)
  const ev = [...shares.entries()].reduce((s, [id, amount]) => s + (amount * Math.min(100, byTask.get(id)!.task.progress)) / 100, 0)
  const f = figures(bac, pv, ev, ac)

  const evLines: EvLine[] = perLine.map(({ line, split }) => {
    const lpv = split.reduce((s, x) => s + x.amount * byTask.get(x.task.id)!.planned, 0)
    const lev = split.reduce((s, x) => s + (x.amount * Math.min(100, x.task.progress)) / 100, 0)
    return { line, tasks: split.length, wholePlan: !line.tasks?.length, ...figures(line.approved, lpv, lev, line.spent) }
  })

  const baselined = tasks.filter((t) => t.baselined).length
  const span = tasks.length ? [Math.min(...tasks.map((t) => t.start)), Math.max(...tasks.map((t) => t.end))] as [number, number] : null
  const result: EarnedValue = {
    ...f,
    asOf,
    tasks,
    lines: evLines,
    basis: !tasks.length || baselined === tasks.length ? 'baseline' : baselined === 0 ? 'current' : 'mixed',
    unplaced,
    cost: indexState(f.cpi),
    schedule: indexState(f.spi),
    earnedSchedule: null,
    span,
  }
  result.earnedSchedule = earnedSchedule(result, cal)
  return result
}

/** Planned value at the end of `day`. */
export function pvAt(ev: Pick<EarnedValue, 'tasks'>, day: number, cal: Calendar): number {
  return ev.tasks.reduce((s, t) => s + t.budget * plannedShare(t.start, t.end, day, cal), 0)
}

/**
 * The latest day by which the plan expected no more than the work done so far:
 * how far behind (or ahead) the work is, in working days.
 */
function earnedSchedule(ev: EarnedValue, cal: Calendar): EarnedValue['earnedSchedule'] {
  if (!ev.span || ev.bac <= 0 || ev.pv <= 0) return null
  const [start, end] = ev.span
  let day = start - 1
  for (let d = start; d <= end; d++) {
    if (pvAt(ev, d, cal) <= ev.ev + 0.005) day = d
    else break
  }
  const behind = day <= ev.asOf ? workdaysBetween(day + 1, ev.asOf, cal) : -workdaysBetween(ev.asOf + 1, day, cal)
  return { day, behind }
}

/** Planned value through the plan, for the chart: one point per day, at most `max` points. */
export function pvCurve(project: Project, ev: EarnedValue, max = 120): { day: number; pv: number }[] {
  if (!ev.span) return []
  const cal = calendarOf(project)
  const [start, end] = [ev.span[0] - 1, Math.max(ev.span[1], ev.asOf)]
  const step = Math.max(1, Math.ceil((end - start) / max))
  const points: { day: number; pv: number }[] = []
  for (let d = start; d < end; d += step) points.push({ day: d, pv: round2(pvAt(ev, d, cal)) })
  points.push({ day: end, pv: round2(pvAt(ev, end, cal)) })
  return points
}

/** Whether earned value can be worked out: some approved budget and a plan to spread it over. */
export const hasEarnedValue = (ev: Pick<EarnedValue, 'bac' | 'tasks'>) => ev.bac > 0 && ev.tasks.length > 0

export interface ProgramEarnedValue extends EvFigures {
  byProject: { project: Project; ev: EarnedValue }[]
  cost: EvState
  schedule: EvState
}

/** Earned value added up across the program. Indices come from the sums, not an average of indices. */
export function programEarnedValue(state: AppState, asOf: number): ProgramEarnedValue {
  const byProject = state.projects.map((project) => ({ project, ev: earnedValue(project, asOf) }))
  const sum = (k: 'bac' | 'pv' | 'ev' | 'ac') => byProject.reduce((s, x) => s + x.ev[k], 0)
  const f = figures(sum('bac'), sum('pv'), sum('ev'), sum('ac'))
  return { ...f, byProject, cost: indexState(f.cpi), schedule: indexState(f.spi) }
}

/** `0.92`, or `–` when it can't be worked out. */
export const indexText = (i: number | null) => (i === null ? '–' : i.toFixed(2))

/** A sentence on cost performance. */
export function costVerdict(f: EvFigures): string {
  if (f.cpi === null) return 'Nothing spent yet, so cost performance can’t be measured.'
  const per = `$${f.cpi.toFixed(2)} of planned work done for every $1 spent`
  if (f.cpi >= 1) return `Under cost: ${per}.`
  return `Over cost: ${per}.`
}

/** A sentence on schedule performance, using earned schedule when there is one. */
export function scheduleVerdict(ev: Pick<EarnedValue, 'spi' | 'earnedSchedule'>): string {
  if (ev.spi === null) return 'No work was planned to be done by now.'
  const es = ev.earnedSchedule
  const days = es ? Math.abs(es.behind) : 0
  const tail = es && days ? `, about ${days} working day${days === 1 ? '' : 's'} ${es.behind > 0 ? 'behind' : 'ahead of'} the plan` : ''
  if (ev.spi >= 1) return `Ahead of or on schedule: ${Math.round(ev.spi * 100)}% of the work planned by now is done${tail}.`
  return `Behind schedule: ${Math.round(ev.spi * 100)}% of the work planned by now is done${tail}.`
}
