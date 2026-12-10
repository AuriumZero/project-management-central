import { takeBaseline } from './baseline'
import { money } from './budget'
import { toDay } from './dates'
import { CHANGE_KINDS, CHANGE_STATUSES } from './types'
import type { AppState, ChangeEvent, ChangeKind, ChangeRequest, ChangeStatus, ISODate, Project } from './types'

// The change request log: proposed changes to scope, schedule and budget, what
// each would cost and how far it would move the finish, and the decision on
// it. Approving one can raise the budget line it is charged to and save a new
// baseline, so the record says why the baseline or budget moved. Pure.

export const changeId = (c: Pick<ChangeRequest, 'num'>) => `CR${c.num}`
export const kindName = (kind: ChangeKind) => CHANGE_KINDS.find(([k]) => k === kind)?.[1] ?? 'Scope'
export const statusName = (status: ChangeStatus) => CHANGE_STATUSES.find(([s]) => s === status)?.[1] ?? 'Proposed'

/** The next number to hand out: one past the highest ever used in this project. */
export function nextChangeNum(changes: ChangeRequest[] = []): number {
  return Math.max(0, ...changes.map((c) => c.num)) + 1
}

/** `+$4,500`, `-$2,000` (a saving) or `$0`. */
export function costText(n: number): string {
  return n > 0 ? `+${money(n)}` : money(n)
}

/** `+3 days`, `-2 days`, `1 day` or `no change`. */
export function daysText(n: number): string {
  if (!n) return 'no change'
  const a = Math.abs(n)
  return `${n > 0 ? '+' : '-'}${a} day${a === 1 ? '' : 's'}`
}

/** `+$4,500, +3 days`: both impacts in a few words. */
export function impactText(c: Pick<ChangeRequest, 'cost' | 'days'>): string {
  if (!c.cost && !c.days) return 'no cost or schedule impact'
  return [c.cost ? costText(c.cost) : '', c.days ? daysText(c.days) : ''].filter(Boolean).join(', ')
}

/** A new change request, with its "raised" entry in the history. */
export function raiseChange(c: ChangeRequest): ChangeRequest {
  return { ...c, status: 'proposed', history: [{ on: c.raised, field: 'raised' }] }
}

/**
 * Saves an edit, recording changes to the title, type, cost and schedule
 * impact in the history. `on` is today.
 */
export function editChange(old: ChangeRequest, next: ChangeRequest, on: ISODate): ChangeRequest {
  const log: ChangeEvent[] = []
  if (old.title.trim() !== next.title.trim()) log.push({ on, field: 'title', from: old.title.trim(), to: next.title.trim() })
  if (old.kind !== next.kind) log.push({ on, field: 'kind', from: kindName(old.kind), to: kindName(next.kind) })
  if (old.cost !== next.cost) log.push({ on, field: 'cost', from: costText(old.cost), to: costText(next.cost) })
  if (old.days !== next.days) log.push({ on, field: 'days', from: daysText(old.days), to: daysText(next.days) })
  // Status, decision and what approving changed only move through decideChange.
  const { decided: _d, decidedBy: _b, decision: _n, applied: _a, history: _h, ...rest } = next
  const kept: ChangeRequest = { ...rest, status: old.status, ...pick(old) }
  const history = [...(old.history ?? []), ...log]
  return history.length ? { ...kept, history } : kept
}

function pick(c: ChangeRequest): Partial<ChangeRequest> {
  const { decided, decidedBy, decision, applied } = c
  return Object.fromEntries(Object.entries({ decided, decidedBy, decision, applied }).filter(([, v]) => v !== undefined))
}

export interface Decision {
  id: string
  status: ChangeStatus
  /** Today. */
  on: ISODate
  by?: string
  note?: string
  /** On approval: adds the cost to the approved amount of the change's budget line. */
  budget?: boolean
  /**
   * On approval: saves today's plan as a new baseline named after the change,
   * keeping the old one. Ids for the new baseline and the old one if it has none.
   */
  rebaseline?: { id: string; archiveId: string }
}

/**
 * Approves, rejects or reopens a change request. Approving can raise the
 * budget line and save a new baseline; reopening takes the budget change back
 * out (a saved baseline stays, and can be switched back on the Baseline menu).
 */
export function decideChange(project: Project, d: Decision): Project {
  const c = project.changes?.find((x) => x.id === d.id)
  if (!c || c.status === d.status) return project
  let next: Project = project
  let applied: ChangeRequest['applied'] = undefined
  let budget = project.budget

  if (d.status === 'proposed' && c.applied?.budget) {
    const back = c.applied.budget
    budget = budget?.map((l) => (l.id === back.line ? { ...l, approved: Math.max(0, round2(l.approved - back.amount)) } : l))
  }
  if (d.status === 'approved') {
    const line = c.line ? budget?.find((l) => l.id === c.line) : undefined
    if (d.budget && line && c.cost) {
      const approved = Math.max(0, round2(line.approved + c.cost))
      budget = budget!.map((l) => (l === line ? { ...l, approved } : l))
      applied = { budget: { line: line.id, ref: line.ref.trim(), amount: round2(approved - line.approved) } }
    }
    if (d.rebaseline) {
      const name = `After ${changeId(c)}`
      const baseline = { id: d.rebaseline.id, name, ...takeBaseline(project.tasks, d.on) }
      next = project.baseline
        ? { ...next, baseline, savedBaselines: [{ id: d.rebaseline.archiveId, ...project.baseline }, ...(project.savedBaselines ?? [])] }
        : { ...next, baseline }
      applied = { ...applied, baseline: name }
    }
  }

  const event: ChangeEvent = { on: d.on, field: 'status', from: statusName(c.status), to: statusName(d.status), ...(d.by?.trim() && d.status !== 'proposed' ? { by: d.by.trim() } : {}) }
  const { decided: _d, decidedBy: _b, decision: _n, applied: _a, ...rest } = c
  const decided: ChangeRequest = {
    ...rest,
    status: d.status,
    ...(d.status !== 'proposed' ? { decided: d.on } : {}),
    ...(d.status !== 'proposed' && d.by?.trim() ? { decidedBy: d.by.trim() } : {}),
    ...(d.status !== 'proposed' && d.note?.trim() ? { decision: d.note.trim() } : {}),
    ...(applied ? { applied } : {}),
    history: [...(c.history ?? []), event],
  }
  return {
    ...next,
    ...(budget !== project.budget ? { budget } : {}),
    changes: project.changes!.map((x) => (x === c ? decided : x)),
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** Drops links to tasks and budget lines that no longer exist. */
export function keepChangeLinks(c: ChangeRequest, taskIds: Set<string>, lineIds: Set<string>): ChangeRequest {
  let next = c
  if (c.tasks && c.tasks.some((id) => !taskIds.has(id))) {
    const tasks = c.tasks.filter((id) => taskIds.has(id))
    const { tasks: _t, ...rest } = next
    next = tasks.length ? { ...rest, tasks } : rest
  }
  if (c.line && !lineIds.has(c.line)) {
    const { line: _l, ...rest } = next
    next = rest
  }
  return next
}

export interface ChangeTally {
  count: number
  cost: number
  days: number
}

export interface ChangeTotals {
  proposed: ChangeTally
  approved: ChangeTally
  rejected: ChangeTally
}

/** How many changes are waiting, approved and rejected, and what they add up to. */
export function changeTotals(changes: ChangeRequest[] = []): ChangeTotals {
  const tally = (status: ChangeStatus): ChangeTally => {
    const list = changes.filter((c) => c.status === status)
    return { count: list.length, cost: round2(list.reduce((s, c) => s + c.cost, 0)), days: list.reduce((s, c) => s + c.days, 0) }
  }
  return { proposed: tally('proposed'), approved: tally('approved'), rejected: tally('rejected') }
}

/** Days since it was raised. */
export const daysWaiting = (c: ChangeRequest, asOf: number) => Math.max(0, asOf - toDay(c.raised))

/** Waiting ones first, oldest first; then decided ones, most recent first. */
export function orderChanges(changes: ChangeRequest[] = []): ChangeRequest[] {
  const open = changes.filter((c) => c.status === 'proposed').sort((a, b) => a.raised.localeCompare(b.raised) || a.num - b.num)
  const done = changes.filter((c) => c.status !== 'proposed').sort((a, b) => (b.decided ?? '').localeCompare(a.decided ?? '') || b.num - a.num)
  return [...open, ...done]
}

/** What a history entry says, e.g. `Cost: +$1,000 → +$1,500` or `Approved by Morgan`. */
export function describeEvent(e: ChangeEvent): string {
  if (e.field === 'raised') return 'Raised'
  if (e.field === 'status') return `${e.to === 'Proposed' ? 'Reopened' : e.to}${e.by ? ` by ${e.by}` : ''}`
  const label = { title: 'Title', kind: 'Type', cost: 'Cost impact', days: 'Schedule impact' }[e.field]
  return `${label}: ${e.from || '–'} → ${e.to || '–'}`
}

export interface ProgramChanges {
  byProject: { project: Project; totals: ChangeTotals }[]
  totals: ChangeTotals
  /** Every change still waiting for a decision, oldest first. */
  waiting: { project: Project; change: ChangeRequest }[]
}

/** Change requests across every project in the program. */
export function programChanges(state: AppState): ProgramChanges {
  const all = state.projects.flatMap((p) => p.changes ?? [])
  return {
    byProject: state.projects.map((project) => ({ project, totals: changeTotals(project.changes) })),
    totals: changeTotals(all),
    waiting: state.projects
      .flatMap((project) => (project.changes ?? []).filter((c) => c.status === 'proposed').map((change) => ({ project, change })))
      .sort((a, b) => a.change.raised.localeCompare(b.change.raised)),
  }
}
