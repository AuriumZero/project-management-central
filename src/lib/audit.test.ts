import { afterEach, describe, expect, it } from 'vitest'
import { historyReducer, initHistory } from '../state/history'
import type { HistoryAction } from '../state/history'
import { appendEntry, auditContext, auditCsv, AUDIT_LIMIT, describeEntry, diffStates, makeEntry, summarize } from './audit'
import { toDay } from './dates'
import { parseBackup, seedState } from './storage'
import type { AppState, AuditEntry } from './types'
import { seedProgram } from '../test/seed'

const asOf = toDay('2026-12-14')
let clock = Date.parse('2026-12-14T15:00:00Z')
const tick = (ms = 1000) => { clock += ms }
auditContext.now = () => new Date(clock)
auditContext.who = () => 'Jo'
afterEach(() => { tick(10 * 60_000) })

const run = (state: AppState, ...actions: HistoryAction[]) => actions.reduce((h, a) => { tick(); return historyReducer(h, a) }, initHistory(state)).present
const lines = (s: AppState) => (s.audit ?? []).map((e) => describeEntry(e).join(' | '))

describe('audit trail', () => {
  it('records who changed what and when, field by field', () => {
    const state = seedState(asOf)
    const task = state.projects[0].tasks.find((t) => t.name === 'Wireframes')!
    const after = run(state, { type: 'updateTask', id: task.id, patch: { progress: 90, assignee: 'Sam' } })
    expect(after.audit).toHaveLength(1)
    const [entry] = after.audit!
    expect(entry).toMatchObject({ by: 'Jo', project: 'p1', projectName: 'Website relaunch (example)' })
    expect(Date.parse(entry.at)).toBe(clock)
    // The parent's rolled-up % moves with it.
    expect(describeEntry(entry)).toEqual(['Task “Wireframes”: % complete 70% → 90%; Assignee Priya → Sam', 'Task “Design”: % complete 36% → 44%'])
  })

  it('leads with the edited task, then the tasks it pushed later', () => {
    const state = seedState(asOf)
    const visual = state.projects[0].tasks.find((t) => t.name === 'Visual design')!
    const after = run(state, { type: 'updateTask', id: visual.id, patch: { days: 9 } })
    const [entry] = after.audit!
    expect(entry.changes[0]).toMatchObject({ kind: 'task', name: 'Visual design', op: 'edited' })
    expect(entry.changes[0].fields?.map((f) => f.field)).toEqual(['Finish'])
    expect(entry.changes.slice(1).map((c) => c.name)).toEqual(expect.arrayContaining(['Design review', 'Launch']))
  })

  it('names added and deleted items, with ticket keys and RAID ids', () => {
    const state = seedState(asOf)
    const ticket = state.projects[0].tickets[4]
    const risk = state.projects[0].risks[0]
    const after = run(state, { type: 'deleteTicket', id: ticket.id }, { type: 'closeRisk', id: risk.id, on: '2026-12-14', resolution: 'Deputies named' })
    // Tickets drive task progress, so deleting one moves its task too.
    expect(lines(after)).toEqual([
      'Deleted ticket “WEB-5 Old blog URLs return 404” | Task “Build”: % complete 3% → 0% | Task “Content migration”: % complete 10% → 0%',
      'RAID item “R1 Content owners are slow to sign off copy”: Closed set to Dec 14; Resolution set to Deputies named',
    ])
  })

  it('notes knock-on changes in other projects of the program', () => {
    const state = seedProgram(asOf)
    const review = state.projects[0].tasks.find((t) => t.name === 'Design review')!
    const after = run(state, { type: 'updateTask', id: review.id, patch: { days: 5 } })
    const [entry] = after.audit!
    expect(entry.project).toBe('p1')
    expect(entry.changes.find((c) => c.project === 'Mobile app')).toMatchObject({ kind: 'task', name: 'Build app screens' })
  })

  it('folds quick edits to the same field into one entry, and drops it when typed back', () => {
    const state = seedState(asOf)
    const id = state.projects[0].tasks[0].id
    const name = state.projects[0].tasks[0].name
    const h1 = run(state, { type: 'updateTask', id, patch: { name: 'Disc' } }, { type: 'updateTask', id, patch: { name: 'Discovery phase' } })
    expect(lines(h1)).toEqual([`Task “Discovery phase”: Name ${name} → Discovery phase`])
    const h2 = run(state, { type: 'updateTask', id, patch: { name: 'X' } }, { type: 'updateTask', id, patch: { name } })
    expect(h2.audit ?? []).toEqual([])
  })

  it('keeps entries apart when they are minutes apart', () => {
    const state = seedState(asOf)
    const id = state.projects[0].tasks[0].id
    let h = initHistory(state)
    h = historyReducer(h, { type: 'updateTask', id, patch: { name: 'A' } })
    tick(5 * 60_000)
    h = historyReducer(h, { type: 'updateTask', id, patch: { name: 'B' } })
    expect(h.present.audit).toHaveLength(2)
  })

  it('names other project changes, such as the close-out checklist, without itemising them', () => {
    const state = seedState(asOf)
    const after = { ...state, projects: [{ ...state.projects[0], closeout: { checks: [] } as never }] }
    expect(describeEntry(makeEntry(state, after)!)).toEqual(['Project “Website relaunch (example)”: Close-out updated'])
  })

  it('says nothing for view changes, and nothing changed for a no-op', () => {
    const state = seedState(asOf)
    expect(run(state, { type: 'setView', view: 'board' }).audit).toBeUndefined()
    expect(makeEntry(state, state)).toBeNull()
    expect(summarize(diffStates(state, state))).toBe('No visible change')
  })

  it('caps long entries and the length of the log', () => {
    const state = seedState(asOf)
    const after = run(state, { type: 'deleteProject' })
    expect(lines(after)[0]).toBe('Deleted project “Website relaunch (example)”')
    const many: AuditEntry[] = Array.from({ length: AUDIT_LIMIT + 5 }, (_, i) => ({ id: String(i), at: new Date(i * 3_600_000).toISOString(), changes: [{ kind: 'task', id: String(i), name: 'x', op: 'added' }] }))
    expect(appendEntry(many.slice(0, -1), many.at(-1)!)).toHaveLength(AUDIT_LIMIT)
  })

  it('is saved with the data and survives a reload', () => {
    const state = seedState(asOf)
    const after = run(state, { type: 'updateProject', patch: { name: 'Relaunch, phase 1', key: 'WEB', description: '' } })
    const parsed = parseBackup(JSON.stringify(after))
    expect(typeof parsed !== 'string' && parsed.audit).toEqual(after.audit)
    const garbled = parseBackup(JSON.stringify({ ...after, audit: [{ at: 'never' }, { at: '2026-01-01T00:00:00Z', changes: [{ kind: 'nope', op: 'added' }] }, ...after.audit!] }))
    expect(typeof garbled !== 'string' && garbled.audit).toEqual(after.audit)
  })

  it('exports CSV, one row per change', () => {
    const state = seedState(asOf)
    const after = run(state, { type: 'updateProject', patch: { name: 'Relaunch, phase 1', key: 'WEB', description: state.projects[0].description } })
    const csv = auditCsv(after.audit!)
    const [head, row] = csv.trim().split('\r\n')
    expect(head).toBe('When,Who,Project,Change')
    expect(row).toMatch(/^2026-12-1\d \d\d:\d\d,Jo,"Relaunch, phase 1","Project “Relaunch, phase 1”: Name Website relaunch \(example\) → Relaunch, phase 1"$/)
  })
})

