import { seedState } from '../lib/storage'
import type { AppState } from '../lib/types'

/** The sample data, opened on the plan rather than the dashboard. */
export function seedOnPlan(asOf?: number): AppState {
  const state = seedState(asOf)
  return { ...state, projects: state.projects.map((p) => ({ ...p, view: 'gantt' })) }
}
