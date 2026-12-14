import { describe, expect, it } from 'vitest'
import { flaggedLines, flagText, isFlagged, isNoted, kindOfRef, refLabel, verdict, money, parseMoney, programBudget, refKey, shortMoney, totals } from './budget'
import { toDay } from './dates'
import { programReport } from './program'
import { parseBackup, seedState } from './storage'
import type { AppState, BudgetLine, Project } from './types'
import { reducer } from '../state/reducer'
import { seedProgram } from '../test/seed'

const TODAY = toDay('2026-10-01')
const line = (ref: string, approved: number, committed: number, spent: number, extra: Partial<BudgetLine> = {}): BudgetLine =>
  ({ id: ref + approved, ref, kind: 'po', vendor: '', approved, committed, spent, ...extra })

describe('totals', () => {
  it('counts spent and committed against the approved amount', () => {
    const t = totals([line('PO-1', 10000, 2000, 3000)])
    expect(t).toMatchObject({ approved: 10000, committed: 2000, spent: 3000, used: 5000, remaining: 5000, share: 0.5, state: 'ok' })
  })

  it('notes lines at 90% or more as close and at 100% as fully committed, and flags past 100% as over', () => {
    expect(totals([line('PO-1', 10000, 4000, 5000)]).state).toBe('near')
    expect(isFlagged('near')).toBe(false)
    // Raising a PO for the whole approved amount is the plan, not a warning.
    const full = totals([line('PO-1', 10000, 6000, 4000)])
    expect(full.state).toBe('full')
    expect(isFlagged(full.state)).toBe(false)
    expect(isNoted(full.state)).toBe(true)
    expect(full.invoiced).toBe(0.4)
    expect(flagText(full)).toBe('fully committed, 40% invoiced')
    expect(totals([line('PO-1', 10000, 10000, 0)]).state).toBe('full')
    expect(totals([line('PO-1', 10000, 5000, 5001)]).state).toBe('over')
    expect(totals([line('PO-1', 10000, 5000, 5001)]).remaining).toBe(-1)
  })

  it('flags money used with nothing approved, and leaves empty lines alone', () => {
    expect(totals([line('PO-1', 0, 0, 500)]).state).toBe('unfunded')
    expect(totals([line('PO-1', 0, 0, 0)]).state).toBe('empty')
    expect(totals([]).share).toBeNull()
  })

  it('adds up without floating-point dust', () => {
    expect(totals([line('A', 0.1, 0, 0), line('B', 0.2, 0, 0)]).approved).toBe(0.3)
  })
})

describe('refKey', () => {
  it('matches the same number written different ways', () => {
    expect(refKey('PO-40218')).toBe(refKey('po 40218'))
    expect(refKey('PO#40218')).toBe(refKey(' PO40218 '))
    expect(refKey('PO-40218')).not.toBe(refKey('PO-40219'))
  })
})

describe('money', () => {
  it('shows whole dollars, cents only when there are some', () => {
    expect(money(12500)).toBe('$12,500')
    expect(money(12500.5)).toBe('$12,500.50')
    expect(money(-1200)).toBe('-$1,200')
    expect(shortMoney(12500)).toBe('$13k')
    expect(shortMoney(1500)).toBe('$1.5k')
    expect(shortMoney(2_400_000)).toBe('$2.4M')
  })

  it('reads amounts as they come out of finance systems', () => {
    expect(parseMoney('$12,500.00')).toBe(12500)
    expect(parseMoney('(1,200)')).toBe(-1200)
    expect(parseMoney('12.5k')).toBe(12500)
    expect(parseMoney('USD 900')).toBe(900)
    expect(parseMoney('')).toBeNull()
    expect(parseMoney('n/a')).toBeNull()
  })
})

describe('refLabel and verdict', () => {
  it('adds the type only when the number lacks it', () => {
    expect(refLabel({ ref: 'PO-40218', kind: 'po' })).toBe('PO-40218')
    expect(refLabel({ ref: '4500012345', kind: 'po' })).toBe('PO 4500012345')
    expect(refLabel({ ref: '7731', kind: 'io' })).toBe('IO 7731')
  })

  it('says how a line stands', () => {
    expect(verdict(totals([line('A', 1000, 0, 1100)]))).toBe('Over budget by $100.')
    expect(verdict(totals([line('A', 1000, 0, 950)]))).toBe('Close to budget: $50 left (95% used), 95% invoiced.')
    expect(verdict(totals([line('A', 1000, 1000, 0)]))).toBe('Fully committed: the whole approved amount is on order or spent, 0% invoiced.')
    expect(verdict(totals([line('A', 1000, 0, 100)]))).toBe('Within budget: $900 left (10% used), 10% invoiced.')
  })
})

describe('kindOfRef', () => {
  it('reads IO or PO from the type, else from the number', () => {
    expect(kindOfRef('Internal order', '7731')).toBe('io')
    expect(kindOfRef('', 'IO-7731')).toBe('io')
    expect(kindOfRef('', '4500012345')).toBe('po')
    expect(kindOfRef('PO', 'IO-1')).toBe('po')
  })
})

describe('sample budget', () => {
  it('flags only the line that is over; the close one is just noted', () => {
    const p = seedState(TODAY).projects[0]
    const flagged = flaggedLines(p)
    expect(flagged.map((x) => [x.line.ref, x.totals.state])).toEqual([['PO-40251', 'over']])
    expect(totals(p.budget!.filter((l) => l.ref === 'PO-40218')).state).toBe('near')
    expect(flagText(flagged[0].totals)).toBe('over by $1,200')
  })
})

describe('programBudget', () => {
  const withBudgets = (): AppState => {
    const s = seedProgram(TODAY)
    const [web, app, sup] = s.projects
    const set = (p: Project, budget: BudgetLine[]): Project => ({ ...p, budget })
    return {
      ...s,
      projects: [
        set(web, [line('PO-40218', 18000, 7000, 9500, { vendor: 'Northwind' }), line('IO-7731', 25000, 0, 11200, { kind: 'io' })]),
        // The same PO funds the app's design too, written differently.
        set(app, [line('po 40218', 6000, 2000, 3500, { vendor: 'Northwind Design' }), line('PO-50001', 20000, 0, 0)]),
        sup,
      ],
    }
  }

  it('rolls up by project', () => {
    const b = programBudget(withBudgets())
    expect(b.byProject.map((p) => [p.project.key, p.lines, p.totals.approved, p.totals.used])).toEqual([
      ['WEB', 2, 43000, 27700], ['APP', 2, 26000, 5500], ['SUP', 0, 0, 0],
    ])
    expect(b.totals.approved).toBe(69000)
  })

  it('rolls a PO shared by two projects into one line', () => {
    const b = programBudget(withBudgets())
    const po = b.byRef.find((g) => g.key === 'PO40218')!
    expect(po.parts.map((x) => x.project.key)).toEqual(['WEB', 'APP'])
    expect(po.totals).toMatchObject({ approved: 24000, committed: 9000, spent: 13000, state: 'near' })
    expect(po.vendors).toEqual(['Northwind', 'Northwind Design'])
    expect(b.byRef).toHaveLength(3)
    expect(b.shared).toBe(1)
    // Worst first.
    expect(b.byRef[0].key).toBe('PO40218')
  })

  it('goes into the program report when asked', () => {
    const text = programReport(withBudgets(), { asOf: TODAY, budget: true })
    const section = text.split('\nBUDGET\n')[1].split('\n\n')[0].split('\n')
    expect(section).toEqual([
      '• Program: $69,000 approved, $24,200 spent, $9,000 committed: $35,800 remaining (48% used)',
      '• WEB Website relaunch (example): $27,700 of $43,000 used (64%)',
      '• APP Mobile app: $5,500 of $26,000 used (21%)',
      '• PO-40218 (Northwind), WEB + APP: close to budget, $2,000 left (92% used)',
    ])
    expect(programReport(withBudgets(), { asOf: TODAY })).not.toContain('BUDGET')
  })
})

describe('reducer', () => {
  it('adds, edits and deletes budget lines', () => {
    let s = seedState(TODAY)
    const before = s.projects[0].budget!.length
    s = reducer(s, { type: 'saveBudgetLine', line: line('PO-9', 100, 0, 0, { id: 'n1' }) })
    expect(s.projects[0].budget).toHaveLength(before + 1)
    s = reducer(s, { type: 'saveBudgetLine', line: line('PO-9', 200, 0, 0, { id: 'n1' }) })
    expect(s.projects[0].budget!.find((l) => l.id === 'n1')!.approved).toBe(200)
    s = reducer(s, { type: 'deleteBudgetLine', id: 'n1' })
    expect(s.projects[0].budget).toHaveLength(before)
  })

  it('drops links to a deleted task', () => {
    let s = seedState(TODAY)
    const qa = s.projects[0].tasks.find((t) => t.name === 'QA & fixes')!
    s = reducer(s, { type: 'deleteTask', id: qa.id })
    const fabrikam = s.projects[0].budget!.find((l) => l.ref === 'PO-40251')!
    expect(fabrikam.tasks).toBeUndefined()
    const hosting = s.projects[0].budget!.find((l) => l.ref === 'PO-40237')!
    expect(hosting.tasks).toHaveLength(1)
  })

  it('keeps budgets through a save and load, cleaning up bad values', () => {
    const s = seedState(TODAY)
    const json = JSON.parse(JSON.stringify(s))
    json.projects[0].budget.push({ ref: 'PO-1', approved: 'lots', spent: '250.555', tasks: ['gone'] })
    const back = parseBackup(JSON.stringify(json)) as AppState
    const budget = back.projects[0].budget!
    expect(budget.slice(0, 4)).toEqual(s.projects[0].budget)
    expect(budget[4]).toMatchObject({ ref: 'PO-1', kind: 'po', approved: 0, committed: 0, spent: 250.56 })
    expect(budget[4].tasks).toBeUndefined()
  })
})
