import { appendEntry, makeEntry } from '../lib/audit'
import type { AppState } from '../lib/types'
import { reducer } from './reducer'
import type { Action } from './reducer'

export interface History {
  past: AppState[]
  present: AppState
  future: AppState[]
}

export type HistoryAction =
  | Action
  | { type: 'undo' }
  | { type: 'redo' }
  /** Undoes or redoes several steps at once, from the History list. */
  | { type: 'undoTo'; steps: number }
  | { type: 'redoTo'; steps: number }

const LIMIT = 50
/** Switching projects (or to the program), tabs or zoom, or folding the outline, isn't worth an undo step. */
const NOT_UNDOABLE = new Set<Action['type']>(['selectProject', 'openProgram', 'setView', 'setZoom', 'toggleCollapse'])

export function initHistory(present: AppState): History {
  return { past: [], present, future: [] }
}

/** The id of the thing an action is about, so the audit entry leads with it. */
function focusOf(action: Action): string | undefined {
  if ('id' in action && typeof action.id === 'string') return action.id
  for (const key of ['task', 'ticket', 'risk', 'stakeholder', 'line', 'change'] as const) {
    const item = (action as Partial<Record<typeof key, unknown>>)[key]
    if (item && typeof item === 'object' && 'id' in item && typeof item.id === 'string') return item.id
  }
  return undefined
}

/** Moves `steps` back (negative) or forward through the history, logging it as one audit entry. */
function travel(h: History, steps: number): History {
  const n = steps < 0 ? Math.min(-steps, h.past.length) : Math.min(steps, h.future.length)
  if (!n) return h
  const timeline = [...h.past, h.present, ...h.future]
  const at = h.past.length + (steps < 0 ? -n : n)
  const target = timeline[at]
  // The trail only grows: undo doesn't take entries back out.
  const audit = appendEntry(h.present.audit, makeEntry(h.present, target, { undo: steps < 0 ? 'undo' : 'redo', steps: n }))
  const present = { ...target, ...(audit ? { audit } : {}) }
  return { past: timeline.slice(0, at), present, future: timeline.slice(at + 1) }
}

export function historyReducer(h: History, action: HistoryAction): History {
  if (action.type === 'undo') return travel(h, -1)
  if (action.type === 'redo') return travel(h, 1)
  if (action.type === 'undoTo') return travel(h, -action.steps)
  if (action.type === 'redoTo') return travel(h, action.steps)
  const next = reducer(h.present, action)
  if (next === h.present) return h
  if (NOT_UNDOABLE.has(action.type)) return { ...h, present: next }
  // Replacing everything (opening a file, restoring a backup) brings that data's own trail with it.
  const audit = action.type === 'replaceAll' ? next.audit : appendEntry(h.present.audit, makeEntry(h.present, next, { focus: focusOf(action) }))
  const present = audit === next.audit ? next : { ...next, audit }
  return { past: [...h.past, h.present].slice(-LIMIT), present, future: [] }
}
