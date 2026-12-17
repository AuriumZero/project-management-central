import { calendarOf, isWorkday, workdaysBetween } from './calendar'
import { dayOfMonth, formatDay, fromDay, toDay, today, weekday } from './dates'
import { duration, formatPredecessors, formatSuccessors, outline, projectSummary } from './plan'
import { WORK_STATUS_NAME, workStatus } from './workStatus'
import { ENGAGEMENT, engagement } from './stakeholders'
import { PROBLEM_TEXT, RACI_CODES, RACI_NAMES, roleName, rowName, rowProblems } from './raci'
import { raidDate, waitingTask } from './raidDates'
import { kindLabel, raidIds, usesLikelihood } from './riskHistory'
import { IMPACTS, STATUSES } from './types'
import { feederOf } from './program'
import { BUDGET_STATE_NAMES, isFlagged, isNoted, refLabel, totals } from './budget'
import { changeId, kindName, statusName } from './changes'
import { areaName, lessonKindName, orderLessons } from './closeout'
import { earnedValue, hasEarnedValue } from './earnedValue'
import type { EvFigures } from './earnedValue'
import type { AppState, Project, Risk, Task } from './types'
import { buildXlsx, colName, excelDate, ref } from './xlsx'
import type { Cell, CellStyle, Sheet } from './xlsx'

// Colors match the app: teal bars, dark summary bars, orange milestones.
const C = {
  ink: '#17201d', muted: '#5d6b66', line: '#d5dcd9', accent: '#0f6e66', white: '#ffffff',
  soft: '#d3ebe7', bar: '#2f8c82', summary: '#3b4a45', milestone: '#c2410c', weekend: '#eef1f0', tint: '#f3f5f4',
}
const DATE = 'mmm d, yyyy'
const MONEY = '$#,##0.00;[Red]-$#,##0.00'

/** Every style the export uses; cells refer to them by position. */
const STYLES = {
  title: { bold: true, size: 14, color: C.ink },
  subtitle: { color: C.muted },
  head: { bold: true, color: C.white, fill: C.accent },
  headCenter: { bold: true, color: C.white, fill: C.accent, align: 'center' },
  // The project row and parent tasks are bold.
  project: { bold: true, fill: C.tint, underline: C.line },
  projectDate: { bold: true, fill: C.tint, underline: C.line, numFmt: DATE },
  projectNum: { bold: true, fill: C.tint, underline: C.line, align: 'center' },
  projectPct: { bold: true, fill: C.tint, underline: C.line, align: 'center', numFmt: '0%' },
  parent: { bold: true, underline: C.line },
  parentDate: { bold: true, underline: C.line, numFmt: DATE },
  parentNum: { bold: true, underline: C.line, align: 'center' },
  parentPct: { bold: true, underline: C.line, align: 'center', numFmt: '0%' },
  sub: { underline: C.line, indent: 2 },
  plain: { underline: C.line },
  date: { underline: C.line, numFmt: DATE },
  num: { underline: C.line, align: 'center' },
  pct: { underline: C.line, align: 'center', numFmt: '0%' },
  // Gantt cells.
  month: { bold: true, color: C.ink, fill: C.tint },
  day: { size: 8, color: C.muted, align: 'center' },
  dayWeekend: { size: 8, color: C.muted, align: 'center', fill: C.weekend },
  dayToday: { size: 8, bold: true, color: C.white, align: 'center', fill: C.milestone },
  weekend: { fill: C.weekend },
  barTodo: { fill: C.soft },
  barDone: { fill: C.bar },
  barSummary: { fill: C.summary },
  milestone: { bold: true, color: C.milestone, align: 'center' },
  legend: { size: 9, color: C.muted },
  // Risk log.
  riskText: { underline: C.line, valign: 'top', wrap: true },
  riskNum: { underline: C.line, valign: 'top', align: 'center' },
  riskPct: { underline: C.line, valign: 'top', align: 'center', numFmt: '0%' },
  riskDate: { underline: C.line, valign: 'top', align: 'center', numFmt: DATE },
  impactLow: { bold: true, color: '#64748b', underline: C.line, valign: 'top', align: 'center' },
  impactMedium: { bold: true, color: '#c2410c', underline: C.line, valign: 'top', align: 'center' },
  impactHigh: { bold: true, color: '#b91c1c', underline: C.line, valign: 'top', align: 'center' },
  // Budget.
  money: { underline: C.line, valign: 'top', numFmt: MONEY },
  moneyOver: { bold: true, color: '#b91c1c', underline: C.line, valign: 'top', numFmt: MONEY },
  totalLabel: { bold: true, fill: C.tint, underline: C.line },
  totalMoney: { bold: true, fill: C.tint, underline: C.line, numFmt: MONEY },
  totalPct: { bold: true, fill: C.tint, underline: C.line, align: 'center', numFmt: '0%' },
  flagOver: { bold: true, color: '#b91c1c', underline: C.line, valign: 'top', align: 'center' },
  flagNear: { bold: true, color: '#c2410c', underline: C.line, valign: 'top', align: 'center' },
  // Earned value.
  index: { underline: C.line, valign: 'top', align: 'center', numFmt: '0.00' },
  indexPoor: { bold: true, color: '#b91c1c', underline: C.line, valign: 'top', align: 'center', numFmt: '0.00' },
  totalIndex: { bold: true, fill: C.tint, underline: C.line, align: 'center', numFmt: '0.00' },
  daysSigned: { underline: C.line, valign: 'top', align: 'center', numFmt: '+0;-0;0' },
  // RACI.
  headWrap: { bold: true, color: C.white, fill: C.accent, align: 'center', wrap: true, valign: 'center' },
  letter: { underline: C.line, align: 'center', valign: 'top' },
  letterA: { bold: true, color: C.white, fill: C.bar, underline: C.line, align: 'center', valign: 'top' },
  letterR: { bold: true, fill: C.soft, underline: C.line, align: 'center', valign: 'top' },
} satisfies Record<string, CellStyle>

type StyleName = keyof typeof STYLES
const NAMES = Object.keys(STYLES) as StyleName[]
const S = Object.fromEntries(NAMES.map((n, i) => [n, i])) as Record<StyleName, number>

const cell = (v: string | number | undefined, style: StyleName): Cell => ({ v, s: S[style] })

type Kind = 'project' | 'parent' | 'sub'
type Column = 'text' | 'date' | 'num' | 'pct'
const SUFFIX: Record<Column, string> = { text: '', date: 'Date', num: 'Num', pct: 'Pct' }
/** Bold styles for the project and parent rows, plain ones for subtasks. */
const styleFor = (kind: Kind, what: Column): StyleName =>
  kind === 'sub' ? (what === 'text' ? 'plain' : what) : (`${kind}${SUFFIX[what]}` as StyleName)

/** Says which holidays the chart leaves out, if any. */
function holidayNote(project: Project): string {
  const n = project.customHolidays?.length ?? 0
  const parts = [project.usHolidays && 'US holidays', n && `${n} custom day${n === 1 ? '' : 's'}`].filter(Boolean)
  return parts.length ? ` · ${parts.join(' and ')} off` : ''
}

/** The rows both sheets list: the project (row 0), then every task in outline order. */
function planRows(project: Project) {
  const { tasks } = project
  const cal = calendarOf(project)
  const rows = outline(tasks)
  const numById = new Map(rows.map((r) => [r.task.id, r.num]))
  const summary = projectSummary(tasks)
  const list = summary ? [{
    num: 0, name: project.name, kind: 'project' as Kind, type: 'Project', start: summary.start, end: summary.end,
    days: workdaysBetween(summary.start, summary.end, cal), progress: summary.progress,
    assignee: '', preds: '', succs: '', notes: project.description, milestone: false, summaryBar: true, status: '',
  }] : []
  for (const { task, num, depth, hasChildren } of rows) {
    list.push({
      num, name: task.name || 'Untitled', kind: depth ? 'sub' : 'parent',
      type: task.milestone ? 'Milestone' : depth ? 'Subtask' : 'Parent task',
      start: toDay(task.start), end: toDay(task.end), days: duration(task, cal), progress: task.progress,
      assignee: hasChildren ? '' : task.assignee,
      preds: formatPredecessors(task, numById), succs: formatSuccessors(task, tasks, numById),
      notes: task.notes ?? '', milestone: !!task.milestone, summaryBar: hasChildren,
      status: WORK_STATUS_NAME[workStatus(task, today(), tasks)],
    })
  }
  return list
}

/** `PLAT: API sign-off (+2d)` for each milestone in another project the task waits on. */
function waitsText(task: Task | undefined, program: AppState | undefined): string {
  if (!task?.waitsOn || !program) return ''
  return task.waitsOn.flatMap((l) => {
    const f = feederOf(program, l)
    return f ? [`${f.project.key}: ${f.task.name.trim() || 'Untitled'}${l.lag ? ` (${l.lag > 0 ? '+' : ''}${l.lag}d)` : ''}`] : []
  }).join('; ')
}

function tasksSheet(project: Project, program?: AppState): Sheet {
  const rows = planRows(project)
  // Only when the project waits on another one, so a lone project's export is unchanged.
  const waits = program && project.tasks.some((t) => t.waitsOn?.length)
  const ordered = [undefined, ...outline(project.tasks).map((r) => r.task)].slice(projectSummary(project.tasks) ? 0 : 1)
  const head = ['ID', 'Task', 'Type', 'Start', 'Finish', 'Days', '% Complete', 'Status', 'Assignee', 'Predecessors', 'Successors', 'Notes', ...(waits ? ['Waits on (other projects)'] : [])]
  return {
    name: 'Tasks',
    cols: [6, 40, 12, 14, 14, 7, 11, 13, 16, 16, 16, 40, ...(waits ? [36] : [])],
    freeze: { rows: 1, cols: 2 },
    autoFilter: `A1:${colName(head.length - 1)}${rows.length + 1}`,
    rows: [
      head.map((h, i) => cell(h, i === 0 || i === 5 || i === 6 ? 'headCenter' : 'head')),
      ...rows.map((r, i) => [
        cell(r.num, styleFor(r.kind, 'num')),
        cell(r.name, r.kind === 'sub' ? 'sub' : r.kind),
        cell(r.type, styleFor(r.kind, 'text')),
        cell(excelDate(r.start), styleFor(r.kind, 'date')),
        cell(excelDate(r.end), styleFor(r.kind, 'date')),
        cell(r.days, styleFor(r.kind, 'num')),
        cell(r.progress / 100, styleFor(r.kind, 'pct')),
        cell(r.status, styleFor(r.kind, 'text')),
        cell(r.assignee, styleFor(r.kind, 'text')),
        cell(r.preds, styleFor(r.kind, 'text')),
        cell(r.succs, styleFor(r.kind, 'text')),
        cell(r.notes, styleFor(r.kind, 'text')),
        ...(waits ? [cell(waitsText(ordered[i], program), styleFor(r.kind, 'text'))] : []),
      ]),
    ],
  }
}

/** Columns before the timeline on the Gantt sheet. */
const LEFT = ['ID', 'Task', 'Start', 'Finish', 'Days', 'Pred.']
const LEFT_WIDTHS = [5, 32, 12, 12, 6, 9]
/** Rows above the first task: title, subtitle, month names, day numbers. */
const TOP = 4

function ganttSheet(project: Project, todayDay: number): Sheet {
  const rows = planRows(project)
  const sheet: Sheet = { name: 'Gantt chart', rows: [], landscape: true }
  const grid: (Cell | null)[][] = []
  const put = (r: number, c: number, v: Cell | null) => { (grid[r] ??= [])[c] = v }
  put(0, 0, cell(project.name, 'title'))
  put(1, 0, cell(`Gantt chart · ${project.workWeek === 'weekdays' ? 'Mon–Fri working days' : '7-day weeks'}${holidayNote(project)} · exported ${formatDay(todayDay, { month: 'short', day: 'numeric', year: 'numeric' })}`, 'subtitle'))
  LEFT.forEach((h, c) => put(TOP - 1, c, cell(h, c === 1 ? 'head' : 'headCenter')))
  if (!rows.length) {
    sheet.rows = grid
    sheet.cols = LEFT_WIDTHS
    return sheet
  }

  // From the Monday on or before the first start to a few days past the last finish.
  const first = rows[0].start - ((weekday(rows[0].start) + 6) % 7)
  const last = Math.max(...rows.map((r) => r.end)) + 3
  const days = last - first + 1
  const col = (day: number) => LEFT.length + day - first
  const cal = calendarOf(project)
  const merges: string[] = []

  for (let d = first; d <= last; d++) {
    if (d === first || dayOfMonth(d) === 1) {
      const monthEnd = Math.min(last, toDay(fromDay(d).slice(0, 8) + '01') + daysInMonth(d) - 1)
      put(TOP - 2, col(d), cell(formatDay(d, { month: monthEnd - d < 6 ? 'short' : 'long', year: 'numeric' }), 'month'))
      for (let x = d + 1; x <= monthEnd; x++) put(TOP - 2, col(x), cell(undefined, 'month'))
      if (monthEnd > d) merges.push(`${ref(TOP - 2, col(d))}:${ref(TOP - 2, col(monthEnd))}`)
    }
    const off = !isWorkday(d, cal)
    put(TOP - 1, col(d), cell(dayOfMonth(d), d === todayDay ? 'dayToday' : off ? 'dayWeekend' : 'day'))
  }

  rows.forEach((r, i) => {
    const y = TOP + i
    put(y, 0, cell(r.num, styleFor(r.kind, 'num')))
    put(y, 1, cell(r.name, r.kind === 'sub' ? 'sub' : r.kind))
    put(y, 2, cell(excelDate(r.start), styleFor(r.kind, 'date')))
    put(y, 3, cell(excelDate(r.end), styleFor(r.kind, 'date')))
    put(y, 4, cell(r.days, styleFor(r.kind, 'num')))
    put(y, 5, cell(r.preds, styleFor(r.kind, 'num')))
    // The finished share of a bar is the darker part, as on screen.
    const doneTo = r.start + Math.round(((r.end - r.start + 1) * r.progress) / 100) - 1
    for (let d = first; d <= last; d++) {
      let style: StyleName | null = !isWorkday(d, cal) ? 'weekend' : null
      if (d >= r.start && d <= r.end && !r.milestone) style = r.summaryBar ? 'barSummary' : d <= doneTo ? 'barDone' : 'barTodo'
      if (r.milestone && d === r.start) put(y, col(d), cell('◆', 'milestone'))
      else if (style) put(y, col(d), cell(undefined, style))
    }
  })

  const legendRow = TOP + rows.length + 1
  put(legendRow, 1, cell('Dark bars are the project and parent tasks. Teal is the finished share of a task, light teal is what is left. ◆ marks a milestone.', 'legend'))

  sheet.rows = grid
  sheet.cols = [...LEFT_WIDTHS, ...Array.from({ length: days }, () => 3.2)]
  sheet.freeze = { rows: TOP, cols: LEFT.length }
  sheet.merges = merges
  return sheet
}

function daysInMonth(day: number): number {
  const d = new Date(day * 86_400_000)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
}

function risksSheet(project: Project): Sheet {
  // A dependency linked to a task with no date of its own is needed by the task's start.
  const keyDate = (r: Risk) => {
    const d = raidDate(r, project.tasks)
    return d ? cell(excelDate(d.day), 'riskDate') : cell('', 'riskNum')
  }
  const impact = { low: 'impactLow', medium: 'impactMedium', high: 'impactHigh' } as const
  const ids = raidIds(project.risks)
  return {
    name: 'RAID log',
    cols: [6, 40, 12, 10, 12, 13, 70, 10, 13, 40, 30],
    freeze: { rows: 1, cols: 0 },
    autoFilter: `A1:K${project.risks.length + 1}`,
    rows: [
      ['ID', 'Item', 'Type', 'Impact', 'Likelihood', 'Key date', 'Notes', 'Status', 'Closed', 'Resolution', 'Waiting task'].map((h, i) => cell(h, (i >= 2 && i <= 5) || i === 7 || i === 8 ? 'headCenter' : 'head')),
      ...project.risks.map((r) => [
        cell(ids.get(r.id)!, 'riskNum'),
        cell(r.name, 'riskText'),
        cell(kindLabel(r.kind), 'riskNum'),
        cell(IMPACTS.find(([v]) => v === r.impact)?.[1] ?? r.impact, impact[r.impact]),
        usesLikelihood(r.kind) ? cell(r.likelihood / 100, 'riskPct') : cell('', 'riskNum'),
        keyDate(r),
        cell(r.notes, 'riskText'),
        cell(r.closed ? 'Closed' : 'Open', 'riskNum'),
        r.closed ? cell(excelDate(toDay(r.closed)), 'riskDate') : cell('', 'riskNum'),
        cell(r.resolution ?? '', 'riskText'),
        cell(waitingTask(r, project.tasks)?.name ?? '', 'riskText'),
      ]),
    ],
  }
}

/**
 * The ticket list. Task ID and Deliverable name the plan task each ticket
 * belongs to (as `Parent / Subtask` for a subtask), so the sheet imports back
 * into the same tasks, and doubles as a template for importing tickets.
 */
function ticketsSheet(project: Project): Sheet {
  const rows = outline(project.tasks)
  const byId = new Map(rows.map((r) => [r.task.id, r]))
  const nameOf = (id: string) => {
    const row = byId.get(id)
    if (!row) return ''
    const parent = row.task.parentId ? byId.get(row.task.parentId)?.task.name : ''
    return parent ? `${parent} / ${row.task.name}` : row.task.name
  }
  const tickets = [...project.tickets].sort((a, b) => a.num - b.num)
  const head = ['Key', 'Title', 'Status', 'Priority', 'Type', 'Task ID', 'Deliverable', 'Due', 'Created', 'Description']
  return {
    name: 'Tickets',
    cols: [9, 40, 12, 10, 10, 8, 36, 14, 14, 60],
    freeze: { rows: 1, cols: 2 },
    autoFilter: `A1:${colName(head.length - 1)}${tickets.length + 1}`,
    rows: [
      head.map((h, i) => cell(h, i >= 2 && i <= 5 ? 'headCenter' : 'head')),
      ...tickets.map((t) => [
        cell(`${project.key}-${t.num}`, 'riskNum'),
        cell(t.title, 'riskText'),
        cell(STATUSES.find(([s]) => s === t.status)?.[1] ?? t.status, 'riskNum'),
        cell(t.priority[0].toUpperCase() + t.priority.slice(1), 'riskNum'),
        cell(t.type[0].toUpperCase() + t.type.slice(1), 'riskNum'),
        cell(byId.get(t.taskId)?.num, 'riskNum'),
        cell(nameOf(t.taskId), 'riskText'),
        cell(t.due ? excelDate(toDay(t.due)) : undefined, 'date'),
        cell(excelDate(toDay(t.created)), 'date'),
        cell(t.description, 'riskText'),
      ]),
    ],
  }
}

/** The stakeholder register, with the tasks each one owns and is affected by. */
function stakeholdersSheet(project: Project): Sheet {
  const list = project.stakeholders ?? []
  const level = { low: 'impactLow', medium: 'impactMedium', high: 'impactHigh' } as const
  const names = (ids: string[]) => outline(project.tasks).filter((r) => ids.includes(r.task.id)).map((r) => `${r.num} ${r.task.name}`).join('\n')
  const head = ['Stakeholder', 'Role', 'Contact', 'Influence', 'Interest', 'Approach', 'Owns', 'Affected by', 'Notes']
  return {
    name: 'Stakeholders',
    cols: [26, 26, 26, 10, 10, 16, 36, 36, 50],
    freeze: { rows: 1, cols: 1 },
    autoFilter: `A1:${colName(head.length - 1)}${list.length + 1}`,
    rows: [
      head.map((h, i) => cell(h, i >= 3 && i <= 5 ? 'headCenter' : 'head')),
      ...list.map((s) => [
        cell(s.name, 'riskText'),
        cell(s.role, 'riskText'),
        cell(s.contact, 'riskText'),
        cell(IMPACTS.find(([v]) => v === s.influence)?.[1] ?? s.influence, level[s.influence]),
        cell(IMPACTS.find(([v]) => v === s.interest)?.[1] ?? s.interest, level[s.interest]),
        cell(ENGAGEMENT[engagement(s)].label, 'riskNum'),
        cell([names(s.owns), ...(s.ownsOther ?? [])].filter(Boolean).join('\n'), 'riskText'),
        cell([names(s.affectedBy), ...(s.affectedOther ?? [])].filter(Boolean).join('\n'), 'riskText'),
        cell(s.notes, 'riskText'),
      ]),
    ],
  }
}

/**
 * The RACI matrix: activities down the side, people and roles across, a
 * letter where they meet, and a check on each row.
 */
export function raciSheet(project: Project): Sheet {
  const raci = project.raci ?? { rows: [], roles: [] }
  const num = new Map(outline(project.tasks).map((r) => [r.task.id, r.num]))
  const heads = raci.roles.map((r) => {
    const { name, sub } = roleName(r, project.stakeholders)
    return sub ? `${name}\n${sub}` : name
  })
  const head = ['ID', 'Activity', ...heads, 'Check']
  const style = { A: 'letterA', R: 'letterR', C: 'letter', I: 'letter' } as const
  return {
    name: 'RACI',
    cols: [6, 40, ...raci.roles.map(() => 14), 28],
    freeze: { rows: 1, cols: 2 },
    rows: [
      head.map((h, i) => cell(h, i === 1 ? 'head' : 'headWrap')),
      ...raci.rows.map((r) => {
        const problems = rowProblems(r, raci.roles)
        return [
          cell(r.task ? num.get(r.task) : undefined, 'riskNum'),
          cell(rowName(r, project.tasks), 'riskText'),
          ...raci.roles.map((role) => {
            const code = r.cells?.[role.id]
            return cell(code, code ? style[code] : 'letter')
          }),
          cell(problems.map((x) => PROBLEM_TEXT[x]).join(', ') || 'OK', problems.length ? 'flagNear' : 'riskNum'),
        ]
      }),
      [],
      ...RACI_CODES.map((c) => [null, cell(`${c}  ${RACI_NAMES[c].name}: ${RACI_NAMES[c].hint}`, 'legend')]),
    ],
  }
}

/**
 * The budget: one row per IO/PO line with its amounts, then a total row.
 * Linked tasks are listed as `ID Name`, which the import reads back.
 */
function budgetSheet(project: Project): Sheet {
  const lines = project.budget ?? []
  const rows = outline(project.tasks)
  const names = (ids: string[] = []) => rows.filter((r) => ids.includes(r.task.id)).map((r) => `${r.num} ${r.task.name}`).join('\n')
  const head = ['IO/PO number', 'Type', 'Vendor / description', 'Approved', 'Committed', 'Spent', 'Remaining', '% Used', 'Flag', 'Pays for', 'Notes']
  const all = totals(lines)
  const flag = (state: ReturnType<typeof totals>['state']) => isFlagged(state) ? cell(BUDGET_STATE_NAMES[state], 'flagOver') : cell(isNoted(state) ? BUDGET_STATE_NAMES[state] : '', 'riskText')
  return {
    name: 'Budget',
    cols: [16, 7, 36, 14, 14, 14, 14, 9, 18, 36, 50],
    freeze: { rows: 1, cols: 1 },
    autoFilter: `A1:${colName(head.length - 1)}${lines.length + 1}`,
    rows: [
      head.map((h, i) => cell(h, i === 1 || i === 7 || i === 8 ? 'headCenter' : 'head')),
      ...lines.map((l) => {
        const t = totals([l])
        return [
          cell(l.ref, 'riskText'),
          cell(l.kind.toUpperCase(), 'riskNum'),
          cell(l.vendor, 'riskText'),
          cell(l.approved, 'money'),
          cell(l.committed, 'money'),
          cell(l.spent, 'money'),
          cell(t.remaining, t.remaining < 0 ? 'moneyOver' : 'money'),
          t.share === null ? cell('', 'riskNum') : cell(t.share, 'riskPct'),
          flag(t.state),
          cell(names(l.tasks), 'riskText'),
          cell(l.notes ?? '', 'riskText'),
        ]
      }),
      [
        cell('Total', 'totalLabel'), cell('', 'totalLabel'), cell(`${lines.length} line${lines.length === 1 ? '' : 's'}`, 'totalLabel'),
        cell(all.approved, 'totalMoney'), cell(all.committed, 'totalMoney'), cell(all.spent, 'totalMoney'), cell(all.remaining, 'totalMoney'),
        all.share === null ? cell('', 'totalLabel') : cell(all.share, 'totalPct'),
        cell(isFlagged(all.state) || isNoted(all.state) ? BUDGET_STATE_NAMES[all.state] : '', 'totalLabel'), cell('', 'totalLabel'), cell('', 'totalLabel'),
      ],
    ],
  }
}

/**
 * The change request log: one row per change with its impact and decision,
 * waiting ones first.
 */
function changesSheet(project: Project): Sheet {
  const list = [...(project.changes ?? [])].sort((a, b) => a.num - b.num)
  const rows = outline(project.tasks)
  const names = (ids: string[] = []) => rows.filter((r) => ids.includes(r.task.id)).map((r) => `${r.num} ${r.task.name}`).join('\n')
  const lineOf = new Map((project.budget ?? []).map((l) => [l.id, l]))
  const head = ['ID', 'Title', 'Type', 'Description', 'Requested by', 'Raised', 'Cost impact', 'Schedule impact (working days)', 'Status', 'Decided', 'Decided by', 'Decision', 'Budget line', 'Affects']
  const centered = new Set([0, 2, 5, 7, 8, 9])
  return {
    name: 'Change requests',
    cols: [7, 32, 10, 44, 18, 12, 13, 14, 11, 12, 18, 40, 16, 32],
    freeze: { rows: 1, cols: 2 },
    autoFilter: `A1:${colName(head.length - 1)}${list.length + 1}`,
    rows: [
      head.map((h, i) => cell(h, centered.has(i) ? 'headCenter' : 'head')),
      ...list.map((c) => [
        cell(changeId(c), 'riskNum'),
        cell(c.title, 'riskText'),
        cell(kindName(c.kind), 'riskNum'),
        cell(c.description, 'riskText'),
        cell(c.requester, 'riskText'),
        cell(excelDate(toDay(c.raised)), 'riskDate'),
        cell(c.cost, c.cost > 0 ? 'moneyOver' : 'money'),
        cell(c.days, 'daysSigned'),
        cell(statusName(c.status), c.status === 'proposed' ? 'flagNear' : c.status === 'rejected' ? 'riskNum' : 'riskNum'),
        c.decided ? cell(excelDate(toDay(c.decided)), 'riskDate') : cell('', 'riskNum'),
        cell(c.decidedBy ?? '', 'riskText'),
        cell(c.decision ?? '', 'riskText'),
        cell(c.line && lineOf.get(c.line) ? refLabel(lineOf.get(c.line)!) : '', 'riskText'),
        cell(names(c.tasks), 'riskText'),
      ]),
    ],
  }
}

/** The lessons learned log, newest first. */
function lessonsSheet(project: Project): Sheet {
  const list = orderLessons(project.lessons)
  const head = ['Type', 'Area', 'Lesson', 'Detail', 'Next time', 'Raised by', 'Logged']
  const centered = new Set([0, 6])
  return {
    name: 'Lessons learned',
    cols: [12, 20, 36, 48, 44, 18, 12],
    freeze: { rows: 1, cols: 0 },
    autoFilter: `A1:${colName(head.length - 1)}${list.length + 1}`,
    rows: [
      head.map((h, i) => cell(h, centered.has(i) ? 'headCenter' : 'head')),
      ...list.map((l) => [
        cell(lessonKindName(l.kind), 'riskNum'),
        cell(areaName(l.area), 'riskText'),
        cell(l.title, 'riskText'),
        cell(l.detail, 'riskText'),
        cell(l.action, 'riskText'),
        cell(l.by, 'riskText'),
        cell(excelDate(toDay(l.logged)), 'riskDate'),
      ]),
    ],
  }
}

/** Earned value as of the export day: the totals, then each budget line, then each task. */
function earnedValueSheet(project: Project, todayDay: number): Sheet | null {
  const ev = earnedValue(project, todayDay)
  if (!hasEarnedValue(ev)) return null
  const idx = (i: number | null) => (i === null ? cell('', 'riskNum') : cell(i, i < 0.85 ? 'indexPoor' : 'index'))
  const head = ['', 'Budget (BAC)', 'Planned (PV)', 'Earned (EV)', 'Spent (AC)', 'Cost variance', 'CPI', 'SPI', 'Forecast (EAC)', 'At completion (VAC)']
  const figs = (f: EvFigures) => [
    cell(f.bac, 'money'), cell(f.pv, 'money'), cell(f.ev, 'money'), cell(f.ac, 'money'), cell(f.cv, f.cv < 0 ? 'moneyOver' : 'money'),
    idx(f.cpi), idx(f.spi), f.eac === null ? cell('', 'riskNum') : cell(f.eac, 'money'), f.vac === null ? cell('', 'riskNum') : cell(f.vac, f.vac < 0 ? 'moneyOver' : 'money'),
  ]
  return {
    name: 'Earned value',
    cols: [36, 14, 14, 14, 14, 14, 8, 8, 15, 18],
    freeze: { rows: 3, cols: 1 },
    rows: [
      [cell(`Earned value as of ${formatDay(todayDay, { month: 'long', day: 'numeric', year: 'numeric' })}`, 'title')],
      [cell('Budget spread over each line\'s tasks by baselined working days; PV earned evenly over each task; AC is spent, not committed.', 'subtitle')],
      head.map((h, i) => cell(h, i ? 'headCenter' : 'head')),
      [cell('Project', 'totalLabel'), ...figs(ev).map((c) => ({ ...c, s: c.s === S.money ? S.totalMoney : c.s === S.index ? S.totalIndex : c.s }))],
      ...ev.lines.map((l) => [cell(`${refLabel(l.line)}${l.line.vendor.trim() ? ` · ${l.line.vendor.trim()}` : ''}`, 'riskText'), ...figs(l)]),
      [],
      ['Task', 'Budget share', 'Planned start', 'Planned finish', 'Planned by now', 'Planned (PV)', '% complete', 'Earned (EV)'].map((h, i) => cell(h, i ? 'headCenter' : 'head')),
      ...ev.tasks.map((t) => [
        cell(t.task.name, 'riskText'), cell(t.budget, 'money'),
        cell(excelDate(t.start), 'riskDate'), cell(excelDate(t.end), 'riskDate'),
        cell(t.planned, 'riskPct'), cell(t.pv, 'money'), cell(t.task.progress / 100, 'riskPct'), cell(t.ev, 'money'),
      ]),
    ],
  }
}

/** The plan as an Excel workbook: a task table, a Gantt chart drawn with cell colors, the RAID log and the tickets. */
export function planWorkbook(project: Project, todayDay = today(), program?: AppState): Uint8Array {
  return buildXlsx({
    sheets: [
      tasksSheet(project, program), ganttSheet(project, todayDay),
      ...(project.risks.length ? [risksSheet(project)] : []),
      ...(project.tickets.length ? [ticketsSheet(project)] : []),
      ...(project.stakeholders?.length ? [stakeholdersSheet(project)] : []),
      ...(project.raci?.rows.length ? [raciSheet(project)] : []),
      ...(project.budget?.length ? [budgetSheet(project)] : []),
      ...[earnedValueSheet(project, todayDay)].filter((x): x is Sheet => !!x),
      ...(project.changes?.length ? [changesSheet(project)] : []),
      ...(project.lessons?.length ? [lessonsSheet(project)] : []),
    ],
    styles: NAMES.map((n) => STYLES[n]),
  })
}

export function planFileName(project: Project, todayDay = today()): string {
  const base = project.name.trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').slice(0, 60) || project.key
  return `${base}-plan-${fromDay(todayDay)}.xlsx`
}

/** Downloads the plan as an .xlsx file. */
export function downloadPlan(project: Project, program?: AppState): void {
  const bytes = planWorkbook(project, today(), program)
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: planFileName(project) })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
