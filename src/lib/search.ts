import { changeId, kindName, statusName } from './changes'
import { formatDay, toDay } from './dates'
import { raidTiming } from './raidDates'
import { kindLabel, raidIds } from './riskHistory'
import { STATUSES } from './types'
import { lettersText, rowName } from './raci'
import type { AppState, ChangeRequest, Project, RaciRole, RaciRow, Risk, Stakeholder, Task, Ticket } from './types'

/** The kinds of thing search finds, in the order results are listed. */
export type HitKind = 'task' | 'ticket' | 'raid' | 'stakeholder' | 'raci' | 'change'

export const HIT_KINDS: ReadonlyArray<readonly [HitKind, string]> = [
  ['task', 'Tasks'],
  ['ticket', 'Tickets'],
  ['raid', 'RAID'],
  ['stakeholder', 'Stakeholders'],
  ['raci', 'RACI'],
  ['change', 'Changes'],
]

/** One thing that matched, with what to show for it and what it points at. */
export type Hit = { project: Project; ref: string; title: string; detail: string; snippet?: string; score: number } & (
  | { kind: 'task'; item: Task }
  | { kind: 'ticket'; item: Ticket }
  | { kind: 'raid'; item: Risk }
  | { kind: 'stakeholder'; item: Stakeholder }
  /** A row of the RACI matrix, or a typed column (people from the register are found as stakeholders). */
  | { kind: 'raci'; item: RaciRow | RaciRole }
  | { kind: 'change'; item: ChangeRequest }
)

/** What a result points at: enough to open it. */
export type Target = Hit extends infer H ? (H extends Hit ? Pick<H, 'kind' | 'item' | 'project'> : never) : never

export interface SearchFilters {
  /** Kinds to include. Empty means every kind. */
  kinds: HitKind[]
  /** Every project in the file, or only the one open. */
  everywhere: boolean
  /** Leave out finished tasks, done tickets, closed RAID items and decided change requests. */
  open: boolean
  /** Only things past their date and not finished. */
  overdue: boolean
  /** Only tasks assigned to this person (case ignored). Other kinds drop out. */
  assignee: string
}

export const NO_SEARCH_FILTERS: SearchFilters = { kinds: [], everywhere: true, open: false, overdue: false, assignee: '' }

/** Whether any quick filter narrows the results. */
export const narrows = (f: SearchFilters) => f.kinds.length > 0 || f.open || f.overdue || !!f.assignee

/** Most results listed for one search. */
export const MAX_HITS = 60

const STATUS_NAME = Object.fromEntries(STATUSES) as Record<Ticket['status'], string>

/** Splits a query into lower-case words; quotes keep a phrase together. */
export function terms(query: string): string[] {
  const out: string[] = []
  for (const m of query.toLowerCase().matchAll(/"([^"]+)"|(\S+)/g)) {
    const t = (m[1] ?? m[2]).trim()
    if (t) out.push(t)
  }
  return out
}

interface Fields {
  /** The id people type, e.g. `WEB-3`, `R2` or `CR1`. */
  ref: string
  title: string
  /** Other text worth matching: notes, descriptions, names. */
  rest: string[]
}

/**
 * Scores how well the words match, or 0 when one of them is missing. Every
 * word has to appear somewhere. An exact id beats the title, and the title
 * beats notes and descriptions.
 */
function score(words: string[], f: Fields): { score: number; snippet?: string } {
  if (!words.length) return { score: 1 }
  const ref = f.ref.toLowerCase()
  const title = f.title.toLowerCase()
  const rest = f.rest.filter(Boolean)
  const lowerRest = rest.map((r) => r.toLowerCase())
  let total = 0
  let snippet: string | undefined
  for (const w of words) {
    if (ref && ref === w) total += 100
    else if (title.startsWith(w)) total += 12
    else if (new RegExp(`\\b${escapeRe(w)}`).test(title)) total += 8
    else if (title.includes(w)) total += 5
    else if (ref.includes(w)) total += 4
    else {
      const i = lowerRest.findIndex((r) => r.includes(w))
      if (i < 0) return { score: 0 }
      total += 1
      snippet ??= around(rest[i], w)
    }
  }
  return { score: total, snippet }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A short piece of longer text around the first match of `word`, on one line. */
export function around(text: string, word: string, width = 70): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const at = Math.max(0, flat.toLowerCase().indexOf(word))
  const from = Math.max(0, Math.min(at - Math.floor((width - word.length) / 2), flat.length - width))
  const to = Math.min(flat.length, from + width)
  return `${from > 0 ? '…' : ''}${flat.slice(from, to).trim()}${to < flat.length ? '…' : ''}`
}

const day = (d: string) => formatDay(toDay(d))

/** Finds tasks, tickets, RAID items, stakeholders, RACI rows and change requests, best match first within each kind. */
export function search(state: AppState, query: string, filters: SearchFilters, asOf: number): Hit[] {
  const words = terms(query)
  const kinds = new Set(filters.kinds.length ? filters.kinds : HIT_KINDS.map(([k]) => k))
  const who = filters.assignee.trim().toLowerCase()
  const projects = filters.everywhere ? state.projects : state.projects.filter((p) => p.id === state.current)
  const hits: Hit[] = []
  const add = (h: Hit | null) => { if (h && h.score > 0) hits.push(h) }

  for (const project of projects) {
    const taskName = new Map(project.tasks.map((t) => [t.id, t.name || 'Untitled task']))
    if (kinds.has('task')) {
      project.tasks.forEach((t, i) => {
        if (who && t.assignee.trim().toLowerCase() !== who) return
        const done = t.progress >= 100
        if (filters.open && done) return
        if (filters.overdue && (done || toDay(t.end) >= asOf)) return
        const parent = t.parentId ? taskName.get(t.parentId) : ''
        const s = score(words, { ref: `#${i + 1}`, title: t.name, rest: [t.assignee, t.notes ?? '', parent ?? ''] })
        const when = t.milestone ? `Milestone ${day(t.end)}` : `${day(t.start)} – ${day(t.end)}`
        add({
          kind: 'task', item: t, project, ref: t.milestone ? '◆' : '', title: t.name || 'Untitled task',
          detail: [parent && `in ${parent}`, when, `${t.progress}%`, t.assignee].filter(Boolean).join(' · '),
          ...s,
        })
      })
    }
    if (who) continue
    if (kinds.has('ticket')) {
      for (const k of project.tickets) {
        const done = k.status === 'done'
        if (filters.open && done) continue
        if (filters.overdue && (done || !k.due || toDay(k.due) >= asOf)) continue
        const ref = `${project.key}-${k.num}`
        const s = score(words, { ref, title: k.title, rest: [k.description, k.taskId ? taskName.get(k.taskId) ?? '' : '', k.type] })
        add({
          kind: 'ticket', item: k, project, ref, title: k.title || 'Untitled ticket',
          detail: [STATUS_NAME[k.status], k.priority !== 'medium' && `${k.priority} priority`, k.due && `due ${day(k.due)}`, k.taskId && taskName.get(k.taskId)].filter(Boolean).join(' · '),
          ...s,
        })
      }
    }
    if (kinds.has('raid')) {
      const ids = raidIds(project.risks)
      for (const r of project.risks) {
        if (filters.open && r.closed) continue
        if (filters.overdue && (r.closed || raidTiming(r, asOf, project.tasks)?.state !== 'overdue')) continue
        const ref = ids.get(r.id) ?? ''
        const s = score(words, { ref, title: r.name, rest: [r.notes, r.resolution ?? '', kindLabel(r.kind)] })
        add({
          kind: 'raid', item: r, project, ref, title: r.name || `Untitled ${kindLabel(r.kind).toLowerCase()}`,
          detail: [kindLabel(r.kind), `${r.impact} impact`, r.closed ? `closed ${day(r.closed)}` : r.due && `${day(r.due)}`].filter(Boolean).join(' · '),
          ...s,
        })
      }
    }
    if (kinds.has('stakeholder') && !filters.overdue) {
      for (const p of project.stakeholders ?? []) {
        const s = score(words, { ref: '', title: p.name, rest: [p.role, p.contact, p.notes, ...(p.ownsOther ?? []), ...(p.affectedOther ?? [])] })
        add({
          kind: 'stakeholder', item: p, project, ref: '', title: p.name || 'Unnamed stakeholder',
          detail: [p.role, `${p.influence} influence`, `${p.interest} interest`].filter(Boolean).join(' · '),
          ...s,
        })
      }
    }
    if (kinds.has('raci') && !filters.overdue && project.raci) {
      const raci = project.raci
      for (const row of raci.rows) {
        const who = lettersText(row, raci, project.stakeholders)
        const s = score(words, { ref: '', title: rowName(row, project.tasks), rest: [who] })
        add({ kind: 'raci', item: row, project, ref: '', title: rowName(row, project.tasks), detail: who, ...s })
      }
      for (const role of raci.roles) {
        if (role.stakeholder) continue
        const s = score(words, { ref: '', title: role.name ?? '', rest: [] })
        const rows = raci.rows.filter((r) => r.cells?.[role.id]).length
        add({ kind: 'raci', item: role, project, ref: '', title: role.name || 'Unnamed', detail: `Column · ${rows} row${rows === 1 ? '' : 's'} filled in`, ...s })
      }
    }
    if (kinds.has('change') && !filters.overdue) {
      for (const c of project.changes ?? []) {
        if (filters.open && c.status !== 'proposed') continue
        const ref = changeId(c)
        const s = score(words, { ref, title: c.title, rest: [c.description, c.requester, c.decision ?? '', c.decidedBy ?? ''] })
        add({
          kind: 'change', item: c, project, ref, title: c.title || 'Untitled change request',
          detail: [kindName(c.kind), statusName(c.status), c.requester && `from ${c.requester}`].filter(Boolean).join(' · '),
          ...s,
        })
      }
    }
  }

  const order = new Map(HIT_KINDS.map(([k], i) => [k, i]))
  // With words typed, the best matches come first; with only filters, things stay in kind order.
  return hits
    .map((h, i) => ({ h, i }))
    .sort((a, b) => (words.length ? b.h.score - a.h.score : 0) || order.get(a.h.kind)! - order.get(b.h.kind)! || a.i - b.i)
    .map(({ h }) => h)
    .slice(0, MAX_HITS)
}

/** Everyone tasks are assigned to, for the assignee filter. */
export function assignees(state: AppState, everywhere: boolean): string[] {
  const projects = everywhere ? state.projects : state.projects.filter((p) => p.id === state.current)
  const names = new Map<string, string>()
  for (const p of projects) for (const t of p.tasks) {
    const name = t.assignee.trim()
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name)
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b))
}
