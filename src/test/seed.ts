import { fromDay, today } from '../lib/dates'
import { linkProgram } from '../lib/program'
import { seedState } from '../lib/storage'
import type { AppState, Project, Task } from '../lib/types'

/** The sample data, opened on the plan rather than the dashboard. */
export function seedOnPlan(asOf?: number): AppState {
  const state = seedState(asOf)
  return { ...state, projects: state.projects.map((p) => ({ ...p, view: 'gantt' })) }
}

/**
 * Three projects in one program: the sample website, a mobile app that waits
 * on the website's design sign-off and launch, and support readiness that
 * waits on the app's beta.
 */
export function seedProgram(asOf = today()): AppState {
  const base = seedOnPlan(asOf)
  const web = base.projects[0]
  const D = (n: number) => fromDay(asOf + n)
  const review = web.tasks.find((t) => t.name === 'Design review')!
  const launch = web.tasks.find((t) => t.name === 'Launch')!
  const signoff: Task = { id: 'w-signoff', name: 'Design sign-off', start: review.end, end: review.end, progress: 0, deps: [{ id: review.id, type: 'FS', lag: 0 }], parentId: '', assignee: '', milestone: true }
  const tasks = [...web.tasks]
  tasks.splice(tasks.findIndex((t) => t.name === 'Build'), 0, signoff)
  const t = (id: string, name: string, start: number, end: number, extra: Partial<Task> = {}): Task =>
    ({ id, name, start: D(start), end: D(end), progress: 0, deps: [], parentId: '', assignee: '', ...extra })
  const project = (id: string, name: string, key: string, list: Task[]): Project =>
    ({ id, name, key, description: '', tasks: list, tickets: [], risks: [], seq: 0, view: 'gantt', zoom: 'day', workWeek: 'weekdays' })
  const app = project('p2', 'Mobile app', 'APP', [
    t('a-research', 'User research', -5, 2, { progress: 60, assignee: 'Priya' }),
    t('a-build', 'Build app screens', 3, 20, { assignee: 'Alex', deps: [{ id: 'a-research', type: 'FS', lag: 0 }], waitsOn: [{ project: 'p1', task: 'w-signoff', lag: 0 }] }),
    t('a-beta', 'Beta release', 21, 21, { milestone: true, deps: [{ id: 'a-build', type: 'FS', lag: 0 }] }),
    t('a-store', 'App store launch', 30, 30, { milestone: true, deps: [{ id: 'a-beta', type: 'FS', lag: 5 }], waitsOn: [{ project: 'p1', task: launch.id, lag: 2 }] }),
  ])
  app.risks = [{ id: 'ar1', name: 'App store review takes longer than a week', kind: 'risk', impact: 'high', likelihood: 40, notes: 'Submit a test build early.' }]
  const support = project('p3', 'Support readiness', 'SUP', [
    t('s-articles', 'Write help articles', 10, 18, { assignee: 'Jordan', waitsOn: [{ project: 'p2', task: 'a-beta', lag: 0 }] }),
    t('s-train', 'Train support team', 19, 22, { assignee: 'Casey', deps: [{ id: 's-articles', type: 'FS', lag: 0 }] }),
    t('s-ready', 'Support ready', 23, 23, { milestone: true, deps: [{ id: 's-train', type: 'FS', lag: 0 }] }),
  ])
  return linkProgram({ ...base, projects: [{ ...web, tasks }, app, support], program: { name: 'Digital launch' } })
}
