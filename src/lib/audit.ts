import { money } from './budget'
import { EMPTY_RACI, raciLabels } from './raci'
import { changeId, kindName, statusName } from './changes'
import { formatDay, toDay } from './dates'
import { kindLabel, raidIds, usesLikelihood } from './riskHistory'
import { WORK_STATUS_NAME } from './workStatus'
import { IMPACTS, STATUSES } from './types'
import type { AppState, AuditChange, AuditEntry, AuditField, AuditKind, BudgetLine, ChangeRequest, Project, Risk, Stakeholder, Task, Ticket } from './types'

/**
 * The audit trail: a record, kept with the data, of what changed, when and
 * by whom. Each undoable step adds one entry, worked out by comparing the
 * data before and after, so every kind of edit is covered without each one
 * having to describe itself.
 */

/** Oldest entries are dropped past this many, to keep the data file small. */
export const AUDIT_LIMIT = 1000
/** Most changes listed in one entry; the rest are counted. */
export const MAX_CHANGES = 12
/** Edits to the same fields of the same thing this close together become one entry. */
const MERGE_MS = 2 * 60_000
/** Longer text is cut to this many characters. */
const TEXT_MAX = 80

export const KIND_NAMES: Record<AuditKind, string> = {
  program: 'Program', project: 'Project', task: 'Task', ticket: 'Ticket', raid: 'RAID item',
  stakeholder: 'Stakeholder', raciRow: 'RACI row', raciRole: 'RACI column', budget: 'Budget line', change: 'Change request',
}

const clip = (s: string) => {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > TEXT_MAX ? `${flat.slice(0, TEXT_MAX - 1)}…` : flat
}
/** `Dec 16`, with the year when it isn't this year. */
const day = (d: string | undefined) => {
  if (!d) return ''
  const thisYear = d.slice(0, 4) === String(auditContext.now().getFullYear())
  return formatDay(toDay(d), thisYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })
}
const yes = (b: boolean | undefined) => (b ? 'Yes' : 'No')
const impact = (i: string) => IMPACTS.find(([k]) => k === i)?.[1] ?? i
const STATUS_NAME = Object.fromEntries(STATUSES) as Record<Ticket['status'], string>
const names = (ids: readonly string[] | undefined, byId: Map<string, string>) => (ids ?? []).map((id) => byId.get(id) ?? '?').join(', ')

type Getter<T> = (item: T, ctx: Ctx) => string
interface Ctx { taskName: Map<string, string>; raidId: Map<string, string>; project: Project }

const TASK_FIELDS: ReadonlyArray<readonly [string, Getter<Task>]> = [
  ['Name', (t) => t.name],
  ['Start', (t) => day(t.start)],
  ['Finish', (t) => day(t.end)],
  ['% complete', (t) => `${t.progress}%`],
  ['Status', (t) => (t.status ? WORK_STATUS_NAME[t.status] : '')],
  ['Assignee', (t) => t.assignee],
  ['Parent', (t, c) => (t.parentId ? c.taskName.get(t.parentId) ?? '' : '')],
  ['Milestone', (t) => yes(t.milestone)],
  ['Predecessors', (t, c) => t.deps.map((d) => `${c.taskName.get(d.id) ?? '?'} ${d.type}${d.lag ? (d.lag > 0 ? `+${d.lag}` : d.lag) : ''}`).join(', ')],
  ['Waits on', (t) => String(t.waitsOn?.length ?? 0)],
  ['Notes', (t) => clip(t.notes ?? '')],
]
const TICKET_FIELDS: ReadonlyArray<readonly [string, Getter<Ticket>]> = [
  ['Title', (k) => k.title],
  ['Status', (k) => STATUS_NAME[k.status] ?? k.status],
  ['Priority', (k) => k.priority],
  ['Type', (k) => k.type],
  ['Due', (k) => day(k.due)],
  ['Task', (k, c) => (k.taskId ? c.taskName.get(k.taskId) ?? '' : '')],
  ['Description', (k) => clip(k.description)],
]
const RAID_FIELDS: ReadonlyArray<readonly [string, Getter<Risk>]> = [
  ['Name', (r) => r.name],
  ['Type', (r) => kindLabel(r.kind)],
  ['Impact', (r) => impact(r.impact)],
  ['Likelihood', (r) => (usesLikelihood(r.kind) ? `${r.likelihood}%` : '')],
  ['Key date', (r) => day(r.due)],
  ['Waiting task', (r, c) => (r.task ? c.taskName.get(r.task) ?? '' : '')],
  ['Closed', (r) => day(r.closed)],
  ['Resolution', (r) => clip(r.resolution ?? '')],
  ['Notes', (r) => clip(r.notes)],
]
const STAKEHOLDER_FIELDS: ReadonlyArray<readonly [string, Getter<Stakeholder>]> = [
  ['Name', (s) => s.name],
  ['Role', (s) => s.role],
  ['Contact', (s) => s.contact],
  ['Influence', (s) => impact(s.influence)],
  ['Interest', (s) => impact(s.interest)],
  ['Owns', (s, c) => [names(s.owns, c.taskName), ...(s.ownsOther ?? [])].filter(Boolean).join(', ')],
  ['Affected by', (s, c) => [names(s.affectedBy, c.taskName), ...(s.affectedOther ?? [])].filter(Boolean).join(', ')],
  ['Notes', (s) => clip(s.notes)],
]
const BUDGET_FIELDS: ReadonlyArray<readonly [string, Getter<BudgetLine>]> = [
  ['Number', (b) => b.ref],
  ['Vendor', (b) => b.vendor],
  ['Approved', (b) => money(b.approved)],
  ['Committed', (b) => money(b.committed)],
  ['Spent', (b) => money(b.spent)],
  ['Tasks', (b, c) => names(b.tasks, c.taskName)],
  ['Notes', (b) => clip(b.notes ?? '')],
]
const CHANGE_FIELDS: ReadonlyArray<readonly [string, Getter<ChangeRequest>]> = [
  ['Title', (x) => x.title],
  ['Type', (x) => kindName(x.kind)],
  ['Status', (x) => statusName(x.status)],
  ['Cost', (x) => money(x.cost)],
  ['Days', (x) => String(x.days)],
  ['Requester', (x) => x.requester],
  ['Decided by', (x) => x.decidedBy ?? ''],
  ['Decision', (x) => clip(x.decision ?? '')],
  ['Description', (x) => clip(x.description)],
]
const PROJECT_FIELDS: ReadonlyArray<readonly [string, Getter<Project>]> = [
  ['Name', (p) => p.name],
  ['Key', (p) => p.key],
  ['Description', (p) => clip(p.description)],
  ['Working days', (p) => (p.workWeek === 'all' ? '7 days a week' : 'Mon–Fri')],
  ['US holidays', (p) => yes(p.usHolidays)],
  ['Own holidays', (p) => (p.customHolidays ?? []).map((h) => h.name || h.date).join(', ')],
  ['Baseline', (p) => (p.baseline ? `${p.baseline.name || 'Baseline'} (${day(p.baseline.saved)})` : '')],
  ['Saved baselines', (p) => (p.savedBaselines ?? []).map((b) => b.name || 'Baseline').join(', ')],
]

function fieldsOf<T>(spec: ReadonlyArray<readonly [string, Getter<T>]>, a: T, b: T, ca: Ctx, cb: Ctx): AuditField[] {
  const out: AuditField[] = []
  for (const [field, get] of spec) {
    const from = get(a, ca)
    const to = get(b, cb)
    if (from !== to) out.push({ field, ...(from ? { from } : {}), ...(to ? { to } : {}) })
  }
  return out
}

function collection<T extends { id: string }>(
  kind: AuditKind, before: readonly T[], after: readonly T[], ca: Ctx, cb: Ctx,
  spec: ReadonlyArray<readonly [string, Getter<T>]>, label: (item: T, c: Ctx) => string,
): AuditChange[] {
  if (before === after) return []
  const old = new Map(before.map((x) => [x.id, x]))
  const now = new Set(after.map((x) => x.id))
  const out: AuditChange[] = []
  for (const item of after) {
    const was = old.get(item.id)
    if (!was) out.push({ kind, id: item.id, name: label(item, cb), op: 'added' })
    else if (was !== item) {
      const fields = fieldsOf(spec, was, item, ca, cb)
      if (fields.length) out.push({ kind, id: item.id, name: label(item, cb), op: 'edited', fields })
    }
  }
  for (const item of before) if (!now.has(item.id)) out.push({ kind, id: item.id, name: label(item, ca), op: 'deleted' })
  return out
}

const ctxOf = (project: Project): Ctx => ({
  project,
  taskName: new Map(project.tasks.map((t) => [t.id, t.name || 'Untitled task'])),
  raidId: raidIds(project.risks),
})

/** Parts of a project with their own descriptions, or not worth recording. */
const COVERED = new Set(['id', 'name', 'key', 'description', 'workWeek', 'usHolidays', 'customHolidays', 'baseline', 'savedBaselines', 'tasks', 'tickets', 'risks', 'stakeholders', 'raci', 'budget', 'changes', 'view', 'zoom', 'seq'])
const OTHER_NAMES: Record<string, string> = { closeout: 'Close-out', lessons: 'Lessons learned' }

/** Anything else on the project that changed, such as the close-out checklist, named but not itemised. */
function otherFields(a: Project, b: Project): AuditField[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => !COVERED.has(k)))
  const out: AuditField[] = []
  for (const k of keys) {
    const x = (a as unknown as Record<string, unknown>)[k]
    const y = (b as unknown as Record<string, unknown>)[k]
    if (x !== y && JSON.stringify(x) !== JSON.stringify(y)) out.push({ field: OTHER_NAMES[k] ?? k })
  }
  return out
}

/**
 * The RACI matrix: rows and columns added or taken out, and each row's
 * letters as fields named after the column, e.g. `Legal: C → A`.
 */
function raciChanges(a: Project, b: Project): AuditChange[] {
  if (a.raci === b.raci) return []
  const x = a.raci ?? EMPTY_RACI
  const y = b.raci ?? EMPTY_RACI
  const la = raciLabels(a)
  const lb = raciLabels(b)
  const out: AuditChange[] = []
  const roleIds = new Set(y.roles.map((r) => r.id))
  const oldRoles = new Set(x.roles.map((r) => r.id))
  for (const r of y.roles) if (!oldRoles.has(r.id)) out.push({ kind: 'raciRole', id: r.id, name: lb.roles.get(r.id)!, op: 'added' })
  for (const r of x.roles) if (!roleIds.has(r.id)) out.push({ kind: 'raciRole', id: r.id, name: la.roles.get(r.id)!, op: 'deleted' })
  // Renaming a stakeholder or task is recorded against it, so only typed names count here.
  const oldRole = new Map(x.roles.map((r) => [r.id, r]))
  for (const r of y.roles) {
    if (!oldRoles.has(r.id) || r.stakeholder || oldRole.get(r.id)!.stakeholder) continue
    const from = la.roles.get(r.id)!
    const to = lb.roles.get(r.id)!
    if (from !== to) out.push({ kind: 'raciRole', id: r.id, name: to, op: 'edited', fields: [{ field: 'Name', from, to }] })
  }
  const old = new Map(x.rows.map((r) => [r.id, r]))
  const now = new Set(y.rows.map((r) => r.id))
  for (const row of y.rows) {
    const was = old.get(row.id)
    const name = lb.rows.get(row.id)!
    if (!was) { out.push({ kind: 'raciRow', id: row.id, name, op: 'added' }); continue }
    if (was === row) continue
    const fields: AuditField[] = []
    if (!row.task && !was.task && la.rows.get(row.id) !== name) fields.push({ field: 'Activity', from: la.rows.get(row.id), to: name })
    // Letters in columns that were taken out are covered by the column's own entry.
    for (const role of y.roles) {
      const from = was.cells?.[role.id]
      const to = row.cells?.[role.id]
      if (from !== to && oldRoles.has(role.id)) fields.push({ field: lb.roles.get(role.id)!, ...(from ? { from } : {}), ...(to ? { to } : {}) })
    }
    if (fields.length) out.push({ kind: 'raciRow', id: row.id, name, op: 'edited', fields })
  }
  for (const row of x.rows) if (!now.has(row.id)) out.push({ kind: 'raciRow', id: row.id, name: la.rows.get(row.id)!, op: 'deleted' })
  return out
}

/** What changed in one project, in a fixed order: the project itself, then the plan, tickets, RAID log and so on. */
function projectChanges(a: Project, b: Project): AuditChange[] {
  if (a === b) return []
  const ca = ctxOf(a)
  const cb = ctxOf(b)
  const fields = [...fieldsOf(PROJECT_FIELDS, a, b, ca, cb), ...otherFields(a, b)]
  return [
    ...(fields.length ? [{ kind: 'project' as const, id: b.id, name: b.name, op: 'edited' as const, fields }] : []),
    ...collection('task', a.tasks, b.tasks, ca, cb, TASK_FIELDS, (t) => t.name || 'Untitled task'),
    ...collection('ticket', a.tickets, b.tickets, ca, cb, TICKET_FIELDS, (k, c) => `${c.project.key}-${k.num} ${k.title}`.trim()),
    ...collection('raid', a.risks, b.risks, ca, cb, RAID_FIELDS, (r, c) => `${c.raidId.get(r.id) ?? kindLabel(r.kind)} ${r.name}`.trim()),
    ...collection('stakeholder', a.stakeholders ?? [], b.stakeholders ?? [], ca, cb, STAKEHOLDER_FIELDS, (s) => s.name || 'Unnamed stakeholder'),
    ...raciChanges(a, b),
    ...collection('budget', a.budget ?? [], b.budget ?? [], ca, cb, BUDGET_FIELDS, (l) => [l.ref, l.vendor].filter(Boolean).join(' ') || 'Budget line'),
    ...collection('change', a.changes ?? [], b.changes ?? [], ca, cb, CHANGE_FIELDS, (x) => `${changeId(x)} ${x.title}`.trim()),
  ]
}

/** A change to the data, grouped by project. `project` is undefined for the program itself. */
export interface ProjectDiff { project?: Project; changes: AuditChange[] }

/** Everything that differs between two versions of the data. */
export function diffStates(before: AppState, after: AppState): ProjectDiff[] {
  const out: ProjectDiff[] = []
  if ((before.program?.name ?? '') !== (after.program?.name ?? '')) {
    out.push({ changes: [{ kind: 'program', id: 'program', name: after.program?.name || 'Program', op: 'edited', fields: [{ field: 'Name', ...(before.program?.name ? { from: before.program.name } : {}), ...(after.program?.name ? { to: after.program.name } : {}) }] }] })
  }
  if (before.projects === after.projects) return out
  const old = new Map(before.projects.map((p) => [p.id, p]))
  const now = new Set(after.projects.map((p) => p.id))
  for (const p of after.projects) {
    const was = old.get(p.id)
    if (!was) out.push({ project: p, changes: [{ kind: 'project', id: p.id, name: p.name, op: 'added' }] })
    else {
      const changes = projectChanges(was, p)
      if (changes.length) out.push({ project: p, changes })
    }
  }
  for (const p of before.projects) {
    if (!now.has(p.id)) out.push({ project: p, changes: [{ kind: 'project', id: p.id, name: p.name, op: 'deleted' }] })
  }
  return out
}

/** Who is making changes, and when: swapped out in tests. */
export const auditContext = {
  now: () => new Date(),
  who: (): string => loadUserName(),
}

const NAME_KEY = 'pmc.user.name'
export function loadUserName(): string {
  try { return localStorage.getItem(NAME_KEY)?.trim() ?? '' } catch { return '' }
}
export function saveUserName(name: string): void {
  try {
    if (name.trim()) localStorage.setItem(NAME_KEY, name.trim())
    else localStorage.removeItem(NAME_KEY)
  } catch { /* not critical */ }
}

let seq = 0
const entryId = (at: Date) => `${at.getTime().toString(36)}${(seq++ % 1296).toString(36).padStart(2, '0')}`

/**
 * One audit entry for a step from `before` to `after`, or null when nothing
 * that matters changed. The current project's changes come first, and
 * `focus` (the id of the thing the action was about) leads them, so a task
 * edit shows before the tasks it pushed later.
 */
export function makeEntry(before: AppState, after: AppState, opts: { focus?: string; undo?: 'undo' | 'redo'; steps?: number } = {}): AuditEntry | null {
  const diffs = diffStates(before, after)
  if (!diffs.length) return null
  const home = after.current ?? before.current
  diffs.sort((a, b) => Number(b.project?.id === home) - Number(a.project?.id === home))
  const main = diffs.find((d) => d.project)?.project
  const all: AuditChange[] = diffs.flatMap((d) => d.changes.map((c) => (d.project && d.project.id !== main?.id ? { ...c, project: d.project.name } : c)))
  if (opts.focus) {
    const i = all.findIndex((c) => c.id === opts.focus)
    if (i > 0) all.unshift(...all.splice(i, 1))
  }
  const at = auditContext.now()
  const by = auditContext.who()
  return {
    id: entryId(at),
    at: at.toISOString(),
    ...(by ? { by } : {}),
    ...(main ? { project: main.id, projectName: main.name } : {}),
    changes: all.slice(0, MAX_CHANGES),
    ...(all.length > MAX_CHANGES ? { more: all.length - MAX_CHANGES } : {}),
    ...(opts.undo ? { undo: opts.undo } : {}),
    ...(opts.steps && opts.steps > 1 ? { steps: opts.steps } : {}),
  }
}

/** The same fields of the same one thing: worth folding into one entry. */
const sameEdit = (a: AuditEntry, b: AuditEntry) =>
  !a.undo && !b.undo && !a.more && !b.more && a.by === b.by && a.project === b.project &&
  a.changes.length === 1 && b.changes.length === 1 &&
  a.changes[0].op === 'edited' && b.changes[0].op === 'edited' &&
  a.changes[0].kind === b.changes[0].kind && a.changes[0].id === b.changes[0].id &&
  (a.changes[0].fields ?? []).map((f) => f.field).join() === (b.changes[0].fields ?? []).map((f) => f.field).join() &&
  Date.parse(b.at) - Date.parse(a.at) < MERGE_MS

/** Adds an entry to the log, folding quick repeat edits of one field together and dropping the oldest past the limit. */
export function appendEntry(log: readonly AuditEntry[] | undefined, entry: AuditEntry | null): AuditEntry[] | undefined {
  if (!entry) return log as AuditEntry[] | undefined
  const list = log ?? []
  const last = list[list.length - 1]
  if (last && sameEdit(last, entry)) {
    const [was] = last.changes
    const [now] = entry.changes
    const fields = (now.fields ?? []).map((f, i) => ({ field: f.field, ...(was.fields?.[i].from ? { from: was.fields[i].from } : {}), ...(f.to ? { to: f.to } : {}) }))
    // Typed back to how it was: nothing left to record.
    if (fields.every((f) => (f.from ?? '') === (f.to ?? ''))) return list.slice(0, -1)
    return [...list.slice(0, -1), { ...last, at: entry.at, changes: [{ ...now, fields }] }]
  }
  return [...list, entry].slice(-AUDIT_LIMIT)
}

// ---- Wording -----------------------------------------------------------

const quote = (s: string) => `“${s}”`

/** One change as a sentence, e.g. `Task “Design”: Finish Dec 16, 2026 → Dec 18, 2026`. */
export function describeAuditChange(c: AuditChange): string {
  // `RACI row` keeps its capitals; `Task` becomes `task`.
  const kind = c.kind === 'program' ? 'program' : /^[A-Z]{2}/.test(KIND_NAMES[c.kind]) ? KIND_NAMES[c.kind] : KIND_NAMES[c.kind].toLowerCase()
  const what = `${kind} ${quote(c.name)}`
  const where = c.project ? ` in ${c.project}` : ''
  if (c.op === 'added') return `Added ${what}${where}`
  if (c.op === 'deleted') return `Deleted ${what}${where}`
  const fields = (c.fields ?? []).map(describeField).join('; ')
  return `${KIND_NAMES[c.kind]} ${quote(c.name)}${where}: ${fields}`
}

export function describeField(f: AuditField): string {
  if (f.from && f.to) return `${f.field} ${f.from} → ${f.to}`
  if (f.to) return `${f.field} set to ${f.to}`
  if (f.from) return `${f.field} cleared (was ${f.from})`
  return `${f.field} updated`
}

/** The entry's lines, with undo and redo said up front. */
export function describeEntry(e: AuditEntry): string[] {
  const lines = e.changes.map(describeAuditChange)
  if (e.more) lines.push(`and ${e.more} more change${e.more === 1 ? '' : 's'}`)
  if (e.undo) {
    const verb = e.undo === 'undo' ? 'Undid' : 'Redid'
    lines.unshift(e.steps && e.steps > 1 ? `${verb} ${e.steps} steps:` : `${verb}:`)
  }
  return lines
}

/** A one-line summary of a step, for the undo list. */
export function summarize(diffs: ProjectDiff[]): string {
  const changes = diffs.flatMap((d) => d.changes)
  if (!changes.length) return 'No visible change'
  const first = describeAuditChange(changes[0])
  return changes.length > 1 ? `${first} (+${changes.length - 1} more)` : first
}

const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

/** The log as CSV, one row per change, for Excel. */
export function auditCsv(log: readonly AuditEntry[]): string {
  const rows = [['When', 'Who', 'Project', 'Change']]
  for (const e of log) {
    const when = new Date(e.at)
    const stamp = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
    for (const line of describeEntry(e)) rows.push([stamp, e.by ?? '', e.projectName ?? '', line])
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
