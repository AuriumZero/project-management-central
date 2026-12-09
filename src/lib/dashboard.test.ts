import { describe, expect, it } from 'vitest'
import { takeBaseline } from './baseline'
import { dashboard, relativeDays } from './dashboard'
import { toDay } from './dates'
import { seedState } from './storage'
import type { Project, Risk, Task, Ticket } from './types'

const asOf = toDay('2026-12-02') // a Wednesday

const task = (id: string, start: string, end: string, extra: Partial<Task> = {}): Task =>
  ({ id, name: id, start, end, progress: 0, deps: [], parentId: '', assignee: '', ...extra })
const ticket = (num: number, extra: Partial<Ticket> = {}): Ticket =>
  ({ id: `k${num}`, num, title: `T${num}`, status: 'todo', priority: 'medium', type: 'task', taskId: '', due: '', description: '', created: '2026-11-01', ...extra })
const project = (tasks: Task[], extra: Partial<Project> = {}): Project => ({
  id: 'p', name: 'Office move', key: 'OM', description: '', tasks, tickets: [], risks: [], seq: 0,
  view: 'gantt', zoom: 'day', workWeek: 'weekdays', ...extra,
})

describe('dashboard', () => {
  it('summarises the sample project', () => {
    const d = dashboard(seedState(asOf).projects[0], asOf)
    expect(d.health?.health).toBeDefined()
    expect(d.milestonesTotal).toBeGreaterThan(0)
    expect(d.tickets.open).toBe(6)
    expect(d.tickets.byStatus.map((s) => s.label)).toEqual(['Backlog', 'To do', 'In progress'])
  })

  it('lists unfinished milestones soonest first, with baseline variance', () => {
    const tasks = [
      task('kickoff', '2026-11-30', '2026-11-30', { milestone: true }),
      task('signoff', '2026-12-10', '2026-12-10', { milestone: true }),
      task('done', '2026-11-20', '2026-11-20', { milestone: true, progress: 100 }),
    ]
    const p = project(tasks, { baseline: takeBaseline([{ ...tasks[1], end: '2026-12-08' }], '2026-11-01') })
    const d = dashboard(p, asOf)
    expect(d.milestones.map((m) => [m.task.id, m.state, m.days])).toEqual([['kickoff', 'overdue', -2], ['signoff', 'not started', 8]])
    expect(d.milestones[1].variance).toBe(2)
    expect(d.milestones[0].variance).toBeNull()
    expect([d.milestonesDone, d.milestonesTotal]).toEqual([1, 3])
    expect(d.health?.health).toBe('off-track')
  })

  it('lists overdue lowest-level tasks, most late first, with their parent', () => {
    const p = project([
      task('phase', '2026-11-20', '2026-12-04'),
      task('a', '2026-11-20', '2026-11-25', { parentId: 'phase' }),
      task('b', '2026-11-20', '2026-11-30', { parentId: 'phase', progress: 50 }),
      task('c', '2026-11-20', '2026-11-24', { parentId: 'phase', progress: 100 }),
      task('d', '2026-12-01', '2026-12-04', { parentId: 'phase' }),
    ])
    const d = dashboard(p, asOf)
    expect(d.overdue.map((o) => [o.task.id, o.daysLate, o.parent?.id])).toEqual([['a', 7, 'phase'], ['b', 2, 'phase']])
    expect(d.dueSoon.map((o) => [o.task.id, o.days])).toEqual([['d', 2]])
    expect(d.health?.health).toBe('at-risk')
  })

  it('counts open tickets and names the late and urgent ones first', () => {
    const p = project([], {
      tickets: [
        ticket(1, { priority: 'low' }),
        ticket(2, { priority: 'high', status: 'doing' }),
        ticket(3, { due: '2026-11-30', status: 'backlog' }),
        ticket(4, { priority: 'urgent' }),
        ticket(5, { priority: 'urgent', status: 'done' }),
      ],
    })
    const d = dashboard(p, asOf)
    expect(d.health).toBeNull()
    expect(d.tickets.open).toBe(4)
    expect(d.tickets.overdue).toBe(1)
    expect(d.tickets.byStatus.map((s) => s.count)).toEqual([1, 2, 1])
    expect(d.tickets.notable.map((k) => k.num)).toEqual([3, 4, 2])
  })
})

it('lists open decisions still to be made, high impact first', () => {
  const d = (name: string, impact: Risk['impact'], extra: Partial<Risk> = {}): Risk => ({ id: name, name, kind: 'decision', impact, likelihood: 50, notes: '', ...extra })
  const p = project([], { risks: [d('a', 'low'), d('b', 'high'), d('c', 'high', { closed: '2026-12-01' }), { ...d('r', 'high'), kind: 'risk' }, d('e', 'medium')] })
  const out = dashboard(p, asOf)
  expect(out.decisions.map((r) => r.name)).toEqual(['b', 'e', 'a'])
  expect(out.decisionsOpen).toBe(3)
  expect(out.risks.map((r) => r.name)).toEqual(['r'])
})

it('lists open dependencies with the decisions, decisions first at the same impact', () => {
  const r = (name: string, kind: Risk['kind'], impact: Risk['impact'], extra: Partial<Risk> = {}): Risk => ({ id: name, name, kind, impact, likelihood: 50, notes: '', ...extra })
  const p = project([], { risks: [r('dep', 'dependency', 'high'), r('dec', 'decision', 'high'), r('low dep', 'dependency', 'low'), r('done', 'dependency', 'high', { closed: '2026-12-01' })] })
  const out = dashboard(p, asOf)
  expect(out.decisions.map((x) => x.name)).toEqual(['dec', 'dep', 'low dep'])
  expect(out.decisionsOpen).toBe(3)
  expect(out.risks).toEqual([])
})

it('puts the biggest risks first', () => {
  const risk = (name: string, impact: 'low' | 'medium' | 'high', likelihood: number) => ({ id: name, name, kind: 'risk' as const, impact, likelihood, notes: '' })
  const p = project([], { risks: [risk('a', 'low', 90), risk('b', 'high', 50), risk('c', 'medium', 80), risk('d', 'low', 10)] })
  expect(dashboard(p, asOf).risks.map((r) => r.name)).toEqual(['c', 'b', 'a'])
})

describe('relativeDays', () => {
  it('reads naturally', () => {
    expect([0, 1, -1, 5, -3].map(relativeDays)).toEqual(['today', 'tomorrow', 'yesterday', 'in 5 days', '3 days ago'])
  })
})
