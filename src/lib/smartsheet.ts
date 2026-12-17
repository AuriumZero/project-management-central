// A second Excel export, shaped for Smartsheet's Import > Microsoft Excel.
// Smartsheet reads only the first worksheet, takes its first row as column
// names, turns Excel row grouping into row hierarchy, and maps columns named
// like "Start Date", "Duration" and "Predecessors" when dependencies are
// turned on. So the plan goes on sheet one as a plain table: no title rows,
// no merged cells, row numbers that match Smartsheet's, and parents grouped
// over their subtasks. Instructions go on a second sheet, which the import skips.
import { calendarOf, holidaysBetween, workdaysBetween } from './calendar'
import { fromDay, toDay, today } from './dates'
import { duration, outline, projectSummary } from './plan'
import { feederOf } from './program'
import { WORK_STATUS_NAME, workStatus } from './workStatus'
import { PROBLEM_TEXT, roleName, rowName, rowProblems } from './raci'
import type { AppState, Dependency, Project, Task } from './types'
import { buildXlsx, excelDate } from './xlsx'
import type { Cell, CellStyle, Sheet } from './xlsx'

const DATE = 'mm/dd/yyyy'

const STYLES = {
  head: { bold: true },
  bold: { bold: true },
  boldDate: { bold: true, numFmt: DATE },
  boldPct: { bold: true, numFmt: '0%' },
  plain: {},
  date: { numFmt: DATE },
  pct: { numFmt: '0%' },
  title: { bold: true, size: 14 },
  note: { wrap: true, valign: 'top' },
} satisfies Record<string, CellStyle>

type StyleName = keyof typeof STYLES
const NAMES = Object.keys(STYLES) as StyleName[]
const S = Object.fromEntries(NAMES.map((n, i) => [n, i])) as Record<StyleName, number>
const cell = (v: string | number | undefined, style: StyleName = 'plain'): Cell => ({ v, s: S[style] })

/** Column names Smartsheet recognizes when you set up a project sheet. */
export const SMARTSHEET_COLUMNS = ['Task Name', 'Start Date', 'End Date', 'Duration', 'Predecessors', '% Complete', 'Assigned To', 'Status', 'Notes'] as const

/** One predecessor in Smartsheet's notation: `3`, `5SS`, `7FS +2d`, `4FF -1d`. */
export function smartsheetLink(row: number, link: Pick<Dependency, 'type' | 'lag'>): string {
  if (!link.lag) return `${row}${link.type === 'FS' ? '' : link.type}`
  return `${row}${link.type} ${link.lag > 0 ? '+' : '-'}${Math.abs(link.lag)}d`
}

/** Smartsheet duration text: `5d`, or `0` for a milestone (a diamond on its Gantt chart). */
export const smartsheetDuration = (days: number) => (days ? `${days}d` : '0')

/** `Waits on PLAT: API sign-off (+2d)` for links to other projects, which Smartsheet can't hold. */
function waitsText(task: Task, program: AppState | undefined): string {
  if (!task.waitsOn?.length || !program) return ''
  const parts = task.waitsOn.flatMap((l) => {
    const f = feederOf(program, l)
    return f ? [`${f.project.key}: ${f.task.name.trim() || 'Untitled'}${l.lag ? ` (${l.lag > 0 ? '+' : ''}${l.lag}d)` : ''}`] : []
  })
  return parts.length ? `Waits on ${parts.join('; ')}` : ''
}

interface PlanRow {
  name: string
  level: number
  start: number
  end: number
  days: number
  preds: string
  progress: number
  assignee: string
  status: string
  notes: string
  parent: boolean
}

/** The project row (if there are tasks) and every task, with Smartsheet row numbers in the links. */
export function smartsheetRows(project: Project, program?: AppState): PlanRow[] {
  const { tasks } = project
  const cal = calendarOf(project)
  const rows = outline(tasks)
  const summary = projectSummary(tasks)
  // Smartsheet numbers rows from 1 under the header; the project row takes 1.
  const first = summary ? 2 : 1
  const rowById = new Map(rows.map((r, i) => [r.task.id, first + i]))
  const list: PlanRow[] = summary ? [{
    name: project.name, level: 0, start: summary.start, end: summary.end, days: workdaysBetween(summary.start, summary.end, cal),
    preds: '', progress: summary.progress, assignee: '', status: '', notes: project.description, parent: true,
  }] : []
  for (const { task, depth, hasChildren } of rows) {
    list.push({
      name: task.name.trim() || 'Untitled',
      level: (summary ? 1 : 0) + depth,
      start: toDay(task.start), end: toDay(task.end), days: duration(task, cal),
      preds: task.deps.filter((d) => rowById.has(d.id)).map((d) => smartsheetLink(rowById.get(d.id)!, d)).join(', '),
      progress: task.progress,
      // Parent rows roll up in Smartsheet, like here.
      assignee: hasChildren ? '' : task.assignee,
      status: WORK_STATUS_NAME[workStatus(task, today(), tasks)],
      notes: [task.notes?.trim(), waitsText(task, program)].filter(Boolean).join('\n'),
      parent: hasChildren,
    })
  }
  return list
}

function planSheet(project: Project, program?: AppState): Sheet {
  const rows = smartsheetRows(project, program)
  return {
    name: 'Project plan',
    cols: [44, 12, 12, 10, 16, 11, 22, 14, 48],
    freeze: { rows: 1, cols: 0 },
    // Header at level 0, then each row grouped by its depth so Smartsheet indents it.
    outline: [0, ...rows.map((r) => r.level)],
    rows: [
      SMARTSHEET_COLUMNS.map((c) => cell(c, 'head')),
      ...rows.map((r) => [
        cell(r.name, r.parent ? 'bold' : 'plain'),
        cell(excelDate(r.start), r.parent ? 'boldDate' : 'date'),
        cell(excelDate(r.end), r.parent ? 'boldDate' : 'date'),
        cell(smartsheetDuration(r.days), r.parent ? 'bold' : 'plain'),
        cell(r.preds),
        cell(r.progress / 100, r.parent ? 'boldPct' : 'pct'),
        cell(r.assignee),
        cell(r.status),
        cell(r.notes),
      ]),
    ],
  }
}

/** Steps for the import, plus the days off to copy into Smartsheet's project settings. */
function howToSheet(project: Project): Sheet {
  const cal = calendarOf(project)
  const summary = projectSummary(project.tasks)
  const off = summary ? holidaysBetween(summary.start, summary.end, cal) : []
  const lines: (Cell | null)[][] = [
    [cell('Import this plan into Smartsheet', 'title')],
    [],
    [cell('1. In Smartsheet, choose Import (from the + or Create menu), then Microsoft Excel, and pick this file. Only the first tab, "Project plan", is imported.', 'note')],
    [cell('2. Leave "Row 1" selected as the column headers and import. Parent tasks come in indented under the project row, as they are in the app.', 'note')],
    [cell('3. Open the sheet\'s Gantt view, then Project settings (or Sheet settings > Dependencies). Turn on Dependencies and map Start Date, End Date, Duration, Predecessors and % Complete to the columns of the same name.', 'note')],
    [cell(`4. Set Working days to ${project.workWeek === 'all' ? 'every day of the week' : 'Monday to Friday'}${off.length ? ' and add the non-working days listed below' : ''}, so Smartsheet keeps the same dates.`, 'note')],
    [cell('5. Optionally change Assigned To to a Contact List column so people get notifications, and Status to a Dropdown column.', 'note')],
    ...(project.raci?.rows.length ? [[cell('6. The RACI matrix is on the "RACI" tab. Smartsheet imports one tab per file, so to bring it in as its own sheet: in Excel, right-click the RACI tab, choose Move or Copy, pick (new book), save that file and import it the same way.', 'note')]] : []),
    [],
    [cell('What doesn\'t carry over', 'bold')],
    [cell('Smartsheet numbers rows from 1, and the project row is row 1, so a task\'s Smartsheet row is one more than its ID in the app. The predecessors in this file already use the Smartsheet numbers.', 'note')],
    [cell('Start dates you pinned by hand become ordinary start dates; Smartsheet recalculates linked tasks from their predecessors. Links to other projects in the program are written in Notes, since Smartsheet links rows only within one sheet. The RAID log, budget, stakeholders and change requests stay in the app: use the full Excel export for those.', 'note')],
  ]
  if (off.length) {
    lines.push([], [cell('Non-working days during the plan', 'bold')], [cell('Date', 'head'), cell('Holiday', 'head')])
    for (const h of off) lines.push([cell(excelDate(h.day), 'date'), cell(h.name)])
  }
  return { name: 'How to import', cols: [100, 30], rows: lines }
}

/**
 * The RACI matrix as a plain table Smartsheet can import: Activity first (the
 * primary column), one column per person or role, then Check.
 */
function raciTab(project: Project): Sheet {
  const raci = project.raci!
  const heads = raci.roles.map((r) => {
    const { name, sub } = roleName(r, project.stakeholders)
    return sub ? `${name} (${sub})` : name
  })
  return {
    name: 'RACI',
    cols: [44, ...raci.roles.map(() => 16), 24],
    freeze: { rows: 1, cols: 0 },
    rows: [
      ['Activity', ...heads, 'Check'].map((h) => cell(h, 'head')),
      ...raci.rows.map((r) => [
        cell(rowName(r, project.tasks)),
        ...raci.roles.map((role) => cell(r.cells?.[role.id])),
        cell(rowProblems(r, raci.roles).map((x) => PROBLEM_TEXT[x]).join(', ') || 'OK'),
      ]),
    ],
  }
}

/** The plan as an Excel workbook that Smartsheet imports as a project sheet with hierarchy and dependencies. */
export function smartsheetWorkbook(project: Project, program?: AppState): Uint8Array {
  return buildXlsx({
    sheets: [planSheet(project, program), howToSheet(project), ...(project.raci?.rows.length ? [raciTab(project)] : [])],
    styles: NAMES.map((n) => STYLES[n]),
  })
}

export function smartsheetFileName(project: Project, todayDay = today()): string {
  const base = project.name.trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').slice(0, 60) || project.key
  return `${base}-smartsheet-${fromDay(todayDay)}.xlsx`
}

/** Downloads the Smartsheet-ready workbook. */
export function downloadSmartsheet(project: Project, program?: AppState): void {
  const bytes = smartsheetWorkbook(project, program)
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: smartsheetFileName(project) })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
