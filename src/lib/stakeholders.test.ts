import { describe, expect, it } from 'vitest'
import { toDay } from './dates'
import { cleanOther, engagement, impactSummary, keepLinks, sortStakeholders, stakeholderItems, stakeholdersFor, withOther } from './stakeholders'
import { parseBackup, seedState } from './storage'
import type { Project, Stakeholder } from './types'
import { reducer } from '../state/reducer'

const TODAY = toDay('2026-10-01')
const sample = () => seedState(TODAY)
const byName = (p: Project, name: string) => p.tasks.find((t) => t.name === name)!
const person = (p: Project, name: string) => p.stakeholders!.find((s) => s.name === name)!

describe('engagement', () => {
  it('follows the power/interest grid', () => {
    expect(engagement({ influence: 'high', interest: 'high' })).toBe('manage')
    expect(engagement({ influence: 'high', interest: 'low' })).toBe('satisfy')
    expect(engagement({ influence: 'medium', interest: 'high' })).toBe('inform')
    expect(engagement({ influence: 'low', interest: 'medium' })).toBe('monitor')
  })
})

describe('stakeholderItems', () => {
  it('lists owned and affecting tasks in plan order, with state and slip from the baseline', () => {
    const p = sample().projects[0]
    const items = stakeholderItems(p, person(p, 'Morgan Reyes'), TODAY)
    expect(items.map((i) => [i.task.name, i.role])).toEqual([['Design', 'affected'], ['Build', 'affected'], ['Launch', 'owns']])
    const launch = items.find((i) => i.task.name === 'Launch')!
    expect(launch.state).toBe('upcoming')
    // The sample baseline has design and everything after it two days earlier.
    expect(launch.variance).toBe(2)
    expect(impactSummary(items)).toEqual(['3 slipped from baseline', 'Next milestone: Launch'])
  })

  it('marks finished and past-due work', () => {
    const p = sample().projects[0]
    const items = stakeholderItems(p, person(p, 'Casey Okafor'), TODAY)
    expect(items.find((i) => i.task.name === 'Requirements document')?.state).toBe('done')
    const late = stakeholderItems(p, person(p, 'Casey Okafor'), TODAY + 60)
    expect(late.find((i) => i.task.name === 'Content migration')?.state).toBe('late')
  })
})

describe('stakeholdersFor', () => {
  it('finds owners first, and people linked through a parent or subtask', () => {
    const p = sample().projects[0]
    expect(stakeholdersFor(p, byName(p, 'Launch').id).map((x) => [x.stakeholder.name, x.role]))
      .toEqual([['Morgan Reyes', 'owns'], ['Casey Okafor', 'affected'], ['Customer support team', 'affected'], ['IT operations', 'affected']])
    // Front end sits under Build, which Morgan is affected by.
    const front = stakeholdersFor(p, byName(p, 'Front end').id)
    expect(front.map((x) => [x.stakeholder.name, x.via?.name])).toEqual([['Morgan Reyes', 'Build']])
    // Build includes its subtasks: IT owns QA, Casey owns content migration.
    expect(stakeholdersFor(p, byName(p, 'Build').id).map((x) => [x.stakeholder.name, x.role]))
      .toEqual([['Casey Okafor', 'owns'], ['IT operations', 'owns'], ['Morgan Reyes', 'affected'], ['Customer support team', 'affected']])
  })
})

describe('keepLinks', () => {
  it('drops unknown tasks, repeats, and a task listed on both sides', () => {
    const s: Stakeholder = { id: 's', name: 'A', role: '', contact: '', influence: 'low', interest: 'low', owns: ['a', 'a', 'x'], affectedBy: ['a', 'b'], notes: '' }
    expect(keepLinks(s, new Set(['a', 'b']))).toMatchObject({ owns: ['a'], affectedBy: ['b'] })
  })
})

describe('saving and loading', () => {
  it('round-trips the register through a data file', () => {
    const s = sample()
    const back = parseBackup(JSON.stringify(s))
    expect(typeof back).not.toBe('string')
    expect((back as typeof s).projects[0].stakeholders).toEqual(s.projects[0].stakeholders)
  })

  it('opens files saved before the register existed', () => {
    const s = sample()
    const { stakeholders: _gone, ...old } = s.projects[0]
    const back = parseBackup(JSON.stringify({ ...s, projects: [old] }))
    expect(typeof back).not.toBe('string')
    expect((back as typeof s).projects[0].stakeholders).toBeUndefined()
  })

  it('cleans up stakeholders with missing fields or links to deleted tasks', () => {
    const s = sample()
    const raw = { ...s, projects: [{ ...s.projects[0], stakeholders: [{ name: 'Pat', influence: 'huge', owns: ['nope', 7] }] }] }
    const back = parseBackup(JSON.stringify(raw)) as typeof s
    expect(back.projects[0].stakeholders![0]).toMatchObject({ name: 'Pat', role: '', influence: 'medium', interest: 'medium', owns: [], affectedBy: [] })
  })
})

describe('reducer', () => {
  it('adds, edits and deletes stakeholders', () => {
    let s = sample()
    const pat: Stakeholder = { id: 'pat', name: 'Pat', role: 'Legal', contact: '', influence: 'high', interest: 'low', owns: [], affectedBy: [byName(s.projects[0], 'Launch').id], notes: '' }
    s = reducer(s, { type: 'saveStakeholder', stakeholder: pat })
    expect(s.projects[0].stakeholders).toHaveLength(5)
    s = reducer(s, { type: 'saveStakeholder', stakeholder: { ...pat, role: 'Counsel' } })
    expect(person(s.projects[0], 'Pat').role).toBe('Counsel')
    s = reducer(s, { type: 'deleteStakeholder', id: 'pat' })
    expect(s.projects[0].stakeholders).toHaveLength(4)
  })

  it('unlinks a deleted task and its subtasks from everyone', () => {
    let s = sample()
    const build = byName(s.projects[0], 'Build')
    s = reducer(s, { type: 'deleteTask', id: build.id })
    const p = s.projects[0]
    expect(person(p, 'Morgan Reyes').affectedBy).toEqual([byName(p, 'Design').id])
    expect(person(p, 'IT operations').owns).toEqual([])
    expect(person(p, 'Casey Okafor').owns).toEqual([])
  })
})

describe('sortStakeholders', () => {
  const p = sample().projects[0]
  const names = (list: Stakeholder[]) => list.map((s) => s.name)
  it('sorts by influence, breaking ties on interest, and back to the added order', () => {
    expect(names(sortStakeholders(p.stakeholders!, { key: 'influence', dir: -1 })))
      .toEqual(['Morgan Reyes', 'IT operations', 'Casey Okafor', 'Customer support team'])
    expect(names(sortStakeholders(p.stakeholders!, { key: 'influence', dir: 1 })))
      .toEqual(['Customer support team', 'Casey Okafor', 'IT operations', 'Morgan Reyes'])
    expect(sortStakeholders(p.stakeholders!, null)).toBe(p.stakeholders)
  })
  it('sorts by interest, breaking ties on influence', () => {
    expect(names(sortStakeholders(p.stakeholders!, { key: 'interest', dir: -1 })))
      .toEqual(['Morgan Reyes', 'Casey Okafor', 'Customer support team', 'IT operations'])
  })
  it('sorts by name', () => {
    expect(names(sortStakeholders(p.stakeholders!, { key: 'name', dir: 1 })))
      .toEqual(['Casey Okafor', 'Customer support team', 'IT operations', 'Morgan Reyes'])
  })
})

describe('free-text entries', () => {
  it('trims, drops blanks and repeats, and leaves the field off when empty', () => {
    expect(cleanOther([' Budget ', '', 'budget', 'CRM'])).toEqual(['Budget', 'CRM'])
    const p = sample().projects[0]
    const s = withOther(person(p, 'Morgan Reyes'), 'ownsOther', ['Marketing budget', ' '])
    expect(s.ownsOther).toEqual(['Marketing budget'])
    expect('ownsOther' in withOther(s, 'ownsOther', [''])).toBe(false)
  })

  it('saves and opens with the project, alongside task links', () => {
    const s = sample()
    const morgan = s.projects[0].stakeholders![0]
    const raw = { ...s, projects: [{ ...s.projects[0], stakeholders: [{ ...morgan, ownsOther: ['Marketing budget', 3, ''], affectedOther: ['Brand guidelines'] }] }] }
    const back = (parseBackup(JSON.stringify(raw)) as typeof s).projects[0].stakeholders![0]
    expect(back.ownsOther).toEqual(['Marketing budget'])
    expect(back.affectedOther).toEqual(['Brand guidelines'])
    expect(back.owns).toEqual(morgan.owns)
    // Older files have no free-text fields.
    expect('ownsOther' in (parseBackup(JSON.stringify(s)) as typeof s).projects[0].stakeholders![0]).toBe(false)
  })
})
