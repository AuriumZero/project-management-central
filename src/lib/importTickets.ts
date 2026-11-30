// Reads tickets from a sheet and ties each one to a plan task (a deliverable),
// by the task's ID number in the file, its name, or "Parent / Task".

import { fromDay, today } from './dates'
import { outline } from './plan'
import { makeId } from './storage'
import type { Priority, Status, Task, Ticket, TicketType } from './types'
import type { SheetCell, SheetData } from './xlsxRead'

export type TicketField = 'name' | 'key' | 'status' | 'priority' | 'type' | 'task' | 'taskNum' | 'due' | 'description' | 'created'

/** Accepted headings, matched the same way as task and risk headings. */
export const TICKET_HEADINGS: [TicketField, string[]][] = [
  ['name', ['ticket', 'tickettitle', 'title', 'summary', 'subject', 'ticketname', 'issue', 'story', 'name']],
  ['key', ['key', 'ticketid', 'ticketnumber', 'issuekey', 'id', 'number', 'no']],
  ['status', ['status', 'state', 'stage', 'column']],
  ['priority', ['priority', 'urgency', 'severity']],
  ['type', ['type', 'tickettype', 'issuetype', 'kind', 'category']],
  ['task', ['deliverable', 'plantask', 'task', 'linkedtask', 'workpackage', 'epic', 'phase', 'parent', 'milestone']],
  ['taskNum', ['taskid', 'tasknumber', 'taskno', 'deliverableid', 'wbs']],
  ['due', ['due', 'duedate', 'deadline', 'targetdate', 'enddate', 'finish', 'date']],
  ['description', ['description', 'details', 'notes', 'note', 'comments', 'body']],
  ['created', ['created', 'createddate', 'opened', 'datecreated', 'reported']],
]

/** A ticket as read, before it's tied to a task. */
export interface TicketRow {
  ticket: Omit<Ticket, 'num'>
  /** The deliverable as written in the file, if any. */
  ref: string
  /** A task ID number from a Task ID column, if any. */
  refNum: number | null
  line: number
}

const STATUS_WORDS: [RegExp, Status][] = [
  [/^(done|closed|complete|completed|resolved|finished|shipped|released|fixed)/, 'done'],
  [/^(in ?progress|doing|active|started|wip|in ?review|review|testing|qa|blocked)/, 'doing'],
  [/^(backlog|icebox|later|someday|parked)/, 'backlog'],
]
const PRIORITY_WORDS: [RegExp, Priority][] = [
  [/^(urgent|critical|blocker|highest|p0|p1|asap)/, 'urgent'],
  [/^(high|h|major|p2)/, 'high'],
  [/^(low|l|minor|lowest|trivial|p4|p5)/, 'low'],
]
const TYPE_WORDS: [RegExp, TicketType][] = [
  [/^(bug|defect|fault|incident|problem)/, 'bug'],
  [/^(feature|story|userstory|enhancement|improvement|epic|request)/, 'feature'],
  [/^(chore|maintenance|housekeeping|admin|ops)/, 'chore'],
]

const word = <T,>(text: string, words: [RegExp, T][], fallback: T): T => {
  const t = text.trim().toLowerCase()
  return (t && words.find(([re]) => re.test(t))?.[1]) || fallback
}

function priorityOf(cell: SheetCell | undefined): Priority {
  if (!cell) return 'medium'
  // Numbers: 1 is the most urgent, as in most trackers.
  if (/^\d$/.test(cell.text.trim())) return (['urgent', 'urgent', 'high', 'medium', 'low', 'low'] as const)[Math.min(5, Number(cell.text.trim()))]
  return word(cell.text, PRIORITY_WORDS, 'medium')
}

export function readTickets(
  sheet: SheetData,
  cols: Map<TicketField, number>,
  headerRow: number,
  dayOf: (cell: SheetCell | undefined) => number | null,
  todayDay = today(),
): TicketRow[] {
  const at = (cells: (SheetCell | undefined)[], field: TicketField) => {
    const col = cols.get(field)
    return col === undefined ? undefined : cells[col]
  }
  const rows: TicketRow[] = []
  for (let r = headerRow + 1; r < sheet.rows.length; r++) {
    const cells = sheet.rows[r] ?? []
    const title = at(cells, 'name')?.text.trim()
    if (!title) continue
    const due = dayOf(at(cells, 'due'))
    const created = dayOf(at(cells, 'created'))
    const numText = at(cells, 'taskNum')?.text.trim() ?? ''
    rows.push({
      ticket: {
        id: makeId(),
        title,
        status: word(at(cells, 'status')?.text ?? '', STATUS_WORDS, 'todo'),
        priority: priorityOf(at(cells, 'priority')),
        type: word(at(cells, 'type')?.text ?? '', TYPE_WORDS, 'task'),
        taskId: '',
        due: due === null ? '' : fromDay(due),
        description: at(cells, 'description')?.text ?? '',
        created: fromDay(created ?? todayDay),
      },
      ref: at(cells, 'task')?.text.trim() ?? '',
      refNum: /^\d+$/.test(numText) ? Number(numText) : null,
      line: r + 1,
    })
  }
  return rows
}

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * Ties tickets to tasks. `fileTasks` are tasks imported from the same file,
 * numbered by `fileIdByNum` as in the file; `planTasks` are the tasks already
 * in the project the tickets go to. A reference can be a task ID number, a
 * task name, `Parent / Task`, or `5 Wireframes`. File tasks win over plan
 * tasks, and a name used twice goes to its first row.
 */
export function linkTickets(
  rows: TicketRow[],
  fileTasks: Task[],
  fileIdByNum: Map<number, string>,
  planTasks: Task[],
): { tickets: Omit<Ticket, 'num'>[]; unmatched: { title: string; ref: string; line: number }[] } {
  const planNum = new Map(outline(planTasks).map((r) => [r.num, r.task.id]))
  const pools = [fileTasks, planTasks]
  const byName = (name: string, parent?: string) => {
    for (const pool of pools) {
      const names = new Map(pool.map((t) => [t.id, key(t.name)]))
      const hit = pool.find((t) => names.get(t.id) === key(name) && (parent === undefined || (t.parentId && names.get(t.parentId) === key(parent))))
      if (hit) return hit.id
    }
    return ''
  }
  const byNum = (n: number) => (fileTasks.length ? fileIdByNum.get(n) : planNum.get(n)) ?? ''

  const find = (ref: string, refNum: number | null): string => {
    if (refNum !== null) {
      const id = byNum(refNum)
      if (id) return id
    }
    if (!ref) return ''
    const path = ref.split(/\s+[/>›»]\s+/)
    if (path.length === 2) return byName(path[1], path[0]) || byName(path[1])
    if (/^\d+$/.test(ref)) return byNum(Number(ref))
    return byName(ref) || (/^(\d+)[\s.:)-]+(.+)$/.exec(ref) ? byName(ref.replace(/^\d+[\s.:)-]+/, '')) || byNum(Number(ref.match(/^\d+/)![0])) : '')
  }

  const unmatched: { title: string; ref: string; line: number }[] = []
  const tickets = rows.map(({ ticket, ref, refNum, line }) => {
    const taskId = find(ref, refNum)
    if (!taskId && (ref || refNum !== null)) unmatched.push({ title: ticket.title, ref: ref || String(refNum), line })
    return { ...ticket, taskId }
  })
  return { tickets, unmatched }
}
