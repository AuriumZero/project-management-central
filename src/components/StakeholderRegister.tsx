import { useState } from 'react'
import type { Dispatch } from 'react'
import { formatVariance } from '../lib/baseline'
import { formatDay, toDay, today } from '../lib/dates'
import { outline } from '../lib/plan'
import { makeId } from '../lib/storage'
import { ENGAGEMENT, engagement, impactSummary, sortStakeholders, stakeholderItems, stakeholdersFor, withOther } from '../lib/stakeholders'
import type { StakeItem, StakeSort, StakeSortKey } from '../lib/stakeholders'
import { IMPACTS } from '../lib/types'
import type { Impact, Project, Stakeholder } from '../lib/types'
import type { Action } from '../state/reducer'
import { DeleteButton, Field, FormError, Modal } from './Modal'
import { openOnRowClick } from './rowClick'

interface RegisterProps {
  project: Project
  onEdit: (stakeholder?: Stakeholder) => void
  todayDay?: number
}

const impactLabel = (i: Impact) => IMPACTS.find(([v]) => v === i)?.[1] ?? i

/** e.g. `Done`, `Past due`, `In progress · 40%`, `Starts Mar 3`. */
function stateText(item: StakeItem): string {
  const { task, state } = item
  if (state === 'done') return 'Done'
  if (state === 'late') return 'Past due'
  if (state === 'active') return task.milestone ? 'Due today' : `In progress · ${task.progress}%`
  return task.milestone ? 'Upcoming' : `Starts ${formatDay(toDay(task.start))}`
}

function ItemList({ items, other = [], empty }: { items: StakeItem[]; other?: string[]; empty: string }) {
  if (!items.length && !other.length) return <span className="note">{empty}</span>
  return (
    <ul className="sh-items">
      {items.map((item) => (
        <li key={item.task.id} className={`sh-item ${item.state}`}>
          <span className="sh-item-name">{item.task.milestone ? <span className="sh-ms" aria-label="Milestone">◆ </span> : null}{item.task.name || 'Untitled'}</span>
          <span className="sh-item-meta">
            <span className="mono">{formatDay(toDay(item.task.end))}</span>
            {' · '}{stateText(item)}
            {item.variance !== null && item.variance !== 0 && (
              <span className={`sh-var ${item.variance > 0 ? 'late' : 'early'}`} title="Finish compared with the baseline"> · {formatVariance(item.variance)}</span>
            )}
          </span>
        </li>
      ))}
      {other.map((text) => (
        <li key={`other:${text}`} className="sh-item other" title="Not a plan task">
          <span className="sh-item-name">{text}</span>
        </li>
      ))}
    </ul>
  )
}

const SORTABLE: { key: StakeSortKey; cls: string; label: string; title?: string }[] = [
  { key: 'name', cls: 'sh-who', label: 'Stakeholder' },
  { key: 'influence', cls: 'sh-infl', label: 'Influence', title: 'How much they can change the project\'s course' },
  { key: 'interest', cls: 'sh-int', label: 'Interest', title: 'How much the outcome matters to them' },
]

/**
 * The stakeholder register: who has a stake in the project, how to work with
 * them, what they own and which tasks and milestones affect them. Pick a task
 * in "Impacted by" to see who to tell when it changes or finishes.
 */
export function StakeholderRegister({ project, onEdit, todayDay = today() }: RegisterProps) {
  const [taskId, setTaskId] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<StakeSort | null>(null)
  const stakeholders = project.stakeholders ?? []
  const rows = outline(project.tasks)
  const focus = taskId ? project.tasks.find((t) => t.id === taskId) : undefined
  const impacted = focus ? stakeholdersFor(project, focus.id) : []
  const roleOf = new Map(impacted.map((x) => [x.stakeholder.id, x]))
  const q = query.trim().toLowerCase()
  const shown = sortStakeholders(stakeholders
    .filter((s) => !focus || roleOf.has(s.id))
    .filter((s) => !q || [s.name, s.role, s.contact, s.notes, ...(s.ownsOther ?? []), ...(s.affectedOther ?? [])].join(' ').toLowerCase().includes(q)), sort)
  // Names sort A to Z first; influence and interest sort highest first. A third click goes back to the order they were added.
  const sortBy = (key: StakeSortKey) => setSort((s) => {
    const first = key === 'name' ? 1 : -1
    return s?.key !== key ? { key, dir: first } : s.dir === first ? { key, dir: -first as 1 | -1 } : null
  })

  if (!stakeholders.length) {
    return (
      <div className="blank">
        <h2>No stakeholders yet</h2>
        <p>List the people and groups with a stake in this project, what each one owns, and which tasks and milestones affect them. Then you can see who to update when something slips or finishes.</p>
        <button className="btn primary" onClick={() => onEdit()}>Add the first stakeholder</button>
      </div>
    )
  }

  return (
    <>
      <div className="filters" role="search" aria-label="Stakeholder filters">
        <input className="input filter" type="search" placeholder="Filter stakeholders" aria-label="Filter stakeholders" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select
          className="input deliverable"
          aria-label="Impacted by"
          title="Show who owns or is affected by one task or milestone. A parent task includes its subtasks."
          value={taskId}
          onChange={(e) => setTaskId(e.target.value)}
        >
          <option value="">Impacted by any task</option>
          {rows.map(({ task, depth }) => (
            <option key={task.id} value={task.id}>{depth ? '   ' : ''}{task.milestone ? '◆ ' : ''}{task.name || 'Untitled'}</option>
          ))}
        </select>
        {(taskId || q) && <button className="btn ghost small" onClick={() => { setTaskId(''); setQuery('') }}>Clear filters</button>}
      </div>
      {focus && (
        <p className="sh-focus" role="status">
          {impacted.length
            ? <>{impacted.length} stakeholder{impacted.length === 1 ? '' : 's'} to update about <b>{focus.name || 'Untitled'}</b>: {impacted.map((x, i) => (
              <span key={x.stakeholder.id}>{i ? ', ' : ''}{x.stakeholder.name} ({x.role === 'owns' ? 'owner' : 'affected'}{x.via ? ` via ${x.via.name}` : ''})</span>
            ))}.</>
            : <>Nobody is linked to <b>{focus.name || 'Untitled'}</b> yet. Edit a stakeholder to link them.</>}
        </p>
      )}
      <div className="risks sh-wrap">
        <table className="risk-table sh-table" aria-label="Stakeholder register">
          <thead>
            <tr>
              {SORTABLE.map((c) => (
                <th key={c.key} className={c.cls} title={c.title} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                  <button className="sort" onClick={() => sortBy(c.key)}>
                    {c.label}
                    <span className="sort-mark" aria-hidden="true">{sort?.key === c.key ? (sort.dir === 1 ? '▲' : '▼') : ''}</span>
                  </button>
                </th>
              ))}
              <th className="sh-owns">Owns</th>
              <th className="sh-aff">Affected by</th>
              <th className="sh-impact" title="What has changed for them: slips from the baseline, past-due work, milestones reached and the next one">Impact</th>
              <th className="r-actions"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => {
              const items = stakeholderItems(project, s, todayDay)
              const eng = engagement(s)
              const summary = impactSummary(items)
              return (
                <tr key={s.id} data-id={s.id} className={`clickable${roleOf.has(s.id) ? ` sh-hit ${roleOf.get(s.id)!.role}` : ''}`} onClick={openOnRowClick(() => onEdit(s))}>
                  <td className="sh-who">
                    <button className="sh-name" onClick={() => onEdit(s)}>{s.name || 'Unnamed'}</button>
                    {s.role && <div className="sh-role">{s.role}</div>}
                    <div className={`sh-eng ${eng}`} title={ENGAGEMENT[eng].hint}>{ENGAGEMENT[eng].label}</div>
                    {s.contact && <div className="sh-contact">{s.contact}</div>}
                    {s.notes && <div className="sh-notes">{s.notes}</div>}
                  </td>
                  <td className="sh-infl"><span className={`pill ${s.influence}`}>{impactLabel(s.influence)}</span></td>
                  <td className="sh-int"><span className={`pill ${s.interest}`}>{impactLabel(s.interest)}</span></td>
                  <td className="sh-owns"><ItemList items={items.filter((i) => i.role === 'owns')} other={s.ownsOther} empty="Nothing yet" /></td>
                  <td className="sh-aff"><ItemList items={items.filter((i) => i.role === 'affected')} other={s.affectedOther} empty="Nothing yet" /></td>
                  <td className="sh-impact">
                    {summary.length ? <ul className="sh-summary">{summary.map((l) => <li key={l}>{l}</li>)}</ul> : <span className="note">No changes</span>}
                  </td>
                  <td className="r-actions">
                    <button className="btn ghost small row-edit" onClick={() => onEdit(s)} aria-label={`Edit ${s.name}`} title="Edit this stakeholder">Edit</button>
                  </td>
                </tr>
              )
            })}
            {!shown.length && (
              <tr><td colSpan={7} className="note">No stakeholders match these filters.</td></tr>
            )}
          </tbody>
        </table>
        <div className="g-add">
          <button className="btn ghost small" onClick={() => onEdit()}>+ Add stakeholder</button>
        </div>
      </div>
    </>
  )
}

interface DialogProps {
  project: Project
  stakeholder?: Stakeholder
  dispatch: Dispatch<Action>
  onClose: () => void
  toast: (message: string) => void
}

/** Adds or edits a stakeholder, including which tasks they own and are affected by. */
export function StakeholderDialog({ project, stakeholder, dispatch, onClose, toast }: DialogProps) {
  const isNew = !stakeholder
  const [draft, setDraft] = useState<Stakeholder>(() => stakeholder ?? {
    id: makeId(), name: '', role: '', contact: '', influence: 'medium', interest: 'medium', owns: [], affectedBy: [], notes: '',
  })
  const [other, setOther] = useState({ ownsOther: (stakeholder?.ownsOther ?? []).join('\n'), affectedOther: (stakeholder?.affectedOther ?? []).join('\n') })
  const [error, setError] = useState('')
  const set = <K extends keyof Stakeholder>(k: K, v: Stakeholder[K]) => setDraft((d) => ({ ...d, [k]: v }))
  const rows = outline(project.tasks)
  const eng = engagement(draft)

  // A task is either owned or affecting, so ticking one side clears the other.
  const toggle = (side: 'owns' | 'affectedBy', id: string, on: boolean) => setDraft((d) => {
    const other = side === 'owns' ? 'affectedBy' : 'owns'
    return {
      ...d,
      [side]: on ? [...d[side].filter((x) => x !== id), id] : d[side].filter((x) => x !== id),
      [other]: on ? d[other].filter((x) => x !== id) : d[other],
    }
  })

  const save = () => {
    if (!draft.name.trim()) return setError('Give the stakeholder a name.')
    let next: Stakeholder = { ...draft, name: draft.name.trim(), role: draft.role.trim(), contact: draft.contact.trim(), notes: draft.notes.trim() }
    next = withOther(next, 'ownsOther', other.ownsOther.split('\n'))
    next = withOther(next, 'affectedOther', other.affectedOther.split('\n'))
    dispatch({ type: 'saveStakeholder', stakeholder: next })
    onClose()
  }

  const picker = (side: 'owns' | 'affectedBy', legend: string, hint: string, otherSide: 'ownsOther' | 'affectedOther', otherHint: string) => (
    <fieldset className="field full">
      <legend>{legend}</legend>
      <span className="note">{hint}</span>
      {rows.length ? (
        <div className="sh-pick">
          {rows.map(({ task, depth }) => (
            <label key={task.id} className={`sh-pick-row${depth ? ' sub' : ''}`}>
              <input type="checkbox" checked={draft[side].includes(task.id)} onChange={(e) => toggle(side, task.id, e.target.checked)} />
              <span>{task.milestone ? '◆ ' : ''}{task.name || 'Untitled'}</span>
              <span className="mono note">{formatDay(toDay(task.end))}</span>
            </label>
          ))}
        </div>
      ) : <span className="note">Add tasks to the plan to link them here.</span>}
      <textarea
        className="input sh-other"
        rows={2}
        aria-label={`${legend}: other, not plan tasks`}
        placeholder={otherHint}
        value={other[otherSide]}
        onChange={(e) => setOther((o) => ({ ...o, [otherSide]: e.target.value }))}
      />
    </fieldset>
  )

  return (
    <Modal
      title={isNew ? 'New stakeholder' : 'Edit stakeholder'}
      onClose={onClose}
      onSubmit={save}
      footer={<>
        {!isNew && <DeleteButton onConfirm={() => { dispatch({ type: 'deleteStakeholder', id: draft.id }); onClose(); toast('Stakeholder deleted') }} />}
        <div className="r">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">{isNew ? 'Add stakeholder' : 'Save'}</button>
        </div>
      </>}
    >
      <div className="fgrid">
        <Field label="Name"><input className="input" value={draft.name} placeholder="Person, team or group" onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Role"><input className="input" value={draft.role} placeholder="e.g. Sponsor, Head of support" onChange={(e) => set('role', e.target.value)} /></Field>
        <Field label="Contact" full><input className="input" value={draft.contact} placeholder="Email, phone or channel" onChange={(e) => set('contact', e.target.value)} /></Field>
        <Field label="Influence">
          <select className="input" value={draft.influence} onChange={(e) => set('influence', e.target.value as Impact)}>
            {IMPACTS.map(([v]) => <option key={v} value={v}>{v[0].toUpperCase() + v.slice(1)}</option>)}
          </select>
        </Field>
        <Field label="Interest">
          <select className="input" value={draft.interest} onChange={(e) => set('interest', e.target.value as Impact)}>
            {IMPACTS.map(([v]) => <option key={v} value={v}>{v[0].toUpperCase() + v.slice(1)}</option>)}
          </select>
        </Field>
        <p className="note full"><b>{ENGAGEMENT[eng].label}.</b> {ENGAGEMENT[eng].hint}</p>
        {picker('owns', 'Owns', 'Tasks and milestones they are accountable for. Add anything else they own below, one per line.', 'ownsOther', 'Other things they own, one per line (e.g. Marketing budget)')}
        {picker('affectedBy', 'Affected by', 'Tasks and milestones whose changes or completion they need to hear about. A parent task covers its subtasks. Add anything outside the plan below, one per line.', 'affectedOther', 'Other things that affect them, one per line (e.g. New pricing policy)')}
        <Field label="Notes" full><textarea className="input" value={draft.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
      </div>
      <FormError message={error} />
    </Modal>
  )
}
