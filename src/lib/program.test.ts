import { describe, expect, it } from 'vitest'
import { takeBaseline } from './baseline'
import { toDay } from './dates'
import { hasProgram, linkProgram, nodeKey, programDropsLinks, programLinks, programOpen, programReport, programSlack, programSummary } from './program'
import { parseBackup, seedState } from './storage'
import { reducer } from '../state/reducer'
import { unzip } from '../test/unzip'
import { planWorkbook } from './excel'
import { readPlan } from './importPlan'
import { readWorkbook } from './xlsxRead'
import type { AppState, Project, Risk, Task } from './types'

// 2026-12-07 is a Monday.
const task = (id: string, start: string, end: string, extra: Partial<Task> = {}): Task =>
  ({ id, name: id, start, end, progress: 0, deps: [], parentId: '', assignee: '', ...extra })
const project = (id: string, tasks: Task[], extra: Partial<Project> = {}): Project => ({
  id, name: `Project ${id.toUpperCase()}`, key: id.toUpperCase(), description: '', tasks, tickets: [], risks: [], seq: 0,
  view: 'gantt', zoom: 'day', workWeek: 'weekdays', ...extra,
})
const fs = (id: string, lag = 0) => ({ id, type: 'FS' as const, lag })

/** A: design, then sign-off. B: build waits on A's sign-off, then B ships. */
function program(extraB: Partial<Task> = {}): AppState {
  return {
    v: 3,
    current: 'a',
    projects: [
      project('a', [
        task('design', '2026-12-07', '2026-12-11'),
        task('signoff', '2026-12-14', '2026-12-14', { milestone: true, deps: [fs('design')] }),
      ]),
      project('b', [
        task('build', '2026-12-07', '2026-12-09', { waitsOn: [{ project: 'a', task: 'signoff', lag: 0 }], ...extraB }),
        task('ship', '2026-12-10', '2026-12-10', { milestone: true, deps: [fs('build')] }),
      ]),
    ],
  }
}
const find = (s: AppState, p: string, t: string) => s.projects.find((x) => x.id === p)!.tasks.find((x) => x.id === t)!

describe('linking projects', () => {
  it('starts a waiting task the working day after the other project’s milestone', () => {
    const s = linkProgram(program())
    expect(find(s, 'b', 'build')).toMatchObject({ start: '2026-12-15', end: '2026-12-17' })
    expect(find(s, 'b', 'ship').start).toBe('2026-12-18')
  })

  it('leaves projects alone when nothing links them', () => {
    const s = program()
    const unlinked = { ...s, projects: s.projects.map((p) => ({ ...p, tasks: p.tasks.map(({ waitsOn: _w, ...t }) => t) })) }
    expect(linkProgram(unlinked)).toBe(unlinked)
  })

  it('moves the waiting project when the milestone slips, and back when it recovers', () => {
    let s = linkProgram(program())
    s = reducer(s, { type: 'updateTask', id: 'design', patch: { days: 7 } }) // A is current
    expect(find(s, 'a', 'signoff').start).toBe('2026-12-16')
    expect(find(s, 'b', 'build').start).toBe('2026-12-17')
    s = reducer(s, { type: 'updateTask', id: 'design', patch: { days: 3 } })
    expect(find(s, 'b', 'build').start).toBe('2026-12-11')
  })

  it('counts lag in working days on the waiting project’s calendar', () => {
    const s = program({ waitsOn: [{ project: 'a', task: 'signoff', lag: 2 }] })
    s.projects[1] = { ...s.projects[1], workWeek: 'all' }
    expect(find(linkProgram(s), 'b', 'build').start).toBe('2026-12-17')
  })

  it('holds back every subtask of a parent that waits', () => {
    const s = program()
    s.projects[1] = project('b', [
      task('phase', '2026-12-07', '2026-12-09', { waitsOn: [{ project: 'a', task: 'signoff', lag: 0 }] }),
      task('x', '2026-12-07', '2026-12-08', { parentId: 'phase' }),
      task('y', '2026-12-08', '2026-12-09', { parentId: 'phase' }),
    ])
    const out = linkProgram(s)
    expect(find(out, 'b', 'x').start).toBe('2026-12-15')
    expect(find(out, 'b', 'y').start).toBe('2026-12-15')
    expect(find(out, 'b', 'phase').start).toBe('2026-12-15')
  })

  it('keeps a start set by hand on a task that only waits on another project', () => {
    let s = linkProgram(program())
    s = reducer(s, { type: 'selectProject', id: 'b' })
    s = reducer(s, { type: 'updateTask', id: 'build', patch: { start: '2026-12-21' } })
    expect(find(s, 'b', 'build')).toMatchObject({ start: '2026-12-21', pin: '2026-12-21' })
    // A later sign-off still pushes it.
    s = reducer(s, { type: 'selectProject', id: 'a' })
    s = reducer(s, { type: 'updateTask', id: 'design', patch: { days: 15 } })
    expect(find(s, 'b', 'build').start).toBe('2026-12-29')
  })

  it('drops a link that would make a loop between projects', () => {
    const s = program()
    s.projects[0].tasks[0] = { ...s.projects[0].tasks[0], waitsOn: [{ project: 'b', task: 'ship', lag: 0 }] }
    expect(programDropsLinks(s)).toBe(true)
    const out = linkProgram(s)
    // The first link in file order wins: A's design keeps its link, B's build loses its.
    expect(find(out, 'a', 'design').waitsOn).toHaveLength(1)
    expect(find(out, 'b', 'build').waitsOn).toBeUndefined()
  })

  it('drops links to a deleted project or task', () => {
    let s = linkProgram(program())
    s = reducer(s, { type: 'deleteTask', id: 'signoff' })
    expect(find(s, 'b', 'build').waitsOn).toBeUndefined()
    s = linkProgram(program())
    s = reducer(s, { type: 'deleteProject' })
    expect(s.projects.map((p) => p.id)).toEqual(['b'])
    expect(find(s, 'b', 'build').waitsOn).toBeUndefined()
  })
})

describe('program files', () => {
  it('opens a file saved before programs exactly as before', () => {
    const old = seedState(toDay('2026-12-07'))
    const parsed = parseBackup(JSON.stringify(old)) as AppState
    expect(parsed.program).toBeUndefined()
    const dates = (tasks: Task[]) => tasks.map((t) => [t.id, t.start, t.end, t.pin])
    expect(dates(parsed.projects[0].tasks)).toEqual(dates(old.projects[0].tasks))
    expect(hasProgram(parsed)).toBe(false)
  })

  it('keeps links, the program name and the open view through a save', () => {
    const s: AppState = { ...linkProgram(program()), program: { name: 'Platform launch', open: true, view: 'dependencies' } }
    const back = parseBackup(JSON.stringify(s)) as AppState
    expect(back.program).toEqual({ name: 'Platform launch', open: true, view: 'dependencies' })
    expect(find(back, 'b', 'build').waitsOn).toEqual([{ project: 'a', task: 'signoff', lag: 0 }])
    expect(find(back, 'b', 'build').start).toBe('2026-12-15')
    expect(programOpen(back)).toBe(true)
  })

  it('switching to a project closes the program view, and back', () => {
    let s = linkProgram(program())
    s = reducer(s, { type: 'openProgram', view: 'timeline' })
    expect(programOpen(s)).toBe(true)
    expect(s.program?.view).toBe('timeline')
    s = reducer(s, { type: 'selectProject', id: 'b' })
    expect(programOpen(s)).toBe(false)
    expect(s.current).toBe('b')
  })
})

describe('program view data', () => {
  const asOf = toDay('2026-12-07')

  it('lists each link with its slack', () => {
    const [link] = programLinks(linkProgram(program()), asOf)
    expect(link.from.id).toBe('a')
    expect(link.to.id).toBe('b')
    expect(link.slack).toBe(0)
    expect(link.state).toBe('no-slack')
  })

  it('flags a milestone behind its baseline that is pushing the other project', () => {
    const s = linkProgram(program())
    s.projects[0] = { ...s.projects[0], baseline: takeBaseline([task('signoff', '2026-12-10', '2026-12-10')], '2026-12-01') }
    const [link] = programLinks(s, asOf)
    expect(link.slip).toBe(2)
    expect(link.state).toBe('late')
    expect(link.why).toMatch(/pushing build out/)
  })

  it('says how much slack is left when the waiting task starts later anyway', () => {
    const s = linkProgram(program({ pin: '2026-12-21' }))
    s.projects[0] = { ...s.projects[0], baseline: takeBaseline([task('signoff', '2026-12-10', '2026-12-10')], '2026-12-01') }
    const [link] = programLinks(s, asOf)
    expect(link.state).toBe('slipping')
    expect(link.slack).toBe(4)
  })

  it('calls an unfinished milestone past its date late', () => {
    const [link] = programLinks(linkProgram(program()), toDay('2026-12-16'))
    expect(link.state).toBe('late')
    expect(link.why).toMatch(/^Overdue by 2 days/)
  })

  it('runs the critical path through both projects', () => {
    const { critical } = programSlack(linkProgram(program()))
    expect([...critical].sort()).toEqual([nodeKey('a', 'design'), nodeKey('a', 'signoff'), nodeKey('b', 'build'), nodeKey('b', 'ship')].sort())
  })

  it('rolls the projects up into one status, worst first', () => {
    const s = linkProgram(program())
    const sum = programSummary(s, toDay('2026-12-16'))
    expect(sum.health).toBe('off-track')
    expect(sum.why).toMatch(/^Project A is off track/)
    expect(sum.finishedBy?.id).toBe('b')
    expect(sum.projects.map((r) => [r.waitsOn, r.feeds])).toEqual([[0, 1], [1, 0]])
  })

  it('writes a program status report', () => {
    const s = linkProgram(program())
    const risk: Risk = { id: 'r', name: 'Vendor late', kind: 'risk', impact: 'high', likelihood: 50, notes: '' }
    s.projects[1] = { ...s.projects[1], risks: [risk] }
    const text = programReport({ ...s, program: { name: 'Platform launch' } }, { asOf, raid: { risk: true }, projectReports: true })
    expect(text.split('\n').slice(0, 2)).toEqual(['Platform launch', 'Program status report, Monday, December 7, 2026'])
    expect(text).toContain('Progress: 0% complete across 2 projects')
    expect(text).toContain('CROSS-PROJECT DEPENDENCIES')
    expect(text).toContain('• A signoff (Dec 14) → B build (starts Dec 15): NO SLACK')
    expect(text).toContain('• B: Vendor late (50% likely, high impact)')
    // Each project's own report follows.
    expect(text).toContain('Project B\nStatus report, Monday, December 7, 2026')
  })

  it('lists RAID items due soon across the projects in the program report', () => {
    const s = linkProgram(program())
    const r = (id: string, extra: Partial<Risk>): Risk => ({ id, name: id, kind: 'issue', impact: 'medium', likelihood: 100, notes: '', ...extra })
    s.projects[0] = { ...s.projects[0], risks: [r('Lift broken', { due: '2026-12-10' })] }
    s.projects[1] = { ...s.projects[1], risks: [r('Pick vendor', { kind: 'decision', due: '2026-12-04' }), r('Far off', { due: '2027-02-01' })] }
    const text = programReport(s, { asOf, raid: { issue: true, decision: true } })
    expect(text).toContain('RAID ITEMS DUE IN THE NEXT 14 DAYS\n• B Decision: Pick vendor, decide by Dec 4, 3 DAYS OVERDUE\n• A Issue: Lift broken, resolve by Dec 10, in 3 days\n')
    expect(text).toContain('• B: Far off (medium impact, resolve by Feb 1, 2027, in 56 days)')
  })
})

describe('Excel with linked projects', () => {
  const s = linkProgram(program())
  const b = s.projects[1]

  it('lists what each task waits on in other projects', () => {
    const sheet = unzip(planWorkbook(b, toDay('2026-12-07'), s)).get('xl/worksheets/sheet1.xml')!
    expect(sheet).toContain('>Waits on (other projects)</t>')
    expect(sheet).toContain('>A: signoff</t>')
  })

  it('leaves the column out for a project that waits on nothing', () => {
    const sheet = unzip(planWorkbook(s.projects[0], toDay('2026-12-07'), s)).get('xl/worksheets/sheet1.xml')!
    expect(sheet).not.toContain('Waits on')
  })

  it('still imports, ignoring the extra column', async () => {
    const result = readPlan(await readWorkbook(planWorkbook(b, toDay('2026-12-07'), s)), b.workWeek, toDay('2026-12-07'))
    expect(result.tasks.map((t) => t.name)).toEqual(['build', 'ship'])
  })
})
