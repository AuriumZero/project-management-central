import { useMemo, useState } from 'react'
import type { Dispatch } from 'react'
import { flagText, invoicedText, verdict, isFlagged, isNoted, money, parseMoney, programBudget, projectBudget, refKey, shareText, totals } from '../lib/budget'
import type { BudgetState, BudgetTotals } from '../lib/budget'
import { formatDay, toDay } from '../lib/dates'
import { outline } from '../lib/plan'
import { makeId } from '../lib/storage'
import { BUDGET_KINDS } from '../lib/types'
import type { AppState, BudgetLine, Project } from '../lib/types'
import type { Action } from '../state/reducer'
import { DeleteButton, Field, FormError, Modal } from './Modal'
import { Cell } from './Cell'
import { changeId, costText } from '../lib/changes'
import { ProgramEarnedValue } from './EarnedValue'
import { today } from '../lib/dates'
import { openOnRowClick } from './rowClick'

export const kindName = (kind: BudgetLine['kind']) => (kind === 'io' ? 'IO' : 'PO')

/**
 * How much of the approved amount is spent (dark) and committed (light). Past
 * the approved amount, the bar fills red.
 */
export function BudgetBar({ t, label }: { t: BudgetTotals; label?: string }) {
  const base = Math.max(t.approved, t.used, 1)
  const pct = (n: number) => `${Math.min(100, (n / base) * 100)}%`
  return (
    <span
      className={`budget-bar ${t.state}`}
      role="img"
      aria-label={label ?? `${money(t.spent)} spent and ${money(t.committed)} committed of ${money(t.approved)} approved`}
    >
      <i className="spent" style={{ width: pct(t.spent) }} />
      <i className="committed" style={{ width: pct(t.committed) }} />
      {t.used > t.approved && t.approved > 0 && <b className="limit" style={{ left: pct(t.approved) }} />}
    </span>
  )
}

const FLAG_NAMES: Partial<Record<BudgetState, string>> = { over: 'Over', unfunded: 'Unfunded', full: 'Fully committed', near: 'Close' }

/** A small flag: red for lines that need attention, neutral for fully committed or close. */
export function BudgetFlag({ state }: { state: BudgetState }) {
  if (!isFlagged(state) && !isNoted(state)) return null
  return <span className={`flag budget-flag ${state}`}>{FLAG_NAMES[state]}</span>
}

/** The Used cell: bar and share, `40% invoiced`, and a flag with a few words when there is one. */
function UsedCell({ t }: { t: BudgetTotals }) {
  return <>
    <span className="b-used-row">
      <BudgetBar t={t} />
      <span className="mono">{shareText(t)}</span>
    </span>
    {t.invoiced !== null && <span className="b-invoiced note">{invoicedText(t)}</span>}
    {(isFlagged(t.state) || isNoted(t.state)) && <span className="b-flag-row"><BudgetFlag state={t.state} />{t.state !== 'full' && ` ${flagText(t)}`}</span>}
  </>
}

/** Approved, committed, spent and left, side by side. */
export function BudgetFigures({ t }: { t: BudgetTotals }) {
  return (
    <dl className="dash-figures budget-figures">
      <div><dt>Approved</dt><dd>{money(t.approved)}</dd></div>
      <div><dt>Spent</dt><dd>{money(t.spent)}{t.invoiced !== null && <small>{invoicedText(t)}</small>}</dd></div>
      <div><dt>Committed</dt><dd>{money(t.committed)}</dd></div>
      <div>
        <dt>{t.remaining < 0 ? 'Over by' : 'Remaining'}</dt>
        <dd className={t.remaining < 0 ? 'late' : ''}>{money(Math.abs(t.remaining))}<small>{t.share === null ? 'nothing approved' : `${shareText(t)} used`}</small></dd>
      </div>
    </dl>
  )
}

type SortKey = 'ref' | 'approved' | 'remaining' | 'used'
interface Sort { key: SortKey; dir: 1 | -1 }

const COLUMNS: { key?: SortKey; cls: string; label: string; title?: string }[] = [
  { key: 'ref', cls: 'b-ref', label: 'IO / PO' },
  { cls: 'b-vendor', label: 'Vendor / description' },
  { key: 'approved', cls: 'b-num', label: 'Approved' },
  { cls: 'b-num', label: 'Committed', title: 'Raised but not yet invoiced or paid' },
  { cls: 'b-num', label: 'Spent', title: 'Invoiced or paid' },
  { key: 'remaining', cls: 'b-num', label: 'Remaining', title: 'Approved less spent and committed' },
  { key: 'used', cls: 'b-used', label: 'Used', title: 'Spent and committed as a share of approved' },
  { cls: 'b-tasks', label: 'Pays for' },
]

interface BudgetViewProps {
  project: Project
  /** The whole file, to say which numbers other projects share. */
  program?: AppState
  onEdit: (line?: BudgetLine) => void
  /** Saves edits typed straight into the table. Without it the table is read-only. */
  dispatch?: Dispatch<Action>
  toast?: (message: string) => void
}

type Amount = 'approved' | 'committed' | 'spent'
const AMOUNT_NAMES: Record<Amount, string> = { approved: 'Approved', committed: 'Committed', spent: 'Spent' }

/**
 * A project's budget: one line per IO or PO number, with what's approved,
 * committed and spent, and a flag on lines that are over or close.
 */
export function BudgetView({ project, program, onEdit, dispatch, toast }: BudgetViewProps) {
  const [query, setQuery] = useState('')
  const [flaggedOnly, setFlaggedOnly] = useState(false)
  const [sort, setSort] = useState<Sort | null>(null)
  const budget = projectBudget(project)
  const rows = outline(project.tasks)
  const taskName = new Map(rows.map((r) => [r.task.id, r.task.name.trim() || 'Untitled']))
  // Which other projects use the same number.
  const sharedWith = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const p of program?.projects ?? []) {
      if (p.id === project.id) continue
      for (const l of p.budget ?? []) {
        const k = refKey(l.ref)
        if (k) map.set(k, [...new Set([...(map.get(k) ?? []), p.key])])
      }
    }
    return map
  }, [program, project.id])

  const q = query.trim().toLowerCase()
  const shown = budget.lines
    .filter((x) => !flaggedOnly || isFlagged(x.totals.state))
    .filter((x) => !q || [x.line.ref, x.line.vendor, x.line.notes ?? '', kindName(x.line.kind)].join(' ').toLowerCase().includes(q))
  if (sort) {
    const val = (x: typeof shown[number]) => sort.key === 'ref' ? 0 : sort.key === 'used' ? (x.totals.share ?? (x.totals.used > 0 ? Infinity : -1)) : x.totals[sort.key]
    shown.sort((a, b) => sort.dir * (sort.key === 'ref' ? a.line.ref.localeCompare(b.line.ref, undefined, { numeric: true }) : val(a) - val(b)))
  }
  const sortBy = (key: SortKey) => setSort((s) => {
    const first = key === 'ref' || key === 'remaining' ? 1 : -1
    return s?.key !== key ? { key, dir: first } : s.dir === first ? { key, dir: -first as 1 | -1 } : null
  })
  const shownTotals = totals(shown.map((x) => x.line))

  // Typing in a cell saves that one field as its own undo step.
  const saveAmount = (line: BudgetLine, key: Amount, text: string) => {
    const n = parseMoney(text.trim() || '0')
    if (n === null) return toast?.(`${AMOUNT_NAMES[key]} must be a number, like 12500 or 12,500.00.`)
    if (n < 0) return toast?.('Amounts can’t be negative. Enter a credit as a lower spent amount.')
    if (n !== line[key]) dispatch?.({ type: 'saveBudgetLine', line: { ...line, [key]: n } })
  }
  const amountCell = (line: BudgetLine, key: Amount) => dispatch
    ? <Cell className="mono b-cell" inputMode="decimal" value={money(line[key])} label={`${AMOUNT_NAMES[key]} for ${line.ref.trim() || 'line'}`} onCommit={(v) => saveAmount(line, key, v)} />
    : money(line[key])
  const flagged = budget.lines.filter((x) => isFlagged(x.totals.state)).length

  if (!budget.lines.length) {
    return (
      <div className="blank">
        <h2>No budget yet</h2>
        <p>Add a line for each IO or PO number this project is funded from, with the amount approved and what's been committed and spent. Lines that go over, or come within 10%, are flagged. In a program, lines with the same number in different projects add up to one.</p>
        <button className="btn primary" onClick={() => onEdit()}>Add the first budget line</button>
      </div>
    )
  }

  return (
    <>
      <section className={`budget-summary ${budget.totals.state}`} aria-label="Budget totals">
        <BudgetFigures t={budget.totals} />
        <div className="budget-summary-bar">
          <BudgetBar t={budget.totals} />
          <span className="budget-legend" aria-hidden="true"><i className="spent" />Spent <i className="committed" />Committed <i className="left" />Remaining</span>
        </div>
        <p className={`budget-verdict ${budget.totals.state}`}>
          {flagged
            ? <button className="link-btn attention" onClick={() => setFlaggedOnly(true)} title="Show only the lines over budget or with nothing approved">{`${flagged} line${flagged === 1 ? ' needs' : 's need'} attention.`}</button>
            : budget.totals.state === 'empty' ? 'No amounts entered yet.' : 'Every line is within budget.'}
        </p>
      </section>
      <div className="filters" role="search" aria-label="Budget filters">
        <input className="input filter" type="search" placeholder="Filter lines" aria-label="Filter budget lines" value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="report-check">
          <input type="checkbox" checked={flaggedOnly} onChange={(e) => setFlaggedOnly(e.target.checked)} /> Only over budget
        </label>
        {(q || flaggedOnly) && <button className="btn ghost small" onClick={() => { setQuery(''); setFlaggedOnly(false) }}>Clear filters</button>}
        {dispatch && <span className="note b-hint">Click an amount to change it, or Edit for every field.</span>}
      </div>
      <div className="risks budget-wrap">
        <table className="risk-table budget-table" aria-label="Budget lines">
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th key={c.label} className={c.cls} title={c.title} aria-sort={c.key && sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                  {c.key ? (
                    <button className="sort" onClick={() => sortBy(c.key!)}>
                      {c.label}
                      <span className="sort-mark" aria-hidden="true">{sort?.key === c.key ? (sort.dir === 1 ? '▲' : '▼') : ''}</span>
                    </button>
                  ) : c.label}
                </th>
              ))}
              <th className="r-actions"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ line, totals: t }) => {
              const others = sharedWith.get(refKey(line.ref))
              return (
                <tr key={line.id} data-id={line.id} className={`clickable${isFlagged(t.state) ? ` b-flagged ${t.state}` : ''}`} onClick={openOnRowClick(() => onEdit(line))}>
                  <td className="b-ref">
                    <button className="sh-name" onClick={() => onEdit(line)}>{line.ref.trim() || 'No number'}</button>
                    <div className="b-kind">{kindName(line.kind)}{others && <span title={`The same number funds ${others.join(', ')} too`}> · shared with {others.join(', ')}</span>}</div>
                  </td>
                  <td className="b-vendor">
                    {line.vendor.trim() || <span className="note">–</span>}
                    {line.notes?.trim() && <div className="sh-notes">{line.notes.trim()}</div>}
                  </td>
                  <td className="b-num mono">{amountCell(line, 'approved')}</td>
                  <td className="b-num mono">{amountCell(line, 'committed')}</td>
                  <td className="b-num mono">{amountCell(line, 'spent')}</td>
                  <td className={`b-num mono${t.remaining < 0 ? ' late' : ''}`}>{money(t.remaining)}</td>
                  <td className="b-used"><UsedCell t={t} /></td>
                  <td className="b-tasks">
                    {line.tasks?.length
                      ? <ul className="sh-items">{line.tasks.map((id) => <li key={id} className="sh-item"><span className="sh-item-name">{taskName.get(id)}</span></li>)}</ul>
                      : <span className="note">–</span>}
                  </td>
                  <td className="r-actions">
                    <button className="btn ghost small b-edit row-edit" onClick={() => onEdit(line)} aria-label={`Edit ${line.ref}`} title="Edit every field: number, type, vendor, amounts, tasks and notes">Edit</button>
                  </td>
                </tr>
              )
            })}
            {!shown.length && (
              <tr><td colSpan={COLUMNS.length + 1} className="note">No budget lines match these filters.</td></tr>
            )}
          </tbody>
          {shown.length > 0 && (
            <tfoot>
              <tr>
                <th colSpan={2} scope="row">{shown.length === budget.lines.length ? 'Total' : `Total of ${shown.length} shown`}</th>
                <td className="b-num mono">{money(shownTotals.approved)}</td>
                <td className="b-num mono">{money(shownTotals.committed)}</td>
                <td className="b-num mono">{money(shownTotals.spent)}</td>
                <td className={`b-num mono${shownTotals.remaining < 0 ? ' late' : ''}`}>{money(shownTotals.remaining)}</td>
                <td className="b-used"><UsedCell t={shownTotals} /></td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
        <div className="g-add">
          <button className="btn ghost small" onClick={() => onEdit()}>+ Add budget line</button>
        </div>
      </div>
    </>
  )
}

interface DialogProps {
  project: Project
  program?: AppState
  line?: BudgetLine
  dispatch: Dispatch<Action>
  onClose: () => void
  toast: (message: string) => void
}

const amountText = (n: number) => (n ? String(n) : '')

/** Adds or edits a budget line: its IO/PO number, amounts and the tasks it pays for. */
export function BudgetLineDialog({ project, program, line, dispatch, onClose, toast }: DialogProps) {
  const isNew = !line
  const [draft, setDraft] = useState<BudgetLine>(() => line ?? { id: makeId(), ref: '', kind: 'po', vendor: '', approved: 0, committed: 0, spent: 0 })
  const [amounts, setAmounts] = useState({ approved: amountText(draft.approved), committed: amountText(draft.committed), spent: amountText(draft.spent) })
  const [error, setError] = useState('')
  const set = <K extends keyof BudgetLine>(k: K, v: BudgetLine[K]) => setDraft((d) => ({ ...d, [k]: v }))
  const rows = outline(project.tasks)

  // Numbers already used in other projects of the program, to pick from.
  const known = useMemo(() => {
    const map = new Map<string, { line: BudgetLine; keys: string[] }>()
    for (const p of program?.projects ?? []) {
      if (p.id === project.id) continue
      for (const l of p.budget ?? []) {
        const k = refKey(l.ref)
        if (!k) continue
        const had = map.get(k)
        map.set(k, { line: had?.line ?? l, keys: [...new Set([...(had?.keys ?? []), p.key])] })
      }
    }
    return map
  }, [program, project.id])
  const elsewhere = known.get(refKey(draft.ref))
  // Approved change requests that raised this line's approved amount.
  const raisedBy = isNew ? [] : (project.changes ?? []).filter((c) => c.status === 'approved' && c.applied?.budget?.line === draft.id)

  const parsed = {
    approved: parseMoney(amounts.approved || '0'),
    committed: parseMoney(amounts.committed || '0'),
    spent: parseMoney(amounts.spent || '0'),
  }
  const valid = parsed.approved !== null && parsed.committed !== null && parsed.spent !== null
  const preview = valid ? totals([{ approved: parsed.approved!, committed: parsed.committed!, spent: parsed.spent! }]) : null

  const onRef = (ref: string) => setDraft((d) => {
    const match = known.get(refKey(ref))
    // Picking a number another project uses fills in its type and vendor.
    return match && !d.vendor.trim() ? { ...d, ref, kind: match.line.kind, vendor: match.line.vendor } : { ...d, ref }
  })

  const toggle = (id: string, on: boolean) => setDraft((d) => {
    const tasks = on ? [...(d.tasks ?? []).filter((x) => x !== id), id] : (d.tasks ?? []).filter((x) => x !== id)
    const { tasks: _, ...rest } = d
    return tasks.length ? { ...rest, tasks } : rest
  })

  const save = () => {
    if (!draft.ref.trim()) return setError('Enter the IO or PO number.')
    if (!valid) return setError('Amounts must be numbers, like 12500 or 12,500.00.')
    if (parsed.approved! < 0 || parsed.committed! < 0 || parsed.spent! < 0) return setError('Amounts can’t be negative. Enter a credit as a lower spent amount.')
    const notes = draft.notes?.trim()
    const { notes: _, ...rest } = draft
    const next: BudgetLine = { ...rest, ref: draft.ref.trim(), vendor: draft.vendor.trim(), approved: parsed.approved!, committed: parsed.committed!, spent: parsed.spent!, ...(notes ? { notes } : {}) }
    dispatch({ type: 'saveBudgetLine', line: next })
    onClose()
  }

  const amountField = (key: keyof typeof amounts, label: string, hint: string) => (
    <Field label={label}>
      <input className="input mono" inputMode="decimal" value={amounts[key]} placeholder="0" title={hint} onChange={(e) => setAmounts((a) => ({ ...a, [key]: e.target.value }))} />
    </Field>
  )

  return (
    <Modal
      title={isNew ? 'New budget line' : 'Edit budget line'}
      onClose={onClose}
      onSubmit={save}
      footer={<>
        {!isNew && <DeleteButton onConfirm={() => { dispatch({ type: 'deleteBudgetLine', id: draft.id }); onClose(); toast('Budget line deleted') }} />}
        <div className="r">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">{isNew ? 'Add line' : 'Save'}</button>
        </div>
      </>}
    >
      <div className="fgrid">
        <Field label="IO / PO number">
          <input className="input mono" value={draft.ref} placeholder="e.g. PO-40218" list="budget-refs" onChange={(e) => onRef(e.target.value)} />
        </Field>
        {known.size > 0 && (
          <datalist id="budget-refs">
            {[...known.values()].map(({ line: l, keys }) => <option key={l.id} value={l.ref.trim()}>{`${l.vendor.trim() || kindName(l.kind)} (${keys.join(', ')})`}</option>)}
          </datalist>
        )}
        <Field label="Type">
          <select className="input" value={draft.kind} onChange={(e) => set('kind', e.target.value as BudgetLine['kind'])}>
            {BUDGET_KINDS.map(([v, l]) => <option key={v} value={v}>{l === 'PO' ? 'PO (purchase order)' : 'IO (internal order)'}</option>)}
          </select>
        </Field>
        <Field label="Vendor or description" full>
          <input className="input" value={draft.vendor} placeholder="Who is paid, or what it's for" onChange={(e) => set('vendor', e.target.value)} />
        </Field>
        {elsewhere && (
          <p className="note full">{draft.ref.trim()} also funds {elsewhere.keys.join(', ')}. Enter this project's share here; the program's Budget tab adds the shares up.</p>
        )}
        {raisedBy.length > 0 && (
          <p className="note full b-raised">
            Approved includes {raisedBy.map((c) => `${costText(c.applied!.budget!.amount)} from ${changeId(c)}`).join(', ')}.
            {' '}Reopening {raisedBy.length === 1 ? 'that change request takes its amount' : 'one of those change requests takes its amount'} back off whatever you enter here.
          </p>
        )}
        {amountField('approved', 'Approved', 'The amount approved for this project on this number')}
        {amountField('committed', 'Committed', 'Raised but not yet invoiced or paid')}
        {amountField('spent', 'Spent', 'Invoiced or paid')}
        <p className={`note budget-preview ${preview?.state ?? ''}`} aria-live="polite">
          {preview ? verdict(preview) : 'Amounts must be numbers.'}
        </p>
        <fieldset className="field full">
          <legend>Pays for</legend>
          <span className="note">Optional: the tasks this money pays for. A parent task covers its subtasks.</span>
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
        <Field label="Notes" full><textarea className="input" value={draft.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></Field>
      </div>
      <FormError message={error} />
    </Modal>
  )
}

interface ProgramBudgetProps {
  state: AppState
  /** Opens a project on its Budget tab. */
  onOpenProject: (projectId: string) => void
}

/**
 * The program's budget, rolled up two ways: by project, and by IO/PO number
 * across projects, so a PO that funds several projects shows as one line.
 */
export function ProgramBudgetView({ state, onOpenProject, asOf = today() }: ProgramBudgetProps & { asOf?: number }) {
  const b = useMemo(() => programBudget(state), [state])
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const toggle = (key: string) => setOpen((s) => {
    const next = new Set(s)
    if (!next.delete(key)) next.add(key)
    return next
  })
  const flagged = b.byRef.filter((g) => isFlagged(g.totals.state)).length
  const pname = (p: Project) => p.name.trim() || 'Untitled project'

  if (!b.byRef.length) {
    return (
      <div className="blank">
        <h2>No budgets yet</h2>
        <p>Open a project and add its IO and PO lines on the Budget tab. They add up here by project and by number; a PO that funds several projects shows as one line.</p>
      </div>
    )
  }

  const nums = (t: BudgetTotals) => <>
    <td className="b-num mono">{money(t.approved)}</td>
    <td className="b-num mono">{money(t.committed)}</td>
    <td className="b-num mono">{money(t.spent)}</td>
    <td className={`b-num mono${t.remaining < 0 ? ' late' : ''}`}>{money(t.remaining)}</td>
    <td className="b-used"><UsedCell t={t} /></td>
  </>
  const head = <>
    <th className="b-num">Approved</th>
    <th className="b-num" title="Raised but not yet invoiced or paid">Committed</th>
    <th className="b-num" title="Invoiced or paid">Spent</th>
    <th className="b-num" title="Approved less spent and committed">Remaining</th>
    <th className="b-used">Used</th>
  </>

  return (
    <div className="program-budget">
      <section className={`budget-summary ${b.totals.state}`} aria-label="Program budget totals">
        <BudgetFigures t={b.totals} />
        <div className="budget-summary-bar">
          <BudgetBar t={b.totals} />
          <span className="budget-legend" aria-hidden="true"><i className="spent" />Spent <i className="committed" />Committed <i className="left" />Remaining</span>
        </div>
        <p className={`budget-verdict ${b.totals.state}`}>
          {b.byRef.length} IO/PO number{b.byRef.length === 1 ? '' : 's'}{b.shared ? `, ${b.shared} shared by more than one project` : ''}.
          {' '}{flagged ? `${flagged} need${flagged === 1 ? 's' : ''} attention.` : 'All within budget.'}
        </p>
      </section>

      <section className="dash-card" aria-labelledby="pb-projects">
        <header><h2 id="pb-projects">By project</h2></header>
        <div className="table-scroll">
          <table className="risk-table budget-table program-budget-table">
            <thead><tr><th className="b-vendor">Project</th><th className="b-lines">Lines</th>{head}</tr></thead>
            <tbody>
              {b.byProject.map(({ project, lines, totals: t }) => (
                <tr key={project.id} className={isFlagged(t.state) ? `b-flagged ${t.state}` : undefined}>
                  <td className="b-vendor">
                    <button className="link-btn" onClick={() => onOpenProject(project.id)}><span className="k mono">{project.key}</span> {pname(project)}</button>
                  </td>
                  <td className="b-lines mono">{lines || <span className="note">none</span>}</td>
                  {nums(t)}
                </tr>
              ))}
            </tbody>
            <tfoot><tr><th scope="row">Program</th><td className="b-lines mono">{b.byProject.reduce((n, p) => n + p.lines, 0)}</td>{nums(b.totals)}</tr></tfoot>
          </table>
        </div>
      </section>

      <section className="dash-card" aria-labelledby="pb-refs">
        <header>
          <h2 id="pb-refs">By IO / PO number</h2>
          <span className="note">Worst first. A number used by several projects adds up their shares; open it to see each.</span>
        </header>
        <div className="table-scroll">
          <table className="risk-table budget-table program-budget-table">
            <thead><tr><th className="b-ref">IO / PO</th><th className="b-vendor">Vendor / description</th><th className="b-projects">Projects</th>{head}</tr></thead>
            <tbody>
              {b.byRef.map((g) => {
                const projects = [...new Map(g.parts.map((x) => [x.project.id, x.project])).values()]
                const many = g.parts.length > 1
                const expanded = many && open.has(g.key)
                return [
                  <tr key={g.key} className={isFlagged(g.totals.state) ? `b-flagged ${g.totals.state}` : undefined}>
                    <td className="b-ref">
                      {many ? (
                        <button className="sh-name" aria-expanded={expanded} onClick={() => toggle(g.key)}>
                          <span aria-hidden="true">{expanded ? '▾' : '▸'} </span>{g.ref || 'No number'}
                        </button>
                      ) : g.ref || 'No number'}
                      <div className="b-kind">{kindName(g.kind)}{projects.length > 1 && ' · shared'}</div>
                    </td>
                    <td className="b-vendor">{g.vendors.join('; ') || <span className="note">–</span>}</td>
                    <td className="b-projects">
                      {projects.map((p) => (
                        <button key={p.id} className="link-btn k mono" title={pname(p)} onClick={() => onOpenProject(p.id)}>{p.key}</button>
                      ))}
                    </td>
                    {nums(g.totals)}
                  </tr>,
                  ...(expanded ? g.parts.map(({ project, line, totals: t }) => (
                    <tr key={`${g.key}:${project.id}:${line.id}`} className="b-part">
                      <td className="b-ref" />
                      <td className="b-vendor">{line.vendor.trim() || <span className="note">–</span>}</td>
                      <td className="b-projects"><button className="link-btn" onClick={() => onOpenProject(project.id)}><span className="k mono">{project.key}</span> share</button></td>
                      {nums(t)}
                    </tr>
                  )) : []),
                ]
              })}
            </tbody>
          </table>
        </div>
      </section>
      <ProgramEarnedValue state={state} asOf={asOf} onOpenProject={onOpenProject} />
    </div>
  )
}
