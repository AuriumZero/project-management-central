import { useEffect, useRef, useState } from 'react'
import type { Dispatch, KeyboardEvent, MouseEvent } from 'react'
import { outline } from '../lib/plan'
import {
  addRoles, addRows, EMPTY_RACI, linkRole, moveRow, nextCode, PROBLEM_TEXT, RACI_CODES, RACI_NAMES,
  removeRole, removeRow, renameRole, renameRow, roleName, rowName, rowProblems, rowsNeedingAttention, setCell,
} from '../lib/raci'
import { makeId } from '../lib/storage'
import type { Project, Raci, RaciCode, RaciRole } from '../lib/types'
import type { Action } from '../state/reducer'
import { Cell } from './Cell'
import { Field, Modal } from './Modal'

/** A row or column the matrix should scroll to and focus when it next opens, e.g. from search. */
let pendingFocus: string | null = null
export const showRaciItem = (id: string) => { pendingFocus = id }

interface MatrixProps {
  project: Project
  dispatch: Dispatch<Action>
  toast: (message: string) => void
  /** Only rows that are missing an A or an R, or have more than one A. */
  onlyProblems: boolean
  onShowAll: () => void
  onAddRows: () => void
  onAddRoles: () => void
}

/**
 * The RACI matrix: activities down the side (plan tasks or typed ones),
 * people and roles across the top (from the stakeholder register or typed),
 * and R, A, C or I where they meet. Click a cell to cycle the letter, or
 * type it. Each row is checked for exactly one A and at least one R.
 */
export function RaciMatrix({ project, dispatch, toast, onlyProblems, onShowAll, onAddRows, onAddRoles }: MatrixProps) {
  const raci = project.raci ?? EMPTY_RACI
  const table = useRef<HTMLTableElement>(null)
  const [focusId, setFocusId] = useState<string | null>(() => { const id = pendingFocus; pendingFocus = null; return id })
  // A typed column name shows as text, so long names wrap; clicking it opens it for editing.
  const [renaming, setRenaming] = useState<string | null>(null)
  const set = (next: Raci) => dispatch({ type: 'setRaci', raci: next })
  const num = new Map(outline(project.tasks).map((r) => [r.task.id, r]))
  const problems = rowsNeedingAttention(raci)
  const shown = onlyProblems ? problems : raci.rows

  useEffect(() => {
    if (!focusId) return
    const el = table.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusId)}"]`)
    el?.scrollIntoView?.({ block: 'center', inline: 'nearest' })
    el?.classList.add('flash')
    el?.querySelector<HTMLElement>('input, button')?.focus()
    setFocusId(null)
  }, [focusId])

  if (!raci.rows.length && !raci.roles.length) {
    return (
      <div className="blank">
        <h2>No RACI yet</h2>
        <p>
          Set out who is <b>Responsible</b> for each piece of work, who is <b>Accountable</b> for it, who is <b>Consulted</b> and who is <b>Informed</b>.
          Pick rows from the plan or type your own activities, and pick people from the stakeholder register or type a name or role.
        </p>
        <div className="blank-actions">
          <button className="btn primary" onClick={onAddRows}>Add rows</button>
          <button className="btn" onClick={onAddRoles}>Add people or roles</button>
        </div>
      </div>
    )
  }

  /** Moves the keyboard focus around the grid with the arrow keys. */
  const moveFocus = (row: number, col: number) => {
    table.current?.querySelector<HTMLElement>(`[data-cell="${row}:${col}"]`)?.focus()
  }

  const onCellKey = (e: KeyboardEvent<HTMLButtonElement>, rowId: string, roleId: string, r: number, c: number) => {
    const key = e.key.toUpperCase()
    // The letters are app shortcuts too (C opens the calendar, R a report), so the cell keeps them.
    const own = () => { e.preventDefault(); e.stopPropagation() }
    if ((RACI_CODES as readonly string[]).includes(key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      own()
      return set(setCell(raci, rowId, roleId, key as RaciCode))
    }
    if (e.key === 'Delete' || e.key === 'Backspace') { own(); return set(setCell(raci, rowId, roleId, undefined)) }
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key]
    if (step) { own(); moveFocus(r + step[0], c + step[1]) }
  }

  const cycle = (e: MouseEvent, rowId: string, roleId: string, code: RaciCode | undefined) =>
    set(setCell(raci, rowId, roleId, nextCode(code, e.shiftKey ? -1 : 1)))

  const addToRegister = (role: RaciRole) => {
    const name = role.name?.trim() || 'Unnamed'
    const id = makeId()
    dispatch({
      type: 'batch',
      actions: [
        { type: 'saveStakeholder', stakeholder: { id, name, role: '', contact: '', influence: 'medium', interest: 'medium', owns: [], affectedBy: [], notes: '' } },
        { type: 'setRaci', raci: linkRole(raci, role.id, id) },
      ],
    })
    toast(`Added ${name} to the stakeholder register. Set their role, influence and interest on the Stakeholders tab.`)
  }

  const counts = (roleId: string) => {
    const out: Partial<Record<RaciCode, number>> = {}
    for (const r of raci.rows) {
      const code = r.cells?.[roleId]
      if (code) out[code] = (out[code] ?? 0) + 1
    }
    return RACI_CODES.filter((c) => out[c]).map((c) => `${c}×${out[c]}`).join(' ')
  }

  return (
    <div className="raci">
      <div className="raci-legend">
        <span className="raci-key">
          {RACI_CODES.map((c) => (
            <span key={c} title={RACI_NAMES[c].hint}><b className={`raci-letter ${c}`}>{c}</b> {RACI_NAMES[c].name}</span>
          ))}
        </span>
        <span className="note">Click a cell to cycle through R, A, C, I and blank (Shift+click goes back), or select it and type the letter.</span>
        {raci.rows.length > 0 && (
          problems.length
            ? <span className="raci-status warn">{problems.length} row{problems.length === 1 ? ' needs' : 's need'} attention: each row wants one A and at least one R.</span>
            : <span className="raci-status ok">Every row has one A and at least one R.</span>
        )}
      </div>
      <div className="raci-wrap">
        <table ref={table} className="risk-table raci-table" aria-label="RACI matrix">
          <thead>
            <tr>
              <th className="raci-act">Activity</th>
              {raci.roles.map((role) => {
                const { name, sub } = roleName(role, project.stakeholders)
                return (
                  <th key={role.id} className="raci-role" data-id={role.id} scope="col">
                    <div className="raci-role-head">
                      {role.stakeholder
                        ? <span className="raci-role-name" title="From the stakeholder register">{name}</span>
                        : renaming === role.id
                          ? <Cell className="raci-role-name" value={name} label={`Column name: ${name}`} autoFocus onBlur={() => setRenaming(null)} onCommit={(v) => set(renameRole(raci, role.id, v))} />
                          : <button className="link-btn raci-role-name" onClick={() => setRenaming(role.id)} title="Typed name or role. Click to rename.">{name}</button>}
                      <button className="raci-x" onClick={() => { set(removeRole(raci, role.id)); toast(`Removed ${name}. Undo (Ctrl+Z) brings the column back.`) }} aria-label={`Remove column ${name}`} title="Remove this column and its letters">×</button>
                    </div>
                    {role.stakeholder
                      ? <div className="raci-role-sub">{sub || 'Stakeholder'}</div>
                      : <button className="link-btn raci-role-sub add" onClick={() => addToRegister(role)} title="Add this name to the stakeholder register and link the column to them">+ Add to stakeholders</button>}
                  </th>
                )
              })}
              <th className="raci-check">Check</th>
              <th className="r-actions"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row, r) => {
              const task = row.task ? num.get(row.task) : undefined
              const name = rowName(row, project.tasks)
              const issues = rowProblems(row, raci.roles)
              const at = raci.rows.indexOf(row)
              return (
                <tr key={row.id} data-id={row.id} className={issues.length ? 'raci-bad' : undefined}>
                  <th scope="row" className={`raci-act${task?.depth ? ' sub' : ''}`}>
                    {task ? (
                      <span className="raci-task" title="From the plan">
                        <span className="raci-num mono">{task.num}</span>
                        {task.task.milestone ? <span className="sh-ms" aria-label="Milestone">◆ </span> : null}
                        {name}
                      </span>
                    ) : <Cell value={name} label={`Activity: ${name}`} onCommit={(v) => set(renameRow(raci, row.id, v))} />}
                  </th>
                  {raci.roles.map((role, c) => {
                    const code = row.cells?.[role.id]
                    const who = roleName(role, project.stakeholders).name
                    return (
                      <td key={role.id} className="raci-cell-td">
                        <button
                          className={`raci-cell${code ? ` ${code}` : ''}`}
                          data-cell={`${r}:${c}`}
                          aria-label={`${name}, ${who}: ${code ? RACI_NAMES[code].name : 'blank'}`}
                          title={code ? `${RACI_NAMES[code].name}: ${RACI_NAMES[code].hint}` : 'Blank. Click for R, or type R, A, C or I.'}
                          onClick={(e) => cycle(e, row.id, role.id, code)}
                          onKeyDown={(e) => onCellKey(e, row.id, role.id, r, c)}
                        >{code ?? ''}</button>
                      </td>
                    )
                  })}
                  <td className="raci-check">
                    {issues.length
                      ? issues.map((p) => <span key={p} className="raci-flag">{PROBLEM_TEXT[p]}</span>)
                      : <span className="raci-ok" aria-label="OK">✓</span>}
                  </td>
                  <td className="r-actions">
                    <span className="raci-tools">
                      <button className="btn ghost small" disabled={onlyProblems || at === 0} onClick={() => set(moveRow(raci, row.id, -1))} aria-label={`Move ${name} up`} title="Move up">↑</button>
                      <button className="btn ghost small" disabled={onlyProblems || at === raci.rows.length - 1} onClick={() => set(moveRow(raci, row.id, 1))} aria-label={`Move ${name} down`} title="Move down">↓</button>
                      <button className="btn ghost small" onClick={() => { set(removeRow(raci, row.id)); toast(`Removed ${name}. Undo (Ctrl+Z) brings the row back.`) }} aria-label={`Remove row ${name}`} title="Remove this row">×</button>
                    </span>
                  </td>
                </tr>
              )
            })}
            {!raci.rows.length && (
              <tr><td colSpan={raci.roles.length + 3} className="note">No rows yet. Add tasks from the plan or type your own activities.</td></tr>
            )}
            {onlyProblems && raci.rows.length > 0 && !shown.length && (
              <tr><td colSpan={raci.roles.length + 3} className="note">Every row has one A and at least one R. <button className="link-btn" onClick={onShowAll}>Show all rows</button></td></tr>
            )}
          </tbody>
          {raci.roles.length > 0 && raci.rows.length > 0 && (
            <tfoot>
              <tr>
                <th scope="row" className="raci-act note">Letters per column</th>
                {raci.roles.map((role) => <td key={role.id} className="raci-count mono">{counts(role.id) || '–'}</td>)}
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
        <div className="g-add">
          <button className="btn ghost small" onClick={onAddRows}>+ Add rows</button>
        </div>
      </div>
    </div>
  )
}

interface DialogProps {
  project: Project
  dispatch: Dispatch<Action>
  onClose: () => void
}

/** Adds rows: tasks and deliverables picked from the plan, and activities typed one per line. */
export function RaciRowsDialog({ project, dispatch, onClose }: DialogProps) {
  const raci = project.raci ?? EMPTY_RACI
  const have = new Set(raci.rows.map((r) => r.task))
  const rows = outline(project.tasks)
  const [picked, setPicked] = useState<string[]>([])
  const [typed, setTyped] = useState('')
  const deliverables = rows.filter((r) => !r.task.parentId && !have.has(r.task.id)).map((r) => r.task.id)
  const toggle = (id: string, on: boolean) => setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)))

  const save = () => {
    const next = addRows(raci, picked, typed.split('\n'), makeId, project.tasks)
    if (next.rows.length !== raci.rows.length) dispatch({ type: 'setRaci', raci: next })
    onClose()
  }

  return (
    <Modal
      title="Add RACI rows"
      onClose={onClose}
      onSubmit={save}
      footer={<div className="r">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary">Add rows</button>
      </div>}
    >
      <div className="fgrid">
        <Field label="Other activities, one per line" full>
          <textarea className="input" rows={3} value={typed} placeholder={'e.g. Approve budget\nSign vendor contract'} onChange={(e) => setTyped(e.target.value)} />
        </Field>
        <fieldset className="field full">
          <legend>From the plan</legend>
          {rows.length ? (
            <>
              <span className="note">
                Rows follow the task's name.{' '}
                {deliverables.length > 0 && <button type="button" className="link-btn raci-pick-all" onClick={() => setPicked((p) => [...new Set([...p, ...deliverables])])}>Select every deliverable</button>}
              </span>
              <div className="sh-pick">
                {rows.map(({ task, depth, num }) => {
                  const added = have.has(task.id)
                  return (
                    <label key={task.id} className={`sh-pick-row${depth ? ' sub' : ''}`} title={added ? 'Already a row' : undefined}>
                      <input type="checkbox" disabled={added} checked={added || picked.includes(task.id)} onChange={(e) => toggle(task.id, e.target.checked)} />
                      <span>{task.milestone ? '◆ ' : ''}{task.name || 'Untitled'}</span>
                      <span className="mono note">{num}</span>
                    </label>
                  )
                })}
              </div>
            </>
          ) : <span className="note">The plan has no tasks yet. Type activities above.</span>}
        </fieldset>
      </div>
    </Modal>
  )
}

/** Adds columns: people picked from the stakeholder register, and names or roles typed one per line. */
export function RaciRolesDialog({ project, dispatch, onClose }: DialogProps) {
  const raci = project.raci ?? EMPTY_RACI
  const have = new Set(raci.roles.map((r) => r.stakeholder))
  const people = project.stakeholders ?? []
  const [picked, setPicked] = useState<string[]>([])
  const [typed, setTyped] = useState('')
  const toggle = (id: string, on: boolean) => setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)))

  const save = () => {
    const next = addRoles(raci, people.filter((s) => picked.includes(s.id)).map((s) => s.id), typed.split('\n'), makeId)
    if (next.roles.length !== raci.roles.length) dispatch({ type: 'setRaci', raci: next })
    onClose()
  }

  return (
    <Modal
      title="Add people or roles"
      onClose={onClose}
      onSubmit={save}
      footer={<div className="r">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary">Add columns</button>
      </div>}
    >
      <div className="fgrid">
        <Field label="Names or roles, one per line" full>
          <textarea className="input" rows={3} value={typed} placeholder={'e.g. Legal\nVendor PM'} onChange={(e) => setTyped(e.target.value)} />
        </Field>
        <p className="note full">Typed names stay on the RACI tab. To put one in the stakeholder register later, use “Add to stakeholders” under its name.</p>
        <fieldset className="field full">
          <legend>From the stakeholder register</legend>
          {people.length ? (
            <div className="sh-pick">
              {people.map((s) => {
                const added = have.has(s.id)
                return (
                  <label key={s.id} className="sh-pick-row" title={added ? 'Already a column' : undefined}>
                    <input type="checkbox" disabled={added} checked={added || picked.includes(s.id)} onChange={(e) => toggle(s.id, e.target.checked)} />
                    <span>{s.name || 'Unnamed'}</span>
                    <span className="note">{s.role}</span>
                  </label>
                )
              })}
            </div>
          ) : <span className="note">The stakeholder register is empty. Type names or roles above.</span>}
        </fieldset>
      </div>
    </Modal>
  )
}
