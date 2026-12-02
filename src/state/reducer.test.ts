import { describe, expect, it } from 'vitest'
import { seedState } from '../lib/storage'
import type { AppState, Task, Ticket } from '../lib/types'
import { outline } from '../lib/plan'
import { currentProject, reducer } from './reducer'

const outlineIds = (s: AppState) => outline(currentProject(s)!.tasks).map((r) => r.task.id)

const empty = (): AppState => reducer({ v: 3, current: undefined, projects: [] },
  { type: 'createProject', project: { id: 'p', name: 'P', key: 'P', description: '', workWeek: 'all' } })

const task = (id: string, extra: Partial<Task> = {}): Task =>
  ({ id, name: id, start: '2026-10-01', end: '2026-10-05', progress: 0, deps: [], parentId: '', assignee: '', ...extra })

const ticket = (id: string, extra: Partial<Ticket> = {}): Ticket => ({
  id, num: 0, title: id, status: 'todo', priority: 'medium', type: 'task', taskId: '', due: '', description: '', created: '2026-10-01', ...extra,
})

describe('reducer', () => {
  it('creates a project and selects it', () => {
    const s = empty()
    expect(s.current).toBe('p')
    expect(currentProject(s)).toMatchObject({ tasks: [], tickets: [], seq: 0, view: 'gantt', zoom: 'day' })
  })

  it('skips weekends by default in new projects', () => {
    const s = reducer({ v: 3, current: undefined, projects: [] }, { type: 'createProject', project: { id: 'w', name: 'W', key: 'W', description: '' } })
    expect(currentProject(s)!.workWeek).toBe('weekdays')
  })

  describe('following predecessors', () => {
    const get = (s: AppState, id: string) => currentProject(s)!.tasks.find((t) => t.id === id)!
    const two = () => {
      let s = reducer(empty(), { type: 'saveTask', task: task('a', { start: '2026-10-01', end: '2026-10-02' }) })
      return reducer(s, { type: 'saveTask', task: task('b', { start: '2026-10-20', end: '2026-10-21' }) })
    }

    it('moves a task to right after a predecessor you add', () => {
      const s = reducer(two(), { type: 'updateTask', id: 'b', patch: { deps: [{ id: 'a', type: 'FS', lag: 0 }] } })
      expect(get(s, 'b')).toMatchObject({ start: '2026-10-03', end: '2026-10-04' })
    })

    it('pins a start you type, and a new predecessor unpins it', () => {
      let s = reducer(two(), { type: 'addLink', from: 'a', to: 'b' })
      s = reducer(s, { type: 'updateTask', id: 'b', patch: { start: '2026-10-10' } })
      expect(get(s, 'b')).toMatchObject({ start: '2026-10-10', pin: '2026-10-10' })
      s = reducer(s, { type: 'updateTask', id: 'b', patch: { deps: [{ id: 'a', type: 'FS', lag: 2 }] } })
      expect(get(s, 'b')).toMatchObject({ start: '2026-10-05' })
      expect(get(s, 'b').pin).toBeUndefined()
    })

    it('pins a dragged bar until you unpin it', () => {
      let s = reducer(two(), { type: 'addLink', from: 'a', to: 'b' })
      s = reducer(s, { type: 'shiftTask', id: 'b', start: 4, end: 4 })
      expect(get(s, 'b')).toMatchObject({ start: '2026-10-07', pin: '2026-10-07' })
      s = reducer(s, { type: 'unpinTask', id: 'b' })
      expect(get(s, 'b')).toMatchObject({ start: '2026-10-03' })
    })

    it('keeps a typed finish from pinning the start', () => {
      let s = reducer(two(), { type: 'addLink', from: 'a', to: 'b' })
      s = reducer(s, { type: 'updateTask', id: 'b', patch: { end: '2026-10-09' } })
      expect(get(s, 'b')).toMatchObject({ start: '2026-10-03', end: '2026-10-09' })
      expect(get(s, 'b').pin).toBeUndefined()
    })
  })

  describe('reordering by drag', () => {
    const order = (s: AppState) => currentProject(s)!.tasks.map((t) => `${t.id}${t.parentId ? `<${t.parentId}` : ''}`)
    const plan = () => [task('a'), task('a1', { parentId: 'a' }), task('b'), task('b1', { parentId: 'b' }), task('c')]
      .reduce((s, t) => reducer(s, { type: 'saveTask', task: t }), empty())

    it('moves a parent with its subtasks among the top-level tasks', () => {
      const s = reducer(plan(), { type: 'reorderTask', id: 'b', parentId: '', before: 'a' })
      expect(outlineIds(s)).toEqual(['b', 'b1', 'a', 'a1', 'c'])
    })

    it('moves a subtask into another parent', () => {
      const s = reducer(plan(), { type: 'reorderTask', id: 'a1', parentId: 'b', before: 'b1' })
      expect(outlineIds(s)).toEqual(['a', 'b', 'a1', 'b1', 'c'])
      expect(order(s)).toContain('a1<b')
    })

    it('moves a task to the end, and refuses to put a parent inside another', () => {
      expect(outlineIds(reducer(plan(), { type: 'reorderTask', id: 'a', parentId: '', before: null }))).toEqual(['b', 'b1', 'c', 'a', 'a1'])
      expect(reducer(plan(), { type: 'reorderTask', id: 'a', parentId: 'b', before: null })).toEqual(plan())
    })

    it('reorders risks', () => {
      let s = ['x', 'y', 'z'].reduce((st, id) => reducer(st, { type: 'addRisk', risk: { id, name: id, kind: 'risk', impact: 'low', likelihood: 0, notes: '' } }), empty())
      s = reducer(s, { type: 'reorderRisk', id: 'z', before: 'x' })
      expect(currentProject(s)!.risks.map((r) => r.id)).toEqual(['z', 'x', 'y'])
      s = reducer(s, { type: 'reorderRisk', id: 'z', before: null })
      expect(currentProject(s)!.risks.map((r) => r.id)).toEqual(['x', 'y', 'z'])
    })
  })

  it('adds, edits and deletes risks', () => {
    let s = reducer(empty(), { type: 'addRisk', risk: { id: 'r', name: 'Vendor late', kind: 'risk', impact: 'high', likelihood: 30, notes: '' } })
    s = reducer(s, { type: 'updateRisk', id: 'r', patch: { likelihood: 80, notes: 'Chased twice' } })
    expect(currentProject(s)!.risks).toEqual([{ id: 'r', name: 'Vendor late', kind: 'risk', impact: 'high', likelihood: 80, notes: 'Chased twice' }])
    s = reducer(s, { type: 'deleteRisk', id: 'r' })
    expect(currentProject(s)!.risks).toEqual([])
  })

  describe('on a Monday-to-Friday calendar', () => {
    // 2026-10-02 is a Friday.
    const weekdays = () => reducer(empty(), { type: 'setWorkWeek', workWeek: 'weekdays' })

    it('counts days in working days and steps over the weekend', () => {
      let s = reducer(weekdays(), { type: 'saveTask', task: task('a', { start: '2026-10-01', end: '2026-10-01' }) })
      s = reducer(s, { type: 'updateTask', id: 'a', patch: { days: 3 } })
      expect(currentProject(s)!.tasks[0]).toMatchObject({ start: '2026-10-01', end: '2026-10-05' })
    })

    it('keeps the working-day length when the start moves', () => {
      let s = reducer(weekdays(), { type: 'saveTask', task: task('a', { start: '2026-10-01', end: '2026-10-05' }) })
      s = reducer(s, { type: 'updateTask', id: 'a', patch: { start: '2026-10-02' } })
      expect(currentProject(s)!.tasks[0]).toMatchObject({ start: '2026-10-02', end: '2026-10-06' })
    })

    it('moves a task that lands on a weekend to Monday', () => {
      let s = reducer(weekdays(), { type: 'saveTask', task: task('a', { start: '2026-10-02', end: '2026-10-02' }) })
      s = reducer(s, { type: 'shiftTask', id: 'a', start: 1, end: 1 })
      expect(currentProject(s)!.tasks[0]).toMatchObject({ start: '2026-10-05', end: '2026-10-05' })
    })

    it('starts a finish-to-start successor on the next working day', () => {
      let s = reducer(weekdays(), { type: 'saveTask', task: task('a', { start: '2026-10-01', end: '2026-10-02' }) })
      s = reducer(s, { type: 'saveTask', task: task('b', { start: '2026-10-01', end: '2026-10-02', deps: [{ id: 'a', type: 'FS', lag: 0 }] }) })
      expect(currentProject(s)!.tasks[1]).toMatchObject({ start: '2026-10-05', end: '2026-10-06' })
    })

    it('can switch to counting every day', () => {
      let s = reducer(weekdays(), { type: 'saveTask', task: task('a', { start: '2026-10-02', end: '2026-10-05' }) })
      s = reducer(s, { type: 'setWorkWeek', workWeek: 'all' })
      s = reducer(s, { type: 'shiftTask', id: 'a', start: 1, end: 1 })
      expect(currentProject(s)!.tasks[0]).toMatchObject({ start: '2026-10-03', end: '2026-10-06' })
    })
  })

  describe('with US holidays skipped', () => {
    // Thanksgiving 2026 is Thursday, November 26.
    const holidays = () => reducer(reducer(empty(), { type: 'setWorkWeek', workWeek: 'weekdays' }), { type: 'setHolidays', usHolidays: true })

    it('stretches a task over a holiday and shrinks back when turned off', () => {
      let s = reducer(holidays(), { type: 'saveTask', task: task('a', { start: '2026-11-25', end: '2026-11-25' }) })
      s = reducer(s, { type: 'updateTask', id: 'a', patch: { days: 2 } })
      expect(currentProject(s)!.tasks[0]).toMatchObject({ start: '2026-11-25', end: '2026-11-27' })
      s = reducer(s, { type: 'setHolidays', usHolidays: false })
      expect(currentProject(s)!.usHolidays).toBe(false)
      expect(currentProject(s)!.tasks[0]).toMatchObject({ start: '2026-11-25', end: '2026-11-26' })
    })

    it('starts a successor after the holiday', () => {
      let s = reducer(holidays(), { type: 'saveTask', task: task('a', { start: '2026-11-25', end: '2026-11-25' }) })
      s = reducer(s, { type: 'saveTask', task: task('b', { start: '2026-11-25', end: '2026-11-25', deps: [{ id: 'a', type: 'FS', lag: 0 }] }) })
      expect(currentProject(s)!.tasks[1]).toMatchObject({ start: '2026-11-27', end: '2026-11-27' })
    })

    it('adds custom days off on top, once or every year', () => {
      // Christmas Eve 2026 is a Thursday; Christmas Day (Friday) is a federal holiday.
      let s = reducer(holidays(), { type: 'saveTask', task: task('a', { start: '2026-12-23', end: '2026-12-23' }) })
      s = reducer(s, { type: 'updateTask', id: 'a', patch: { days: 2 } })
      expect(currentProject(s)!.tasks[0]).toMatchObject({ end: '2026-12-24' })
      s = reducer(s, { type: 'setHolidays', customHolidays: [{ id: 'x', name: 'Christmas Eve', date: '2020-12-24', yearly: true }] })
      expect(currentProject(s)!.tasks[0]).toMatchObject({ start: '2026-12-23', end: '2026-12-28' })
      // Custom days still count with the federal holidays off.
      s = reducer(s, { type: 'setHolidays', usHolidays: false })
      expect(currentProject(s)!.tasks[0]).toMatchObject({ start: '2026-12-23', end: '2026-12-25' })
    })

    it('ignores a save that changes nothing', () => {
      const s = holidays()
      expect(reducer(s, { type: 'setHolidays', usHolidays: true, customHolidays: [] })).toBe(s)
    })

    it('starts off for new projects', () => {
      expect(currentProject(empty())!.usHolidays).toBeFalsy()
    })
  })

  describe('tickets and tasks', () => {
    const withTickets = () => {
      let s = reducer(empty(), { type: 'saveTask', task: task('a') })
      s = reducer(s, { type: 'saveTicket', ticket: ticket('k1', { taskId: 'a' }) })
      return reducer(s, { type: 'saveTicket', ticket: ticket('k2', { taskId: 'a' }) })
    }
    const progress = (s: AppState) => currentProject(s)!.tasks.find((t) => t.id === 'a')!.progress

    it('sets a task\'s progress from the share of its tickets that are done', () => {
      let s = withTickets()
      expect(progress(s)).toBe(0)
      s = reducer(s, { type: 'setTicketStatus', id: 'k1', status: 'done' })
      expect(progress(s)).toBe(50)
      s = reducer(s, { type: 'deleteTicket', id: 'k2' })
      expect(progress(s)).toBe(100)
    })

    it('updates both tasks when a ticket moves to another task', () => {
      let s = reducer(withTickets(), { type: 'saveTask', task: task('b') })
      s = reducer(s, { type: 'setTicketStatus', id: 'k1', status: 'done' })
      const k1 = currentProject(s)!.tickets.find((t) => t.id === 'k1')!
      s = reducer(s, { type: 'saveTicket', ticket: { ...k1, taskId: 'b' } })
      expect(progress(s)).toBe(0)
      expect(currentProject(s)!.tasks.find((t) => t.id === 'b')!.progress).toBe(100)
    })

    it('closes the open tickets on a finished task, including its subtasks\'', () => {
      let s = reducer(withTickets(), { type: 'saveTask', task: task('c', { parentId: 'a' }) })
      s = reducer(s, { type: 'saveTicket', ticket: ticket('k3', { taskId: 'c' }) })
      s = reducer(s, { type: 'closeTaskTickets', taskId: 'a' })
      expect(currentProject(s)!.tickets.map((t) => t.status)).toEqual(['done', 'done', 'done'])
      expect(reducer(s, { type: 'closeTaskTickets', taskId: 'a' })).toBe(s)
    })

    it('leaves progress alone on tasks without tickets', () => {
      let s = reducer(empty(), { type: 'saveTask', task: task('a', { progress: 40 }) })
      s = reducer(s, { type: 'saveTicket', ticket: ticket('k1') })
      expect(progress(s)).toBe(40)
    })
  })

  it('saves and clears a baseline', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('a') })
    s = reducer(s, { type: 'setBaseline', saved: '2026-10-01' })
    expect(currentProject(s)!.baseline).toEqual({ saved: '2026-10-01', tasks: { a: { start: '2026-10-01', end: '2026-10-05' } } })
    s = reducer(s, { type: 'clearBaseline' })
    expect(currentProject(s)!).not.toHaveProperty('baseline')
  })

  it('keeps several baselines and switches between them', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('a') })
    s = reducer(s, { type: 'setBaseline', saved: '2026-10-01' })
    s = reducer(s, { type: 'updateTask', id: 'a', patch: { end: '2026-10-09' } })
    s = reducer(s, { type: 'saveBaseline', saved: '2026-10-03', id: 'b2', name: ' Re-plan ', archiveId: 'b1' })
    let p = currentProject(s)!
    expect(p.baseline).toEqual({ id: 'b2', name: 'Re-plan', saved: '2026-10-03', tasks: { a: { start: '2026-10-01', end: '2026-10-09' } } })
    expect(p.savedBaselines).toEqual([{ id: 'b1', saved: '2026-10-01', tasks: { a: { start: '2026-10-01', end: '2026-10-05' } } }])

    s = reducer(s, { type: 'useBaseline', id: 'b1' })
    p = currentProject(s)!
    expect(p.baseline?.id).toBe('b1')
    expect(p.savedBaselines?.map((b) => b.id)).toEqual(['b2'])

    s = reducer(s, { type: 'renameBaseline', id: 'b1', name: 'Original plan' })
    s = reducer(s, { type: 'renameBaseline', id: 'b2', name: '' })
    p = currentProject(s)!
    expect(p.baseline?.name).toBe('Original plan')
    expect(p.savedBaselines![0]).not.toHaveProperty('name')

    // Updating the one in use keeps its name and id.
    s = reducer(s, { type: 'setBaseline', saved: '2026-10-05' })
    expect(currentProject(s)!.baseline).toMatchObject({ id: 'b1', name: 'Original plan', saved: '2026-10-05' })

    s = reducer(s, { type: 'deleteSavedBaseline', id: 'b2' })
    expect(currentProject(s)!).not.toHaveProperty('savedBaselines')
  })

  it('renames a lone baseline saved before baselines had ids', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('a') })
    s = reducer(s, { type: 'setBaseline', saved: '2026-10-01' })
    s = reducer(s, { type: 'renameBaseline', id: '', name: 'Kick-off' })
    expect(currentProject(s)!.baseline?.name).toBe('Kick-off')
  })

  it('only changes the current project', () => {
    let s = seedState()
    const sample = s.projects[0]
    s = reducer(s, { type: 'createProject', project: { id: 'p2', name: 'Two', key: 'TWO', description: '' } })
    s = reducer(s, { type: 'setView', view: 'board' })
    expect(s.projects[0]).toBe(sample)
    expect(s.projects[1].view).toBe('board')
  })

  it('deletes the current project and selects the next one', () => {
    let s = seedState()
    s = reducer(s, { type: 'createProject', project: { id: 'p2', name: 'Two', key: 'TWO', description: '' } })
    s = reducer(s, { type: 'deleteProject' })
    expect(s.projects).toHaveLength(1)
    expect(s.current).toBe(s.projects[0].id)
  })

  it('adds and updates tasks, pinning milestones to one day', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('a') })
    s = reducer(s, { type: 'saveTask', task: task('a', { name: 'Renamed', milestone: true }) })
    expect(currentProject(s)!.tasks).toEqual([task('a', { name: 'Renamed', milestone: true, end: '2026-10-01' })])
  })

  it('reorders tasks and ignores moves past either end', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('a') })
    s = reducer(s, { type: 'saveTask', task: task('b') })
    s = reducer(s, { type: 'moveTask', id: 'b', by: -1 })
    expect(currentProject(s)!.tasks.map((t) => t.id)).toEqual(['b', 'a'])
    expect(reducer(s, { type: 'moveTask', id: 'b', by: -1 })).toBe(s)
  })

  it('reschedules a task from a drag', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('a') })
    s = reducer(s, { type: 'shiftTask', id: 'a', start: 2, end: 2 })
    expect(currentProject(s)!.tasks[0]).toMatchObject({ start: '2026-10-03', end: '2026-10-07' })
    s = reducer(s, { type: 'shiftTask', id: 'a', start: 0, end: -10 })
    expect(currentProject(s)!.tasks[0]).toMatchObject({ start: '2026-10-03', end: '2026-10-03' })
  })

  it('cleans up dependencies and ticket links when a task is deleted', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('a') })
    s = reducer(s, { type: 'saveTask', task: task('b', { start: '2026-10-06', end: '2026-10-07', deps: [{ id: 'a', type: 'FS', lag: 0 }] }) })
    s = reducer(s, { type: 'saveTicket', ticket: ticket('k', { taskId: 'a' }) })
    s = reducer(s, { type: 'deleteTask', id: 'a' })
    const p = currentProject(s)!
    expect(p.tasks.map((t) => [t.id, t.deps])).toEqual([['b', []]])
    expect(p.tickets[0].taskId).toBe('')
  })

  it('deletes a parent together with its subtasks', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('p') })
    s = reducer(s, { type: 'saveTask', task: task('c', { parentId: 'p' }) })
    s = reducer(s, { type: 'saveTask', task: task('other', { deps: [{ id: 'c', type: 'SS', lag: 0 }] }) })
    s = reducer(s, { type: 'deleteTask', id: 'p' })
    expect(currentProject(s)!.tasks.map((t) => [t.id, t.deps])).toEqual([['other', []]])
  })

  it('indents a task under the one above and outdents it back', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('p') })
    s = reducer(s, { type: 'saveTask', task: task('x', { start: '2026-10-07', end: '2026-10-08' }) })
    s = reducer(s, { type: 'indentTask', id: 'x' })
    let p = currentProject(s)!
    expect(p.tasks.find((t) => t.id === 'x')?.parentId).toBe('p')
    // The parent now spans its only subtask.
    expect(p.tasks.find((t) => t.id === 'p')).toMatchObject({ start: '2026-10-07', end: '2026-10-08' })
    s = reducer(s, { type: 'outdentTask', id: 'x' })
    p = currentProject(s)!
    expect(p.tasks.map((t) => [t.id, t.parentId])).toEqual([['p', ''], ['x', '']])
  })

  it('will not indent the first task or a parent that has subtasks', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('p') })
    expect(reducer(s, { type: 'indentTask', id: 'p' })).toBe(s)
    s = reducer(s, { type: 'saveTask', task: task('c', { parentId: 'p' }) })
    s = reducer(s, { type: 'saveTask', task: task('q') })
    s = reducer(s, { type: 'saveTask', task: task('d', { parentId: 'q' }) })
    expect(reducer(s, { type: 'indentTask', id: 'q' })).toBe(s)
  })

  it('moves a whole group when a parent is dragged or its start changes', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('p') })
    s = reducer(s, { type: 'saveTask', task: task('c', { parentId: 'p', start: '2026-10-02', end: '2026-10-03' }) })
    s = reducer(s, { type: 'shiftTask', id: 'p', start: 3, end: 3 })
    expect(currentProject(s)!.tasks.find((t) => t.id === 'c')).toMatchObject({ start: '2026-10-05', end: '2026-10-06' })
    s = reducer(s, { type: 'updateTask', id: 'p', patch: { start: '2026-10-01' } })
    expect(currentProject(s)!.tasks.find((t) => t.id === 'c')).toMatchObject({ start: '2026-10-01', end: '2026-10-02' })
  })

  it('reschedules successors after an inline edit', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('a') })
    s = reducer(s, { type: 'saveTask', task: task('b', { start: '2026-10-06', end: '2026-10-06', deps: [{ id: 'a', type: 'FS', lag: 0 }] }) })
    s = reducer(s, { type: 'updateTask', id: 'a', patch: { end: '2026-10-09' } })
    expect(currentProject(s)!.tasks.find((t) => t.id === 'b')?.start).toBe('2026-10-10')
  })

  it('links two tasks dragged together and sets successors from the dialog', () => {
    let s = reducer(empty(), { type: 'saveTask', task: task('a') })
    s = reducer(s, { type: 'saveTask', task: task('b') })
    s = reducer(s, { type: 'addLink', from: 'a', to: 'b' })
    expect(currentProject(s)!.tasks.find((t) => t.id === 'b')).toMatchObject({ start: '2026-10-06', deps: [{ id: 'a', type: 'FS', lag: 0 }] })
    s = reducer(s, { type: 'saveTask', task: currentProject(s)!.tasks[0], successors: [] })
    expect(currentProject(s)!.tasks.find((t) => t.id === 'b')?.deps).toEqual([])
  })

  it('numbers new tickets in sequence and never reuses a number', () => {
    let s = reducer(empty(), { type: 'saveTicket', ticket: ticket('k1') })
    s = reducer(s, { type: 'saveTicket', ticket: ticket('k2') })
    s = reducer(s, { type: 'deleteTicket', id: 'k2' })
    s = reducer(s, { type: 'saveTicket', ticket: ticket('k3') })
    expect(currentProject(s)!.tickets.map((t) => t.num)).toEqual([1, 3])
  })

  it('moves a ticket between columns', () => {
    let s = reducer(empty(), { type: 'saveTicket', ticket: ticket('k') })
    s = reducer(s, { type: 'setTicketStatus', id: 'k', status: 'done' })
    expect(currentProject(s)!.tickets[0].status).toBe('done')
  })
})
