import { useState } from 'react'
import type { Dispatch } from 'react'
import { money, parseMoney, refLabel } from '../lib/budget'
import { changeId, changeTotals, costText, daysText, daysWaiting, describeEvent, impactText, kindName, nextChangeNum, orderChanges, statusName } from '../lib/changes'
import type { ChangeTotals } from '../lib/changes'
import { formatDay, fromDay, isValidDate, toDay, today } from '../lib/dates'
import { outline } from '../lib/plan'
import { makeId } from '../lib/storage'
import { CHANGE_KINDS, CHANGE_STATUSES } from '../lib/types'
import type { ChangeRequest, ChangeStatus, Project } from '../lib/types'
import type { Action } from '../state/reducer'
import { DeleteButton, Field, FormError, Modal } from './Modal'
import { openOnRowClick } from './rowClick'

const longDay = (d: string) => formatDay(toDay(d), { month: 'short', day: 'numeric', year: 'numeric' })
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function ChangeStatusPill({ status }: { status: ChangeStatus }) {
  return <span className={`cr-status ${status}`}>{statusName(status)}</span>
}

/** Waiting, approved and rejected, with what each adds up to. */
export function ChangeFigures({ t }: { t: ChangeTotals }) {
  return (
    <dl className="dash-figures">
      <div>
        <dt>Waiting</dt>
        <dd className={t.proposed.count ? 'warn' : ''}>{t.proposed.count}<small>{t.proposed.count ? impactText(t.proposed) : 'none to decide'}</small></dd>
      </div>
      <div>
        <dt>Approved</dt>
        <dd>{t.approved.count}<small>{t.approved.count ? impactText(t.approved) : 'none yet'}</small></dd>
      </div>
      <div>
        <dt>Rejected</dt>
        <dd>{t.rejected.count}<small>{t.rejected.count ? `${impactText(t.rejected)} avoided` : 'none'}</small></dd>
      </div>
    </dl>
  )
}

type Show = ChangeStatus | 'all'

interface LogProps {
  project: Project
  onEdit: (change?: ChangeRequest) => void
  asOf?: number
}

/**
 * The change request log: each proposed change to scope, schedule or budget,
 * its impact, and the decision on it. Waiting ones come first.
 */
export function ChangeLog({ project, onEdit, asOf = today() }: LogProps) {
  const [show, setShow] = useState<Show>('all')
  const [query, setQuery] = useState('')
  const all = orderChanges(project.changes)
  const totals = changeTotals(project.changes)
  const taskName = new Map(project.tasks.map((t) => [t.id, t.name.trim() || 'Untitled']))
  const lineOf = new Map((project.budget ?? []).map((l) => [l.id, l]))

  if (!all.length) {
    return (
      <div className="blank">
        <h2>No change requests yet</h2>
        <p>Log each proposed change to scope, schedule or budget with what it would cost and how far it would move the finish. Approving one can add its cost to a budget line and save a new baseline, so you always have a record of why the plan moved.</p>
        <button className="btn primary" onClick={() => onEdit()}>Raise the first change request</button>
      </div>
    )
  }

  const q = query.trim().toLowerCase()
  const shown = all
    .filter((c) => show === 'all' || c.status === show)
    .filter((c) => !q || [changeId(c), c.title, c.description, c.requester, c.decidedBy ?? '', c.decision ?? '', kindName(c.kind)].join(' ').toLowerCase().includes(q))
  const count = (s: Show) => (s === 'all' ? all.length : all.filter((c) => c.status === s).length)
  const moved = totals.approved

  return (
    <>
      <section className={`budget-summary cr-summary${totals.proposed.count ? ' near' : ''}`} aria-label="Change request totals">
        <ChangeFigures t={totals} />
        <p className="budget-verdict">
          {moved.count
            ? `Approved changes have added ${money(moved.cost)} to the budget and moved the finish by ${daysText(moved.days).replace('no change', '0 days')}.`
            : 'No changes approved yet.'}
          {totals.proposed.count > 0 && ` ${plural(totals.proposed.count, 'change')} waiting for a decision.`}
        </p>
      </section>
      <div className="filters" role="search" aria-label="Change request filters">
        <div className="seg" role="group" aria-label="Show">
          {(['all', ...CHANGE_STATUSES.map(([s]) => s)] as Show[]).map((s) => (
            <button key={s} aria-pressed={show === s} onClick={() => setShow(s)}>
              {s === 'all' ? 'All' : statusName(s)} <span className="seg-n">{count(s)}</span>
            </button>
          ))}
        </div>
        <input className="input filter" type="search" placeholder="Filter changes" aria-label="Filter change requests" value={query} onChange={(e) => setQuery(e.target.value)} />
        {(q || show !== 'all') && <button className="btn ghost small" onClick={() => { setQuery(''); setShow('all') }}>Clear filters</button>}
      </div>
      <div className="risks budget-wrap">
        <table className="risk-table budget-table cr-table" aria-label="Change requests">
          <thead>
            <tr>
              <th className="cr-id">ID</th>
              <th className="cr-what">Change</th>
              <th className="cr-kind">Type</th>
              <th className="cr-who">Requested</th>
              <th className="b-num" title="Extra cost if approved; negative is a saving">Cost</th>
              <th className="b-num" title="Working days the finish moves if approved">Schedule</th>
              <th className="cr-decision">Decision</th>
              <th className="r-actions"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((c) => {
              const line = c.line ? lineOf.get(c.line) : undefined
              const waiting = daysWaiting(c, asOf)
              return (
                <tr key={c.id} data-id={c.id} className={`cr-row clickable ${c.status}`} onClick={openOnRowClick(() => onEdit(c))}>
                  <td className="cr-id mono">{changeId(c)}</td>
                  <td className="cr-what">
                    <button className="sh-name" onClick={() => onEdit(c)}>{c.title.trim() || 'Untitled change'}</button>
                    {c.description.trim() && <div className="sh-notes">{c.description.trim()}</div>}
                    {(c.tasks?.length || line) && (
                      <div className="cr-links">
                        {c.tasks?.length ? <span>Affects {c.tasks.map((id) => taskName.get(id)).join(', ')}</span> : null}
                        {line && <span>Charged to {refLabel(line)}</span>}
                      </div>
                    )}
                  </td>
                  <td className="cr-kind">{kindName(c.kind)}</td>
                  <td className="cr-who">
                    {c.requester.trim() || <span className="note">–</span>}
                    <div className="b-kind">{longDay(c.raised)}</div>
                  </td>
                  <td className={`b-num mono${c.cost > 0 ? ' up' : c.cost < 0 ? ' down' : ''}`}>{c.cost ? costText(c.cost) : '–'}</td>
                  <td className={`b-num mono${c.days > 0 ? ' up' : c.days < 0 ? ' down' : ''}`}>{c.days ? daysText(c.days) : '–'}</td>
                  <td className="cr-decision">
                    <ChangeStatusPill status={c.status} />
                    <div className="b-kind">
                      {c.status === 'proposed'
                        ? `Waiting ${plural(waiting, 'day')}`
                        : `${c.decided ? longDay(c.decided) : ''}${c.decidedBy ? ` · ${c.decidedBy}` : ''}`}
                    </div>
                    {c.applied && (c.applied.budget || c.applied.baseline) && (
                      <div className="b-kind cr-applied">
                        {[c.applied.budget && `${costText(c.applied.budget.amount)} to ${c.applied.budget.ref || 'budget'}`, c.applied.baseline && `baseline “${c.applied.baseline}”`].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </td>
                  <td className="r-actions">
                    <button className="btn ghost small row-edit" onClick={() => onEdit(c)} aria-label={`${c.status === 'proposed' ? 'Decide' : 'Edit'} ${changeId(c)}`} title={c.status === 'proposed' ? 'Approve, reject or edit this change' : 'Edit this change'}>{c.status === 'proposed' ? 'Decide' : 'Edit'}</button>
                  </td>
                </tr>
              )
            })}
            {!shown.length && <tr><td colSpan={8} className="note">No change requests match these filters.</td></tr>}
          </tbody>
        </table>
        <div className="g-add">
          <button className="btn ghost small" onClick={() => onEdit()}>+ Raise change request</button>
        </div>
      </div>
    </>
  )
}

interface DialogProps {
  project: Project
  change?: ChangeRequest
  /** Fills in a new change request, e.g. from a schedule what-if. */
  preset?: Partial<ChangeRequest>
  dispatch: Dispatch<Action>
  onClose: () => void
  toast: (message: string) => void
  /** Today, as YYYY-MM-DD; tests fix it. */
  todayDate?: string
}

/** Raises a change request, edits one, or approves, rejects or reopens it. */
export function ChangeDialog({ project, change, preset, dispatch, onClose, toast, todayDate = fromDay(today()) }: DialogProps) {
  const isNew = !change
  const [draft, setDraft] = useState<ChangeRequest>(() => change ?? {
    id: makeId(), num: nextChangeNum(project.changes), title: '', kind: 'scope', description: '', requester: '',
    raised: todayDate, cost: 0, days: 0, status: 'proposed', ...preset,
  })
  const [cost, setCost] = useState(draft.cost ? String(draft.cost) : '')
  const [days, setDays] = useState(draft.days ? String(draft.days) : '')
  const [by, setBy] = useState('')
  const [note, setNote] = useState('')
  const line = draft.line ? project.budget?.find((l) => l.id === draft.line) : undefined
  const [toBudget, setToBudget] = useState(true)
  const [rebaseline, setRebaseline] = useState(() => !!draft.days && project.tasks.length > 0)
  const [error, setError] = useState('')
  const set = <K extends keyof ChangeRequest>(k: K, v: ChangeRequest[K]) => setDraft((d) => ({ ...d, [k]: v }))
  const rows = outline(project.tasks)
  const parsedCost = parseMoney(cost || '0')
  const parsedDays = /^\s*[+-]?\d+\s*$/.test(days || '0') ? Number(days || '0') : null

  const toggle = (id: string, on: boolean) => setDraft((d) => {
    const tasks = on ? [...(d.tasks ?? []).filter((x) => x !== id), id] : (d.tasks ?? []).filter((x) => x !== id)
    const { tasks: _, ...rest } = d
    return tasks.length ? { ...rest, tasks } : rest
  })

  /** The draft as it would be saved, or null with an error shown. */
  const checked = (): ChangeRequest | null => {
    if (!draft.title.trim()) { setError('Give the change a short title.'); return null }
    if (parsedCost === null) { setError('Cost must be an amount, like 4500 or -1,200 for a saving.'); return null }
    if (parsedDays === null) { setError('Schedule impact must be a whole number of working days, like 3 or -2.'); return null }
    if (!isValidDate(draft.raised)) { setError('Pick the day it was raised.'); return null }
    const { line: _l, ...rest } = draft
    return { ...rest, title: draft.title.trim(), description: draft.description.trim(), requester: draft.requester.trim(), cost: parsedCost, days: parsedDays, ...(draft.line ? { line: draft.line } : {}) }
  }

  const save = () => {
    const next = checked()
    if (!next) return
    dispatch({ type: 'saveChange', change: next, on: todayDate })
    if (isNew) toast(`${changeId(next)} raised`)
    onClose()
  }

  const decide = (status: ChangeStatus) => {
    const next = checked()
    if (!next) return
    if (status !== 'proposed' && !by.trim()) return setError(`Enter who ${status === 'approved' ? 'approved' : 'rejected'} it.`)
    const approving = status === 'approved'
    dispatch({
      type: 'batch',
      actions: [
        { type: 'saveChange', change: next, on: todayDate },
        {
          type: 'decideChange', id: next.id, status, on: todayDate, by, note,
          budget: approving && toBudget && !!line && !!next.cost,
          ...(approving && rebaseline ? { rebaseline: { id: makeId(), archiveId: makeId() } } : {}),
        },
      ],
    })
    toast(status === 'proposed' ? `${changeId(next)} reopened` : `${changeId(next)} ${status}`)
    onClose()
  }

  const decided = !isNew && change!.status !== 'proposed'

  return (
    <Modal
      title={isNew ? 'New change request' : <>{changeId(draft)} <ChangeStatusPill status={change!.status} /></>}
      className="wide"
      onClose={onClose}
      onSubmit={save}
      footer={<>
        {!isNew && <DeleteButton onConfirm={() => { dispatch({ type: 'deleteChange', id: draft.id }); onClose(); toast('Change request deleted') }} />}
        <div className="r">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          {!isNew && !decided && <>
            <button type="button" className="btn" onClick={() => decide('rejected')}>Reject</button>
            <button type="button" className="btn approve" onClick={() => decide('approved')}>Approve</button>
          </>}
          {decided && <button type="button" className="btn" onClick={() => decide('proposed')} title="Back to waiting for a decision. Takes back any budget it added.">Reopen</button>}
          <button className="btn primary">{isNew ? 'Raise change request' : 'Save'}</button>
        </div>
      </>}
    >
      <div className="fgrid">
        <Field label="Title" full>
          <input className="input" value={draft.title} placeholder="e.g. Add a store locator page" onChange={(e) => set('title', e.target.value)} />
        </Field>
        <Field label="Type">
          <select className="input" value={draft.kind} onChange={(e) => set('kind', e.target.value as ChangeRequest['kind'])}>
            {CHANGE_KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Requested by">
          <input className="input" value={draft.requester} placeholder="Who asked for it" onChange={(e) => set('requester', e.target.value)} />
        </Field>
        <Field label="Raised on">
          <input className="input" type="date" value={draft.raised} onChange={(e) => set('raised', e.target.value)} />
        </Field>
        <Field label="Cost impact ($)">
          <input className="input mono" inputMode="decimal" value={cost} placeholder="0" title="Extra cost if approved. Use a minus sign for a saving." onChange={(e) => setCost(e.target.value)} />
        </Field>
        <Field label="Schedule impact (working days)">
          <input className="input mono" inputMode="numeric" value={days} placeholder="0" title="How many working days the finish moves if approved. Negative brings it in." onChange={(e) => setDays(e.target.value)} />
        </Field>
        <Field label="Charge to budget line">
          <select className="input" value={draft.line ?? ''} onChange={(e) => set('line', e.target.value || undefined)}>
            <option value="">None</option>
            {(project.budget ?? []).map((l) => <option key={l.id} value={l.id}>{refLabel(l)}{l.vendor.trim() ? ` · ${l.vendor.trim()}` : ''}</option>)}
          </select>
        </Field>
        <Field label="Description" full>
          <textarea className="input" value={draft.description} placeholder="What would change, and why" onChange={(e) => set('description', e.target.value)} />
        </Field>
        <fieldset className="field full">
          <legend>Affects</legend>
          <span className="note">Optional: the tasks this change touches.</span>
          {rows.length ? (
            <div className="sh-pick">
              {rows.map(({ task, depth }) => (
                <label key={task.id} className={`sh-pick-row${depth ? ' sub' : ''}`}>
                  <input type="checkbox" checked={!!draft.tasks?.includes(task.id)} onChange={(e) => toggle(task.id, e.target.checked)} />
                  <span>{task.milestone ? '◆ ' : ''}{task.name || 'Untitled'}</span>
                  <span className="mono note">{formatDay(toDay(task.end))}</span>
                </label>
              ))}
            </div>
          ) : <span className="note">Add tasks to the plan to link them here.</span>}
        </fieldset>

        {!isNew && !decided && (
          <fieldset className="field full cr-decide">
            <legend>Decision</legend>
            <div className="fgrid">
              <Field label="Decided by">
                <input className="input" value={by} placeholder="Who approves or rejects it" onChange={(e) => setBy(e.target.value)} />
              </Field>
              <Field label="Reason or conditions (optional)">
                <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
            </div>
            <span className="note">When you approve it:</span>
            <label className="report-check" title={line ? '' : 'Pick a budget line above to charge the cost to'}>
              <input type="checkbox" checked={toBudget && !!line && !!parsedCost} disabled={!line || !parsedCost} onChange={(e) => setToBudget(e.target.checked)} />
              {line && parsedCost
                ? ` ${parsedCost > 0 ? 'Add' : 'Take'} ${money(Math.abs(parsedCost))} ${parsedCost > 0 ? 'to' : 'off'} ${refLabel(line)}'s approved amount (${money(line.approved)} → ${money(Math.max(0, line.approved + parsedCost))})`
                : ' Change the approved amount of a budget line (pick one above, with a cost)'}
            </label>
            <label className="report-check">
              <input type="checkbox" checked={rebaseline} disabled={!project.tasks.length} onChange={(e) => setRebaseline(e.target.checked)} />
              {` Save today's plan as a new baseline, “After ${changeId(draft)}”${project.baseline ? ', keeping the current one to switch back to' : ''}`}
            </label>
            <span className="note">Update the plan for this change first, so the new baseline includes it and the move isn't counted as slip.</span>
          </fieldset>
        )}

        {decided && (
          <div className="full cr-decided">
            <p><b>{statusName(change!.status)}</b>{change!.decided ? ` on ${longDay(change!.decided)}` : ''}{change!.decidedBy ? ` by ${change!.decidedBy}` : ''}.{change!.decision ? ` ${change!.decision}` : ''}</p>
            {change!.applied?.budget && <p className="note">Added {costText(change!.applied.budget.amount)} to {change!.applied.budget.ref || 'its budget line'}'s approved amount.</p>}
            {change!.applied?.baseline && <p className="note">Saved the baseline “{change!.applied.baseline}”.</p>}
          </div>
        )}

        {!isNew && !!change!.history?.length && (
          <div className="full">
            <span className="note">History</span>
            <ul className="history-list">
              {change!.history.map((e, i) => <li key={i}><span className="mono">{longDay(e.on)}</span> {describeEvent(e)}</li>)}
            </ul>
          </div>
        )}
      </div>
      <FormError message={error} />
    </Modal>
  )
}

interface CardProps {
  project: Project
  asOf: number
  onOpen: () => void
  onOpenChange: (change: ChangeRequest) => void
}

/** Dashboard card: what's waiting for a decision, and what approved changes have added. */
export function ChangeCard({ project, asOf, onOpen, onOpenChange }: CardProps) {
  const t = changeTotals(project.changes)
  const waiting = orderChanges(project.changes).filter((c) => c.status === 'proposed')
  return (
    <section className="dash-card" aria-labelledby="dash-changes">
      <header>
        <h2 id="dash-changes">Change requests{waiting.length > 0 && <span className="n">{waiting.length}</span>}</h2>
        <button className="btn ghost small" onClick={onOpen}>Open change log</button>
      </header>
      {project.changes?.length ? (
        <>
          <div className="dash-budget-head">
            <span>Approved: <b>{t.approved.count}</b>{t.approved.count ? ` (${impactText(t.approved)})` : ''}</span>
            <span>Rejected: <b>{t.rejected.count}</b></span>
          </div>
          {waiting.length ? (
            <ul className="dash-list">
              {waiting.slice(0, 4).map((c) => (
                <li key={c.id}>
                  <button className="dash-row" onClick={() => onOpenChange(c)}>
                    <span className="what">
                      <span className="nm"><span className="mono k">{changeId(c)}</span> {c.title.trim() || 'Untitled change'}</span>
                      <small>{impactText(c)}{c.requester.trim() ? ` · ${c.requester.trim()}` : ''}</small>
                    </span>
                    <span className="when">
                      <ChangeStatusPill status={c.status} />
                      <small>waiting {plural(daysWaiting(c, asOf), 'day')}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="note">Nothing waiting for a decision.</p>}
          {waiting.length > 4 && <p className="note">…and {waiting.length - 4} more.</p>}
        </>
      ) : <p className="note">No change requests. Log changes to scope, schedule or budget on the Changes tab.</p>}
    </section>
  )
}
