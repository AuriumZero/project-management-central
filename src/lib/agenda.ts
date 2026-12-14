import { calendarOf, holidaysBetween } from './calendar'
import { projectWideTasks } from './critical'
import { formatDay, fromDay, toDay } from './dates'
import { DATE_LABEL, raidDate } from './raidDates'
import { kindLabel, raidIds } from './riskHistory'
import type { AppState, Project, Risk, Task, Ticket } from './types'

/**
 * What the calendar shows: milestones, when deliverables (top-level tasks)
 * and subtasks are due to finish, ticket due dates and RAID key dates.
 */
export type EventKind = 'milestone' | 'deliverable' | 'subtask' | 'ticket' | 'raid'

export const EVENT_KINDS: ReadonlyArray<readonly [EventKind, string, string]> = [
  ['milestone', 'Milestones', 'Milestone'],
  ['deliverable', 'Deliverables', 'Deliverable due'],
  ['subtask', 'Subtasks', 'Subtask due'],
  ['ticket', 'Tickets', 'Ticket due'],
  ['raid', 'RAID', 'RAID'],
]

/** Shown until the user picks: everything but subtask finishes, which crowd the month. */
export const DEFAULT_KINDS: readonly EventKind[] = ['milestone', 'deliverable', 'ticket', 'raid']

export type CalEvent = {
  /** Stable across exports, so a calendar app updates an event instead of adding a copy. */
  uid: string
  day: number
  project: Project
  /** e.g. `WEB-3`, `R2`. */
  ref: string
  title: string
  /** What the date means, e.g. `Decide by` or `Finish`. */
  what: string
  done: boolean
  /** Past its date and not done. */
  late: boolean
} & (
  | { kind: 'milestone' | 'deliverable' | 'subtask'; item: Task }
  | { kind: 'ticket'; item: Ticket }
  | { kind: 'raid'; item: Risk }
)

export interface EventOptions {
  kinds: readonly EventKind[]
  /** Every project in the file, or only the one open. */
  everywhere: boolean
  /** Leave out finished tasks and done tickets. Closed RAID items are always left out. */
  hideDone: boolean
}

/** Every dated item, in date order. */
export function collectEvents(state: AppState, opts: EventOptions, asOf: number): CalEvent[] {
  const kinds = new Set(opts.kinds)
  const projects = opts.everywhere ? state.projects : state.projects.filter((p) => p.id === state.current)
  const out: CalEvent[] = []
  const push = (e: CalEvent) => { if (!(opts.hideDone && e.done)) out.push(e) }
  for (const project of projects) {
    const wide = projectWideTasks(project.tasks, project.name)
    for (const t of project.tasks) {
      if (wide.has(t.id)) continue
      const kind: EventKind = t.milestone ? 'milestone' : t.parentId ? 'subtask' : 'deliverable'
      if (!kinds.has(kind)) continue
      const day = toDay(t.end)
      const done = t.progress >= 100
      push({
        kind, item: t, uid: `task-${project.id}-${t.id}`, day, project, ref: '', title: t.name || 'Untitled task',
        what: t.milestone ? 'Milestone' : 'Due',
        done, late: !done && day < asOf,
      })
    }
    if (kinds.has('ticket')) {
      for (const k of project.tickets) {
        if (!k.due) continue
        const day = toDay(k.due)
        const done = k.status === 'done'
        push({ kind: 'ticket', item: k, uid: `ticket-${project.id}-${k.id}`, day, project, ref: `${project.key}-${k.num}`, title: k.title || 'Untitled ticket', what: 'Due', done, late: !done && day < asOf })
      }
    }
    if (kinds.has('raid')) {
      const ids = raidIds(project.risks)
      for (const r of project.risks) {
        if (r.closed) continue
        const date = raidDate(r, project.tasks)
        if (!date) continue
        // A risk's date is when to start watching, not a deadline, so it is never late.
        push({
          kind: 'raid', item: r, uid: `raid-${project.id}-${r.id}`, day: date.day, project, ref: ids.get(r.id) ?? '',
          title: r.name || `Untitled ${kindLabel(r.kind).toLowerCase()}`, what: DATE_LABEL[r.kind], done: false,
          late: r.kind !== 'risk' && date.day < asOf,
        })
      }
    }
  }
  const order = new Map(EVENT_KINDS.map(([k], i) => [k, i]))
  return out.sort((a, b) => a.day - b.day || order.get(a.kind)! - order.get(b.kind)!)
}

/** Holidays on the shown projects' calendars between two days, by day. */
export function holidaysIn(state: AppState, everywhere: boolean, start: number, end: number): Map<number, string> {
  const projects = everywhere ? state.projects : state.projects.filter((p) => p.id === state.current)
  const out = new Map<number, string>()
  for (const p of projects) for (const h of holidaysBetween(start, end, calendarOf(p))) if (!out.has(h.day)) out.set(h.day, h.name)
  return out
}

// ---- Month grid ---------------------------------------------------------

/** First day of the month holding `day`. */
export function monthStart(day: number): number {
  const d = new Date(day * 86_400_000)
  return Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 86_400_000)
}

/** First day of the month `n` months from the one starting at `start`. */
export function addMonths(start: number, n: number): number {
  const d = new Date(start * 86_400_000)
  return Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1) / 86_400_000)
}

/** The weeks (Monday first) covering a month, as day numbers. */
export function monthWeeks(start: number): number[][] {
  const end = addMonths(start, 1) - 1
  const monday = start - ((new Date(start * 86_400_000).getUTCDay() + 6) % 7)
  const weeks: number[][] = []
  for (let w = monday; w <= end; w += 7) weeks.push(Array.from({ length: 7 }, (_, i) => w + i))
  return weeks
}

// ---- iCalendar export (RFC 5545) ----------------------------------------

const icsDate = (day: number) => fromDay(day).replaceAll('-', '')

/** Escapes text for an iCalendar value. */
export function icsText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

/** Folds a content line at 75 octets, as the standard asks, without splitting a character. */
export function fold(line: string): string {
  const enc = new TextEncoder()
  const parts: string[] = []
  let cur = ''
  let size = 0
  for (const ch of line) {
    const n = enc.encode(ch).length
    // Continuation lines start with a space, which counts toward their 75.
    if (size + n > (parts.length ? 74 : 75)) { parts.push(cur); cur = ''; size = 0 }
    cur += ch
    size += n
  }
  parts.push(cur)
  return parts.join('\r\n ')
}

/** What an event says in a calendar app's notes. */
function eventNotes(e: CalEvent, many: boolean): string {
  const kind = EVENT_KINDS.find(([k]) => k === e.kind)![2]
  const lines = [`${many ? `${e.project.name}: ` : ''}${e.kind === 'raid' ? `${kindLabel(e.item.kind)} · ${e.what}` : kind}`]
  if (e.kind === 'ticket' && e.item.description) lines.push(e.item.description)
  if (e.kind === 'raid' && e.item.notes) lines.push(e.item.notes)
  if ((e.kind === 'deliverable' || e.kind === 'subtask' || e.kind === 'milestone') && e.item.notes) lines.push(e.item.notes)
  if (e.kind === 'deliverable' || e.kind === 'subtask') lines.push(`${formatDay(toDay(e.item.start))} – ${formatDay(e.day)}, ${e.item.progress}% complete`)
  return lines.join('\n')
}

/** The summary line, e.g. `◆ Launch` or `WEB-5 due: Old blog URLs return 404`. */
export function eventSummary(e: CalEvent, many: boolean): string {
  // A ticket's key already names its project.
  const pre = many && e.kind !== 'ticket' ? `[${e.project.key}] ` : ''
  if (e.kind === 'milestone') return `${pre}◆ ${e.title}`
  if (e.kind === 'ticket') return `${pre}${e.ref} due: ${e.title}`
  if (e.kind === 'raid') return `${pre}${e.ref} ${e.what.toLowerCase()}: ${e.title}`
  return `${pre}${e.done ? '✓ ' : ''}${e.title} due`
}

/**
 * An .ics file of all-day events that Outlook, Google Calendar and Apple
 * Calendar can import or subscribe to. Events don't block time.
 */
export function toIcs(events: CalEvent[], name: string, now = new Date()): string {
  const many = new Set(events.map((e) => e.project.id)).size > 1
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Project Management Central//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(name)}`,
  ]
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}@project-management-central`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(e.day)}`,
      `DTEND;VALUE=DATE:${icsDate(e.day + 1)}`,
      `SUMMARY:${icsText(eventSummary(e, many))}`,
      `DESCRIPTION:${icsText(eventNotes(e, many))}`,
      `CATEGORIES:${icsText(EVENT_KINDS.find(([k]) => k === e.kind)![1])}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    )
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

/** Downloads the events as an .ics file. */
export function downloadIcs(events: CalEvent[], name: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([toIcs(events, name)], { type: 'text/calendar;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
