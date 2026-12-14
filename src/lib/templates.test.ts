import { describe, expect, it } from 'vitest'
import { calendarOf, workdayOffset } from './calendar'
import { toDay } from './dates'
import { duration } from './plan'
import { parseBackup, seedState } from './storage'
import { BUILT_IN_TEMPLATES, projectFromTemplate, templateFromProject, templateShape } from './templates'
import type { AppState, Project } from './types'

const ASOF = toDay('2026-12-14') // a Monday
const ALL = { assignees: true, risks: true, stakeholders: true }
const ids = () => { let n = 0; return () => `n${++n}` }
const fields = { id: 'new', name: 'Copy', key: 'CPY', description: '' }

describe('templates', () => {
  it('round-trips a plan: same shape and lengths, fresh ids, new start', () => {
    const p = seedState(ASOF).projects[0]
    const t = templateFromProject(p, 'Relaunch', ALL, 'tpl', '2026-12-14')
    expect(t.tasks).toHaveLength(p.tasks.length)
    expect(t.risks).toHaveLength(p.risks.filter((r) => !r.closed).length)
    expect(t.stakeholders![0]).not.toHaveProperty('contact')

    const start = toDay('2027-03-01')
    const made = projectFromTemplate(t, fields, start, ids(), '2027-02-20')
    const cal = calendarOf(made)
    expect(made.tasks.map((x) => x.name)).toEqual(p.tasks.map((x) => x.name))
    expect(made.tasks.every((x) => x.progress === 0 && !x.status)).toBe(true)
    expect(made.tasks.some((x) => p.tasks.some((o) => o.id === x.id))).toBe(false)
    expect(made.tasks.map((x) => duration(x, cal))).toEqual(p.tasks.map((x) => duration(x, calendarOf(p))))
    // The whole plan moves together: each task keeps its distance from the first start.
    const first = (q: Project) => Math.min(...q.tasks.map((x) => toDay(x.start)))
    const offsets = (q: Project) => q.tasks.map((x) => workdayOffset(first(q), toDay(x.start), calendarOf(q)))
    expect(offsets(made)).toEqual(offsets(p))
    expect(first(made)).toBe(start)
    // Links point at the new ids, and stakeholders at the new tasks.
    const byName = new Map(made.tasks.map((x) => [x.name, x]))
    const linked = p.tasks.find((x) => x.deps.length)!
    expect(byName.get(linked.name)!.deps[0].id).toBe(byName.get(p.tasks.find((x) => x.id === linked.deps[0].id)!.name)!.id)
    expect(made.stakeholders![0].owns.every((id) => made.tasks.some((x) => x.id === id))).toBe(true)
    expect(made.risks.every((r) => !r.due && !r.closed && r.logged === '2027-02-20')).toBe(true)
    expect(made.tickets).toEqual([])
  })

  it('leaves out assignees, RAID items and stakeholders when asked', () => {
    const p = seedState(ASOF).projects[0]
    const t = templateFromProject(p, '', { assignees: false, risks: false, stakeholders: false }, 'tpl', '2026-12-14')
    expect(t.name).toBe(p.name)
    expect(t.tasks.every((x) => x.assignee === '')).toBe(true)
    expect(t.risks).toBeUndefined()
    expect(t.stakeholders).toBeUndefined()
  })

  it('lays out the built-in templates from a start date, links holding', () => {
    for (const t of BUILT_IN_TEMPLATES) {
      const made = projectFromTemplate(t, fields, toDay('2027-01-04'), ids(), '2027-01-01')
      const byId = new Map(made.tasks.map((x) => [x.id, x]))
      for (const task of made.tasks) {
        for (const d of task.deps) expect(toDay(task.start)).toBeGreaterThan(toDay(byId.get(d.id)!.end) - (byId.get(d.id)!.milestone ? 1 : 0))
      }
      expect(templateShape(t).days).toBeGreaterThan(20)
    }
    const rollout = templateShape(BUILT_IN_TEMPLATES[0])
    expect(rollout).toEqual({ days: 47, tasks: 13, milestones: 5 })
  })

  it('starts on the next working day when the date is a weekend', () => {
    const made = projectFromTemplate(BUILT_IN_TEMPLATES[1], fields, toDay('2027-01-02'), ids(), '2027-01-01')
    expect(Math.min(...made.tasks.map((x) => toDay(x.start)))).toBe(toDay('2027-01-04'))
  })

  it('keeps templates in saved data and cleans them on load', () => {
    const base = seedState(ASOF)
    const t = templateFromProject(base.projects[0], 'Relaunch', ALL, 'tpl', '2026-12-14')
    const state: AppState = { ...base, templates: [t] }
    expect((parseBackup(JSON.stringify(state)) as AppState).templates).toEqual([t])
    const broken = { ...state, templates: [{ name: 'Junk', tasks: [{ id: 'a', deps: ['zz', 'b'], parentId: 'zz' }, { id: 'b', offset: -3 }] }] }
    const loaded = (parseBackup(JSON.stringify(broken)) as AppState).templates![0]
    expect(loaded.tasks[0]).toMatchObject({ deps: [{ id: 'b' }], parentId: '' })
    expect(loaded.tasks[1].offset).toBe(0)
  })
})
