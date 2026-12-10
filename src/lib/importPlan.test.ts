import { describe, expect, it } from 'vitest'
import { toDay } from './dates'
import { planWorkbook } from './excel'
import { nameFromFile, readPlan } from './importPlan'
import { outline, schedule } from './plan'
import { seedState } from './storage'
import { readCsv, readWorkbook } from './xlsxRead'
import { deflateZip } from '../test/deflateZip'

const todayDay = toDay('2026-10-01')

describe('importing from Excel', () => {
  it('reads back a file exported from this app unchanged', async () => {
    const project = seedState(todayDay).projects[0]
    const sheets = await readWorkbook(planWorkbook(project, todayDay))
    const result = readPlan(sheets, project.workWeek, todayDay)

    expect(result.taskSheet).toBe('Tasks')
    expect(result.riskSheet).toBe('RAID log')
    expect(result.project).toEqual({ name: project.name, description: project.description })
    expect(result.warnings).toEqual([])

    const shape = (tasks: typeof project.tasks) => {
      const rows = outline(tasks)
      const num = new Map(rows.map((r) => [r.task.id, r.num]))
      return rows.map(({ task, depth }) => ({
        name: task.name, depth, start: task.start, end: task.end, progress: task.progress,
        assignee: task.assignee, milestone: !!task.milestone,
        deps: task.deps.map((d) => `${num.get(d.id)}${d.type}${d.lag}`),
      }))
    }
    expect(shape(result.tasks)).toEqual(shape(project.tasks))
    // A dependency's waiting task is matched up with the imported copy of the task.
    const taskName = (tasks: typeof project.tasks, id?: string) => tasks.find((t) => t.id === id)?.name
    expect(result.risks.map(({ id: _id, task, ...r }) => ({ ...r, task: taskName(result.tasks, task) })))
      .toEqual(project.risks.map(({ id: _id, task, ...r }) => ({ ...r, task: taskName(project.tasks, task) })))
  })

  it('reads a task Status column, and keeps On hold through an export', async () => {
    const csv = 'Task,Start,Finish,Status,% Complete\nPrint,2026-10-01,2026-10-02,On hold,40\nPost,2026-10-01,2026-10-02,Done,\nPack,2026-10-01,2026-10-02,In progress,\nShip,2026-10-05,2026-10-06,Not started,'
    const read = readPlan(readCsv(csv, 'Plan'), 'weekdays', todayDay)
    // Ship starts after the import day, so Not started is a choice; Scheduled would follow from the dates.
    expect(read.tasks.map((t) => [t.name, t.progress, t.status])).toEqual([
      ['Print', 40, 'on-hold'], ['Post', 100, undefined], ['Pack', 0, 'in-progress'], ['Ship', 0, 'not-started'],
    ])
    const project = { ...seedState(todayDay).projects[0], tasks: schedule(read.tasks, 'weekdays') }
    const back = readPlan(await readWorkbook(planWorkbook(project, todayDay)), 'weekdays', todayDay)
    expect(back.tasks.map((t) => t.status)).toEqual(['on-hold', undefined, 'in-progress', 'not-started'])
  })

  it('keeps closed risks closed through an export, with their resolution', async () => {
    const project = seedState(todayDay).projects[0]
    project.risks[1] = { ...project.risks[1], closed: '2026-09-28', resolution: 'Redirects tested' }
    const back = readPlan(await readWorkbook(planWorkbook(project, todayDay)), project.workWeek, todayDay)
    expect(back.risks.map((r) => [r.closed, r.resolution])).toEqual([[undefined, undefined], ['2026-09-28', 'Redirects tested'], [undefined, undefined], [undefined, undefined], [undefined, undefined], [undefined, undefined]])
  })

  it('reads a Microsoft Project style sheet from a compressed workbook', async () => {
    const sheet = (rows: string[][]) =>
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.join('')}</row>`).join('')}</sheetData></worksheet>`
    const s = (ref: string, i: number, style = 0) => `<c r="${ref}" t="s" s="${style}"><v>${i}</v></c>`
    const n = (ref: string, v: number, style = 0) => `<c r="${ref}" s="${style}"><v>${v}</v></c>`
    const strings = ['ID', 'Task Name', 'Duration', 'Start', 'Finish', 'Predecessors', 'Resource Names', '% Complete', 'Outline Level',
      'Kickoff', '3 days', 'Build', 'Write code', '1', 'Sam', 'Ship it']
    const serial = (iso: string) => toDay(iso) + 25569
    const bytes = await deflateZip([
      ['xl/workbook.xml', '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Task_Table1" sheetId="1" r:id="rId1"/></sheets></workbook>'],
      ['xl/_rels/workbook.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="/xl/worksheets/sheet1.xml"/></Relationships>'],
      ['xl/sharedStrings.xml', `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${strings.map((t, i) => (i === 12 ? `<si><r><t>Write </t></r><r><t>code</t></r></si>` : `<si><t>${t}</t></si>`)).join('')}</sst>`],
      ['xl/styles.xml', '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/></cellXfs></styleSheet>'],
      ['xl/worksheets/sheet1.xml', sheet([
        strings.slice(0, 9).map((_, i) => s(`${'ABCDEFGHI'[i]}1`, i)),
        [n('A2', 1), s('B2', 9), s('C2', 10), n('D2', serial('2026-10-05'), 1), n('H2', 1, 2), n('I2', 1)],
        [n('A3', 2), s('B3', 11), n('I3', 1)],
        [n('A4', 3), s('B4', 12), n('C4', 5), s('F4', 13), s('G4', 14), n('H4', 0.4, 2), n('I4', 2)],
        [n('A5', 4), s('B5', 15), n('C5', 0), s('F5', 13), n('I5', 1)],
      ])],
    ])
    const { tasks, warnings, taskColumns } = readPlan(await readWorkbook(bytes), 'weekdays', todayDay)
    expect(warnings).toEqual([])
    expect(taskColumns).toContain('Resource Names')
    // The app schedules imported tasks as it adds them.
    const rows = outline(schedule(tasks, 'weekdays')).map(({ task, depth }) => [task.name, depth, task.start, task.end, task.progress, task.assignee, !!task.milestone])
    expect(rows).toEqual([
      ['Kickoff', 0, '2026-10-05', '2026-10-07', 100, '', false],
      // Write code waits on Kickoff, so it starts the next working day.
      ['Build', 0, '2026-10-08', '2026-10-14', 40, '', false],
      ['Write code', 1, '2026-10-08', '2026-10-14', 40, 'Sam', false],
      ['Ship it', 0, '2026-10-08', '2026-10-08', 0, '', true],
    ])
  })

  it('treats an outline level 0 or WBS 0 first row as the project, not a task', () => {
    for (const csv of [
      'Outline Level,Name,Start,Finish\n0,Kitchen,10/5/2026,10/9/2026\n1,Demolition,10/5/2026,10/6/2026\n',
      'WBS,Name,Start,Finish\n0,Kitchen,10/5/2026,10/9/2026\n1,Demolition,10/5/2026,10/6/2026\n',
    ]) {
      const result = readPlan(readCsv(csv, 'x'), 'weekdays', todayDay)
      expect(result.project?.name).toBe('Kitchen')
      expect(result.tasks.map((t) => t.name)).toEqual(['Demolition'])
    }
  })

  it('reads a plain CSV with a phase column and loose headings', () => {
    const csv = 'Phase,Activity,Begin,Due,Owner,Comments\r\nPlanning,Book venue,10/5/2026,10/9/2026,Ana,"Call first, then email"\r\nPlanning,Send invites,,,Ben,\r\n'
    const { tasks } = readPlan(readCsv(csv, 'party'), 'weekdays', todayDay)
    const rows = outline(tasks).map(({ task, depth }) => [task.name, depth, task.assignee, task.notes])
    expect(rows).toEqual([
      ['Planning', 0, '', ''],
      ['Book venue', 1, 'Ana', 'Call first, then email'],
      ['Send invites', 1, 'Ben', ''],
    ])
  })

  it("reads each RAID item's key date and a dependency's waiting task", () => {
    const csv = [
      'ID,Task,Start,Finish',
      '1,Order desks,10/5/2026,10/9/2026',
      '2,Move in,10/12/2026,10/12/2026',
    ].join('\n')
    const raid = [
      'Item,Type,Impact,Decide by,Waiting task',
      'Pick a mover,Decision,High,10/2/2026,',
      'Keys from landlord,Dependency,High,,Move in',
      'Desk catalogue,Dependency,Low,10/5/2026,1',
      'Lift booking,Dependency,Low,10/7/2026,Order desks',
    ].join('\n')
    const result = readPlan([...readCsv(csv, 'Plan'), ...readCsv(raid, 'RAID')], 'weekdays', todayDay)
    const byName = (id?: string) => result.tasks.find((t) => t.id === id)?.name
    expect(result.risks.map((r) => [r.name, r.due, byName(r.task)])).toEqual([
      ['Pick a mover', '2026-10-02', undefined],
      ['Keys from landlord', undefined, 'Move in'],
      // A date that is just the waiting task's start (as exported) follows the task.
      ['Desk catalogue', undefined, 'Order desks'],
      ['Lift booking', '2026-10-07', 'Order desks'],
    ])
  })

  it('reads risks with words or numbers for impact and likelihood', () => {
    const csv = [
      'Risk,Classification,Severity,Probability,Mitigation',
      'Vendor late,Risk,High,30%,Chase weekly',
      'Server down,Issue,Low,,Restarted',
      'Budget cut,Risk,Moderate,Likely,',
    ].join('\n')
    const { risks, tasks } = readPlan(readCsv(csv, 'risks'), 'weekdays', todayDay)
    expect(tasks).toEqual([])
    expect(risks.map(({ id: _id, ...r }) => r)).toEqual([
      { name: 'Vendor late', kind: 'risk', impact: 'high', likelihood: 30, notes: 'Chase weekly' },
      { name: 'Server down', kind: 'issue', impact: 'low', likelihood: 100, notes: 'Restarted' },
      { name: 'Budget cut', kind: 'risk', impact: 'medium', likelihood: 75, notes: '' },
    ])
  })

  it('reads every RAID type, dependencies included', () => {
    const csv = ['Item,Type,Impact', 'Vendor late,Risk,High', 'Budget holds,Assumption,Medium', 'Server down,I,Low', 'Use AWS,Decision,High', 'API keys from vendor,Dependency,High', 'Hire,Something else,Low'].join('\n')
    const { risks } = readPlan(readCsv(csv, 'raid'), 'weekdays', todayDay)
    expect(risks.map((r) => r.kind)).toEqual(['risk', 'assumption', 'issue', 'decision', 'dependency', 'risk'])
  })

  it('reports predecessors it cannot read and keeps the task', () => {
    const { tasks, warnings } = readPlan(readCsv('Task\tPredecessors\nA\t\nB\tafter A\n', 'x'), 'weekdays', todayDay)
    expect(tasks.map((t) => t.name)).toEqual(['A', 'B'])
    expect(warnings[0]).toMatch(/Row 3, “B”: predecessors “after A” skipped/)
  })

  it('names a project after the file', () => {
    expect(nameFromFile('Website-relaunch-plan-2026-10-01.xlsx')).toBe('Website relaunch')
    expect(nameFromFile('Q4 launch.xlsx')).toBe('Q4 launch')
  })
})

describe('importing a budget', () => {
  it('reads back the budget exported from this app, with the tasks each line pays for', async () => {
    const project = seedState(todayDay).projects[0]
    const result = readPlan(await readWorkbook(planWorkbook(project, todayDay)), project.workWeek, todayDay)
    expect(result.budgetSheet).toBe('Budget')
    // The total row isn't a line.
    expect(result.budget.map(({ ref, kind, vendor, approved, committed, spent, notes }) => ({ ref, kind, vendor, approved, committed, spent, notes })))
      .toEqual(project.budget!.map(({ ref, kind, vendor, approved, committed, spent, notes }) => ({ ref, kind, vendor, approved, committed, spent, notes })))
    const name = (id: string, tasks: { id: string; name: string }[]) => tasks.find((t) => t.id === id)!.name
    expect(result.budget.map((l) => (l.tasks ?? []).map((id) => name(id, result.tasks))))
      .toEqual(project.budget!.map((l) => (l.tasks ?? []).map((id) => name(id, project.tasks))))
    // Nothing else mistook the budget sheet for its own.
    expect(result.tasks).toHaveLength(project.tasks.length)
    expect(result.risks).toHaveLength(project.risks.length)
    expect(result.tickets).toHaveLength(project.tickets.length)
  })

  it('reads a finance export with its own headings and money as text', () => {
    const csv = 'PO Number,Supplier,PO Value,Open Amount,Actuals,Task\r\n'
      + '4500012345,Contoso,"$12,000.00","$2,500.00","$9,800.00",Front end\r\n'
      + 'IO 7731,Content team,25000,,"(200)",\r\n'
      + 'Grand total,,37000,2500,9600,\r\n'
      + '4500012399,Fabrikam,lots,0,0,\r\n'
    const project = seedState(todayDay).projects[0]
    const { budget, warnings, budgetColumns, tasks } = readPlan(readCsv(csv, 'finance'), 'weekdays', todayDay, project.tasks)
    expect(tasks).toEqual([])
    expect(budgetColumns).toEqual(['PO Number', 'Supplier', 'PO Value', 'Open Amount', 'Actuals', 'Task'])
    expect(budget.map((l) => [l.ref, l.kind, l.vendor, l.approved, l.committed, l.spent])).toEqual([
      ['4500012345', 'po', 'Contoso', 12000, 2500, 9800],
      ['IO 7731', 'io', 'Content team', 25000, 0, -200],
      ['4500012399', 'po', 'Fabrikam', 0, 0, 0],
    ])
    // With no plan in the file, a task name links to the open project's task.
    expect(budget[0].tasks).toEqual([project.tasks.find((t) => t.name === 'Front end')!.id])
    expect(warnings).toEqual(['Row 5, 4500012399: PO Value “lots” isn\'t an amount, so it\'s 0.'])
  })
})
