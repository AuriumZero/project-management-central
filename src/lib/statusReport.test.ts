import { describe, expect, it } from 'vitest'
import { takeBaseline } from './baseline'
import { toDay } from './dates'
import { seedState } from './storage'
import { currentScope, reportScopes, statusReport } from './statusReport'
import type { Project, Task } from './types'

const asOf = toDay('2026-12-02') // a Wednesday
const sample = () => seedState(asOf).projects[0]
const byName = (p: Project, name: string) => p.tasks.find((t) => t.name === name)!

const task = (id: string, start: string, end: string, extra: Partial<Task> = {}): Task =>
  ({ id, name: id, start, end, progress: 0, deps: [], parentId: '', assignee: '', ...extra })
const project = (tasks: Task[], extra: Partial<Project> = {}): Project => ({
  id: 'p', name: 'Office move', key: 'OM', description: '', tasks, tickets: [], risks: [], seq: 0,
  view: 'gantt', zoom: 'day', workWeek: 'weekdays', ...extra,
})

describe('report scope', () => {
  it('offers parent tasks and starts on the one under way', () => {
    const p = sample()
    expect(reportScopes(p).map((t) => t.name)).toEqual(['Discovery', 'Design', 'Build'])
    expect(currentScope(p, asOf)).toBe(byName(p, 'Design').id)
    // Before anything starts, the next unfinished parent (Discovery is done);
    // after everything, the whole project.
    expect(currentScope(p, asOf - 30)).toBe(byName(p, 'Design').id)
    expect(currentScope(p, asOf + 100)).toBe('')
  })

  it('skips a task that stands for the whole project', () => {
    const p = project([
      task('all', '2026-12-01', '2026-12-04', { name: 'Office move' }),
      task('pack', '2026-12-01', '2026-12-02', { parentId: 'all' }),
      task('move', '2026-12-03', '2026-12-04', { parentId: 'all' }),
    ])
    expect(reportScopes(p)).toEqual([])
    expect(currentScope(p, asOf)).toBe('')
  })
})

describe('statusReport', () => {
  it('reports the whole project against the baseline', () => {
    const p = sample()
    const text = statusReport(p, { scope: '', asOf, tickets: true, raid: { risk: true, issue: true, decision: true } })
    expect(text).toMatch(/^Website relaunch \(example\)\nStatus report, Wednesday, December 2, 2026/)
    expect(text).toContain('Overall: AT RISK (finishing 2 working days later than the baseline)')
    expect(text).toContain('Schedule: Nov 20 – Jan 6, 2027 (baseline Nov 20 – Jan 4, 2027, 2d late)')
    expect(text).toContain('MILESTONES\n• Launch: Jan 6, 2027 (baseline Jan 4, 2027, 2d late). Not started')
    expect(text).toContain('• Design: Nov 30 – Dec 14, baseline Nov 26 – Dec 10 (2d late). 30%, in progress')
    expect(text).toContain('• Visual design: start Dec 1 → Dec 3, finish Dec 8 → Dec 10 (2d late)')
    expect(text).not.toMatch(/• Wireframes: start/)
    expect(text).toContain('IN PROGRESS\n• Wireframes (Priya): 70%, due Dec 4')
    expect(text).toContain('COMING UP IN THE NEXT 14 DAYS\n• Design review (Sam): starts Dec 11, due Dec 14\n• Front end (Alex): starts Dec 15')
    expect(text).toContain('COMPLETED\n• Stakeholder interviews (Alex): finished Nov 24')
    expect(text).toContain('6 open: 2 backlog, 2 to do, 2 in progress')
    expect(text).toContain('• WEB-5 Old blog URLs return 404 [Backlog, urgent, due Dec 16]')
    expect(text).toContain('RISKS\n• Content owners are slow to sign off copy (60% likely, high impact, watch from Dec 14, in 12 days)')
    expect(text).toContain('ISSUES\n• Front-end developer on leave')
    expect(text).toContain('DECISIONS NEEDED\n• Big-bang launch or staged migration (high impact, decide by Dec 8, in 6 days)')
    expect(text).not.toContain('ASSUMPTIONS')
  })

  it('details one parent task and its subtasks', () => {
    const p = sample()
    const text = statusReport(p, { scope: byName(p, 'Design').id, asOf, tickets: true, summary: '  Sign-off moved a week.  ' })
    expect(text).toMatch(/^Website relaunch \(example\): Design\n/)
    expect(text).toContain('Schedule: Nov 30 – Dec 14 (baseline Nov 30 – Dec 10, 2d late)')
    expect(text).toContain('SUMMARY\nSign-off moved a week.\n')
    // No milestone of its own, so the project's are shown for context.
    expect(text).toContain('PROJECT MILESTONES\n• Launch: Jan 6, 2027')
    expect(text).toContain('TASKS\n• Wireframes (Priya): Nov 30 – Dec 4, baseline Nov 30 – Dec 4 (on track). 70%, in progress')
    expect(text).not.toContain('• Design: start')
    expect(text).not.toContain('Front end')
    expect(text).toContain('3 open: 2 to do, 1 in progress')
    expect(text).not.toContain('WEB-5')
    expect(text).not.toContain('RISKS')
  })

  it('flags past-due work and lets you set the status yourself', () => {
    const tasks = [
      task('Pack', '2026-11-23', '2026-11-27', { progress: 50, assignee: 'Lee' }),
      task('Keys handed over', '2026-12-01', '2026-12-01', { milestone: true }),
      task('Unpack', '2026-12-07', '2026-12-08'),
    ]
    const p = project(tasks)
    const text = statusReport(p, { scope: '', asOf })
    expect(text).toContain('Overall: OFF TRACK (1 milestone is past due)')
    expect(text).toContain('PAST DUE\n• Pack (Lee): was due Nov 27, 50% complete\n• Keys handed over: was due Dec 1')
    expect(text).not.toContain('CHANGES FROM BASELINE')
    expect(statusReport(p, { scope: '', asOf, health: 'at-risk' })).toContain('Overall: AT RISK\n')
    const noMilestone = project(tasks.filter((t) => !t.milestone))
    expect(statusReport(noMilestone, { scope: '', asOf })).toContain('Overall: AT RISK (1 task is past due)')
  })

  it('lists tasks added and removed since the baseline', () => {
    const before = [task('a', '2026-12-01', '2026-12-04'), task('gone', '2026-12-01', '2026-12-02')]
    const p = project([task('a', '2026-12-01', '2026-12-04'), task('new', '2026-12-03', '2026-12-04')],
      { baseline: takeBaseline(before, '2026-11-20') })
    const text = statusReport(p, { scope: '', asOf })
    expect(text).toContain('Overall: ON TRACK (on the baseline finish date)')
    expect(text).toContain('• new: added since the baseline (Dec 3 – Dec 4)')
    expect(text).toContain('• 1 task removed since the baseline')
    expect(text).not.toContain('• a: start')
  })

  it('says so when there is nothing to report', () => {
    expect(statusReport(project([]), { scope: '', asOf })).toContain('There are no tasks in the plan yet.')
  })
})

describe('statusReport stakeholders', () => {
  it('lists who owns or is affected by the work in scope', () => {
    const p = project([
      task('Pack', '2026-12-01', '2026-12-02', { parentId: 'Move' }),
      task('Move', '2026-12-01', '2026-12-04'),
      task('Unpack', '2026-12-03', '2026-12-04', { parentId: 'Move' }),
      task('Party', '2026-12-10', '2026-12-10'),
    ], {
      stakeholders: [
        { id: 's1', name: 'Dana', role: 'Facilities', contact: '', influence: 'high', interest: 'high', owns: ['Move'], affectedBy: ['Party'], notes: '' },
        { id: 's2', name: 'Kim', role: '', contact: '', influence: 'low', interest: 'high', owns: [], affectedBy: ['Party'], notes: '' },
      ],
    })
    const whole = statusReport(p, { scope: '', asOf, stakeholders: true })
    expect(whole).toContain('STAKEHOLDERS\n• Dana (Facilities): owns Move; affected by Party\n• Kim: affected by Party')
    const move = statusReport(p, { scope: 'Move', asOf, stakeholders: true })
    expect(move).toContain('STAKEHOLDERS\n• Dana (Facilities): owns Move')
    expect(move).not.toContain('Kim')
    expect(statusReport(p, { scope: '', asOf })).not.toContain('STAKEHOLDERS')
  })
})

describe('budget in the report', () => {
  it('gives the totals and names the lines over or close', () => {
    const p = sample()
    const text = statusReport(p, { scope: '', asOf, budget: true })
    const section = text.split('\nBUDGET\n')[1].split('\n\n')[0].split('\n')
    expect(section).toEqual([
      '• $61,000 approved, $21,600 spent, $24,100 committed: $15,300 remaining (75% used)',
      '• PO-40251 (Fabrikam QA contractors): OVER BUDGET, over by $1,200',
      '• PO-40218 (Northwind Design Studio): close to budget, $1,500 left (92% used)',
    ])
    expect(statusReport(p, { scope: '', asOf })).not.toContain('BUDGET')
  })

  it('reports on the lines that pay for a phase', () => {
    const p = sample()
    const text = statusReport(p, { scope: byName(p, 'Design').id, asOf, budget: true })
    expect(text).toContain('BUDGET FOR THIS WORK\n• $18,000 approved, $8,000 spent, $8,500 committed: $1,500 remaining (92% used)')
  })
})
