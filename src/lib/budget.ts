import type { AppState, BudgetLine, Project } from './types'

// Budget lines are tracked against IO (internal order) and PO (purchase order)
// numbers. Each project lists the lines that fund it; the program rolls them
// up by project and by number, so one PO that funds several projects shows as
// one line. Everything here is pure.

/** Share of the approved amount used (spent + committed) at which a line is flagged as close. */
export const NEAR_SHARE = 0.9

/**
 * `over` and `unfunded` are warnings. `full` (every approved dollar committed
 * or spent, none over) and `near` (90% or more used) are just how the line
 * stands: raising a PO for the whole approved amount is the plan, not a problem.
 */
export type BudgetState = 'over' | 'full' | 'near' | 'ok' | 'unfunded' | 'empty'

export const BUDGET_STATE_NAMES: Record<BudgetState, string> = {
  over: 'Over budget',
  full: 'Fully committed',
  near: 'Close to budget',
  ok: 'Within budget',
  unfunded: 'No approved amount',
  empty: 'Nothing yet',
}

export interface BudgetTotals {
  approved: number
  committed: number
  spent: number
  /** Spent plus committed: what the money is already going on. */
  used: number
  /** Approved minus spent and committed. Negative when over. */
  remaining: number
  /** Used as a share of approved, or null with nothing approved. */
  share: number | null
  /** Spent (invoiced or paid) as a share of approved, or null with nothing approved. */
  invoiced: number | null
  state: BudgetState
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** How a line, or any sum of lines, stands: over once spent + committed passes the approved amount, fully committed when it meets it. */
export function totals(lines: Pick<BudgetLine, 'approved' | 'committed' | 'spent'>[]): BudgetTotals {
  const approved = round2(lines.reduce((s, l) => s + l.approved, 0))
  const committed = round2(lines.reduce((s, l) => s + l.committed, 0))
  const spent = round2(lines.reduce((s, l) => s + l.spent, 0))
  const used = round2(spent + committed)
  const remaining = round2(approved - used)
  const share = approved > 0 ? used / approved : null
  const invoiced = approved > 0 ? spent / approved : null
  const state: BudgetState = approved <= 0
    ? (used > 0 ? 'unfunded' : 'empty')
    : used > approved ? 'over' : remaining === 0 ? 'full' : share! >= NEAR_SHARE ? 'near' : 'ok'
  return { approved, committed, spent, used, remaining, share, invoiced, state }
}

/** Whether a state is a warning: over budget, or spending with nothing approved. */
export const isFlagged = (state: BudgetState) => state === 'over' || state === 'unfunded'

/** Whether a state gets a neutral note: fully committed, or 90% or more used. */
export const isNoted = (state: BudgetState) => state === 'full' || state === 'near'

/** How bad a state is, worst first, for sorting. */
const SEVERITY: Record<BudgetState, number> = { over: 0, unfunded: 1, full: 2, near: 3, ok: 4, empty: 5 }

/**
 * The key that ties lines together across projects: `po 40218`, `PO-40218`
 * and `PO40218` are the same number.
 */
export function refKey(ref: string): string {
  return ref.trim().toUpperCase().replace(/[\s\-_./#]+/g, '')
}

/** A project's lines with their totals. */
export function projectBudget(project: Project): { lines: { line: BudgetLine; totals: BudgetTotals }[]; totals: BudgetTotals } {
  const lines = project.budget ?? []
  return { lines: lines.map((line) => ({ line, totals: totals([line]) })), totals: totals(lines) }
}

/** Lines that are over, or spending with nothing approved: worst first, then by how far over. */
export function flaggedLines(project: Project): { line: BudgetLine; totals: BudgetTotals }[] {
  return projectBudget(project).lines
    .filter((x) => isFlagged(x.totals.state))
    .sort((a, b) => SEVERITY[a.totals.state] - SEVERITY[b.totals.state] || a.totals.remaining - b.totals.remaining)
}

export interface RefRollup {
  key: string
  /** The number as first written. */
  ref: string
  kind: BudgetLine['kind']
  /** Vendors or descriptions, without repeats. */
  vendors: string[]
  /** Each project's share of this number. */
  parts: { project: Project; line: BudgetLine; totals: BudgetTotals }[]
  totals: BudgetTotals
}

export interface ProjectBudgetRollup {
  project: Project
  lines: number
  totals: BudgetTotals
}

export interface ProgramBudget {
  totals: BudgetTotals
  byProject: ProjectBudgetRollup[]
  /** One entry per IO/PO number, worst first. A number used by several projects is one entry. */
  byRef: RefRollup[]
  /** Numbers that fund more than one project. */
  shared: number
}

/**
 * The program's budget: totals for each project and for each IO/PO number.
 * Each project's line holds that project's share of the number, so a shared
 * PO's approved amount is the sum of the shares.
 */
export function programBudget(state: AppState): ProgramBudget {
  const all = state.projects.flatMap((project) => (project.budget ?? []).map((line) => ({ project, line })))
  const groups = new Map<string, RefRollup>()
  for (const { project, line } of all) {
    const key = refKey(line.ref) || `#${project.id}:${line.id}`
    let group = groups.get(key)
    if (!group) {
      group = { key, ref: line.ref.trim(), kind: line.kind, vendors: [], parts: [], totals: totals([]) }
      groups.set(key, group)
    }
    const vendor = line.vendor.trim()
    if (vendor && !group.vendors.includes(vendor)) group.vendors.push(vendor)
    group.parts.push({ project, line, totals: totals([line]) })
  }
  const byRef = [...groups.values()]
    .map((g) => ({ ...g, totals: totals(g.parts.map((p) => p.line)) }))
    .sort((a, b) => SEVERITY[a.totals.state] - SEVERITY[b.totals.state] || a.ref.localeCompare(b.ref, undefined, { numeric: true }))
  return {
    totals: totals(all.map((x) => x.line)),
    byProject: state.projects.map((project) => ({ project, lines: project.budget?.length ?? 0, totals: totals(project.budget ?? []) })),
    byRef,
    shared: byRef.filter((g) => new Set(g.parts.map((p) => p.project.id)).size > 1).length,
  }
}

/** Lines tied to any of these tasks. */
export function linesForTasks(project: Project, taskIds: Set<string>): BudgetLine[] {
  return (project.budget ?? []).filter((l) => l.tasks?.some((id) => taskIds.has(id)))
}

/** Drops links to tasks that no longer exist. */
export function keepBudgetLinks(line: BudgetLine, taskIds: Set<string>): BudgetLine {
  if (!line.tasks) return line
  const tasks = line.tasks.filter((id) => taskIds.has(id))
  if (tasks.length === line.tasks.length) return line
  const { tasks: _, ...rest } = line
  return tasks.length ? { ...rest, tasks } : rest
}

const whole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const cents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** `$12,500`, or `$12,500.50` when there are cents. Negative amounts as `-$1,200`. */
export function money(n: number): string {
  return (Number.isInteger(round2(n)) ? whole : cents).format(round2(n))
}

/** `$12.5k`, `$1.2M`: for tight spaces. */
export function shortMoney(n: number): string {
  const a = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  if (a >= 1_000_000) return `${sign}$${(a / 1_000_000).toFixed(a >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`
  if (a >= 10_000) return `${sign}$${Math.round(a / 1000)}k`
  if (a >= 1000) return `${sign}$${(a / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return money(n)
}

/** `92% used`, `110% used`, or `–` with nothing approved. */
export function shareText(t: BudgetTotals): string {
  return t.share === null ? '–' : `${Math.round(t.share * 100)}%`
}

/** `40% invoiced`: how much of the approved amount is spent, or empty with nothing approved. */
export function invoicedText(t: BudgetTotals): string {
  return t.invoiced === null ? '' : `${Math.round(t.invoiced * 100)}% invoiced`
}

/**
 * A few words for a flagged or noted line: `over by $1,200`, `$900 used, none
 * approved`, `fully committed, 40% invoiced`, `$400 left (96% used)`.
 */
export function flagText(t: BudgetTotals): string {
  if (t.state === 'over') return `over by ${money(-t.remaining)}`
  if (t.state === 'unfunded') return `${money(t.used)} used, none approved`
  if (t.state === 'full') return `fully committed, ${invoicedText(t)}`
  if (t.state === 'near') return `${money(t.remaining)} left (${shareText(t)} used)`
  return `${money(t.remaining)} left`
}

/** The number with its type, unless the number already says it: `PO-40218`, `IO 7731`, `PO 4500012345`. */
export function refLabel(line: Pick<BudgetLine, 'ref' | 'kind'>): string {
  const ref = line.ref.trim()
  return /^(io|po)\b|^(io|po)[\s\-_#]?\d/i.test(ref) ? ref : `${line.kind.toUpperCase()} ${ref}`.trim()
}

/** A sentence on how a line stands, for the line's dialog. */
export function verdict(t: BudgetTotals): string {
  if (t.state === 'over') return `Over budget by ${money(-t.remaining)}.`
  if (t.state === 'full') return `Fully committed: the whole approved amount is on order or spent, ${invoicedText(t)}.`
  if (t.state === 'near') return `Close to budget: ${money(t.remaining)} left (${shareText(t)} used), ${invoicedText(t)}.`
  if (t.state === 'unfunded') return `${money(t.used)} used with nothing approved.`
  if (t.state === 'empty') return 'No amounts yet.'
  return `Within budget: ${money(t.remaining)} left (${shareText(t)} used), ${invoicedText(t)}.`
}

/** Reads an amount typed or pasted as `12,500`, `$12,500.00`, `(1,200)` or `12.5k`. Null when it isn't one. */
export function parseMoney(text: string): number | null {
  let s = text.trim().replace(/[$€£¥,\s]/g, '').replace(/^USD|USD$/i, '')
  if (!s) return null
  let sign = 1
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1) }
  if (s.startsWith('-')) { sign = -sign; s = s.slice(1) }
  const m = /^(\d+(?:\.\d+)?|\.\d+)([km])?$/i.exec(s)
  if (!m) return null
  const n = Number(m[1]) * (m[2] ? (m[2].toLowerCase() === 'k' ? 1000 : 1_000_000) : 1)
  return round2(sign * n)
}

/** `IO` or `PO` from what's written in a Type cell or at the start of the number. */
export function kindOfRef(type: string, ref: string): BudgetLine['kind'] {
  const t = type.trim().toLowerCase()
  if (/^io\b|internal/.test(t)) return 'io'
  if (/^po\b|purchase/.test(t)) return 'po'
  return /^\s*io\b|^\s*io[\s\-_#]?\d/i.test(ref) ? 'io' : 'po'
}
