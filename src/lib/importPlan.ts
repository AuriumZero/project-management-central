// Turns the sheets of a workbook into tasks and risks. Columns are found by
// their headings, under the names this app's own export uses and the usual
// alternatives (Microsoft Project's, and plain spreadsheets'), so a file
// exported from here imports back unchanged.

import { addWorkdays, nextWorkday } from './calendar'
import type { Calendar } from './calendar'
import { fromDay, toDay, today } from './dates'
import { parseDateText, parsePercent } from './paste'
import { keepManualStarts, outline, parsePredecessors } from './plan'
import { makeId } from './storage'
import { workStatus } from './workStatus'
import type { BudgetLine, Impact, Risk, RiskKind, Task } from './types'
import { kindOfRef, parseMoney } from './budget'
import { readTickets, TICKET_HEADINGS } from './importTickets'
import type { TicketField, TicketRow } from './importTickets'
import type { SheetCell, SheetData } from './xlsxRead'

type TaskField = 'name' | 'id' | 'type' | 'level' | 'wbs' | 'parent' | 'start' | 'end' | 'days' | 'progress' | 'assignee' | 'preds' | 'milestone' | 'notes' | 'status'
type RiskField = 'name' | 'kind' | 'impact' | 'likelihood' | 'notes' | 'status' | 'closed' | 'resolution' | 'due' | 'task'
/** `name` is the IO/PO number, so the shared heading search can require it. */
type BudgetField = 'name' | 'kind' | 'vendor' | 'approved' | 'committed' | 'spent' | 'tasks' | 'notes'

/**
 * Accepted headings for each column, compared without case, spaces or
 * punctuation. Fields are matched in this order, each taking the first
 * heading on its list that is still free, so "Description" is a risk's name
 * only when there is no "Risk" column, and otherwise its notes.
 */
const TASK_HEADINGS: [TaskField, string[]][] = [
  ['name', ['task', 'taskname', 'name', 'title', 'activity', 'activityname', 'item', 'deliverable', 'workitem', 'summary']],
  ['id', ['id', 'number', 'no', 'num', 'taskid', 'row']],
  ['type', ['type', 'tasktype', 'kind']],
  ['level', ['outlinelevel', 'level']],
  ['wbs', ['wbs', 'outlinenumber']],
  ['parent', ['parent', 'parenttask', 'phase', 'group', 'workstream', 'stage']],
  ['start', ['start', 'startdate', 'begin', 'begindate', 'plannedstart', 'from']],
  ['end', ['finish', 'end', 'finishdate', 'enddate', 'due', 'duedate', 'plannedfinish', 'deadline', 'to']],
  ['days', ['days', 'duration', 'durationdays', 'workdays', 'workingdays', 'length']],
  ['progress', ['percentcomplete', 'complete', 'progress', 'pctcomplete', 'percentdone', 'done']],
  ['assignee', ['assignee', 'assignedto', 'owner', 'resourcenames', 'resource', 'resources', 'responsible', 'who']],
  ['preds', ['predecessors', 'predecessor', 'pred', 'preds', 'dependson', 'dependencies']],
  ['milestone', ['milestone']],
  ['notes', ['notes', 'note', 'comments', 'comment', 'description', 'details']],
  ['status', ['status', 'taskstatus', 'state']],
]

const RISK_HEADINGS: [RiskField, string[]][] = [
  ['name', ['item', 'raiditem', 'riskorissue', 'riskissue', 'risk', 'issue', 'assumption', 'decision', 'dependency', 'riskdescription', 'issuedescription', 'title', 'name', 'description', 'summary']],
  ['kind', ['type', 'classification', 'category', 'kind']],
  ['impact', ['impact', 'severity', 'consequence']],
  ['likelihood', ['likelihood', 'probability', 'possibility', 'chance']],
  ['notes', ['notes', 'note', 'mitigation', 'mitigationplan', 'response', 'actions', 'comments', 'comment', 'description', 'details']],
  ['status', ['status', 'state', 'openclosed']],
  ['closed', ['closed', 'closedon', 'dateclosed', 'closeddate', 'closedate']],
  ['resolution', ['resolution', 'outcome', 'closurenote', 'howresolved']],
  ['due', ['keydate', 'date', 'due', 'duedate', 'targetdate', 'deadline', 'decideby', 'neededby', 'resolveby', 'watchfrom', 'checkby', 'by']],
  ['task', ['waitingtask', 'neededfor', 'fortask', 'blockedtask', 'linkedtask', 'task', 'taskid']],
]

const BUDGET_HEADINGS: [BudgetField, string[]][] = [
  ['name', ['iopo', 'iopono', 'ioponumber', 'ponumber', 'pono', 'ionumber', 'iono', 'po', 'io', 'purchaseorder', 'purchaseordernumber', 'internalorder', 'internalordernumber', 'ordernumber', 'order', 'costcode', 'reference', 'ref']],
  ['kind', ['type', 'ordertype', 'kind']],
  ['vendor', ['vendordescription', 'vendor', 'supplier', 'vendorname', 'suppliername', 'payee', 'description', 'item', 'name']],
  ['approved', ['approved', 'approvedamount', 'approvedbudget', 'budget', 'budgetamount', 'povalue', 'ordervalue', 'amount', 'value', 'total', 'authorized', 'authorised']],
  ['committed', ['committed', 'commitment', 'commitments', 'openpo', 'openamount', 'open', 'encumbered', 'reserved', 'accrued', 'accruals']],
  ['spent', ['spent', 'spend', 'actual', 'actuals', 'actualspend', 'invoiced', 'paid', 'expended']],
  ['tasks', ['paysfor', 'linkedtasks', 'tasks', 'task', 'fortask']],
  ['notes', ['notes', 'note', 'comments', 'comment', 'details']],
]

/** `% Complete` → `percentcomplete`; a note in brackets such as `Impact (1-5)` is dropped. */
const norm = (heading: string) => heading.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, '').replace(/%/g, 'percent').replace(/#/g, 'number').replace(/[^a-z0-9]/g, '')

interface Header<F extends string> { row: number; cols: Map<F, number>; labels: Map<F, string> }

function matchHeadings<F extends string>(cells: (SheetCell | undefined)[], spec: [F, string[]][]): Pick<Header<F>, 'cols' | 'labels'> {
  const headings = cells.map((c) => (c ? norm(c.text) : ''))
  const used = new Set<number>()
  const cols = new Map<F, number>()
  const labels = new Map<F, string>()
  for (const [field, names] of spec) {
    for (const name of names) {
      const col = headings.findIndex((h, i) => h === name && !used.has(i))
      if (col >= 0) {
        cols.set(field, col)
        labels.set(field, cells[col]!.text)
        used.add(col)
        break
      }
    }
  }
  return { cols, labels }
}

/** The heading row: the one in the first 15 rows matching the most columns, with a name column. */
function findHeader<F extends string>(sheet: SheetData, spec: [F, string[]][]): Header<F> | null {
  let best: Header<F> | null = null
  sheet.rows.slice(0, 15).forEach((cells, row) => {
    const match = matchHeadings(cells, spec)
    if (match.cols.has('name' as F) && (!best || match.cols.size > best.cols.size)) best = { row, ...match }
  })
  return best
}

export interface ImportResult {
  tasks: Task[]
  risks: Risk[]
  /** Tickets as read, not yet tied to tasks: see `linkTickets`. */
  tickets: TicketRow[]
  /** Budget lines by IO/PO number, tied to tasks read from the same file. */
  budget: BudgetLine[]
  /** Task ID numbers in the file, for tickets that refer to tasks by number. */
  taskIdByNum: Map<number, string>
  /** Sheets the tasks, risks and tickets came from. */
  taskSheet?: string
  riskSheet?: string
  ticketSheet?: string
  budgetSheet?: string
  /** Column headings that were used, as written in the file. */
  taskColumns: string[]
  riskColumns: string[]
  ticketColumns: string[]
  budgetColumns: string[]
  /** The project row of a file exported from this app, when there is one. */
  project?: { name: string; description: string }
  /** Problems with individual cells that were skipped. */
  warnings: string[]
}

/**
 * Finds a sheet of tasks, a sheet of risks, tickets and a budget, and reads
 * them. `existing` is the plan budget lines link to when the file has none. Tasks with predecessors keep their dates from
 * the file as "start no earlier than", so the import doesn't move anything.
 */
export function readPlan(sheets: SheetData[], week: Calendar, todayDay = today(), existing: Task[] = []): ImportResult {
  const result: ImportResult = { tasks: [], risks: [], tickets: [], budget: [], taskIdByNum: new Map(), taskColumns: [], riskColumns: [], ticketColumns: [], budgetColumns: [], warnings: [] }

  // Budget: a sheet with an IO/PO number and an amount column that isn't a
  // plan (no start date). One named for the budget wins.
  const budgetSheets = sheets
    .map((sheet) => ({ sheet, header: findHeader(sheet, BUDGET_HEADINGS), plan: findHeader(sheet, TASK_HEADINGS) }))
    .filter((s): s is { sheet: SheetData; header: Header<BudgetField>; plan: Header<TaskField> | null } =>
      !!s.header && (['approved', 'committed', 'spent'] as const).some((f) => s.header!.cols.has(f)) && !s.plan?.cols.has('start'))
  const budgety = budgetSheets.sort((a, b) => Number(/budget|finance|cost/i.test(b.sheet.name)) - Number(/budget|finance|cost/i.test(a.sheet.name)) || b.header.cols.size - a.header.cols.size)[0]
  const others = sheets.filter((sheet) => sheet !== budgety?.sheet)

  // Risks: a sheet with a name and an impact or likelihood column.
  const riskSheets = others
    .map((sheet) => ({ sheet, header: findHeader(sheet, RISK_HEADINGS) }))
    .filter((s): s is { sheet: SheetData; header: Header<RiskField> } => !!s.header && (s.header.cols.has('impact') || s.header.cols.has('likelihood')))
  const risky = riskSheets.sort((a, b) => b.header.cols.size - a.header.cols.size)[0]

  // Tickets: a sheet with a title and a status or priority column that isn't a
  // plan (no start date), or one named for tickets.
  const ticketSheets = others
    .filter((sheet) => sheet !== risky?.sheet)
    .map((sheet) => ({ sheet, header: findHeader(sheet, TICKET_HEADINGS), plan: findHeader(sheet, TASK_HEADINGS) }))
    .filter((s): s is { sheet: SheetData; header: Header<TicketField>; plan: Header<TaskField> | null } =>
      !!s.header && (s.header.cols.has('status') || s.header.cols.has('priority') || /ticket/i.test(s.sheet.name)) && !s.plan?.cols.has('start'))
  const tickety = ticketSheets.sort((a, b) => Number(/ticket/i.test(b.sheet.name)) - Number(/ticket/i.test(a.sheet.name)) || b.header.cols.size - a.header.cols.size)[0]

  // Tasks: the sheet (other than the risks' and tickets') with the most recognised columns.
  const taskSheets = others
    .filter((sheet) => sheet !== risky?.sheet && sheet !== tickety?.sheet)
    .map((sheet) => ({ sheet, header: findHeader(sheet, TASK_HEADINGS) }))
    .filter((s): s is { sheet: SheetData; header: Header<TaskField> } => !!s.header)
  const tasky = taskSheets.sort((a, b) => b.header.cols.size - a.header.cols.size)[0]

  if (tasky) {
    result.taskSheet = tasky.sheet.name
    result.taskColumns = [...tasky.header.labels.values()]
    readTasks(tasky.sheet, tasky.header, week, todayDay, result)
  }
  if (tickety) {
    result.ticketSheet = tickety.sheet.name
    result.ticketColumns = [...tickety.header.labels.values()]
    result.tickets = readTickets(tickety.sheet, tickety.header.cols, tickety.header.row, dayOf, todayDay)
  }
  if (risky) {
    result.riskSheet = risky.sheet.name
    result.riskColumns = [...risky.header.labels.values()]
    result.risks = readRisks(risky.sheet, risky.header, result)
  }
  if (budgety) {
    result.budgetSheet = budgety.sheet.name
    result.budgetColumns = [...budgety.header.labels.values()]
    // Without a plan in the file, budget lines link to the project's own tasks.
    const plan = result.tasks.length || !existing.length
      ? result
      : { tasks: existing, taskIdByNum: new Map(outline(existing).map((r) => [r.num, r.task.id])), warnings: result.warnings }
    result.budget = readBudget(budgety.sheet, budgety.header, plan)
  }
  return result
}

/**
 * Budget lines, one per row with an IO/PO number. A total row is skipped.
 * Amounts can be numbers or text such as `$12,500.00` or `(1,200)`; one that
 * can't be read counts as 0 with a warning.
 */
function readBudget(sheet: SheetData, header: Header<BudgetField>, result: Pick<ImportResult, 'tasks' | 'taskIdByNum' | 'warnings'>): BudgetLine[] {
  const at = (cells: (SheetCell | undefined)[], field: BudgetField) => {
    const col = header.cols.get(field)
    return col === undefined ? undefined : cells[col]
  }
  // Linked tasks as `3 Visual design` (the export), an ID number, or a name; one per line or separated by ; or ,.
  const taskOf = (text: string) => {
    const m = /^(\d+)\b\s*(.*)$/.exec(text)
    const byNum = m ? result.taskIdByNum.get(Number(m[1])) : undefined
    if (byNum) return byNum
    const name = (m ? m[2] : text).trim().toLowerCase()
    return result.tasks.find((t) => t.name.trim().toLowerCase() === name)?.id
  }
  const lines: BudgetLine[] = []
  for (let r = header.row + 1; r < sheet.rows.length; r++) {
    const cells = sheet.rows[r] ?? []
    const ref = at(cells, 'name')?.text.trim() ?? ''
    if (!ref || /^(grand )?totals?\b/i.test(ref)) continue
    const amount = (field: BudgetField) => {
      const c = at(cells, field)
      if (!c || !c.text.trim()) return 0
      const n = c.num ?? parseMoney(c.text)
      if (n === null) {
        result.warnings.push(`Row ${r + 1}, ${ref}: ${header.labels.get(field)} “${c.text}” isn't an amount, so it's 0.`)
        return 0
      }
      return Math.round(n * 100) / 100
    }
    const tasks = [...new Set((at(cells, 'tasks')?.text ?? '').split(/\n|;|,(?!\d)/).map((x) => x.trim()).filter(Boolean).map(taskOf).filter((id): id is string => !!id))]
    const notes = at(cells, 'notes')?.text.trim()
    lines.push({
      id: makeId(),
      ref,
      kind: kindOfRef(at(cells, 'kind')?.text ?? '', ref),
      vendor: at(cells, 'vendor')?.text.trim() ?? '',
      approved: amount('approved'),
      committed: amount('committed'),
      spent: amount('spent'),
      ...(tasks.length ? { tasks } : {}),
      ...(notes ? { notes } : {}),
    })
  }
  return lines
}

const serialToDay = (serial: number) => Math.round(serial) - 25569

function dayOf(cell: SheetCell | undefined): number | null {
  if (!cell) return null
  // A number in a date column is a date serial even without a date format.
  if (cell.num !== undefined && cell.num > 1000) return serialToDay(cell.num)
  const iso = parseDateText(cell.text) ?? parseDateText(cell.text.replace(/^[a-z]{3,9},?\s+/i, ''))
  return iso ? toDay(iso) : null
}

/** `5`, `5d`, `5 days`, `2w` or `2 weeks` in working days. */
function daysOf(cell: SheetCell | undefined, week: Calendar): number | null {
  if (!cell) return null
  const m = /^(\d+(?:\.\d+)?)\s*(d|days?|edays?|w|wks?|weeks?)?\??$/i.exec(cell.text.trim())
  if (!m) return null
  const n = Number(m[1]) * (m[2] && /^w/i.test(m[2]) ? (week === 'all' ? 7 : 5) : 1)
  return Math.ceil(n)
}

function percentOf(cell: SheetCell | undefined): number | null {
  if (!cell) return null
  if (cell.percent && cell.num !== undefined) return Math.max(0, Math.min(100, Math.round(cell.num * 100)))
  return parsePercent(cell.text)
}

const yes = (cell: SheetCell | undefined) => !!cell && /^(y|yes|true|x|1|✓|◆)$/i.test(cell.text)

function readTasks(sheet: SheetData, header: Header<TaskField>, week: Calendar, todayDay: number, result: ImportResult): void {
  const at = (cells: (SheetCell | undefined)[], field: TaskField) => {
    const col = header.cols.get(field)
    return col === undefined ? undefined : cells[col]
  }
  const tasks: Task[] = []
  const idByNum = new Map<number, string>()
  const predText = new Map<string, { text: string; line: number }>()
  const parentByName = new Map<string, string>()
  let lastTop = ''
  let num = 0

  for (let r = header.row + 1; r < sheet.rows.length; r++) {
    const cells = sheet.rows[r] ?? []
    const nameCell = at(cells, 'name')
    const rawName = nameCell?.text ?? ''
    const name = rawName.trim()
    if (!name) continue
    const type = norm(at(cells, 'type')?.text ?? '')
    const idText = at(cells, 'id')?.text.trim() ?? ''
    // Row 0 of this app's export is the project itself.
    const level0 = at(cells, 'level')?.text.trim() === '0' || at(cells, 'wbs')?.text.trim() === '0'
    if (type === 'project' || type === 'projectsummary' || ((idText === '0' || level0) && !tasks.length)) {
      result.project = { name, description: at(cells, 'notes')?.text ?? '' }
      continue
    }

    // Outline: from a level or WBS column, a parent column, an indent, or the type.
    const level = Number(at(cells, 'level')?.text)
    const wbs = at(cells, 'wbs')?.text.trim()
    const parentName = at(cells, 'parent')?.text.trim()
    let sub: boolean
    if (Number.isFinite(level) && level > 0) sub = level > 1
    else if (wbs) sub = wbs.replace(/\.$/, '').includes('.')
    else if (parentName) sub = true
    else if ((nameCell?.indent ?? 0) > 0 || /^\s/.test(rawName)) sub = true
    else sub = type === 'subtask' || type === 'child'

    const id = makeId()
    let parentId = ''
    if (parentName) {
      parentId = parentByName.get(parentName.toLowerCase()) ?? ''
      if (!parentId) {
        // The parent named in the column isn't a row of its own: add it.
        parentId = makeId()
        tasks.push({ id: parentId, name: parentName, start: fromDay(todayDay), end: fromDay(todayDay), progress: 0, deps: [], parentId: '', assignee: '', notes: '' })
        parentByName.set(parentName.toLowerCase(), parentId)
      }
    } else if (sub && lastTop) parentId = lastTop
    if (!parentId) {
      lastTop = id
      parentByName.set(name.toLowerCase(), id)
    }

    // Dates: any two of start, finish and days give the third.
    const days = daysOf(at(cells, 'days'), week)
    const milestone = type === 'milestone' || yes(at(cells, 'milestone')) || days === 0
    let start = dayOf(at(cells, 'start'))
    let end = dayOf(at(cells, 'end'))
    const length = Math.max(1, days ?? 1)
    if (start === null && end !== null) start = addWorkdays(end, -(length - 1), week)
    if (start === null) start = todayDay
    start = nextWorkday(start, week)
    if (milestone) end = start
    else if (end === null || end < start) end = addWorkdays(start, length - 1, week)

    // A Status column: the five statuses in the app, plus common synonyms.
    const said = (at(cells, 'status')?.text ?? '').toLowerCase().trim()
    const picked = !said ? undefined
      : /hold|pause|blocked/.test(said) ? 'on-hold' as const
      : /not ?started|not begun|to ?do/.test(said) ? 'not-started' as const
      : /complete|done|finished|closed/.test(said) ? 'complete' as const
      : /progress|started|active|doing|under ?way/.test(said) ? 'in-progress' as const
      : /schedul|planned|upcoming/.test(said) ? 'scheduled' as const
      : undefined
    const progress = percentOf(at(cells, 'progress')) ?? (picked === 'complete' ? 100 : null)
    // Kept only where it says more than the dates and % do, so it still moves with them.
    const implied = workStatus({ id, name, parentId, start: fromDay(start), end: fromDay(end), progress: progress ?? 0, deps: [], assignee: '' }, todayDay)
    const status = picked && picked !== 'complete' && picked !== implied && (progress ?? 0) < 100 ? picked : undefined
    const task: Task = {
      id, name, parentId,
      start: fromDay(start), end: fromDay(end),
      progress: milestone ? 0 : progress ?? 0,
      ...(status ? { status } : {}),
      deps: [],
      assignee: at(cells, 'assignee')?.text ?? '',
      notes: at(cells, 'notes')?.text ?? '',
      ...(milestone ? { milestone: true } : {}),
    }
    tasks.push(task)

    // Predecessors refer to the ID column, or else to row numbers as in Microsoft Project.
    num++
    const own = /^\d+$/.test(idText) ? Number(idText) : num
    if (!idByNum.has(own)) idByNum.set(own, id)
    const preds = at(cells, 'preds')?.text.trim()
    if (preds) predText.set(id, { text: preds, line: r + 1 })
  }

  for (const task of tasks) {
    const preds = predText.get(task.id)
    if (!preds) continue
    const deps = parsePredecessors(preds.text, idByNum, task.id)
    if (typeof deps === 'string') result.warnings.push(`Row ${preds.line}, “${task.name}”: predecessors “${preds.text}” skipped. ${deps}`)
    else task.deps = deps
  }
  result.tasks = keepManualStarts(tasks, week)
  result.taskIdByNum = idByNum
}

const IMPACT_WORDS: [RegExp, Impact][] = [
  [/^(h|hi|high|very ?high|critical|severe|major|extreme|catastrophic)/, 'high'],
  [/^(l|lo|low|very ?low|minor|negligible|insignificant)/, 'low'],
  [/^(m|med|medium|moderate|mid)/, 'medium'],
]

const LIKELIHOOD_WORDS: [RegExp, number][] = [
  [/^(very ?high|almost certain|certain)/, 90],
  [/^(very ?low|rare|remote)/, 10],
  [/^(h|high|likely|probable)/, 75],
  [/^(m|med|medium|moderate|possible)/, 50],
  [/^(l|low|unlikely)/, 25],
]

function readRisks(sheet: SheetData, header: Header<RiskField>, plan: Pick<ImportResult, 'tasks' | 'taskIdByNum'>): Risk[] {
  const at = (cells: (SheetCell | undefined)[], field: RiskField) => {
    const col = header.cols.get(field)
    return col === undefined ? undefined : cells[col]
  }
  const rows = sheet.rows.slice(header.row + 1).filter((cells) => at(cells ?? [], 'name')?.text.trim())
  // Impact scored as numbers: 1–3, or 1–5 when any is above 3.
  const scores = rows.map((cells) => at(cells, 'impact')?.num).filter((n): n is number => n !== undefined)
  const outOf5 = scores.some((n) => n > 3)

  // Closed when a Status says so or a Closed date is filled in.
  const closedFields = (cells: (SheetCell | undefined)[]): Partial<Risk> => {
    const status = (at(cells, 'status')?.text ?? '').toLowerCase()
    const on = dayOf(at(cells, 'closed'))
    const closed = /closed|resolved|done|retired/.test(status) || (on !== null && !/open|active/.test(status))
    if (!closed) return {}
    const resolution = at(cells, 'resolution')?.text.trim()
    return { closed: fromDay(on ?? today()), ...(resolution ? { resolution } : {}) }
  }

  // A dependency's waiting task, by the plan's ID number or by name.
  const taskOf = (cell: SheetCell | undefined) => {
    const text = cell?.text.trim() ?? ''
    if (!text) return undefined
    const byNum = /^\d+$/.test(text) ? plan.taskIdByNum.get(Number(text)) : undefined
    return byNum ? plan.tasks.find((t) => t.id === byNum) : plan.tasks.find((t) => t.name.trim().toLowerCase() === text.toLowerCase())
  }
  // The key date, and for a dependency the task waiting on it. A date that is
  // just the task's start (as the export writes it) is left to follow the task.
  const dateFields = (cells: (SheetCell | undefined)[], kind: RiskKind): Partial<Risk> => {
    const day = dayOf(at(cells, 'due'))
    const task = kind === 'dependency' ? taskOf(at(cells, 'task')) : undefined
    const due = day === null || (task && toDay(task.start) === day) ? undefined : fromDay(day)
    return { ...(due ? { due } : {}), ...(task ? { task: task.id } : {}) }
  }

  return rows.map((cells) => {
    const kind = kindOf(at(cells, 'kind')?.text ?? '')
    const impactCell = at(cells, 'impact')
    let impact: Impact = 'medium'
    if (impactCell?.num !== undefined) {
      const n = impactCell.num
      impact = outOf5 ? (n <= 2 ? 'low' : n >= 4 ? 'high' : 'medium') : n <= 1 ? 'low' : n >= 3 ? 'high' : 'medium'
    } else if (impactCell) {
      impact = IMPACT_WORDS.find(([re]) => re.test(impactCell.text.toLowerCase()))?.[1] ?? 'medium'
    }
    const likelyCell = at(cells, 'likelihood')
    let likelihood = percentOf(likelyCell)
    if (likelihood === null && likelyCell) likelihood = LIKELIHOOD_WORDS.find(([re]) => re.test(likelyCell.text.toLowerCase()))?.[1] ?? null
    return {
      id: makeId(),
      name: at(cells, 'name')!.text.trim(),
      kind,
      impact,
      likelihood: likelihood ?? (kind === 'issue' ? 100 : 50),
      notes: at(cells, 'notes')?.text ?? '',
      ...dateFields(cells, kind),
      ...closedFields(cells),
    }
  })
}

/** A RAID type from a Type cell: `Assumption`, `D`, `Issue`… Anything else is a risk. */
function kindOf(text: string): RiskKind {
  const t = text.trim().toLowerCase()
  if (/assum/.test(t) || t === 'a') return 'assumption'
  if (/depend/.test(t) || t === 'dep') return 'dependency'
  if (/decision|decided/.test(t) || t === 'd') return 'decision'
  if (/issue/.test(t) || t === 'i') return 'issue'
  return 'risk'
}

/** A project name from a file name: `Website-relaunch-plan-2026-10-01.xlsx` → `Website relaunch`. */
export function nameFromFile(fileName: string): string {
  return fileName
    .replace(/\.[^.]+$/, '')
    .replace(/-plan-\d{4}-\d{2}-\d{2}$/, '')
    .replace(/[-_]+/g, ' ')
    .trim() || 'Imported plan'
}
