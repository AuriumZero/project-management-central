import { formatDay, toDay } from './dates'
import { byDate } from './raidDates'
import { IMPACTS, RISK_KINDS } from './types'
import type { ISODate, Risk, RiskChange, RiskKind, Task } from './types'

/** `Risk`, `Assumption`, `Issue`, `Decision` or `Dependency`. */
export const kindLabel = (kind: RiskKind) => RISK_KINDS.find(([k]) => k === kind)?.[1] ?? 'Risk'

/**
 * Decisions record a choice and dependencies something the project is waiting
 * on, so neither has a likelihood.
 */
export const usesLikelihood = (kind: RiskKind) => kind !== 'decision' && kind !== 'dependency'

/**
 * The RAID letter a type is filed under. The D covers both decisions and
 * dependencies: things the project needs from someone before it can go on.
 */
export type RaidGroup = Exclude<RiskKind, 'dependency'>
export const raidGroup = (kind: RiskKind): RaidGroup => (kind === 'dependency' ? 'decision' : kind)
export const RAID_GROUPS: readonly RaidGroup[] = ['risk', 'assumption', 'issue', 'decision']

/** Position in RAID order: risk, assumption, issue, decision, dependency. */
export const kindRank = (kind: RiskKind) => Math.max(0, RISK_KINDS.findIndex(([k]) => k === kind))

const PREFIX: Record<RiskKind, string> = { risk: 'R', assumption: 'A', issue: 'I', decision: 'D', dependency: 'Dep' }

/**
 * Each entry's ID: its type's letter and its place among entries of that type
 * in the log, e.g. R1, R2, A1, I1, D1, Dep1.
 */
export function raidIds(risks: Risk[]): Map<string, string> {
  const counts = new Map<RiskKind, number>()
  return new Map(risks.map((r) => {
    const n = (counts.get(r.kind) ?? 0) + 1
    counts.set(r.kind, n)
    return [r.id, `${PREFIX[r.kind] ?? 'R'}${n}`]
  }))
}

// A risk's history: what changed and when. Pure, so the reducer can keep it
// and tests can check it.

type Tracked = 'name' | 'kind' | 'impact' | 'likelihood' | 'due'
const TRACKED: readonly Tracked[] = ['name', 'kind', 'impact', 'likelihood', 'due']

const shown: Record<Tracked, (r: Risk) => string> = {
  name: (r) => r.name,
  kind: (r) => kindLabel(r.kind),
  impact: (r) => ({ low: 'Low', medium: 'Medium', high: 'High' })[r.impact] ?? IMPACTS[1][1],
  likelihood: (r) => (usesLikelihood(r.kind) ? `${r.likelihood}%` : '—'),
  due: (r) => (r.due ? formatDay(toDay(r.due), { month: 'short', day: 'numeric', year: 'numeric' }) : 'none'),
}

/**
 * Adds a change to the history. Several changes to one field on one day count
 * as one, from the first value to the last, and vanish if they cancel out.
 */
function record(history: RiskChange[], change: RiskChange): RiskChange[] {
  const last = history.at(-1)
  if (last && last.on === change.on && last.field === change.field && change.field !== 'closed' && change.field !== 'reopened') {
    const merged = { ...last, to: change.to }
    return merged.from === merged.to ? history.slice(0, -1) : [...history.slice(0, -1), merged]
  }
  return [...history, change]
}

/** The risk after an edit made on `on`, with the edit in its history. */
export function editRisk(risk: Risk, patch: Partial<Omit<Risk, 'id'>>, on?: ISODate): Risk {
  const next = { ...risk, ...patch }
  if (!on) return next
  let history = risk.history ?? []
  for (const field of TRACKED) {
    const from = shown[field](risk)
    const to = shown[field](next)
    if (from !== to) history = record(history, { on, field, from, to })
  }
  if (history.length) return { ...next, history }
  const { history: _none, ...rest } = next
  return rest
}

export function closeRisk(risk: Risk, on: ISODate, resolution: string): Risk {
  const text = resolution.trim()
  return {
    ...risk,
    closed: on,
    ...(text ? { resolution: text } : {}),
    history: [...(risk.history ?? []), { on, field: 'closed', ...(text ? { to: text } : {}) }],
  }
}

export function reopenRisk(risk: Risk, on: ISODate): Risk {
  if (!risk.closed) return risk
  const { closed: _closed, resolution: _resolution, ...rest } = risk
  return { ...rest, history: [...(risk.history ?? []), { on, field: 'reopened' }] }
}

const LABEL: Record<RiskChange['field'], string> = {
  name: 'Renamed', kind: 'Type', impact: 'Impact', likelihood: 'Likelihood', due: 'Date', closed: 'Closed', reopened: 'Reopened',
}

/** e.g. `Impact: Medium → High`, `Closed: Supplier confirmed the date`. */
export function describeChange(c: RiskChange): string {
  if (c.field === 'closed') return c.to ? `Closed: ${c.to}` : 'Closed'
  if (c.field === 'reopened') return 'Reopened'
  return `${LABEL[c.field]}: ${c.from} → ${c.to}`
}

export type RiskOrder = 'own' | 'due' | 'triage' | 'impact' | 'exposure'

export const RISK_ORDERS: ReadonlyArray<readonly [RiskOrder, string]> = [
  ['own', 'Your order'],
  ['due', 'Date, soonest first'],
  ['triage', 'Type, then impact'],
  ['impact', 'Impact, then type'],
  ['exposure', 'Impact × likelihood'],
]

const IMPACT_RANK = { low: 1, medium: 2, high: 3 } as const

/** Impact × likelihood. Decisions and dependencies have no likelihood, so they score lowest. */
export const exposure = (r: Risk) => (usesLikelihood(r.kind) ? IMPACT_RANK[r.impact] * r.likelihood : -1)

/**
 * `triage`: RAID order (risks, assumptions, issues, decisions, dependencies), then high
 * impact first, then most likely first. `impact`: high impact first, then RAID
 * order, then most likely. `exposure`: impact × likelihood, highest first.
 * `due`: soonest key date first, undated last (`tasks` gives a linked
 * dependency its date). Ties keep your own order.
 */
export function orderRisks(risks: Risk[], order: RiskOrder, tasks: readonly Task[] = []): Risk[] {
  if (order === 'own') return risks
  if (order === 'due') return byDate(risks, tasks)
  const at = new Map(risks.map((r, i) => [r.id, i]))
  const byKind = (a: Risk, b: Risk) => kindRank(a.kind) - kindRank(b.kind)
  const byImpact = (a: Risk, b: Risk) => IMPACT_RANK[b.impact] - IMPACT_RANK[a.impact]
  const byLikely = (a: Risk, b: Risk) => (usesLikelihood(b.kind) ? b.likelihood : -1) - (usesLikelihood(a.kind) ? a.likelihood : -1)
  const cmp = order === 'triage'
    ? (a: Risk, b: Risk) => byKind(a, b) || byImpact(a, b) || byLikely(a, b)
    : order === 'impact'
      ? (a: Risk, b: Risk) => byImpact(a, b) || byKind(a, b) || byLikely(a, b)
      : (a: Risk, b: Risk) => exposure(b) - exposure(a)
  return [...risks].sort((a, b) => cmp(a, b) || at.get(a.id)! - at.get(b.id)!)
}

export const isOpen = (r: Risk) => !r.closed

/** A decision still to be made or a dependency still to arrive: what the project is waiting on. */
export const isAwaited = (r: Risk) => !r.closed && raidGroup(r.kind) === 'decision'
