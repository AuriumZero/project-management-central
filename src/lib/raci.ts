import { outline } from './plan'
import type { Project, Raci, RaciCode, RaciRole, RaciRow, Stakeholder, Task } from './types'

// The RACI matrix: activities down the side, people or roles across the top,
// and a letter where they meet. Nothing is filled in from the plan or the
// stakeholder register: rows and columns are picked or typed by hand. Pure.

export const RACI_CODES: readonly RaciCode[] = ['R', 'A', 'C', 'I']

export const RACI_NAMES: Record<RaciCode, { name: string; hint: string }> = {
  R: { name: 'Responsible', hint: 'Does the work' },
  A: { name: 'Accountable', hint: 'Owns the outcome and signs it off. One per row.' },
  C: { name: 'Consulted', hint: 'Gives input before it is done' },
  I: { name: 'Informed', hint: 'Told when it is done' },
}

export const EMPTY_RACI: Raci = { rows: [], roles: [] }

/** The next letter when a cell is clicked: R, A, C, I, blank, then R again. `-1` goes backwards. */
export function nextCode(code: RaciCode | undefined, dir: 1 | -1 = 1): RaciCode | undefined {
  const cycle: (RaciCode | undefined)[] = [...RACI_CODES, undefined]
  const i = cycle.indexOf(code)
  return cycle[(i + dir + cycle.length) % cycle.length]
}

/** Whether the matrix has anything in it. */
export const hasRaci = (raci: Raci | undefined): raci is Raci => !!raci && (raci.rows.length > 0 || raci.roles.length > 0)

/** The activity a row stands for: its plan task's name, or what was typed. */
export function rowName(row: RaciRow, tasks: readonly Task[]): string {
  if (row.task) {
    const task = tasks.find((t) => t.id === row.task)
    if (task) return task.name.trim() || 'Untitled task'
  }
  return row.name?.trim() || 'Untitled activity'
}

/** A column's heading: the stakeholder's name and role, or what was typed. */
export function roleName(role: RaciRole, stakeholders: readonly Stakeholder[] | undefined): { name: string; sub: string } {
  if (role.stakeholder) {
    const s = stakeholders?.find((x) => x.id === role.stakeholder)
    if (s) return { name: s.name.trim() || 'Unnamed', sub: s.role.trim() }
  }
  return { name: role.name?.trim() || 'Unnamed', sub: '' }
}

/** What is wrong with a row: every activity needs exactly one A and at least one R. */
export type RaciProblem = 'no-a' | 'many-a' | 'no-r'

export const PROBLEM_TEXT: Record<RaciProblem, string> = {
  'no-a': 'No A',
  'many-a': 'More than one A',
  'no-r': 'No R',
}

export function rowProblems(row: RaciRow, roles: readonly RaciRole[]): RaciProblem[] {
  const letters = roles.map((r) => row.cells?.[r.id]).filter((c): c is RaciCode => !!c)
  const as = letters.filter((c) => c === 'A').length
  const out: RaciProblem[] = []
  if (as === 0) out.push('no-a')
  if (as > 1) out.push('many-a')
  if (!letters.includes('R')) out.push('no-r')
  return out
}

/** Rows with something to fix, in order. */
export const rowsNeedingAttention = (raci: Raci) => raci.rows.filter((r) => rowProblems(r, raci.roles).length > 0)

/** Who holds each letter on a row, in column order: `{ R: ['Alex', 'Sam'], A: ['Pat'] }`. */
export function lettersOf(row: RaciRow, raci: Raci, stakeholders: readonly Stakeholder[] | undefined): Partial<Record<RaciCode, string[]>> {
  const out: Partial<Record<RaciCode, string[]>> = {}
  for (const role of raci.roles) {
    const code = row.cells?.[role.id]
    if (code) (out[code] ??= []).push(roleName(role, stakeholders).name)
  }
  return out
}

/** e.g. `R Alex, Sam · A Pat · I Finance`, or `Nobody yet`. */
export function lettersText(row: RaciRow, raci: Raci, stakeholders: readonly Stakeholder[] | undefined, sep = ' · '): string {
  const by = lettersOf(row, raci, stakeholders)
  const parts = RACI_CODES.filter((c) => by[c]?.length).map((c) => `${c} ${by[c]!.join(', ')}`)
  return parts.join(sep) || 'Nobody yet'
}

// ---- Edits ----------------------------------------------------------------
// Each returns a new matrix, for the setRaci action.

/** Sets one cell; `undefined` blanks it. */
export function setCell(raci: Raci, rowId: string, roleId: string, code: RaciCode | undefined): Raci {
  return {
    ...raci,
    rows: raci.rows.map((r) => {
      if (r.id !== rowId) return r
      const { [roleId]: _old, ...rest } = r.cells ?? {}
      const cells = code ? { ...rest, [roleId]: code } : rest
      const { cells: _c, ...row } = r
      return Object.keys(cells).length ? { ...row, cells } : row
    }),
  }
}

/** Adds plan tasks (skipping ones already in) and typed activities (skipping blanks and repeats) as rows. */
export function addRows(raci: Raci, taskIds: readonly string[], names: readonly string[], makeId: () => string, tasks: readonly Task[] = []): Raci {
  const have = new Set(raci.rows.map((r) => r.task).filter(Boolean))
  const typed = new Set(raci.rows.filter((r) => !r.task).map((r) => (r.name ?? '').trim().toLowerCase()))
  // Plan tasks go in plan order, whatever order they were ticked in.
  const order = new Map(outline([...tasks]).map((r, i) => [r.task.id, i]))
  const fromPlan = [...new Set(taskIds)].filter((id) => !have.has(id))
    .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
    .map((task): RaciRow => ({ id: makeId(), task }))
  const fromText: RaciRow[] = []
  for (const raw of names) {
    const name = raw.trim()
    if (!name || typed.has(name.toLowerCase())) continue
    typed.add(name.toLowerCase())
    fromText.push({ id: makeId(), name })
  }
  return { ...raci, rows: [...raci.rows, ...fromPlan, ...fromText] }
}

/** Adds stakeholders (skipping ones already in) and typed names or roles (skipping blanks and repeats) as columns. */
export function addRoles(raci: Raci, stakeholderIds: readonly string[], names: readonly string[], makeId: () => string): Raci {
  const have = new Set(raci.roles.map((r) => r.stakeholder).filter(Boolean))
  const typed = new Set(raci.roles.filter((r) => !r.stakeholder).map((r) => (r.name ?? '').trim().toLowerCase()))
  const fromRegister = [...new Set(stakeholderIds)].filter((id) => !have.has(id)).map((stakeholder): RaciRole => ({ id: makeId(), stakeholder }))
  const fromText: RaciRole[] = []
  for (const raw of names) {
    const name = raw.trim()
    if (!name || typed.has(name.toLowerCase())) continue
    typed.add(name.toLowerCase())
    fromText.push({ id: makeId(), name })
  }
  return { ...raci, roles: [...raci.roles, ...fromRegister, ...fromText] }
}

export function removeRow(raci: Raci, rowId: string): Raci {
  return { ...raci, rows: raci.rows.filter((r) => r.id !== rowId) }
}

/** Takes a column out, with its letters. */
export function removeRole(raci: Raci, roleId: string): Raci {
  return {
    roles: raci.roles.filter((r) => r.id !== roleId),
    rows: raci.rows.map((r) => {
      if (!r.cells || !(roleId in r.cells)) return r
      const { [roleId]: _old, ...cells } = r.cells
      const { cells: _c, ...row } = r
      return Object.keys(cells).length ? { ...row, cells } : row
    }),
  }
}

/** Moves a row one place up or down. */
export function moveRow(raci: Raci, rowId: string, by: -1 | 1): Raci {
  const i = raci.rows.findIndex((r) => r.id === rowId)
  const j = i + by
  if (i < 0 || j < 0 || j >= raci.rows.length) return raci
  const rows = [...raci.rows]
  ;[rows[i], rows[j]] = [rows[j], rows[i]]
  return { ...raci, rows }
}

/** Renames a typed row. Plan task rows take their task's name. */
export function renameRow(raci: Raci, rowId: string, name: string): Raci {
  const clean = name.trim()
  if (!clean) return raci
  return { ...raci, rows: raci.rows.map((r) => (r.id === rowId && !r.task ? { ...r, name: clean } : r)) }
}

/** Renames a typed column. Stakeholder columns take the stakeholder's name. */
export function renameRole(raci: Raci, roleId: string, name: string): Raci {
  const clean = name.trim()
  if (!clean) return raci
  return { ...raci, roles: raci.roles.map((r) => (r.id === roleId && !r.stakeholder ? { ...r, name: clean } : r)) }
}

/** Ties a typed column to a stakeholder, e.g. once it has been added to the register. Its letters stay. */
export function linkRole(raci: Raci, roleId: string, stakeholderId: string): Raci {
  return { ...raci, roles: raci.roles.map((r) => (r.id === roleId ? { id: r.id, stakeholder: stakeholderId } : r)) }
}

/**
 * Keeps rows and columns whose task or stakeholder is gone, as typed ones
 * with the name they had, so no letters are lost. `tasks` and `stakeholders`
 * are what remains; `was` names what was there before.
 */
export function detachGone(
  raci: Raci,
  tasks: readonly Task[], stakeholders: readonly Stakeholder[],
  was: { tasks?: readonly Task[]; stakeholders?: readonly Stakeholder[] } = {},
): Raci {
  const taskIds = new Set(tasks.map((t) => t.id))
  const peopleIds = new Set(stakeholders.map((s) => s.id))
  let changed = false
  const rows = raci.rows.map((r) => {
    if (!r.task || taskIds.has(r.task)) return r
    changed = true
    const { task, ...rest } = r
    const old = was.tasks?.find((t) => t.id === task)
    return { ...rest, name: old?.name.trim() || r.name || 'Untitled activity' }
  })
  const roles = raci.roles.map((r) => {
    if (!r.stakeholder || peopleIds.has(r.stakeholder)) return r
    changed = true
    const old = was.stakeholders?.find((s) => s.id === r.stakeholder)
    return { id: r.id, name: old?.name.trim() || r.name || 'Unnamed' }
  })
  return changed ? { rows, roles } : raci
}

/** Rows in scope of a report on one parent task: the task and its subtasks. Typed rows count only for the whole project. */
export function rowsInScope(raci: Raci, taskIds: ReadonlySet<string> | null): RaciRow[] {
  return taskIds ? raci.rows.filter((r) => r.task && taskIds.has(r.task)) : raci.rows
}

/** Row and column labels for a project's matrix, for search, exports and the audit trail. */
export function raciLabels(project: Project): { rows: Map<string, string>; roles: Map<string, string> } {
  const raci = project.raci ?? EMPTY_RACI
  return {
    rows: new Map(raci.rows.map((r) => [r.id, rowName(r, project.tasks)])),
    roles: new Map(raci.roles.map((r) => [r.id, roleName(r, project.stakeholders).name])),
  }
}
