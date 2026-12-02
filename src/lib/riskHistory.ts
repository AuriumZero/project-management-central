import { IMPACTS, RISK_KINDS } from './types'
import type { ISODate, Risk, RiskChange } from './types'

// A risk's history: what changed and when. Pure, so the reducer can keep it
// and tests can check it.

type Tracked = 'name' | 'kind' | 'impact' | 'likelihood'
const TRACKED: readonly Tracked[] = ['name', 'kind', 'impact', 'likelihood']

const shown: Record<Tracked, (r: Risk) => string> = {
  name: (r) => r.name,
  kind: (r) => RISK_KINDS.find(([k]) => k === r.kind)?.[1] ?? r.kind,
  impact: (r) => ({ low: 'Low', medium: 'Medium', high: 'High' })[r.impact] ?? IMPACTS[1][1],
  likelihood: (r) => `${r.likelihood}%`,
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
  name: 'Renamed', kind: 'Type', impact: 'Impact', likelihood: 'Likelihood', closed: 'Closed', reopened: 'Reopened',
}

/** e.g. `Impact: Medium → High`, `Closed: Supplier confirmed the date`. */
export function describeChange(c: RiskChange): string {
  if (c.field === 'closed') return c.to ? `Closed: ${c.to}` : 'Closed'
  if (c.field === 'reopened') return 'Reopened'
  return `${LABEL[c.field]}: ${c.from} → ${c.to}`
}

export type RiskOrder = 'own' | 'triage' | 'exposure'

export const RISK_ORDERS: ReadonlyArray<readonly [RiskOrder, string]> = [
  ['own', 'Your order'],
  ['triage', 'Type, impact, likelihood'],
  ['exposure', 'Impact × likelihood'],
]

const IMPACT_RANK = { low: 1, medium: 2, high: 3 } as const

/**
 * `triage`: issues before risks (they are already happening), then high impact
 * first, then most likely first. `exposure`: impact × likelihood, highest first.
 * Ties keep your own order.
 */
export function orderRisks(risks: Risk[], order: RiskOrder): Risk[] {
  if (order === 'own') return risks
  const at = new Map(risks.map((r, i) => [r.id, i]))
  const cmp = order === 'triage'
    ? (a: Risk, b: Risk) => (a.kind === b.kind ? 0 : a.kind === 'issue' ? -1 : 1)
      || IMPACT_RANK[b.impact] - IMPACT_RANK[a.impact]
      || b.likelihood - a.likelihood
    : (a: Risk, b: Risk) => IMPACT_RANK[b.impact] * b.likelihood - IMPACT_RANK[a.impact] * a.likelihood
  return [...risks].sort((a, b) => cmp(a, b) || at.get(a.id)! - at.get(b.id)!)
}

export const isOpen = (r: Risk) => !r.closed
