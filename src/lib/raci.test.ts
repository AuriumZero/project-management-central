import { afterEach, describe, expect, it } from 'vitest'
import { historyReducer, initHistory } from '../state/history'
import type { HistoryAction } from '../state/history'
import { reducer } from '../state/reducer'
import { auditContext, describeEntry } from './audit'
import { toDay } from './dates'
import { demoState } from './demo'
import { planWorkbook } from './excel'
import {
  addRoles, addRows, detachGone, EMPTY_RACI, lettersText, linkRole, moveRow, nextCode, removeRole, removeRow,
  renameRole, renameRow, rowName, rowProblems, rowsNeedingAttention, setCell,
} from './raci'
import { search, NO_SEARCH_FILTERS } from './search'
import { smartsheetWorkbook } from './smartsheet'
import { statusReport } from './statusReport'
import { parseBackup, seedState } from './storage'
import { projectFromTemplate, templateFromProject } from './templates'
import type { AppState, Project, Raci } from './types'
import { unzip } from '../test/unzip'

const asOf = toDay('2026-12-14')
let n = 0
const ids = () => `x${++n}`
afterEach(() => { n = 0 })

/** The sample website with a small matrix: two plan rows, one typed row; two stakeholders and a typed role. */
function sample(): AppState {
  const state = seedState(asOf)
  const p = state.projects[0]
  const task = (name: string) => p.tasks.find((t) => t.name === name)!.id
  const who = (name: string) => p.stakeholders!.find((s) => s.name === name)!.id
  let raci = addRows(EMPTY_RACI, [task('Launch'), task('Design review')], ['Approve budget'], ids, p.tasks)
  raci = addRoles(raci, [who('Morgan Reyes'), who('Casey Okafor')], ['Legal'], ids)
  const [review, launch, budget] = raci.rows
  const [morgan, casey, legal] = raci.roles
  raci = setCell(raci, review.id, morgan.id, 'A')
  raci = setCell(raci, review.id, casey.id, 'R')
  raci = setCell(raci, launch.id, morgan.id, 'A')
  raci = setCell(raci, launch.id, casey.id, 'A')
  raci = setCell(raci, budget.id, legal.id, 'C')
  return { ...state, projects: [{ ...p, raci }] }
}
const proj = (s: AppState) => s.projects[0]
const raciOf = (s: AppState) => proj(s).raci!

describe('RACI matrix', () => {
  it('cycles R, A, C, I and blank, both ways', () => {
    expect([nextCode(undefined), nextCode('R'), nextCode('A'), nextCode('C'), nextCode('I')]).toEqual(['R', 'A', 'C', 'I', undefined])
    expect([nextCode(undefined, -1), nextCode('R', -1)]).toEqual(['I', undefined])
  })

  it('adds plan rows in plan order and skips repeats, and typed rows once each', () => {
    const s = sample()
    const p = proj(s)
    // Design review comes before Launch in the plan, whichever was ticked first.
    expect(raciOf(s).rows.map((r) => rowName(r, p.tasks))).toEqual(['Design review', 'Launch', 'Approve budget'])
    const again = addRows(raciOf(s), [p.tasks.find((t) => t.name === 'Launch')!.id], ['approve budget', ' ', 'Sign contract'], ids, p.tasks)
    expect(again.rows.map((r) => rowName(r, p.tasks))).toEqual(['Design review', 'Launch', 'Approve budget', 'Sign contract'])
    expect(addRoles(raciOf(s), [], ['legal', 'Vendor PM'], ids).roles).toHaveLength(4)
  })

  it('checks every row for exactly one A and at least one R', () => {
    const s = sample()
    const raci = raciOf(s)
    expect(raci.rows.map((r) => rowProblems(r, raci.roles))).toEqual([[], ['many-a', 'no-r'], ['no-a', 'no-r']])
    expect(rowsNeedingAttention(raci)).toHaveLength(2)
    expect(lettersText(raci.rows[0], raci, proj(s).stakeholders)).toBe('R Casey Okafor · A Morgan Reyes')
  })

  it('blanks cells, removes rows and columns with their letters, moves and renames', () => {
    let raci = raciOf(sample())
    const [review, launch, budget] = raci.rows
    const [morgan, , legal] = raci.roles
    raci = setCell(raci, review.id, morgan.id, undefined)
    expect(raci.rows[0].cells).toEqual({ [raci.roles[1].id]: 'R' })
    raci = removeRole(raci, legal.id)
    expect(raci.rows[2].cells).toBeUndefined()
    raci = moveRow(raci, budget.id, -1)
    expect(raci.rows.map((r) => r.id)).toEqual([review.id, budget.id, launch.id])
    expect(moveRow(raci, review.id, -1)).toBe(raci)
    raci = renameRow(raci, budget.id, ' Approve the budget ')
    expect(raci.rows[1].name).toBe('Approve the budget')
    // Plan rows follow the task's name, so they can't be renamed here.
    expect(renameRow(raci, review.id, 'Nope').rows[0]).not.toHaveProperty('name')
    raci = removeRow(raci, launch.id)
    expect(raci.rows).toHaveLength(2)
  })

  it('keeps rows and columns, as typed ones, when their task or stakeholder is deleted', () => {
    const s = sample()
    const p = proj(s)
    const launch = p.tasks.find((t) => t.name === 'Launch')!
    const casey = p.stakeholders!.find((x) => x.name === 'Casey Okafor')!
    let next = reducer(s, { type: 'deleteTask', id: launch.id })
    next = reducer(next, { type: 'deleteStakeholder', id: casey.id })
    const raci = raciOf(next)
    expect(raci.rows[1]).toEqual({ id: raciOf(s).rows[1].id, name: 'Launch', cells: raciOf(s).rows[1].cells })
    expect(raci.roles[1]).toEqual({ id: raciOf(s).roles[1].id, name: 'Casey Okafor' })
    expect(detachGone(raci, proj(next).tasks, proj(next).stakeholders!)).toBe(raci)
  })

  it('removes an emptied matrix from the project', () => {
    const s = sample()
    const next = reducer(s, { type: 'setRaci', raci: EMPTY_RACI })
    expect(proj(next)).not.toHaveProperty('raci')
    expect(reducer(next, { type: 'setRaci', raci: EMPTY_RACI })).toBe(next)
  })

  it('links a typed column to a stakeholder in one undo step', () => {
    const s = sample()
    const legal = raciOf(s).roles[2]
    const h = historyReducer(initHistory(s), {
      type: 'batch',
      actions: [
        { type: 'saveStakeholder', stakeholder: { id: 'st-legal', name: 'Legal', role: '', contact: '', influence: 'medium', interest: 'medium', owns: [], affectedBy: [], notes: '' } },
        { type: 'setRaci', raci: linkRole(raciOf(s), legal.id, 'st-legal') },
      ],
    })
    expect(raciOf(h.present).roles[2]).toEqual({ id: legal.id, stakeholder: 'st-legal' })
    expect(raciOf(h.present).rows[2].cells).toEqual({ [legal.id]: 'C' })
    expect(raciOf(historyReducer(h, { type: 'undo' }).present).roles[2]).toEqual({ id: legal.id, name: 'Legal' })
  })

  it('records cells, rows and columns in the audit trail, by name', () => {
    let clock = Date.parse('2026-12-14T15:00:00Z')
    auditContext.now = () => new Date((clock += 600_000))
    auditContext.who = () => 'Jo'
    const s = sample()
    const raci = raciOf(s)
    const run = (...actions: HistoryAction[]) => actions.reduce((h, a) => historyReducer(h, a), initHistory(s)).present
    const after = run(
      { type: 'setRaci', raci: setCell(raci, raci.rows[1].id, raci.roles[1].id, 'R') },
      { type: 'setRaci', raci: renameRole(setCell(raci, raci.rows[1].id, raci.roles[1].id, 'R'), raci.roles[2].id, 'Legal team') },
      { type: 'setRaci', raci: addRows(raci, [], ['Sign contract'], ids) },
    )
    expect(after.audit!.map((e) => describeEntry(e).join(' | '))).toEqual([
      'RACI row “Launch”: Casey Okafor A → R',
      'RACI column “Legal team”: Name Legal → Legal team',
      // Back to the original matrix plus a row: the other two changes are undone in the same step.
      'RACI column “Legal”: Name Legal team → Legal | RACI row “Launch”: Casey Okafor R → A | Added RACI row “Sign contract”',
    ])
  })

  it('round-trips through the data file, dropping bad letters and unknown columns', () => {
    const s = sample()
    const raci = raciOf(s)
    const saved = JSON.parse(JSON.stringify(s))
    saved.projects[0].raci.rows[0].cells.nope = 'R'
    saved.projects[0].raci.rows[2].cells[raci.roles[2].id] = 'X'
    saved.projects[0].raci.roles[0].stakeholder = 'gone'
    saved.projects[0].view = 'raci'
    const back = parseBackup(JSON.stringify(saved)) as AppState
    expect(proj(back).view).toBe('raci')
    expect(raciOf(back).rows[0]).toEqual(raci.rows[0])
    expect(raciOf(back).rows[2]).not.toHaveProperty('cells')
    expect(raciOf(back).roles[0]).toEqual({ id: raci.roles[0].id, name: 'Unnamed' })
  })

  it('goes into templates with roles in place of names, and comes back out', () => {
    const s = sample()
    const p = proj(s)
    const tpl = templateFromProject(p, 'Launch', { assignees: false, risks: false, stakeholders: true, raci: true }, 'tpl', '2026-12-14')
    expect(tpl.raci!.roles.map((r) => r.name)).toEqual(['Marketing director (sponsor)', 'Head of content', 'Legal'])
    expect(tpl.raci!.roles.every((r) => !r.stakeholder)).toBe(true)
    expect(templateFromProject(p, 'Launch', { assignees: false, risks: false, stakeholders: true }, 'tpl', '2026-12-14')).not.toHaveProperty('raci')
    const fresh = projectFromTemplate(tpl, { id: 'np', name: 'New', key: 'NEW', description: '' }, asOf, ids, '2026-12-14')
    const raci = fresh.raci!
    // Roles that match a stakeholder kept by the template link to them again.
    expect(raci.roles.map((r) => (r.stakeholder ? fresh.stakeholders!.find((x) => x.id === r.stakeholder)!.name : r.name))).toEqual(['Morgan Reyes', 'Casey Okafor', 'Legal'])
    expect(raci.rows.map((r) => rowName(r, fresh.tasks))).toEqual(['Design review', 'Launch', 'Approve budget'])
    expect(raci.rows[0].cells).toEqual({ [raci.roles[0].id]: 'A', [raci.roles[1].id]: 'R' })
    // Everything has a fresh id.
    expect(raci.rows.some((r) => p.raci!.rows.some((o) => o.id === r.id))).toBe(false)
  })

  it('adds an optional section to the status report, scoped to the parent task', () => {
    const s = sample()
    const p = proj(s)
    const design = p.tasks.find((t) => t.name === 'Design')!
    expect(statusReport(p, { scope: '', asOf })).not.toContain('RACI')
    const whole = statusReport(p, { scope: '', asOf, raci: true })
    expect(whole).toContain('RACI\n• Design review: R Casey Okafor; A Morgan Reyes\n• Launch: A Morgan Reyes, Casey Okafor [More than one A, No R]\n• Approve budget: C Legal [No A, No R]')
    const part = statusReport(p, { scope: design.id, asOf, raci: true })
    expect(part).toContain('RACI\n• Design review: R Casey Okafor; A Morgan Reyes')
    expect(part).not.toContain('Approve budget')
  })

  it('is found by search, by activity and by who holds a letter', () => {
    const s = sample()
    const hits = search(s, 'casey review', { ...NO_SEARCH_FILTERS, kinds: ['raci'] }, asOf)
    expect(hits.map((h) => [h.title, h.detail])).toEqual([['Design review', 'R Casey Okafor · A Morgan Reyes']])
    expect(search(s, 'legal', { ...NO_SEARCH_FILTERS, kinds: ['raci'] }, asOf).map((h) => h.title)).toEqual(['Legal', 'Approve budget'])
  })

  it('gets a sheet in the Excel export and a tab in the Smartsheet file', () => {
    const s = sample()
    const files = unzip(planWorkbook(proj(s), asOf, s))
    expect(files.get('xl/workbook.xml')).toContain('name="RACI"')
    const smart = unzip(smartsheetWorkbook(proj(s), s))
    expect(smart.get('xl/workbook.xml')).toMatch(/name="Project plan".*name="How to import".*name="RACI"/s)
    const empty: Project = { ...proj(s) }
    delete empty.raci
    expect(unzip(planWorkbook(empty, asOf, s)).get('xl/workbook.xml')).not.toContain('name="RACI"')
  })

  it('has a filled-in matrix in the demo with one row to fix', () => {
    const web = demoState(asOf).projects[0]
    const raci = web.raci as Raci
    expect(raci.rows).toHaveLength(8)
    expect(rowsNeedingAttention(raci).map((r) => rowName(r, web.tasks))).toEqual(['Redirect map for old URLs'])
  })
})
