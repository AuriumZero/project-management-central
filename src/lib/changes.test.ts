import { describe, expect, it } from 'vitest'
import { changeTotals, costText, daysText, describeEvent, impactText, nextChangeNum, orderChanges, programChanges } from './changes'
import { formatDay, toDay } from './dates'
import { programReport } from './program'
import { changeLines, statusReport } from './statusReport'
import { parseBackup, seedState } from './storage'
import type { AppState, ChangeRequest } from './types'
import { reducer } from '../state/reducer'
import { seedProgram } from '../test/seed'

const TODAY = '2026-12-10'
const asOf = toDay(TODAY)
const sample = () => seedState(asOf)
const web = (s: AppState) => s.projects[0]
const cr = (s: AppState, num: number) => web(s).changes!.find((c) => c.num === num)!
const line = (s: AppState, ref: string) => web(s).budget!.find((l) => l.ref === ref)!

const draft = (extra: Partial<ChangeRequest> = {}): ChangeRequest =>
  ({ id: 'new', num: 5, title: 'Add a FAQ page', kind: 'scope', description: '', requester: 'Casey', raised: TODAY, cost: 1200, days: 1, status: 'proposed', ...extra })

describe('wording', () => {
  it('writes impacts with signs', () => {
    expect(costText(4500)).toBe('+$4,500')
    expect(costText(-2000)).toBe('-$2,000')
    expect(daysText(3)).toBe('+3 days')
    expect(daysText(-1)).toBe('-1 day')
    expect(daysText(0)).toBe('no change')
    expect(impactText({ cost: 4500, days: 0 })).toBe('+$4,500')
    expect(impactText({ cost: 0, days: 0 })).toBe('no cost or schedule impact')
  })
})

describe('the change log', () => {
  it('raises a change with a history', () => {
    const s = reducer(sample(), { type: 'saveChange', change: draft(), on: TODAY })
    const c = web(s).changes!.find((x) => x.id === 'new')!
    expect(c.status).toBe('proposed')
    expect(c.history).toEqual([{ on: TODAY, field: 'raised' }])
    expect(nextChangeNum(web(s).changes)).toBe(6)
  })

  it('records edits to the impact, and keeps the decision out of plain edits', () => {
    let s = reducer(sample(), { type: 'saveChange', change: draft(), on: TODAY })
    s = reducer(s, { type: 'saveChange', change: draft({ cost: 1500, days: 2, status: 'approved' }), on: '2026-12-11' })
    const c = web(s).changes!.find((x) => x.id === 'new')!
    expect(c.status).toBe('proposed')
    expect(c.history!.slice(1).map(describeEvent)).toEqual(['Cost impact: +$1,200 → +$1,500', 'Schedule impact: +1 day → +2 days'])
  })

  it('approving adds the cost to the budget line and saves a new baseline, keeping the old one', () => {
    const before = sample()
    const po = line(before, 'PO-40218')
    const s = reducer(before, { type: 'decideChange', id: cr(before, 3).id, status: 'approved', on: TODAY, by: 'Morgan Reyes', note: 'Go', budget: true, rebaseline: { id: 'b2', archiveId: 'b1' } })
    const c = cr(s, 3)
    expect(c).toMatchObject({ status: 'approved', decided: TODAY, decidedBy: 'Morgan Reyes', decision: 'Go' })
    expect(c.applied).toEqual({ budget: { line: po.id, ref: 'PO-40218', amount: 4500 }, baseline: 'After CR3' })
    expect(line(s, 'PO-40218').approved).toBe(po.approved + 4500)
    expect(web(s).baseline).toMatchObject({ id: 'b2', name: 'After CR3', saved: TODAY })
    expect(web(s).savedBaselines![0]).toMatchObject({ id: 'b1', saved: web(before).baseline!.saved })
    expect(describeEvent(c.history!.at(-1)!)).toBe('Approved by Morgan Reyes')
  })

  it('reopening takes the budget back out', () => {
    const before = sample()
    let s = reducer(before, { type: 'decideChange', id: cr(before, 3).id, status: 'approved', on: TODAY, by: 'Morgan', budget: true })
    s = reducer(s, { type: 'decideChange', id: cr(s, 3).id, status: 'proposed', on: TODAY })
    expect(line(s, 'PO-40218').approved).toBe(line(before, 'PO-40218').approved)
    expect(cr(s, 3)).not.toHaveProperty('applied')
    expect(cr(s, 3)).not.toHaveProperty('decided')
    expect(describeEvent(cr(s, 3).history!.at(-1)!)).toBe('Reopened')
  })

  it('rejecting changes nothing but the change', () => {
    const before = sample()
    const s = reducer(before, { type: 'decideChange', id: cr(before, 4).id, status: 'rejected', on: TODAY, by: 'Morgan', budget: true })
    expect(cr(s, 4).status).toBe('rejected')
    expect(web(s).budget).toEqual(web(before).budget)
    expect(web(s).baseline).toEqual(web(before).baseline)
  })

  it('drops links to deleted tasks and budget lines', () => {
    const before = sample()
    const frontend = web(before).tasks.find((t) => t.name === 'Front end')!
    let s = reducer(before, { type: 'deleteTask', id: frontend.id })
    expect(cr(s, 3)).not.toHaveProperty('tasks')
    s = reducer(s, { type: 'deleteBudgetLine', id: line(s, 'PO-40218').id })
    expect(cr(s, 3)).not.toHaveProperty('line')
  })

  it('adds up and orders the sample: waiting first, oldest first', () => {
    const s = sample()
    expect(changeTotals(web(s).changes)).toEqual({
      proposed: { count: 2, cost: 6300, days: 3 },
      approved: { count: 1, cost: 3000, days: 2 },
      rejected: { count: 1, cost: 5500, days: 6 },
    })
    expect(orderChanges(web(s).changes).map((c) => c.num)).toEqual([3, 4, 1, 2])
  })

  it('survives a save and load', () => {
    const s = sample()
    const back = parseBackup(JSON.stringify(s)) as AppState
    expect(web(back).changes).toEqual(web(s).changes)
    // Junk is cleaned up rather than refused.
    const junk = parseBackup(JSON.stringify({ ...s, projects: [{ ...web(s), changes: [{ title: 'x', status: 'maybe', cost: 'lots', line: 'gone' }] }] })) as AppState
    expect(web(junk).changes![0]).toMatchObject({ title: 'x', status: 'proposed', cost: 0, num: 1, kind: 'scope' })
    expect(web(junk).changes![0]).not.toHaveProperty('line')
  })
})

describe('in reports', () => {
  const day = (d: number) => formatDay(d)

  it('lists waiting changes, recent decisions and the running total', () => {
    const s = sample()
    expect(changeLines(web(s).changes!, asOf, day)).toEqual([
      'Waiting for a decision: CR3 Add a store locator page (+$4,500, +3 days), requested by Morgan Reyes, 3 days waiting',
      'Waiting for a decision: CR4 Second hosting region for failover (+$1,800), requested by IT operations, 1 day waiting',
      `Approved ${day(asOf - 6)} by Morgan Reyes: CR1 Extra week of QA after the design slip (+$3,000, +2 days). Approved. Launch quality matters more than two days.`,
      `Rejected ${day(asOf - 7)} by Morgan Reyes: CR2 Redesign the blog templates too (+$5,500, +6 days). Not for launch. Revisit as a follow-up once the main site is live.`,
      'Approved to date: 1 change, +$3,000, +2 days',
    ])
  })

  it('adds change request and earned value sections to the status report when asked', () => {
    const p = web(sample())
    const text = statusReport(p, { scope: '', asOf, changes: true, earnedValue: true })
    expect(text).toContain('\nCHANGE REQUESTS\n• Waiting for a decision: CR3')
    expect(text).toMatch(/\nEARNED VALUE\n• CPI \d\.\d\d \((over|under) cost: \$\d\.\d\d of planned work done for every \$1 spent\)\n• SPI /)
    expect(text).toContain('• Forecast at completion $')
    expect(statusReport(p, { scope: '', asOf })).not.toContain('CHANGE REQUESTS')
  })

  it('rolls changes and earned value up in the program report', () => {
    const s = seedProgram(asOf)
    expect(programChanges(s).waiting.map((w) => `${w.project.key} CR${w.change.num}`)).toEqual(['WEB CR3', 'WEB CR4'])
    const text = programReport(s, { asOf, changes: true, earnedValue: true })
    expect(text).toContain('\nCHANGE REQUESTS\n• Waiting for a decision: WEB CR3 Add a store locator page')
    expect(text).toContain('• Approved to date across the program: 1 change, +$3,000, +2 days')
    expect(text).toMatch(/\nEARNED VALUE\n• Program: CPI \d\.\d\d, SPI \d\.\d\d, forecast \$[\d,.]+ against \$61,000/)
    expect(text).toMatch(/• WEB Website relaunch \(example\): CPI/)
  })
})
