import { describe, expect, it } from 'vitest'
import { seedState } from '../lib/storage'
import { historyReducer, initHistory } from './history'

describe('historyReducer', () => {
  it('undoes and redoes changes', () => {
    const start = initHistory(seedState())
    const renamed = historyReducer(start, { type: 'updateProject', patch: { name: 'Renamed', key: 'WEB', description: '' } })
    const undone = historyReducer(renamed, { type: 'undo' })
    expect(undone.present.projects).toBe(start.present.projects)
    const redone = historyReducer(undone, { type: 'redo' })
    expect(redone.present.projects).toBe(renamed.present.projects)
    // The audit trail keeps growing: undo and redo are steps of their own.
    expect(redone.present.audit?.map((e) => e.undo ?? 'edit')).toEqual(['edit', 'undo', 'redo'])
  })

  it('jumps back and forward several steps at once', () => {
    let h = initHistory(seedState())
    for (const name of ['A', 'B', 'C']) h = historyReducer(h, { type: 'updateProject', patch: { name, key: 'WEB', description: '' } })
    const back = historyReducer(h, { type: 'undoTo', steps: 2 })
    expect(back.present.projects[0].name).toBe('A')
    expect(back.past).toHaveLength(1)
    expect(back.future).toHaveLength(2)
    expect(back.present.audit?.at(-1)).toMatchObject({ undo: 'undo', steps: 2 })
    const forward = historyReducer(back, { type: 'redoTo', steps: 5 })
    expect(forward.present.projects[0].name).toBe('C')
    expect(forward.future).toEqual([])
  })

  it('does not record view changes as undo steps', () => {
    const h = historyReducer(initHistory(seedState()), { type: 'setView', view: 'board' })
    expect(h.past).toEqual([])
  })

  it('ignores undo with nothing to undo', () => {
    const h = initHistory(seedState())
    expect(historyReducer(h, { type: 'undo' })).toBe(h)
  })
})
