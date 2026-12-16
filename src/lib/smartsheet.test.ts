import { describe, expect, it } from 'vitest'
import { SMARTSHEET_COLUMNS, smartsheetDuration, smartsheetFileName, smartsheetLink, smartsheetRows, smartsheetWorkbook } from './smartsheet'
import { outline } from './plan'
import { toDay } from './dates'
import { seedState } from './storage'
import { unzip } from '../test/unzip'

const project = seedState().projects[0]

describe('Smartsheet-ready export', () => {
  const files = unzip(smartsheetWorkbook(project))
  const plan = files.get('xl/worksheets/sheet1.xml')!

  it('puts the plan on the first tab, which is all Smartsheet imports, and the steps on the second', () => {
    expect(files.get('xl/workbook.xml')).toMatch(/<sheet name="Project plan".*<sheet name="How to import"/)
    expect(files.get('xl/worksheets/sheet2.xml')).toContain('Turn on Dependencies')
  })

  it('starts with one header row of Smartsheet column names and has no merged cells', () => {
    const first = /<row r="1"[^>]*>(.*?)<\/row>/.exec(plan)![1]
    expect([...first.matchAll(/<t xml:space="preserve">(.*?)<\/t>/g)].map((m) => m[1])).toEqual([...SMARTSHEET_COLUMNS])
    expect(plan).not.toContain('mergeCell')
  })

  it('groups subtasks under parents and parents under the project row, parent on top', () => {
    const rows = outline(project.tasks)
    const levels = [...plan.matchAll(/<row r="(\d+)"(?: outlineLevel="(\d)")?>/g)].map((m) => Number(m[2] ?? 0))
    expect(levels).toEqual([0, 0, ...rows.map((r) => 1 + r.depth)])
    expect(plan).toContain('<outlinePr summaryBelow="0"/>')
    expect(plan).toContain('outlineLevelRow="2"')
  })

  it('numbers predecessors by Smartsheet row, counting the project row as 1', () => {
    const rows = smartsheetRows(project)
    const names = rows.map((r) => r.name)
    const at = (name: string) => names.indexOf(name) + 1
    expect(rows[0].name).toBe(project.name)
    expect(rows[at('Visual design') - 1].preds).toBe(`${at('Wireframes')}SS +3d`)
    expect(rows[at('QA & fixes') - 1].preds).toBe(`${at('Front end')}, ${at('Content migration')}`)
    expect(rows[at('Launch') - 1].days).toBe(0)
  })

  it('writes links, durations and the file name the way Smartsheet reads them', () => {
    expect(smartsheetLink(3, { type: 'FS', lag: 0 })).toBe('3')
    expect(smartsheetLink(5, { type: 'SS', lag: 0 })).toBe('5SS')
    expect(smartsheetLink(7, { type: 'FS', lag: 2 })).toBe('7FS +2d')
    expect(smartsheetLink(4, { type: 'FF', lag: -1 })).toBe('4FF -1d')
    expect(smartsheetDuration(5)).toBe('5d')
    expect(smartsheetDuration(0)).toBe('0')
    expect(smartsheetFileName(project, toDay('2026-12-16'))).toMatch(/-smartsheet-2026-12-16\.xlsx$/)
  })

  it('leaves the assignee off parent rows, which roll up in Smartsheet', () => {
    const rows = smartsheetRows(project)
    for (const r of rows.filter((x) => x.parent)) expect(r.assignee).toBe('')
  })
})
