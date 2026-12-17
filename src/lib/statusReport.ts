import { finishVariance, formatVariance } from './baseline'
import { calendarOf, workdayOffset } from './calendar'
import type { Calendar } from './calendar'
import { projectWideTasks } from './critical'
import { formatDay, toDay } from './dates'
import { childrenOf } from './plan'
import { byDate, isDueSoon, reportDate } from './raidDates'
import { kindLabel, orderRisks, usesLikelihood } from './riskHistory'
import { flagText, isFlagged, isNoted, linesForTasks, money, refLabel, shareText, totals } from './budget'
import { lettersText, PROBLEM_TEXT, rowName, rowProblems, rowsInScope } from './raci'
import { STATUSES } from './types'
import { changeId, changeTotals, daysWaiting, impactText, orderChanges } from './changes'
import { costVerdict, earnedValue, hasEarnedValue, indexText, scheduleVerdict } from './earnedValue'
import type { EvFigures } from './earnedValue'
import type { Baseline, ChangeRequest, Project, Risk, RiskKind, Task, Ticket } from './types'

// A plain-text status update for a whole project or one parent task, ready to
// paste into an email or chat. Everything here is pure so it can be tested
// against a fixed "as of" day.

export type Health = 'auto' | 'on-track' | 'at-risk' | 'off-track'

/** Display names for each health. */
export const HEALTH_NAMES: Record<Exclude<Health, 'auto'>, string> = { 'on-track': 'On track', 'at-risk': 'At risk', 'off-track': 'Off track' }

export const HEALTHS: ReadonlyArray<readonly [Health, string]> = [
  ['auto', 'Work it out from the plan'],
  ['on-track', 'On track'],
  ['at-risk', 'At risk'],
  ['off-track', 'Off track'],
]

export interface ReportOptions {
  /** Id of the parent task to report on, or `''` for the whole project. */
  scope: string
  /** The day the report is written for, as a day number. */
  asOf: number
  health?: Health
  /** Your own highlights, decisions or asks, shown near the top. */
  summary?: string
  /** How many days ahead "Coming up" looks. */
  lookahead?: number
  tickets?: boolean
  /** Which RAID log types to list, each in its own section of open items. */
  raid?: Partial<Record<RiskKind, boolean>>
  /** Who owns or is affected by the work in scope, from the stakeholder register. */
  stakeholders?: boolean
  /** Who is responsible, accountable, consulted and informed, from the RACI matrix. */
  raci?: boolean
  /** Budget totals and the IO/PO lines that are over or close. */
  budget?: boolean
  /** CPI, SPI and the cost forecast for the whole project. */
  earnedValue?: boolean
  /** Change requests waiting for a decision, and those decided in the last 30 days. */
  changes?: boolean
}

/** Parent tasks a report can be scoped to, in plan order. */
export function reportScopes(project: Project): Task[] {
  const whole = projectWideTasks(project.tasks, project.name)
  return project.tasks.filter((t) => !whole.has(t.id) && childrenOf(project.tasks, t.id).length > 0)
}

/**
 * The parent task being worked on: the first one under way on `asOf`, else the
 * next to start, else the whole project (`''`).
 */
export function currentScope(project: Project, asOf: number): string {
  const scopes = reportScopes(project).filter((t) => {
    const kids = childrenOf(project.tasks, t.id)
    return !kids.every((k) => k.progress >= 100)
  })
  const now = scopes.find((t) => toDay(t.start) <= asOf && asOf <= toDay(t.end))
  if (now) return now.id
  const next = scopes.filter((t) => toDay(t.start) > asOf).sort((a, b) => toDay(a.start) - toDay(b.start))[0]
  return next?.id ?? ''
}

export type TaskState = 'done' | 'overdue' | 'in progress' | 'not started'
type Status = TaskState

/** Where a task stands on `asOf`: overdue once its finish has passed unfinished. */
export function statusOf(t: Task, asOf: number): Status {
  if (t.progress >= 100) return 'done'
  if (toDay(t.end) < asOf) return 'overdue'
  if (t.progress > 0 || toDay(t.start) <= asOf) return 'in progress'
  return 'not started'
}

const STATUS_TEXT: Record<Status, string> = {
  done: 'Done',
  overdue: 'Overdue',
  'in progress': 'In progress',
  'not started': 'Not started',
}

function scopeTasks(project: Project, scope: string): { parent: Task | undefined; tasks: Task[] } {
  const whole = projectWideTasks(project.tasks, project.name)
  const parent = scope ? project.tasks.find((t) => t.id === scope) : undefined
  if (parent) return { parent, tasks: [parent, ...childrenOf(project.tasks, parent.id)] }
  return { parent: undefined, tasks: project.tasks.filter((t) => !whole.has(t.id)) }
}

const isLeaf = (tasks: Task[], t: Task) => !tasks.some((c) => c.parentId === t.id)

function weightedProgress(tasks: Task[]): number {
  const len = (t: Task) => toDay(t.end) - toDay(t.start) + 1
  const total = tasks.reduce((s, t) => s + len(t), 0)
  return total ? Math.round(tasks.reduce((s, t) => s + len(t) * t.progress, 0) / total) : 0
}

/** The scope's baseline finish, or null without a baseline that covers it. */
function baselineSpan(tasks: Task[], baseline: Baseline | undefined): [number, number] | null {
  const dates = tasks.flatMap((t) => (baseline?.tasks[t.id] ? [baseline.tasks[t.id]] : []))
  if (!dates.length) return null
  return [Math.min(...dates.map((d) => toDay(d.start))), Math.max(...dates.map((d) => toDay(d.end)))]
}

function pickHealth(slip: number | null, overdue: Task[], lateMilestones: Task[]): { health: Exclude<Health, 'auto'>; why: string } {
  if (lateMilestones.length) {
    const n = lateMilestones.length
    return { health: 'off-track', why: `${n} milestone${n === 1 ? ' is' : 's are'} past due` }
  }
  if (slip !== null && slip > 5) return { health: 'off-track', why: `finishing ${slip} working days later than the baseline` }
  if (slip !== null && slip > 0) return { health: 'at-risk', why: `finishing ${slip} working day${slip === 1 ? '' : 's'} later than the baseline` }
  if (overdue.length) {
    const n = overdue.length
    return { health: 'at-risk', why: `${n} task${n === 1 ? ' is' : 's are'} past due` }
  }
  if (slip !== null && slip < 0) return { health: 'on-track', why: `finishing ${-slip} working day${slip === -1 ? '' : 's'} ahead of the baseline` }
  return { health: 'on-track', why: slip === 0 ? 'on the baseline finish date' : 'nothing is past due' }
}

export type ScheduleHealth = {
  health: Exclude<Health, 'auto'>
  /** Why, in a few words, e.g. `2 tasks are past due`. */
  why: string
  /** Completion of the lowest-level tasks, weighted by length, 0–100. */
  progress: number
  start: number
  end: number
  /** The same tasks' baseline start and finish, or null without a baseline. */
  baseline: [number, number] | null
  /** Working days the finish moved from the baseline (positive is later), or null. */
  slip: number | null
  /** Unfinished lowest-level tasks whose finish has passed. */
  overdue: Task[]
  /** Unfinished milestones whose date has passed. */
  lateMilestones: Task[]
}

/**
 * How the project (or one parent task, by `scope`) is doing on `asOf`: on
 * track, at risk or off track, judged from late milestones, slip from the
 * baseline and past-due tasks. Null when there are no tasks.
 */
export function scheduleHealth(project: Project, asOf: number, scope = ''): ScheduleHealth | null {
  const { tasks } = scopeTasks(project, scope)
  const leaves = tasks.filter((t) => isLeaf(project.tasks, t))
  if (!leaves.length) return null
  const start = Math.min(...leaves.map((t) => toDay(t.start)))
  const end = Math.max(...leaves.map((t) => toDay(t.end)))
  // Compared like for like: leaves now against leaves then.
  const baseline = baselineSpan(leaves, project.baseline) ?? baselineSpan(tasks, project.baseline)
  const slip = baseline ? workdayOffset(baseline[1], end, calendarOf(project)) : null
  const overdue = leaves.filter((t) => statusOf(t, asOf) === 'overdue')
  const lateMilestones = tasks.filter((t) => t.milestone && statusOf(t, asOf) === 'overdue')
  const { health, why } = pickHealth(slip, overdue, lateMilestones)
  return { health, why, progress: weightedProgress(leaves), start, end, baseline, slip, overdue, lateMilestones }
}

const HEALTH_TEXT: Record<Exclude<Health, 'auto'>, string> = { 'on-track': 'ON TRACK', 'at-risk': 'AT RISK', 'off-track': 'OFF TRACK' }

/** Builds the report text. */
export function statusReport(project: Project, opts: ReportOptions): string {
  const { asOf } = opts
  const cal: Calendar = calendarOf(project)
  const year = new Date(asOf * 86_400_000).getUTCFullYear()
  const day = (d: number) => formatDay(d, new Date(d * 86_400_000).getUTCFullYear() === year
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' })
  const range = (s: number, e: number) => (s === e ? day(s) : `${day(s)} – ${day(e)}`)
  const name = (t: Task) => t.name.trim() || 'Untitled task'
  const who = (t: Task) => (t.assignee.trim() ? ` (${t.assignee.trim()})` : '')
  const base = project.baseline

  const { parent, tasks } = scopeTasks(project, opts.scope)
  const leaves = tasks.filter((t) => isLeaf(project.tasks, t))
  const lines: string[] = []
  const section = (title: string, items: string[], empty?: string) => {
    if (!items.length && !empty) return
    lines.push('', title.toUpperCase())
    if (items.length) lines.push(...items.map((i) => `• ${i}`))
    else lines.push(empty!)
  }

  lines.push(`${project.name.trim() || 'Project'}${parent ? `: ${name(parent)}` : ''}`)
  lines.push(`Status report, ${formatDay(asOf, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}`)

  if (!leaves.length) {
    lines.push('', 'There are no tasks in the plan yet.')
    return lines.join('\n')
  }

  const auto = scheduleHealth(project, asOf, opts.scope)!
  const { start, end, slip, overdue, baseline: was } = auto
  const milestonesInScope = tasks.filter((t) => t.milestone)
  const chosen = opts.health && opts.health !== 'auto' ? opts.health : auto.health

  lines.push('')
  lines.push(`Overall: ${HEALTH_TEXT[chosen]}${opts.health && opts.health !== 'auto' ? '' : ` (${auto.why})`}`)
  lines.push(`Progress: ${auto.progress}% complete`)
  lines.push(`Schedule: ${range(start, end)}${was ? ` (baseline ${range(was[0], was[1])}, ${formatVariance(slip!)})` : ''}`)
  if (base) lines.push(base.name ? `Baseline: ${base.name}, saved ${day(toDay(base.saved))}` : `Baseline saved: ${day(toDay(base.saved))}`)

  const summary = opts.summary?.trim()
  if (summary) lines.push('', 'SUMMARY', summary)

  // Milestones: those in scope, or the project's own when a parent has none, so
  // a phase update still says when the big dates are.
  const projectMilestones = project.tasks.filter((t) => t.milestone)
  const milestones = milestonesInScope.length || !parent ? milestonesInScope : projectMilestones
  const milestoneLine = (t: Task) => {
    const v = finishVariance(t, base, cal)
    const at = toDay(t.end)
    const was = base?.tasks[t.id]
    const baseText = was ? ` (baseline ${day(toDay(was.end))}, ${formatVariance(v!)})` : base ? ' (not in the baseline)' : ''
    return `${name(t)}: ${day(at)}${baseText}. ${STATUS_TEXT[statusOf(t, asOf)]}`
  }
  section(milestonesInScope.length || !parent ? 'Milestones' : 'Project milestones',
    [...milestones].sort((a, b) => toDay(a.end) - toDay(b.end)).map(milestoneLine),
    parent ? undefined : 'No milestones in the plan.')

  // The schedule one level down: deliverables for the project, subtasks for a parent.
  const whole = projectWideTasks(project.tasks, project.name)
  const rows = parent
    ? childrenOf(project.tasks, parent.id)
    : tasks.filter((t) => !t.milestone && (!t.parentId || whole.has(t.parentId)))
  const scheduleLine = (t: Task) => {
    const s = toDay(t.start)
    const e = toDay(t.end)
    const was = base?.tasks[t.id]
    const v = finishVariance(t, base, cal)
    const baseText = was ? `, baseline ${range(toDay(was.start), toDay(was.end))} (${formatVariance(v!)})` : ''
    return `${name(t)}${who(t)}: ${range(s, e)}${baseText}. ${t.progress}%, ${STATUS_TEXT[statusOf(t, asOf)].toLowerCase()}`
  }
  section(parent ? 'Tasks' : 'Deliverables', rows.map(scheduleLine))

  if (base) {
    const changes: string[] = []
    for (const t of tasks) {
      // The header already compares the parent itself, and milestones have their own section.
      if (t === parent || (t.milestone && milestones.includes(t))) continue
      const was = base.tasks[t.id]
      if (!was) { changes.push(`${name(t)}: added since the baseline (${range(toDay(t.start), toDay(t.end))})`); continue }
      const s = toDay(t.start); const e = toDay(t.end)
      const ws = toDay(was.start); const we = toDay(was.end)
      if (s === ws && e === we) continue
      const parts: string[] = []
      if (s !== ws) parts.push(`start ${day(ws)} → ${day(s)}`)
      if (e !== we) parts.push(`finish ${day(we)} → ${day(e)}`)
      changes.push(`${name(t)}: ${parts.join(', ')} (${formatVariance(workdayOffset(we, e, cal))})`)
    }
    if (!parent) {
      const ids = new Set(project.tasks.map((t) => t.id))
      const removed = Object.keys(base.tasks).filter((id) => !ids.has(id)).length
      if (removed) changes.push(`${removed} task${removed === 1 ? '' : 's'} removed since the baseline`)
    }
    section('Changes from baseline', changes, 'No changes to dates since the baseline.')
  }

  const lookahead = opts.lookahead ?? 14
  const byEnd = (a: Task, b: Task) => toDay(a.end) - toDay(b.end)
  section('Past due', overdue.sort(byEnd).map((t) => `${name(t)}${who(t)}: was due ${day(toDay(t.end))}, ${t.progress}% complete`))
  section('In progress', leaves.filter((t) => statusOf(t, asOf) === 'in progress').sort(byEnd)
    .map((t) => `${name(t)}${who(t)}: ${t.progress}%, due ${day(toDay(t.end))}`))
  section(`Coming up in the next ${lookahead} days`, leaves
    .filter((t) => statusOf(t, asOf) === 'not started' && toDay(t.start) <= asOf + lookahead)
    .sort((a, b) => toDay(a.start) - toDay(b.start))
    .map((t) => `${name(t)}${who(t)}: starts ${day(toDay(t.start))}${t.milestone ? '' : `, due ${day(toDay(t.end))}`}`))
  section('Completed', leaves.filter((t) => t.progress >= 100).sort(byEnd)
    .map((t) => `${name(t)}${who(t)}: finished ${day(toDay(t.end))}`))

  if (opts.tickets) {
    const ids = new Set(tasks.map((t) => t.id))
    const open = project.tickets.filter((k) => k.status !== 'done' && (parent ? ids.has(k.taskId) : true))
    const label = (s: Ticket['status']) => STATUSES.find(([v]) => v === s)![1]
    const counts = STATUSES.filter(([s]) => s !== 'done')
      .map(([s, l]) => [l, open.filter((k) => k.status === s).length] as const)
      .filter(([, n]) => n > 0)
      .map(([l, n]) => `${n} ${l.toLowerCase()}`)
    // Worth naming: anything urgent, high priority, or past its due date.
    const notable = open
      .filter((k) => k.priority === 'urgent' || k.priority === 'high' || (k.due && toDay(k.due) < asOf))
      .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'))
      .map((k) => `${project.key}-${k.num} ${k.title.trim() || 'Untitled'} [${label(k.status)}, ${k.priority}${k.due ? `, due ${day(toDay(k.due))}${toDay(k.due) < asOf ? ', past due' : ''}` : ''}]`)
    lines.push('', 'OPEN TICKETS')
    lines.push(open.length ? `${open.length} open: ${counts.join(', ')}` : 'No open tickets.')
    if (notable.length) lines.push(...notable.map((n) => `• ${n}`))
  }

  if (opts.stakeholders && project.stakeholders?.length) {
    // A link to a parent covers its subtasks, so a subtask's parent counts too.
    const inScope = new Map(tasks.map((t) => [t.id, t]))
    const covers = (id: string) => inScope.has(id) || tasks.some((t) => t.parentId === id)
    const names = (ids: string[]) => ids.filter(covers).map((id) => name(inScope.get(id) ?? project.tasks.find((t) => t.id === id)!))
    const items = project.stakeholders.flatMap((st) => {
      const owns = names(st.owns)
      const affected = names(st.affectedBy.filter((id) => !st.owns.includes(id)))
      if (!owns.length && !affected.length) return []
      const parts = [owns.length && `owns ${owns.join(', ')}`, affected.length && `affected by ${affected.join(', ')}`].filter(Boolean)
      return [`${st.name.trim() || 'Unnamed'}${st.role.trim() ? ` (${st.role.trim()})` : ''}: ${parts.join('; ')}`]
    })
    section('Stakeholders', items)
  }

  if (opts.raci && project.raci?.rows.length) {
    // For a parent task, the rows for it and its subtasks; typed activities belong to the whole project.
    const raci = project.raci
    const rows = rowsInScope(raci, parent ? new Set(tasks.map((t) => t.id)) : null)
    section('RACI', rows.map((r) => {
      const problems = rowProblems(r, raci.roles)
      return `${rowName(r, project.tasks)}: ${lettersText(r, raci, project.stakeholders, '; ')}${problems.length ? ` [${problems.map((p) => PROBLEM_TEXT[p]).join(', ')}]` : ''}`
    }))
  }

  if (opts.budget && project.budget?.length) {
    // For a parent task, the lines that pay for it (or its subtasks), else the whole project's.
    const inScope = new Set(tasks.map((t) => t.id))
    const linked = parent ? linesForTasks(project, inScope) : []
    const funding = linked.length ? linked : project.budget
    section(linked.length ? 'Budget for this work' : 'Budget', budgetLines(funding))
  }

  if (opts.earnedValue && !parent) {
    const ev = earnedValue(project, asOf)
    if (hasEarnedValue(ev)) section('Earned value', evLines(ev))
  }

  if (opts.changes && project.changes?.length) {
    // For a parent task, only the changes that touch it.
    const ids = new Set(tasks.map((t) => t.id))
    const list = parent ? project.changes.filter((c) => c.tasks?.some((id) => ids.has(id))) : project.changes
    if (list.length) section('Change requests', changeLines(list, asOf, day))
  }

  // The RAID log, one section per type that was asked for, open items only:
  // risks and assumptions by impact × likelihood, issues, decisions and
  // dependencies by impact.
  const raid = opts.raid ?? {}
  const open = project.risks.filter((r) => !r.closed)
  const when = (r: Risk) => {
    const d = reportDate(r, asOf, project.tasks)
    return d ? `, ${d}` : ''
  }
  const line = (r: Risk, what: string) => `${r.name.trim() || 'Untitled'} (${what}${r.impact} impact${when(r)})${r.notes.trim() ? `: ${r.notes.trim()}` : ''}`
  // First, anything of those types whose date is past or within the look-ahead.
  const dueSoon = byDate(open.filter((r) => raid[r.kind] && isDueSoon(r, asOf, project.tasks, lookahead)), project.tasks)
  section(`RAID items due in the next ${lookahead} days`, dueSoon.map((r) => `${kindLabel(r.kind)}: ${r.name.trim() || 'Untitled'}, ${reportDate(r, asOf, project.tasks)}`))
  const RAID_SECTIONS: [RiskKind, string, (r: Risk) => string][] = [
    ['risk', 'Risks', (r) => `${r.likelihood}% likely, `],
    ['assumption', 'Assumptions', (r) => `${r.likelihood}% chance it proves wrong, `],
    ['issue', 'Issues', () => ''],
    ['decision', 'Decisions needed', () => ''],
    ['dependency', 'Dependencies', () => ''],
  ]
  for (const [kind, title, what] of RAID_SECTIONS) {
    if (!raid[kind]) continue
    const items = orderRisks(open.filter((r) => r.kind === kind), 'exposure')
    section(title, (usesLikelihood(kind) && kind !== 'issue' ? items : orderRisks(items, 'impact')).map((r) => line(r, what(r))), 'None open.')
  }

  return lines.join('\n')
}

/** The budget section: one line of totals, then each IO/PO line that is over, unfunded, fully committed or close. */
export function budgetLines(lines: NonNullable<Project['budget']>, label = refLabel): string[] {
  const t = totals(lines)
  const head = `${money(t.approved)} approved, ${money(t.spent)} spent, ${money(t.committed)} committed: ${t.remaining < 0 ? `${money(-t.remaining)} over` : `${money(t.remaining)} remaining`}${t.share === null ? '' : ` (${shareText(t)} used)`}`
  const flagged = lines
    .map((l) => ({ l, t: totals([l]) }))
    .filter((x) => isFlagged(x.t.state) || isNoted(x.t.state))
    .sort((a, b) => Number(isFlagged(b.t.state)) - Number(isFlagged(a.t.state)) || a.t.remaining - b.t.remaining)
    .map(({ l, t }) => `${label(l)}${l.vendor.trim() ? ` (${l.vendor.trim()})` : ''}: ${t.state === 'over' ? 'OVER BUDGET, ' : t.state === 'near' ? 'close to budget, ' : ''}${flagText(t)}`)
  return [head, ...flagged]
}

/** The earned value section: the two indices, the forecast, and the amounts behind them. */
export function evLines(ev: EvFigures & Parameters<typeof scheduleVerdict>[0]): string[] {
  const lower = (s: string) => s[0].toLowerCase() + s.slice(1).replace(/\.$/, '')
  return [
    `CPI ${indexText(ev.cpi)}${ev.cpi === null ? '' : ` (${lower(costVerdict(ev))})`}`,
    `SPI ${indexText(ev.spi)}${ev.spi === null ? '' : ` (${lower(scheduleVerdict(ev))})`}`,
    ...(ev.eac !== null && ev.vac !== null ? [`Forecast at completion ${money(ev.eac)} against a ${money(ev.bac)} budget: ${ev.vac < 0 ? `${money(-ev.vac)} over` : `${money(ev.vac)} under`}`] : []),
    `Planned ${money(ev.pv)}, earned ${money(ev.ev)}, spent ${money(ev.ac)}`,
  ]
}

/** The change request section: what's waiting, then what was decided in the last 30 days, then the running total. */
export function changeLines(changes: ChangeRequest[], asOf: number, day: (d: number) => string, prefix = ''): string[] {
  const title = (c: ChangeRequest) => `${prefix}${changeId(c)} ${c.title.trim() || 'Untitled change'} (${impactText(c)})`
  const t = changeTotals(changes)
  const ordered = orderChanges(changes)
  const waiting = ordered.filter((c) => c.status === 'proposed').map((c) => {
    const n = daysWaiting(c, asOf)
    return `Waiting for a decision: ${title(c)}${c.requester.trim() ? `, requested by ${c.requester.trim()}` : ''}, ${n} day${n === 1 ? '' : 's'} waiting`
  })
  const recent = ordered.filter((c) => c.status !== 'proposed' && c.decided && asOf - toDay(c.decided) <= 30).map((c) =>
    `${c.status === 'approved' ? 'Approved' : 'Rejected'} ${day(toDay(c.decided!))}${c.decidedBy ? ` by ${c.decidedBy}` : ''}: ${title(c)}${c.decision ? `. ${c.decision}` : ''}`)
  const total = t.approved.count ? [`Approved to date: ${t.approved.count} change${t.approved.count === 1 ? '' : 's'}, ${impactText(t.approved)}`] : []
  return [...waiting, ...recent, ...total]
}
