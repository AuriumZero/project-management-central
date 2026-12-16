import { describe, expect, it } from 'vitest'
import { toDay } from './dates'
import type { AppState } from './types'
import { loadState, parseBackup, saveState, seedState, STORAGE_KEY } from './storage'

const memory = () => {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) }
}

describe('seedState', () => {
  it('builds a sample project around today', () => {
    const s = seedState(toDay('2026-10-01'))
    const p = s.projects[0]
    expect(s.current).toBe(p.id)
    expect(p.tasks).toHaveLength(12)
    expect(p.tasks.filter((t) => t.parentId)).toHaveLength(8)
    expect(p.tickets.map((t) => t.num)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(p.seq).toBe(7)
    expect(p.tasks.find((t) => t.name === 'Requirements document')?.deps).toEqual([{ id: p.tasks[1].id, type: 'FS', lag: 0 }])
  })
})

describe('saveState and loadState', () => {
  it('round-trips through storage', () => {
    const storage = memory()
    const s = seedState()
    expect(saveState(s, storage)).toBe(true)
    expect(loadState(storage)).toMatchObject(s)
  })

  it('reports a storage that refuses writes', () => {
    expect(saveState(seedState(), { setItem: () => { throw new Error('quota') } })).toBe(false)
  })

  it('ignores corrupt saved data', () => {
    const storage = memory()
    storage.setItem(STORAGE_KEY, '{not json')
    expect(loadState(storage)).toBeNull()
  })
})

describe('parseBackup', () => {
  it('explains files it cannot use', () => {
    expect(parseBackup('nope')).toBe('That file is not a valid backup.')
    expect(parseBackup('{"hello":1}')).toBe('That file is not a Project Management Central backup.')
  })

  it('keeps the US holiday setting, and leaves it off for older saves', () => {
    const backup = (extra: object) => JSON.stringify({ v: 3, projects: [{ id: 'p', name: 'P', workWeek: 'weekdays', ...extra,
      tasks: [{ id: 't', name: 'T', start: '2026-11-25', end: '2026-11-27', progress: 0, deps: [] }] }] })
    const on = parseBackup(backup({ usHolidays: true }))
    const old = parseBackup(backup({}))
    if (typeof on === 'string' || typeof old === 'string') throw new Error('unreadable')
    expect(on.projects[0].usHolidays).toBe(true)
    expect(old.projects[0]).not.toHaveProperty('usHolidays')
    expect(old.projects[0].tasks[0]).toMatchObject({ start: '2026-11-25', end: '2026-11-27' })
  })

  it('opens files saved while the app tracked capacity, dropping allocations and capacities', () => {
    const state = parseBackup(JSON.stringify({ v: 3, people: [{ name: 'Priya', capacity: 50 }],
      program: { name: 'Web', open: true, view: 'resources' },
      projects: [{ id: 'p', name: 'P', workWeek: 'weekdays', view: 'resources',
        tasks: [{ id: 't', name: 'T', start: '2026-11-25', end: '2026-11-27', progress: 0, deps: [], assignee: 'Priya', allocation: 50 }] }] }))
    if (typeof state === 'string') throw new Error(state)
    expect(state).not.toHaveProperty('people')
    expect(state.program?.view).toBeUndefined()
    expect(state.projects[0].view).toBe('gantt')
    expect(state.projects[0].tasks[0].assignee).toBe('Priya')
    expect(state.projects[0].tasks[0]).not.toHaveProperty('allocation')
  })

  it('keeps a baseline, dropping entries with bad dates', () => {
    const parsed = parseBackup(JSON.stringify({ v: 3, projects: [{ id: 'p', name: 'P', tasks: [],
      baseline: { saved: '2026-10-01', tasks: { a: { start: '2026-10-05', end: '2026-10-09' }, b: { start: 'x', end: 'y' } } } }] }))
    if (typeof parsed === 'string') throw new Error(parsed)
    expect(parsed.projects[0].baseline).toEqual({ saved: '2026-10-01', tasks: { a: { start: '2026-10-05', end: '2026-10-09' } } })
  })

  it('keeps saved baselines with their names, giving each an id to switch by', () => {
    const tasks = { a: { start: '2026-10-05', end: '2026-10-09' } }
    const parsed = parseBackup(JSON.stringify({ v: 3, projects: [{ id: 'p', name: 'P', tasks: [],
      baseline: { name: 'Re-plan', saved: '2026-10-08', tasks },
      savedBaselines: [{ name: 'Original plan', saved: '2026-10-01', tasks }, { saved: 'never', tasks }, 'junk'] }] }))
    if (typeof parsed === 'string') throw new Error(parsed)
    const p = parsed.projects[0]
    expect(p.baseline).toMatchObject({ name: 'Re-plan', id: expect.any(String) })
    expect(p.savedBaselines).toEqual([{ id: expect.any(String), name: 'Original plan', saved: '2026-10-01', tasks }])
  })

  it('keeps custom days off and drops ones without a valid date', () => {
    const parsed = parseBackup(JSON.stringify({ v: 3, projects: [{ id: 'p', name: 'P', tasks: [], customHolidays: [
      { id: 'a', name: 'Christmas Eve', date: '2026-12-24', yearly: true }, { name: 'Broken', date: 'soon' }, 'junk',
    ] }] }))
    if (typeof parsed === 'string') throw new Error(parsed)
    expect(parsed.projects[0].customHolidays).toEqual([{ id: 'a', name: 'Christmas Eve', date: '2026-12-24', yearly: true }])
  })

  it('reads data saved by the original single-file version', () => {
    const legacy = {
      v: 1,
      current: 'p1',
      projects: [{
        id: 'p1', name: 'Old', key: 'OLD', description: '', view: 'board', zoom: 'week', seq: 2, _scroll: 120,
        tasks: [{ id: 't1', name: 'Build', start: '2026-10-01', end: '2026-10-04', progress: 50, deps: [] }],
        tickets: [{ id: 'k1', num: 2, title: 'Fix', status: 'doing', priority: 'high', type: 'bug', taskId: 't1', due: '', description: '', created: '2026-09-30' }],
      }],
    }
    const parsed = parseBackup(JSON.stringify(legacy))
    if (typeof parsed === 'string') throw new Error(parsed)
    expect(parsed.projects[0]).toMatchObject({ name: 'Old', view: 'board', zoom: 'week', seq: 2 })
    expect(parsed.projects[0]).not.toHaveProperty('_scroll')
    expect(parsed.projects[0].tickets[0]).toMatchObject({ status: 'doing', taskId: 't1' })
    expect(parsed.projects[0].tasks[0]).toMatchObject({ parentId: '', assignee: '', deps: [] })
  })

  it('keeps hand-made gaps after predecessors when upgrading, and reads risks', () => {
    const backup = (v: number) => JSON.stringify({ v, projects: [{ id: 'p', name: 'P', workWeek: 'all', tasks: [
      { id: 'a', name: 'A', start: '2026-10-01', end: '2026-10-02', deps: [] },
      { id: 'b', name: 'B', start: '2026-10-20', end: '2026-10-21', deps: [{ id: 'a', type: 'FS', lag: 0 }] },
    ], risks: [{ id: 'r', name: 'R', impact: 'severe', likelihood: 140 }] }] })
    const old = parseBackup(backup(2)) as AppState
    expect(old.projects[0].tasks[1]).toMatchObject({ start: '2026-10-20', pin: '2026-10-20' })
    expect(old.projects[0].risks).toEqual([{ id: 'r', name: 'R', kind: 'issue', impact: 'medium', likelihood: 100, notes: '' }])
    const current = parseBackup(backup(3)) as AppState
    expect(current.projects[0].tasks[1]).toMatchObject({ start: '2026-10-03' })
  })

  it('loads risk and issue logs saved before the RAID log unchanged, and keeps all four types', () => {
    const risks = [
      { id: 'r', name: 'R', kind: 'risk', impact: 'high', likelihood: 30, notes: '', logged: '2026-12-01', history: [{ on: '2026-12-01', field: 'kind', from: 'Issue', to: 'Risk' }] },
      { id: 'i', name: 'I', kind: 'issue', impact: 'low', likelihood: 100, notes: 'n', closed: '2026-12-02', resolution: 'Fixed' },
      { id: 'a', name: 'A', kind: 'assumption', impact: 'medium', likelihood: 20, notes: '' },
      { id: 'd', name: 'D', kind: 'decision', impact: 'medium', likelihood: 50, notes: '' },
      { id: 'x', name: 'X', kind: 'nonsense', impact: 'medium', likelihood: 10, notes: '' },
    ]
    const parsed = parseBackup(JSON.stringify({ v: 3, projects: [{ id: 'p', name: 'P', tasks: [], risks }] })) as AppState
    expect(parsed.projects[0].risks).toEqual([...risks.slice(0, 4), { ...risks[4], kind: 'risk' }])
  })

  it('repairs bad values instead of failing', () => {
    const parsed = parseBackup(JSON.stringify({
      current: 'missing',
      projects: [{
        id: 'p', name: 'P',
        tasks: [
          { id: 'a', name: 'A', start: '2026-10-05', end: '2026-10-06', progress: 250, deps: ['a', 'ghost', 'b', { id: 'b', type: 'XX' }] },
          { id: 'b', name: 'B', start: '2026-10-01', end: '2026-10-02', deps: [] },
          { id: 'bad', name: 'Bad dates', start: 'soon', end: 'later' },
        ],
        tickets: [{ id: 'k', title: 'T', status: 'weird', num: 9, taskId: 'bad' }],
      }],
    }))
    if (typeof parsed === 'string') throw new Error(parsed)
    const p = parsed.projects[0]
    expect(parsed.current).toBe('p')
    expect(p.tasks.map((t) => t.id)).toEqual(['a', 'b'])
    expect(p.tasks[0]).toMatchObject({ progress: 100, deps: [{ id: 'b', type: 'FS', lag: 0 }] })
    expect(p.tickets[0]).toMatchObject({ status: 'todo', taskId: '', priority: 'medium' })
    expect(p.seq).toBe(9)
  })
})
