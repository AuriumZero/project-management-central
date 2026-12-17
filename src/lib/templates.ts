import { addWorkdays, calendarOf, snapWorkday, workdayOffset } from './calendar'
import { fromDay, toDay } from './dates'
import { duration, schedule } from './plan'
import { hasRaci, roleName, rowName } from './raci'
import type { Dependency, ISODate, Project, ProjectTemplate, Raci, RaciRole, RaciRow, Risk, Stakeholder, Task, TemplateTask } from './types'

// Project templates: a plan's structure (tasks, links, lengths, who does
// what) saved without its dates, to start new projects from. Pure.

export interface TemplateOptions {
  /** Keep the people or roles on tasks. */
  assignees: boolean
  /** Keep open RAID items, without their dates or history. */
  risks: boolean
  /** Keep the stakeholder register, without contact details. */
  stakeholders: boolean
  /** Keep the RACI matrix's rows and letters, with roles in place of people's names. */
  raci?: boolean
}

/** Saves a project's plan as a template. Dates become working-day offsets from its first start. */
export function templateFromProject(project: Project, name: string, opts: TemplateOptions, id: string, saved: ISODate, description = project.description): ProjectTemplate {
  const cal = calendarOf(project)
  const first = project.tasks.length ? Math.min(...project.tasks.map((t) => toDay(t.start))) : 0
  const tasks: TemplateTask[] = project.tasks.map((t) => ({
    id: t.id,
    name: t.name,
    offset: Math.max(0, workdayOffset(snapWorkday(first, 1, cal), snapWorkday(toDay(t.start), 1, cal), cal)),
    days: duration(t, cal),
    deps: t.deps.map((d) => ({ ...d })),
    parentId: t.parentId,
    assignee: opts.assignees ? t.assignee : '',
    ...(t.milestone ? { milestone: true } : {}),
    ...(t.notes?.trim() ? { notes: t.notes } : {}),
    ...(t.pin ? { pinned: true } : {}),
  }))
  const taskIds = new Set(tasks.map((t) => t.id))
  const risks = opts.risks
    ? project.risks.filter((r) => !r.closed).map(({ name, kind, impact, likelihood, notes }) => ({ name, kind, impact, likelihood, notes }))
    : []
  const stakeholders = opts.stakeholders
    ? (project.stakeholders ?? []).map(({ id: _id, contact: _contact, owns, affectedBy, ...rest }) => ({
      ...rest,
      owns: owns.filter((x) => taskIds.has(x)),
      affectedBy: affectedBy.filter((x) => taskIds.has(x)),
    }))
    : []
  const raci = opts.raci && project.raci && hasRaci(project.raci) ? templateRaci(project, taskIds) : undefined
  return {
    id,
    name: name.trim() || project.name,
    description: description.trim(),
    workWeek: project.workWeek,
    tasks,
    ...(risks.length ? { risks } : {}),
    ...(stakeholders.length ? { stakeholders } : {}),
    ...(raci ? { raci } : {}),
    saved,
  }
}

/**
 * The matrix without names: a stakeholder's column becomes their role (or
 * their name if they have no role). Typed columns stay as typed, and so do
 * rows; plan rows keep pointing at their task, which the template keeps.
 */
function templateRaci(project: Project, taskIds: Set<string>): Raci {
  const raci = project.raci!
  const roles = raci.roles.map((r): RaciRole => {
    const s = r.stakeholder ? project.stakeholders?.find((x) => x.id === r.stakeholder) : undefined
    return { id: r.id, name: s ? s.role.trim() || s.name.trim() || 'Unnamed' : roleName(r, project.stakeholders).name }
  })
  const rows = raci.rows.map((r): RaciRow => {
    const { task: _t, name: _n, ...rest } = r
    return r.task && taskIds.has(r.task) ? { ...rest, task: r.task } : { ...rest, name: rowName(r, project.tasks) }
  })
  return { rows, roles }
}

export interface NewProjectFields {
  id: string
  name: string
  key: string
  description: string
}

/**
 * A new project laid out from a template, starting on `start` (or the next
 * working day). Every task, RAID item and stakeholder gets a fresh id from
 * `makeId`, and the plan is scheduled so links hold.
 */
export function projectFromTemplate(template: ProjectTemplate, fields: NewProjectFields, start: number, makeId: () => string, logged: ISODate): Project {
  const cal = calendarOf({ workWeek: template.workWeek })
  const first = snapWorkday(start, 1, cal)
  const ids = new Map(template.tasks.map((t) => [t.id, makeId()]))
  const tasks: Task[] = template.tasks.map((t) => {
    const s = addWorkdays(first, t.offset, cal)
    const e = t.milestone ? s : addWorkdays(s, Math.max(1, t.days) - 1, cal)
    return {
      id: ids.get(t.id)!,
      name: t.name,
      start: fromDay(s),
      end: fromDay(e),
      progress: 0,
      deps: t.deps.filter((d) => ids.has(d.id)).map((d): Dependency => ({ ...d, id: ids.get(d.id)! })),
      parentId: ids.get(t.parentId) ?? '',
      assignee: t.assignee,
      ...(t.milestone ? { milestone: true } : {}),
      notes: t.notes ?? '',
      ...(t.pinned ? { pin: fromDay(s) } : {}),
    }
  })
  const mapIds = (list: string[]) => list.flatMap((x) => (ids.has(x) ? [ids.get(x)!] : []))
  const risks: Risk[] = (template.risks ?? []).map((r) => ({ id: makeId(), ...r, logged }))
  const stakeholders: Stakeholder[] = (template.stakeholders ?? []).map((s) => ({
    ...s, id: makeId(), contact: '', owns: mapIds(s.owns), affectedBy: mapIds(s.affectedBy),
  }))
  // RACI rows and columns get fresh ids too, and letters follow their column.
  const raciIds = new Map<string, string>()
  const makeIdFor = (old: string) => { if (!raciIds.has(old)) raciIds.set(old, makeId()); return raciIds.get(old)! }
  const mapCells = (cells: NonNullable<RaciRow['cells']>) => Object.fromEntries(Object.entries(cells).map(([k, v]) => [makeIdFor(k), v]))
  // Columns name roles. Where a stakeholder from the template has that role (or name), the column is theirs.
  const raci: Raci | undefined = template.raci && hasRaci(template.raci) ? {
    rows: template.raci.rows.map((r) => {
      const { task: _t, ...rest } = r
      return { ...rest, id: makeIdFor(r.id), ...(r.task && ids.has(r.task) ? { task: ids.get(r.task)! } : { name: r.name || 'Untitled activity' }), ...(r.cells ? { cells: mapCells(r.cells) } : {}) }
    }),
    roles: template.raci.roles.map((r) => {
      const label = (r.name ?? '').trim().toLowerCase()
      const who = label ? stakeholders.find((s) => s.role.trim().toLowerCase() === label) ?? stakeholders.find((s) => s.name.trim().toLowerCase() === label) : undefined
      return who ? { id: makeIdFor(r.id), stakeholder: who.id } : { id: makeIdFor(r.id), name: r.name || 'Unnamed' }
    }),
  } : undefined
  return {
    ...fields,
    tasks: schedule(tasks, cal),
    tickets: [],
    risks,
    seq: 0,
    view: 'gantt',
    zoom: 'day',
    workWeek: template.workWeek,
    ...(stakeholders.length ? { stakeholders } : {}),
    ...(raci ? { raci } : {}),
  }
}

/** How long the template's plan runs, in working days, and how many tasks and milestones it has. */
export function templateShape(template: ProjectTemplate): { days: number; tasks: number; milestones: number } {
  const leaves = template.tasks.filter((t) => !template.tasks.some((c) => c.parentId === t.id))
  // Lay it out from a fixed Monday to measure it the way a new project would run.
  const p = projectFromTemplate(template, { id: 'x', name: '', key: '', description: '' }, toDay('2024-01-01'), counter(), '2024-01-01')
  const cal = calendarOf(p)
  const days = p.tasks.length
    ? workdayOffset(Math.min(...p.tasks.map((t) => toDay(t.start))), Math.max(...p.tasks.map((t) => toDay(t.end))), cal) + 1
    : 0
  return { days, tasks: leaves.filter((t) => !t.milestone).length, milestones: leaves.filter((t) => t.milestone).length }
}

function counter(): () => string {
  let n = 0
  return () => `t${++n}`
}

// ---------------------------------------------------------------------------
// Built-in templates. Linked tasks follow their predecessors, so only
// unlinked tasks need an offset.

type Row = [id: string, name: string, days: number, parent: string, deps: string[], assignee?: string, notes?: string]

function build(rows: Row[]): TemplateTask[] {
  return rows.map(([id, name, days, parent, deps, assignee = '', notes]) => ({
    id, name, offset: 0, days, parentId: parent, assignee,
    deps: deps.map((d) => ({ id: d, type: 'FS' as const, lag: 0 })),
    ...(days === 0 ? { milestone: true } : {}),
    ...(notes ? { notes } : {}),
  }))
}

export const BUILT_IN_TEMPLATES: readonly ProjectTemplate[] = [
  {
    id: 'builtin-rollout',
    name: 'Standard rollout',
    description: 'Roll a new system or process out to the business: plan, prepare, pilot with one team, roll out in two waves, then hand over and close.',
    workWeek: 'weekdays',
    tasks: build([
      ['plan', 'Plan', 1, '', []],
      ['kickoff', 'Kick-off meeting', 1, 'plan', [], 'Project manager'],
      ['rplan', 'Rollout plan and schedule', 5, 'plan', ['kickoff'], 'Project manager'],
      ['comms', 'Communications plan', 3, 'plan', ['kickoff'], 'Change lead'],
      ['approved', 'Plan approved', 0, 'plan', ['rplan', 'comms'], 'Sponsor'],
      ['prep', 'Prepare', 1, '', []],
      ['config', 'Configure and test', 10, 'prep', ['approved'], 'Technical lead'],
      ['materials', 'Training materials', 5, 'prep', ['approved'], 'Change lead'],
      ['champions', 'Train champions', 2, 'prep', ['materials'], 'Change lead'],
      ['pilotgo', 'Go / no-go for pilot', 0, 'prep', ['config', 'champions'], 'Sponsor'],
      ['pilot', 'Pilot', 1, '', []],
      ['pilotrun', 'Pilot with one team', 5, 'pilot', ['pilotgo'], 'Technical lead'],
      ['feedback', 'Gather feedback and fix issues', 3, 'pilot', ['pilotrun'], 'Technical lead'],
      ['rolloutgo', 'Go / no-go for rollout', 0, 'pilot', ['feedback'], 'Sponsor'],
      ['rollout', 'Rollout', 1, '', []],
      ['wave1', 'Wave 1', 5, 'rollout', ['rolloutgo'], 'Project manager'],
      ['wave2', 'Wave 2', 5, 'rollout', ['wave1'], 'Project manager'],
      ['hypercare', 'Hypercare support', 5, 'rollout', ['wave2'], 'Support lead', 'Extra support on hand while people get used to the change.'],
      ['done', 'Rollout complete', 0, 'rollout', ['hypercare'], 'Sponsor'],
      ['close', 'Close', 1, '', []],
      ['handover', 'Hand over to operations', 2, 'close', ['done'], 'Project manager'],
      ['lessons', 'Lessons learned session', 1, 'close', ['handover'], 'Project manager'],
      ['closed', 'Project closed', 0, 'close', ['lessons'], 'Sponsor'],
    ]),
    risks: [
      { name: 'Low adoption after go-live', kind: 'risk', impact: 'high', likelihood: 40, notes: 'Champions in each team, and usage tracked during hypercare.' },
      { name: 'Teams can release people for training', kind: 'assumption', impact: 'medium', likelihood: 30, notes: 'Check with each team lead before the waves are booked.' },
      { name: 'Pilot feedback needs more fixes than planned', kind: 'risk', impact: 'medium', likelihood: 30, notes: '' },
    ],
    stakeholders: [
      { name: 'Sponsor', role: 'Owns the outcome and the go / no-go calls', influence: 'high', interest: 'high', owns: ['approved', 'pilotgo', 'rolloutgo', 'done'], affectedBy: [], notes: '' },
      { name: 'Operations and support', role: 'Runs it after handover', influence: 'medium', interest: 'high', owns: ['hypercare'], affectedBy: ['handover'], notes: '' },
      { name: 'End users', role: 'Teams using the new system', influence: 'low', interest: 'high', owns: [], affectedBy: ['pilotrun', 'wave1', 'wave2'], notes: '' },
    ],
  },
  {
    id: 'builtin-release',
    name: 'Software release',
    description: 'Discovery, design, two build sprints, system and user acceptance testing, then release and hypercare.',
    workWeek: 'weekdays',
    tasks: build([
      ['disc', 'Discovery', 1, '', []],
      ['reqs', 'Requirements', 5, 'disc', [], 'Product owner'],
      ['discdone', 'Requirements signed off', 0, 'disc', ['reqs'], 'Product owner'],
      ['design', 'Design', 1, '', []],
      ['soln', 'Solution design', 5, 'design', ['discdone'], 'Tech lead'],
      ['review', 'Design review', 0, 'design', ['soln'], 'Tech lead'],
      ['build', 'Build', 1, '', []],
      ['s1', 'Sprint 1', 10, 'build', ['review'], 'Dev team'],
      ['s2', 'Sprint 2', 10, 'build', ['s1'], 'Dev team'],
      ['test', 'Test', 1, '', []],
      ['sit', 'System testing', 5, 'test', ['s2'], 'QA'],
      ['uat', 'User acceptance testing', 5, 'test', ['sit'], 'Product owner'],
      ['go', 'Go / no-go', 0, 'test', ['uat'], 'Product owner'],
      ['release', 'Release', 1, '', []],
      ['deploy', 'Release to production', 1, 'release', ['go'], 'Tech lead'],
      ['care', 'Hypercare', 5, 'release', ['deploy'], 'Dev team'],
      ['shipped', 'Release complete', 0, 'release', ['care'], 'Product owner'],
    ]),
    risks: [
      { name: 'Scope grows during the sprints', kind: 'risk', impact: 'medium', likelihood: 50, notes: 'Changes go through a change request once requirements are signed off.' },
      { name: 'UAT testers are available for the full week', kind: 'assumption', impact: 'medium', likelihood: 30, notes: '' },
    ],
  },
]
