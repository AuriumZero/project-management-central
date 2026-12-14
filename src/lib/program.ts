import { finishVariance, formatVariance } from './baseline'
import { addWorkdays, calendarOf, workdayOffset } from './calendar'
import type { Calendar } from './calendar'
import { criticalTasks, projectWideTasks, slack } from './critical'
import { formatDay, toDay } from './dates'
import { childrenOf, schedule } from './plan'
import { flagText, isFlagged, isNoted, money, programBudget, refLabel, shareText } from './budget'
import { isDueSoon, raidDate, reportDate } from './raidDates'
import { isAwaited, kindLabel, orderRisks, usesLikelihood } from './riskHistory'
import { changeLines, HEALTH_NAMES, scheduleHealth, statusOf, statusReport } from './statusReport'
import { impactText, programChanges } from './changes'
import { hasEarnedValue, indexText, programEarnedValue } from './earnedValue'
import type { Health, ScheduleHealth } from './statusReport'
import type { AppState, CrossLink, Project, Risk, RiskKind, Task } from './types'

// A program is every project in one file. Projects stay independent until you
// link a task to a milestone in another project; nothing here guesses links.
// Everything is pure so it can be tested against a fixed day.

/** The program view appears once a file holds two or more projects. */
export const hasProgram = (state: AppState) => state.projects.length >= 2
export const programOpen = (state: AppState) => hasProgram(state) && !!state.program?.open
export const programName = (state: AppState) => state.program?.name.trim() || 'Program'

/** One id for a task anywhere in the program. */
export const nodeKey = (projectId: string, taskId: string) => `${projectId}::${taskId}`

/** The task a cross-project link points at, with its project. */
export function feederOf(state: AppState, link: CrossLink): { project: Project; task: Task } | null {
  const project = state.projects.find((p) => p.id === link.project)
  const task = project?.tasks.find((t) => t.id === link.task)
  return project && task ? { project, task } : null
}

const leavesOf = (tasks: Task[], id: string) => {
  const kids = childrenOf(tasks, id)
  return kids.length ? kids.map((k) => k.id) : [id]
}

function withoutWaits(task: Task): Task {
  const { waitsOn: _gone, ...rest } = task
  return rest
}

/**
 * Drops cross-project links that can't be scheduled: links to a missing
 * project or task, to the task's own project, repeats, and any link that
 * would close a loop through the projects. Links inside a project win, then
 * cross-project links first come, first served.
 */
export function sanitizeProgram(state: AppState): AppState {
  if (!state.projects.some((p) => p.tasks.some((t) => t.waitsOn))) return state
  const byId = new Map(state.projects.map((p) => [p.id, p]))
  const edges = new Map<string, Set<string>>()
  const add = (from: string[], to: string[]) => {
    for (const f of from) {
      const set = edges.get(f) ?? new Set<string>()
      to.forEach((s) => set.add(s))
      edges.set(f, set)
    }
  }
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>()
    const stack = [from]
    while (stack.length) {
      const n = stack.pop()!
      if (n === to) return true
      if (seen.has(n)) continue
      seen.add(n)
      stack.push(...(edges.get(n) ?? []))
    }
    return false
  }
  const keys = (p: Project, id: string) => leavesOf(p.tasks, id).map((t) => nodeKey(p.id, t))
  for (const p of state.projects) {
    for (const t of p.tasks) for (const d of t.deps) add(keys(p, d.id), keys(p, t.id))
  }

  let changed = false
  const projects = state.projects.map((p) => {
    let touched = false
    const tasks = p.tasks.map((t) => {
      if (!t.waitsOn) return t
      const kept: CrossLink[] = []
      for (const link of t.waitsOn) {
        const other = byId.get(link.project)
        const feeder = other?.tasks.find((x) => x.id === link.task)
        if (!other || other === p || !feeder || kept.some((k) => k.project === link.project && k.task === link.task)) continue
        const from = keys(other, feeder.id)
        const to = keys(p, t.id)
        if (from.some((f) => to.some((s) => f === s || reaches(s, f)))) continue
        add(from, to)
        kept.push(link)
      }
      if (kept.length && kept.length === t.waitsOn.length) return t
      touched = true
      return kept.length ? { ...t, waitsOn: kept } : withoutWaits(t)
    })
    if (!touched) return p
    changed = true
    return { ...p, tasks }
  })
  return changed ? { ...state, projects } : state
}

/** True when adding these links to the program would close a loop or point at nothing. */
export function programDropsLinks(state: AppState): boolean {
  const count = (s: AppState) => s.projects.reduce((n, p) => n + p.tasks.reduce((m, t) => m + (t.waitsOn?.length ?? 0), 0), 0)
  return count(sanitizeProgram(state)) < count(state)
}

/**
 * The earliest start that milestones in other projects allow, for each task in
 * `project` that waits on one: the working day after the milestone, plus lag,
 * counted on the waiting project's calendar.
 */
export function outsideStarts(state: AppState, project: Project): Map<string, number> {
  const cal = calendarOf(project)
  const result = new Map<string, number>()
  for (const t of project.tasks) {
    for (const link of t.waitsOn ?? []) {
      const feeder = feederOf(state, link)
      if (!feeder) continue
      const day = addWorkdays(toDay(feeder.task.end), 1 + link.lag, cal)
      result.set(t.id, Math.max(result.get(t.id) ?? -Infinity, day))
    }
  }
  return result
}

const sameTasks = (a: Task[], b: Task[]) => a.length === b.length && a.every((t, i) => t === b[i])
const crossLinks = (state: AppState) => state.projects.reduce((n, p) => n + p.tasks.reduce((m, t) => m + (t.waitsOn?.length ?? 0), 0), 0)

/**
 * Schedules across projects: each project that waits on another's milestone
 * is re-scheduled with those milestones as earliest starts, until nothing
 * moves. A slip in one project moves the tasks waiting on it in the others.
 */
export function linkProgram(input: AppState): AppState {
  let state = sanitizeProgram(input)
  const limit = crossLinks(state) + 2
  if (limit === 2) return state
  for (let pass = 0; pass < limit; pass++) {
    let changed = false
    const before = state
    const projects = state.projects.map((p) => {
      if (!p.tasks.some((t) => t.waitsOn?.length)) return p
      const tasks = schedule(p.tasks, calendarOf(p), outsideStarts(before, p))
      if (sameTasks(tasks, p.tasks)) return p
      changed = true
      return { ...p, tasks }
    })
    if (!changed) break
    state = { ...state, projects }
  }
  return state
}

/** A link from a milestone in one project to a task waiting in another. */
export interface ProgramLink {
  from: Project
  feeder: Task
  to: Project
  task: Task
  lag: number
  /** The earliest day the waiting task can start because of this milestone. */
  needed: number
  /** Working days the milestone can slip before it moves the waiting task. */
  slack: number
  /** Working days the milestone is behind (positive) or ahead of its project's baseline, or null. */
  slip: number | null
  state: LinkState
  /** Why, in a few words. */
  why: string
}

export type LinkState = 'delivered' | 'late' | 'slipping' | 'no-slack' | 'on-track'

export const LINK_STATE_NAMES: Record<LinkState, string> = {
  delivered: 'Delivered',
  late: 'Late',
  slipping: 'Slipping',
  'no-slack': 'No slack',
  'on-track': 'On track',
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const taskName = (t: Task) => t.name.trim() || 'Untitled task'

/** Every cross-project link with how it stands on `asOf`, in order of the milestone's date. */
export function programLinks(state: AppState, asOf: number): ProgramLink[] {
  const links: ProgramLink[] = []
  for (const to of state.projects) {
    const cal = calendarOf(to)
    for (const task of to.tasks) {
      for (const link of task.waitsOn ?? []) {
        const found = feederOf(state, link)
        if (!found) continue
        const { project: from, task: feeder } = found
        const needed = addWorkdays(toDay(feeder.end), 1 + link.lag, cal)
        const free = Math.max(0, workdayOffset(needed, toDay(task.start), cal))
        const slip = finishVariance(feeder, from.baseline, calendarOf(from))
        const late = statusOf(feeder, asOf) === 'overdue'
        const waiting = taskName(task)
        let st: LinkState
        let why: string
        if (feeder.progress >= 100) { st = 'delivered'; why = 'Milestone reached' }
        else if (late) {
          st = 'late'
          why = `Overdue by ${plural(asOf - toDay(feeder.end), 'day')}${free === 0 ? `, holding up ${waiting}` : ''}`
        } else if (slip !== null && slip > 0 && free === 0) {
          st = 'late'
          why = `${plural(slip, 'working day')} behind its baseline and pushing ${waiting} out`
        } else if (slip !== null && slip > 0) {
          st = 'slipping'
          why = `${plural(slip, 'working day')} behind its baseline, ${plural(free, 'day')} of slack left`
        } else if (free === 0 && task.progress < 100) {
          st = 'no-slack'
          why = `No slack: any slip moves ${waiting}`
        } else {
          st = 'on-track'
          why = `${plural(free, 'working day')} of slack`
        }
        links.push({ from, feeder, to, task, lag: link.lag, needed, slack: free, slip, state: st, why })
      }
    }
  }
  return links.sort((a, b) => toDay(a.feeder.end) - toDay(b.feeder.end) || a.from.name.localeCompare(b.from.name))
}

/**
 * Slack across the whole program, keyed by `nodeKey`: how far each task can
 * slip before it delays the program's last finish. Links between projects
 * count, so the critical path can run through several projects.
 */
export function programSlack(state: AppState): { slack: Map<string, number>; critical: Set<string> } {
  const cals = new Map<string, Calendar>()
  const tasks: Task[] = []
  const wholeById = new Map(state.projects.map((p) => [p.id, projectWideTasks(p.tasks, p.name)]))
  for (const p of state.projects) {
    const whole = wholeById.get(p.id)!
    const cal = calendarOf(p)
    for (const t of p.tasks) {
      if (whole.has(t.id)) continue
      const id = nodeKey(p.id, t.id)
      cals.set(id, cal)
      tasks.push({
        ...t,
        id,
        parentId: t.parentId && !whole.has(t.parentId) ? nodeKey(p.id, t.parentId) : '',
        deps: [
          ...t.deps.filter((d) => !whole.has(d.id)).map((d) => ({ ...d, id: nodeKey(p.id, d.id) })),
          ...(t.waitsOn ?? []).filter((l) => !wholeById.get(l.project)?.has(l.task))
            .map((l) => ({ id: nodeKey(l.project, l.task), type: 'FS' as const, lag: l.lag })),
        ],
      })
    }
  }
  const calOf = (t: Task) => cals.get(t.id) ?? 'weekdays'
  const bySlack = slack(tasks, calOf)
  return { slack: bySlack, critical: criticalTasks(tasks, calOf, bySlack) }
}

export interface ProjectRollup {
  project: Project
  health: ScheduleHealth | null
  openTickets: number
  /** Open risks and issues. */
  openRisks: number
  /** Open decisions still to be made, and dependencies still to arrive. */
  decisions: number
  /** Links where this project waits on another. */
  waitsOn: number
  /** Links where another project waits on this one. */
  feeds: number
}

export interface ProgramSummary {
  projects: ProjectRollup[]
  links: ProgramLink[]
  health: Exclude<Health, 'auto'> | null
  why: string
  /** Completion of every project's lowest-level tasks, weighted by length. */
  progress: number
  start: number | null
  end: number | null
  /** The project whose finish is the program's finish. */
  finishedBy: Project | null
  /** Unfinished milestones from every project, soonest first. */
  milestones: { project: Project; task: Task }[]
}

const RANK: Record<Exclude<Health, 'auto'>, number> = { 'on-track': 0, 'at-risk': 1, 'off-track': 2 }

/** How the program is doing on `asOf`: each project's health and the links between them. */
export function programSummary(state: AppState, asOf: number): ProgramSummary {
  const links = programLinks(state, asOf)
  const projects = state.projects.map((project) => ({
    project,
    health: scheduleHealth(project, asOf),
    openTickets: project.tickets.filter((k) => k.status !== 'done').length,
    openRisks: project.risks.filter((r) => !r.closed && (r.kind === 'risk' || r.kind === 'issue')).length,
    decisions: project.risks.filter(isAwaited).length,
    waitsOn: links.filter((l) => l.to === project).length,
    feeds: links.filter((l) => l.from === project).length,
  }))
  const planned = projects.filter((r) => r.health)
  let health: ProgramSummary['health'] = null
  let why = 'No project has a plan yet'
  if (planned.length) {
    const worst = planned.reduce((a, b) => (RANK[b.health!.health] > RANK[a.health!.health] ? b : a))
    const lateLinks = links.filter((l) => l.state === 'late')
    const bad = planned.filter((r) => r.health!.health === worst.health!.health)
    if (worst.health!.health !== 'on-track') {
      health = worst.health!.health
      why = bad.length === 1
        ? `${bad[0].project.name.trim() || 'A project'} is ${HEALTH_NAMES[health].toLowerCase()}: ${worst.health!.why}`
        : `${bad.length} projects are ${HEALTH_NAMES[health].toLowerCase()}`
    } else if (lateLinks.length) {
      health = 'at-risk'
      why = `${plural(lateLinks.length, 'milestone')} another project waits on ${lateLinks.length === 1 ? 'is' : 'are'} late`
    } else {
      health = 'on-track'
      why = planned.length === 1 ? 'The project with a plan is on track' : `All ${planned.length} projects are on track`
    }
  }
  const leaves = state.projects.flatMap((p) => {
    const whole = projectWideTasks(p.tasks, p.name)
    return p.tasks.filter((t) => !whole.has(t.id) && !childrenOf(p.tasks, t.id).length)
  })
  const len = (t: Task) => toDay(t.end) - toDay(t.start) + 1
  const total = leaves.reduce((s, t) => s + len(t), 0)
  const progress = total ? Math.round(leaves.reduce((s, t) => s + len(t) * t.progress, 0) / total) : 0
  const ends = planned.map((r) => ({ project: r.project, end: r.health!.end }))
  const last = ends.length ? ends.reduce((a, b) => (b.end > a.end ? b : a)) : null
  const milestones = state.projects
    .flatMap((project) => project.tasks.filter((t) => t.milestone && t.progress < 100).map((task) => ({ project, task })))
    .sort((a, b) => toDay(a.task.end) - toDay(b.task.end))
  return {
    projects,
    links,
    health,
    why,
    progress,
    start: planned.length ? Math.min(...planned.map((r) => r.health!.start)) : null,
    end: last?.end ?? null,
    finishedBy: last?.project ?? null,
    milestones,
  }
}

export interface ProgramReportOptions {
  asOf: number
  health?: Health
  summary?: string
  /** How many days ahead "Coming up" looks for milestones. */
  lookahead?: number
  /** Which RAID log types to list, from every project. */
  raid?: Partial<Record<RiskKind, boolean>>
  /** Adds each project's own full report after the program summary. */
  projectReports?: boolean
  /** Adds open tickets to each project's report. */
  tickets?: boolean
  /** Budget totals by project and the IO/PO numbers that are over or close. */
  budget?: boolean
  /** CPI, SPI and the forecast for the program and each project. */
  earnedValue?: boolean
  /** Change requests across the projects: waiting, and decided in the last 30 days. */
  changes?: boolean
}

const HEALTH_TEXT: Record<Exclude<Health, 'auto'>, string> = { 'on-track': 'ON TRACK', 'at-risk': 'AT RISK', 'off-track': 'OFF TRACK' }

/** A plain-text status update for the whole program, ready to paste into an email or chat. */
export function programReport(state: AppState, opts: ProgramReportOptions): string {
  const { asOf } = opts
  const s = programSummary(state, asOf)
  const year = new Date(asOf * 86_400_000).getUTCFullYear()
  const day = (d: number) => formatDay(d, new Date(d * 86_400_000).getUTCFullYear() === year
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' })
  const range = (a: number, b: number) => (a === b ? day(a) : `${day(a)} – ${day(b)}`)
  const pname = (p: Project) => p.name.trim() || 'Untitled project'
  const lines: string[] = []
  const section = (title: string, items: string[], empty?: string) => {
    if (!items.length && !empty) return
    lines.push('', title.toUpperCase())
    if (items.length) lines.push(...items.map((i) => `• ${i}`))
    else lines.push(empty!)
  }

  lines.push(programName(state))
  lines.push(`Program status report, ${formatDay(asOf, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}`)
  if (!s.health) {
    lines.push('', 'None of the projects has a plan yet.')
    return lines.join('\n')
  }
  const chosen = opts.health && opts.health !== 'auto' ? opts.health : s.health
  lines.push('')
  lines.push(`Overall: ${HEALTH_TEXT[chosen]}${opts.health && opts.health !== 'auto' ? '' : ` (${s.why[0].toLowerCase()}${s.why.slice(1)})`}`)
  lines.push(`Progress: ${s.progress}% complete across ${plural(state.projects.length, 'project')}`)
  if (s.start !== null && s.end !== null) {
    lines.push(`Schedule: ${range(s.start, s.end)}${s.finishedBy && state.projects.length > 1 ? ` (finish set by ${pname(s.finishedBy)})` : ''}`)
  }
  const summary = opts.summary?.trim()
  if (summary) lines.push('', 'SUMMARY', summary)

  section('Projects', s.projects.map(({ project, health }) => {
    if (!health) return `${project.key} ${pname(project)}: no plan yet`
    const base = health.baseline ? `, ${formatVariance(health.slip!)} vs baseline` : ''
    return `${project.key} ${pname(project)}: ${HEALTH_TEXT[health.health]} (${health.why}). ${health.progress}% complete, ${range(health.start, health.end)}${base}`
  }))

  section('Cross-project dependencies', s.links.map((l) =>
    `${l.from.key} ${taskName(l.feeder)} (${day(toDay(l.feeder.end))}) → ${l.to.key} ${taskName(l.task)} (starts ${day(toDay(l.task.start))}): ${LINK_STATE_NAMES[l.state].toUpperCase()}, ${l.why[0].toLowerCase()}${l.why.slice(1)}`),
  'No links between projects.')

  const lookahead = opts.lookahead ?? 30
  section(`Milestones in the next ${lookahead} days`, s.milestones
    .filter(({ task }) => toDay(task.end) <= asOf + lookahead)
    .map(({ project, task }) => {
      const v = finishVariance(task, project.baseline, calendarOf(project))
      const late = toDay(task.end) < asOf
      return `${project.key} ${taskName(task)}: ${day(toDay(task.end))}${v !== null ? ` (${formatVariance(v)})` : ''}${late ? '. Overdue' : ''}`
    }), 'None.')

  const raid = opts.raid ?? {}
  const soon = 14
  const dueSoon = state.projects
    .flatMap((p) => p.risks.filter((r) => !r.closed && raid[r.kind] && isDueSoon(r, asOf, p.tasks, soon)).map((r) => ({ p, r, d: reportDate(r, asOf, p.tasks), at: raidDate(r, p.tasks)!.day })))
    .sort((a, b) => a.at - b.at)
  section(`RAID items due in the next ${soon} days`, dueSoon.map(({ p, r, d }) => `${p.key} ${kindLabel(r.kind)}: ${r.name.trim() || 'Untitled'}, ${d}`))
  const SECTIONS: [RiskKind, string, (r: Risk) => string][] = [
    ['risk', 'Risks', (r) => `${r.likelihood}% likely, `],
    ['assumption', 'Assumptions', (r) => `${r.likelihood}% chance it proves wrong, `],
    ['issue', 'Issues', () => ''],
    ['decision', 'Decisions needed', () => ''],
    ['dependency', 'Dependencies', () => ''],
  ]
  for (const [kind, title, what] of SECTIONS) {
    if (!raid[kind]) continue
    const items = state.projects.flatMap((p) =>
      orderRisks(p.risks.filter((r) => !r.closed && r.kind === kind), usesLikelihood(kind) && kind !== 'issue' ? 'exposure' : 'impact').map((r) => ({ p, r })))
    const weight = { high: 3, medium: 2, low: 1 } as const
    items.sort((a, b) => weight[b.r.impact] - weight[a.r.impact])
    const when = (p: Project, r: Risk) => {
      const d = reportDate(r, asOf, p.tasks)
      return d ? `, ${d}` : ''
    }
    section(title, items.map(({ p, r }) => `${p.key}: ${r.name.trim() || 'Untitled'} (${what(r)}${r.impact} impact${when(p, r)})${r.notes.trim() ? `: ${r.notes.trim()}` : ''}`), 'None open.')
  }

  if (opts.budget) {
    const b = programBudget(state)
    if (b.byRef.length) {
      const t = b.totals
      const items = [
        `Program: ${money(t.approved)} approved, ${money(t.spent)} spent, ${money(t.committed)} committed: ${t.remaining < 0 ? `${money(-t.remaining)} over` : `${money(t.remaining)} remaining`}${t.share === null ? '' : ` (${shareText(t)} used)`}`,
        ...b.byProject.filter((x) => x.lines).map(({ project, totals: pt }) =>
          `${project.key} ${pname(project)}: ${money(pt.used)} of ${money(pt.approved)} used${pt.share === null ? '' : ` (${shareText(pt)})`}${isFlagged(pt.state) ? `, ${pt.state === 'over' ? 'OVER BUDGET' : 'nothing approved'}` : pt.state === 'full' ? ', fully committed' : ''}`),
        ...b.byRef.filter((g) => isFlagged(g.totals.state) || isNoted(g.totals.state)).map((g) =>
          `${refLabel(g)}${g.vendors[0] ? ` (${g.vendors[0]})` : ''}, ${[...new Set(g.parts.map((x) => x.project.key))].join(' + ')}: ${g.totals.state === 'over' ? 'OVER BUDGET, ' : g.totals.state === 'near' ? 'close to budget, ' : ''}${flagText(g.totals)}`),
      ]
      section('Budget', items)
    }
  }

  if (opts.earnedValue) {
    const ev = programEarnedValue(state, asOf)
    const rows = ev.byProject.filter((x) => hasEarnedValue(x.ev))
    if (rows.length) {
      section('Earned value', [
        `Program: CPI ${indexText(ev.cpi)}, SPI ${indexText(ev.spi)}${ev.eac !== null && ev.vac !== null ? `, forecast ${money(ev.eac)} against ${money(ev.bac)} (${ev.vac < 0 ? `${money(-ev.vac)} over` : `${money(ev.vac)} under`})` : ''}`,
        ...rows.map(({ project, ev: pe }) =>
          `${project.key} ${pname(project)}: CPI ${indexText(pe.cpi)}, SPI ${indexText(pe.spi)}${pe.vac !== null && pe.vac < 0 ? `, forecast ${money(-pe.vac)} over` : ''}`),
      ])
    }
  }

  if (opts.changes) {
    const items = state.projects.flatMap((p) => (p.changes?.length ? changeLines(p.changes, asOf, day, `${p.key} `).filter((l) => !l.startsWith('Approved to date')) : []))
    const t = programChanges(state).totals
    if (items.length || t.approved.count) {
      section('Change requests', [...items, ...(t.approved.count ? [`Approved to date across the program: ${t.approved.count} change${t.approved.count === 1 ? '' : 's'}, ${impactText(t.approved)}`] : [])])
    }
  }

  if (opts.projectReports) {
    for (const p of state.projects) {
      lines.push('', '—'.repeat(24), '')
      lines.push(statusReport(p, { scope: '', asOf, tickets: opts.tickets, raid: opts.raid, budget: opts.budget, earnedValue: opts.earnedValue, changes: opts.changes }))
    }
  }
  return lines.join('\n')
}
