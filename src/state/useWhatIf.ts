import { useEffect, useMemo, useState } from 'react'
import { takeBaseline } from '../lib/baseline'
import { fromDay, today } from '../lib/dates'
import type { AppState, Project } from '../lib/types'
import { describeAction, trialState, VIEW_ACTIONS } from '../lib/whatIf'
import type { TrialChange } from '../lib/whatIf'
import type { HistoryAction } from './history'
import { currentProject, reducer } from './reducer'

export interface WhatIf {
  /** Whether changes to the current project's plan are being tried out rather than made. */
  active: boolean
  start: () => void
  /** Drops the trial changes. */
  discard: () => void
  /** Makes the trial changes for real, as one undo step. */
  apply: () => void
  changes: readonly TrialChange[]
  add: (changes: TrialChange[]) => void
  remove: (index: number) => void
  /** The whole file with the trial changes made; the real state when not trying anything. */
  preview: AppState
  /**
   * Sends plan edits to the trial while it's on, and to the app otherwise.
   * Undo takes back the last trial change; switching tabs or zoom still acts for real.
   */
  dispatch: (action: HistoryAction) => void
  /** The project as the chart should draw it: the trial plan, with today's real plan as the grey "baseline" bars. */
  chartProject: (project: Project) => Project
}

/** Tries out changes to the open project's schedule before committing them. */
export function useWhatIf(state: AppState, dispatch: (action: HistoryAction) => void): WhatIf {
  const [trial, setTrial] = useState<{ project: string; changes: TrialChange[] } | null>(null)
  const projectId = currentProject(state)?.id
  const active = !!trial && trial.project === projectId
  // Opening another project ends the trial.
  useEffect(() => {
    if (trial && trial.project !== projectId) setTrial(null)
  }, [trial, projectId])
  const changes = useMemo(() => (active ? trial!.changes : []), [active, trial])
  const preview = useMemo(() => (changes.length ? trialState(state, changes) : state), [state, changes])

  const add = (more: TrialChange[]) => setTrial((t) => (t ? { ...t, changes: [...t.changes, ...more] } : t))
  const send = (action: HistoryAction) => {
    if (!active) return dispatch(action)
    if (action.type === 'undo') return setTrial((t) => (t ? { ...t, changes: t.changes.slice(0, -1) } : t))
    // Jumping through the real history waits until the trial is applied or discarded.
    if (action.type === 'redo' || action.type === 'undoTo' || action.type === 'redoTo') return
    if (VIEW_ACTIONS.has(action.type)) return dispatch(action)
    // Something that changes nothing isn't worth listing.
    if (reducer(preview, action) === preview) return
    add([{ action, label: describeAction(action, currentProject(preview)!) }])
  }

  return {
    active,
    start: () => { if (projectId) setTrial({ project: projectId, changes: [] }) },
    discard: () => setTrial(null),
    apply: () => {
      if (changes.length) dispatch({ type: 'batch', actions: changes.map((c) => c.action) })
      setTrial(null)
    },
    changes,
    add,
    remove: (index) => setTrial((t) => (t ? { ...t, changes: t.changes.filter((_, i) => i !== index) } : t)),
    preview,
    dispatch: send,
    chartProject: (project) => {
      if (!active) return project
      const shown = currentProject(preview) ?? project
      return { ...shown, baseline: { name: 'Plan now', ...takeBaseline(project.tasks, fromDay(today())) } }
    },
  }
}
