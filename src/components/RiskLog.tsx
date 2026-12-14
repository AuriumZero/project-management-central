import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { ClipboardEvent, Dispatch, KeyboardEvent, PointerEvent as ReactPointerEvent, Ref } from 'react'
import { formatDay, fromDay, toDay, today } from '../lib/dates'
import { parseClipboard, parseDateText, parsePercent } from '../lib/paste'
import { countdown, DATE_HINT, DATE_LABEL, dateText, raidDate, raidTiming, waitingTask } from '../lib/raidDates'
import { describeChange, kindLabel, kindRank, orderRisks, RAID_GROUPS, raidGroup, raidIds, RISK_ORDERS, usesLikelihood } from '../lib/riskHistory'
import type { RaidGroup, RiskOrder } from '../lib/riskHistory'
import { makeId } from '../lib/storage'
import { IMPACTS, RISK_KINDS } from '../lib/types'
import type { Impact, Project, Risk, RiskKind, Task } from '../lib/types'
import type { Action } from '../state/reducer'
import { clampColumn, ColumnResizer, fitColumn, useColumnWidths } from './ColumnResizer'
import { Field, Modal } from './Modal'

export interface RiskLogHandle {
  /** Adds a row (of the type being shown, if one is) and puts the cursor in its name. */
  addRisk: () => void
}

interface RiskLogProps {
  project: Project
  dispatch: Dispatch<Action>
  toast: (message: string) => void
  ref?: Ref<RiskLogHandle>
}

type SortKey = 'num' | 'name' | 'kind' | 'impact' | 'likelihood' | 'due' | 'notes'
interface Sort { key: SortKey; dir: 1 | -1 }

const COLUMNS: { key: SortKey; cls: string; label: string; title?: string }[] = [
  { key: 'num', cls: 'r-id', label: 'ID' },
  { key: 'name', cls: 'r-name', label: 'Item' },
  { key: 'kind', cls: 'r-kind', label: 'Type' },
  { key: 'impact', cls: 'r-impact', label: 'Impact' },
  { key: 'likelihood', cls: 'r-likely', label: 'Likelihood', title: "How likely a risk is to happen, or an assumption to prove wrong. An issue already has, so it's 100%. Decisions and dependencies don't have one." },
  { key: 'due', cls: 'r-due', label: 'Key date', title: 'The date that matters for each type: watch from (risk), check by (assumption), resolve by (issue), decide by (decision), needed by (dependency). Open items show a countdown, and a flag once a deadline has passed.' },
  { key: 'notes', cls: 'r-notes', label: 'Notes' },
]
/** Starting widths in pixels. Notes also takes up any spare room so the table fills its box. */
const DEFAULT_WIDTHS: Record<string, number> = { 'r-id': 52, 'r-name': 360, 'r-kind': 120, 'r-impact': 96, 'r-likely': 104, 'r-due': 168, 'r-notes': 240, 'r-actions': 92 }
const RESIZABLE = ['r-name', 'r-kind', 'r-impact', 'r-likely', 'r-due', 'r-notes']
const COLUMNS_KEY = 'pmc.ui.riskColumns'

/** Columns a paste fills, left to right. */
const PASTE_COLUMNS = ['r-name', 'r-kind', 'r-impact', 'r-likely', 'r-due', 'r-notes']

const newRisk = (kind: RiskKind = 'risk'): Risk => ({
  id: makeId(), name: `New ${kindLabel(kind).toLowerCase()}`, kind, impact: 'medium', likelihood: kind === 'issue' ? 100 : 50, notes: '', logged: fromDay(today()),
})

type Show = 'open' | 'closed' | 'all'
type TypeFilter = 'all' | RaidGroup
const SHOW_KEY = 'pmc.ui.riskShow'
const ORDER_KEY = 'pmc.ui.riskOrder'
const TYPE_KEY = 'pmc.ui.riskType'
const PLURAL: Record<RaidGroup, string> = { risk: 'Risks', assumption: 'Assumptions', issue: 'Issues', decision: 'Decisions & dependencies' }
function remembered<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    if (v && (allowed as readonly string[]).includes(v)) return v as T
  } catch { /* storage blocked */ }
  return fallback
}
function remember(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* not critical */ }
}

/**
 * Makes the RAID log open on one type, e.g. when the dashboard links to
 * decisions. Decisions and dependencies share the D.
 */
export const showRaidType = (kind: RiskKind | 'all', order?: RiskOrder) => {
  remember(TYPE_KEY, kind === 'all' ? kind : raidGroup(kind))
  if (order) { remember(ORDER_KEY, order); remember(SHOW_KEY, 'open') }
}

/** An item the log should scroll to and put the cursor in when it next opens. */
let pendingFocus: string | null = null

/**
 * Makes the RAID log open with one item in view, e.g. from search: every type,
 * and closed items too when it is closed.
 */
export const showRaidItem = (risk: Pick<Risk, 'id' | 'closed'>) => {
  remember(TYPE_KEY, 'all')
  const show = remembered(SHOW_KEY, ['open', 'closed', 'all'] as const, 'open')
  if ((risk.closed && show === 'open') || (!risk.closed && show === 'closed')) remember(SHOW_KEY, 'all')
  pendingFocus = risk.id
}

const longDay = (d: string) => formatDay(toDay(d), { month: 'short', day: 'numeric', year: 'numeric' })

/** Rows in the chosen order; ties keep the order they were logged in. `tasks` dates linked dependencies. */
export function sortRisks(risks: Risk[], sort: Sort | null, tasks: readonly Task[] = []): Risk[] {
  if (!sort) return risks
  const rank: Record<SortKey, (r: Risk) => number | string> = {
    num: (r) => risks.indexOf(r),
    name: (r) => r.name.toLowerCase(),
    kind: (r) => kindRank(r.kind),
    impact: (r) => IMPACTS.findIndex(([i]) => i === r.impact),
    likelihood: (r) => r.likelihood,
    due: (r) => raidDate(r, tasks)?.day ?? 0,
    notes: (r) => r.notes.toLowerCase(),
  }
  const key = rank[sort.key]
  // Decisions and dependencies have no likelihood, and undated entries no date,
  // so they go last whichever way it is sorted.
  const blank = (r: Risk) => (sort.key === 'likelihood' && !usesLikelihood(r.kind)) || (sort.key === 'due' && !raidDate(r, tasks))
  return [...risks].sort((a, b) => {
    if (blank(a) !== blank(b)) return blank(a) ? 1 : -1
    const x = key(a)
    const y = key(b)
    return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || risks.indexOf(a) - risks.indexOf(b)
  })
}

/** Turns one pasted cell into a change, or null when it can't be read. */
function pastedValue(column: string, text: string): Partial<Omit<Risk, 'id'>> | null {
  const t = text.trim()
  const lower = t.toLowerCase()
  switch (column) {
    case 'r-name': return t ? { name: t } : null
    case 'r-kind': {
      const kind = lower === 'dep' ? 'dependency' : RISK_KINDS.find(([k, label]) => lower === k || lower === label.toLowerCase() || lower === k[0])?.[0]
      return kind ? { kind } : null
    }
    case 'r-impact': {
      const impact = IMPACTS.find(([i, label]) => lower === i || lower === label.toLowerCase() || (lower.length >= 3 && i.startsWith(lower)))?.[0]
      return impact ? { impact } : null
    }
    case 'r-likely': {
      const n = parsePercent(t)
      return n === null ? null : { likelihood: n }
    }
    case 'r-due': {
      const due = parseDateText(t)
      return due ? { due } : null
    }
    case 'r-notes': return { notes: text }
    default: return null
  }
}

export function RiskLog({ project, dispatch, toast, ref }: RiskLogProps) {
  const { risks } = project
  const table = useRef<HTMLTableElement>(null)
  const [focusId, setFocusId] = useState<string | null>(() => { const id = pendingFocus; pendingFocus = null; return id })
  const [sort, setSort] = useState<Sort | null>(null)
  const [show, setShowState] = useState<Show>(() => remembered(SHOW_KEY, ['open', 'closed', 'all'] as const, 'open'))
  const [order, setOrderState] = useState<RiskOrder>(() => remembered(ORDER_KEY, RISK_ORDERS.map(([o]) => o), 'own'))
  const setShow = (v: Show) => { setShowState(v); remember(SHOW_KEY, v) }
  const setOrder = (v: RiskOrder) => { setOrderState(v); setSort(null); remember(ORDER_KEY, v) }
  const [typeFilter, setTypeState] = useState<TypeFilter>(() => remembered(TYPE_KEY, ['all', ...RAID_GROUPS] as const, 'all'))
  const setType = (v: TypeFilter) => { setTypeState(v); remember(TYPE_KEY, v) }
  const [closing, setClosing] = useState<Risk | null>(null)
  const [historyOf, setHistoryOf] = useState<string | null>(null)
  const ofType = typeFilter === 'all' ? risks : risks.filter((r) => raidGroup(r.kind) === typeFilter)
  const openCount = ofType.filter((r) => !r.closed).length
  const closedCount = ofType.length - openCount
  const byStatus = (r: Risk) => (show === 'all' ? true : show === 'open' ? !r.closed : !!r.closed)
  const shown = ofType.filter(byStatus)
  const typeCount = (k: RaidGroup) => risks.filter((r) => raidGroup(r.kind) === k && byStatus(r)).length
  const adding = typeFilter === 'all' ? 'risk' : typeFilter
  const what = typeFilter === 'all' ? 'items' : PLURAL[typeFilter].toLowerCase()
  const rows = sort ? sortRisks(shown, sort, project.tasks) : orderRisks(shown, order, project.tasks)
  // Rows move by drag or arrow keys only in your own order.
  const reordered = Boolean(sort) || order !== 'own'
  const numById = raidIds(risks)

  const addRisk = (kind: RiskKind = adding) => {
    const risk = newRisk(kind)
    dispatch({ type: 'addRisk', risk })
    if (show === 'closed') setShow('open')
    setFocusId(risk.id)
  }

  // Each heading sorts ascending, then descending, then back to your own order.
  // ID ascending is your own order, so ID goes straight to descending.
  const sortBy = (key: SortKey) =>
    setSort((s) => {
      if (key === 'num') return s ? null : { key, dir: -1 }
      return s?.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null
    })

  // Drag a row by its ID to reorder the register. Rows can only be dragged in
  // your own order, not while sorted by a column.
  const box = useRef<HTMLDivElement>(null)
  const [sized, setSized] = useColumnWidths(COLUMNS_KEY)
  const [boxWidth, setBoxWidth] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setBoxWidth(el.clientWidth)
    measure()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(el)
    return () => ro?.disconnect()
  }, [risks.length > 0])
  const widths = { ...DEFAULT_WIDTHS, ...sized }
  const others = Object.entries(widths).reduce((sum, [k, w]) => k === 'r-notes' ? sum : sum + w, 0)
  widths['r-notes'] = Math.max(widths['r-notes'], boxWidth - others)
  const tableWidth = others + widths['r-notes']
  const colStart = useRef(0)
  const resizer = (cls: string, label: string) => RESIZABLE.includes(cls) && (
    <ColumnResizer
      label={label}
      width={widths[cls]}
      onStart={() => { colStart.current = widths[cls] }}
      onResize={(dx) => setSized(cls, clampColumn(colStart.current + dx, 48))}
      onFit={() => {
        const w = fitColumn(table.current?.tBodies[0] ?? null, cls, 48)
        if (w) setSized(cls, w)
      }}
    />
  )
  const [drag, setDrag] = useState<{ id: string; before: string | null; y: number } | null>(null)
  const [focusGrip, setFocusGrip] = useState<string | null>(null)

  const startDrag = (e: ReactPointerEvent<HTMLButtonElement>, risk: Risk) => {
    if (e.button !== 0 || reordered) return
    e.preventDefault()
    const grip = e.currentTarget
    grip.setPointerCapture(e.pointerId)
    let target: { before: string | null; y: number } | null = null
    const place = (clientY: number) => {
      const base = box.current!.getBoundingClientRect().top
      const rowsEl = [...box.current!.querySelectorAll<HTMLElement>('tbody tr')]
      const slots = [
        ...rowsEl.map((tr) => ({ before: tr.dataset.id!, y: tr.getBoundingClientRect().top - base })),
        { before: null, y: (rowsEl.at(-1)?.getBoundingClientRect().bottom ?? base) - base },
      ]
      const at = clientY - base
      target = slots.reduce((best, s) => (Math.abs(s.y - at) < Math.abs(best.y - at) ? s : best))
      setDrag({ id: risk.id, ...target })
    }
    const onMove = (ev: PointerEvent) => place(ev.clientY)
    const onUp = () => {
      grip.removeEventListener('pointermove', onMove)
      grip.removeEventListener('pointerup', onUp)
      grip.removeEventListener('pointercancel', onCancel)
      setDrag(null)
      if (target) dispatch({ type: 'reorderRisk', id: risk.id, before: target.before })
    }
    const onCancel = () => { target = null; onUp() }
    grip.addEventListener('pointermove', onMove)
    grip.addEventListener('pointerup', onUp)
    grip.addEventListener('pointercancel', onCancel)
    place(e.clientY)
  }

  // Arrow keys on a row's ID move it up or down one place.
  const moveByKey = (e: KeyboardEvent<HTMLButtonElement>, risk: Risk) => {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || reordered) return
    e.preventDefault()
    const i = risks.indexOf(risk)
    if (e.key === 'ArrowUp' && i > 0) dispatch({ type: 'reorderRisk', id: risk.id, before: risks[i - 1].id })
    if (e.key === 'ArrowDown' && i < risks.length - 1) dispatch({ type: 'reorderRisk', id: risk.id, before: risks[i + 2]?.id ?? null })
    setFocusGrip(risk.id)
  }
  useEffect(() => {
    if (!focusGrip) return
    table.current?.querySelector<HTMLButtonElement>(`[data-id="${focusGrip}"] .grip`)?.focus()
    setFocusGrip(null)
  }, [focusGrip, risks])

  // Pasting cells copied from Excel fills this row and the ones below, column by
  // column from where you pasted, and adds rows when it runs past the end.
  const onPaste = (e: ClipboardEvent<HTMLTableElement>) => {
    const field = e.target as HTMLElement
    const grid = parseClipboard(e.clipboardData.getData('text/plain'))
    const column = field.closest('td')?.className.split(' ')[0] ?? ''
    const id = field.closest<HTMLElement>('tr')?.dataset.id
    if (!grid || !id || !PASTE_COLUMNS.includes(column)) return
    e.preventDefault()
    const start = rows.findIndex((r) => r.id === id)
    const first = PASTE_COLUMNS.indexOf(column)
    const actions: Action[] = []
    let skipped = 0
    grid.forEach((cells, i) => {
      let target = rows[start + i]?.id
      if (!target) {
        const risk = newRisk(adding)
        actions.push({ type: 'addRisk', risk })
        target = risk.id
      }
      const patch: Partial<Omit<Risk, 'id'>> = {}
      cells.slice(0, PASTE_COLUMNS.length - first).forEach((text, j) => {
        const value = pastedValue(PASTE_COLUMNS[first + j], text)
        if (value) Object.assign(patch, value)
        else if (text.trim()) skipped++
      })
      actions.push({ type: 'updateRisk', id: target, patch })
    })
    field.blur()
    dispatch({ type: 'batch', actions })
    toast(`Pasted ${grid.length} row${grid.length === 1 ? '' : 's'}.${skipped ? ` ${skipped} value${skipped === 1 ? " wasn't" : "s weren't"} understood and ${skipped === 1 ? 'was' : 'were'} left as they were.` : ''}`)
  }
  useImperativeHandle(ref, () => ({ addRisk }))

  useEffect(() => {
    if (!focusId) return
    const input = table.current?.querySelector<HTMLInputElement>(`[data-id="${focusId}"] .r-name input`)
    if (!input) return
    input.scrollIntoView?.({ block: 'center' })
    input.focus()
    input.select()
    setFocusId(null)
  }, [focusId, risks])

  // Same keys as the task grid: Enter moves down a column (Shift+Enter up), and
  // Enter on the last row adds a new one. In Notes, Shift+Enter starts a new line.
  const onKeyDown = (e: KeyboardEvent<HTMLTableElement>) => {
    const field = e.target as HTMLElement
    if (e.key !== 'Enter' || !field.matches('input, select, textarea')) return
    const notes = field.tagName === 'TEXTAREA'
    if (notes && e.shiftKey) return
    e.preventDefault()
    const up = e.shiftKey
    const column = field.closest('td')?.className.split(' ')[0]
    const row = field.closest<HTMLElement>('tr')
    if (!column || !row) return
    field.blur()
    for (let next = up ? row.previousElementSibling : row.nextElementSibling; next; next = up ? next.previousElementSibling : next.nextElementSibling) {
      const target = next.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`.${column} input, .${column} select, .${column} textarea`)
      if (target) {
        target.focus()
        if (!(target instanceof HTMLSelectElement)) target.select()
        return
      }
    }
    if (!up) addRisk()
  }

  if (!risks.length) {
    return (
      <div className="blank">
        <h2>Nothing in the RAID log yet</h2>
        <p>Log the project's risks (what could go wrong), assumptions (what you're taking as true), issues (what has already gone wrong), decisions (what needs agreeing) and dependencies (what you're waiting on from others), with how big the impact is. You can also paste rows copied from Excel.</p>
        <button className="btn primary" onClick={() => addRisk()}>Add the first {kindLabel(adding).toLowerCase()}</button>
      </div>
    )
  }

  const viewed = historyOf ? risks.find((r) => r.id === historyOf) : undefined
  return (
    <>
    <div className="risk-bar">
      <div className="seg" role="group" aria-label="Type">
        <button aria-pressed={typeFilter === 'all'} onClick={() => setType('all')}>All types</button>
        {RAID_GROUPS.map((k) => (
          <button key={k} aria-pressed={typeFilter === k} onClick={() => setType(k)} data-kind={k}>{PLURAL[k]} <span className="seg-n">{typeCount(k)}</span></button>
        ))}
      </div>
      <div className="seg" role="group" aria-label="Show">
        <button aria-pressed={show === 'open'} onClick={() => setShow('open')}>Open {openCount}</button>
        <button aria-pressed={show === 'closed'} onClick={() => setShow('closed')}>Closed {closedCount}</button>
        <button aria-pressed={show === 'all'} onClick={() => setShow('all')}>All</button>
      </div>
      <label className="risk-order">
        <span>Sort by</span>
        <select className="input" value={sort ? '' : order} onChange={(e) => setOrder(e.target.value as RiskOrder)}>
          {sort && <option value="">{COLUMNS.find((c) => c.key === sort.key)!.label} ({sort.dir === 1 ? 'ascending' : 'descending'})</option>}
          {RISK_ORDERS.map(([o, label]) => <option key={o} value={o}>{label}</option>)}
        </select>
      </label>
    </div>
    <div className="risks" ref={box}>
      {drag && <div className="drop-line" style={{ top: drag.y - 1, left: 0 }} aria-hidden="true" />}
      <table className="risk-table" ref={table} style={{ width: tableWidth }} onKeyDown={onKeyDown} onPaste={onPaste} aria-label="RAID log">
        <colgroup>
          {Object.keys(DEFAULT_WIDTHS).map((cls) => <col key={cls} className={cls} style={{ width: widths[cls] }} />)}
        </colgroup>
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th key={c.key} className={c.cls} title={c.title} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                <button className="sort" onClick={() => sortBy(c.key)}>
                  {c.label}
                  <span className="sort-mark" aria-hidden="true">{sort?.key === c.key ? (sort.dir === 1 ? '▲' : '▼') : ''}</span>
                </button>
                {resizer(c.cls, c.label)}
              </th>
            ))}
            <th className="r-actions"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((risk) => (
            <RiskRow
              key={risk.id}
              risk={risk}
              num={numById.get(risk.id)!}
              tasks={project.tasks}
              dispatch={dispatch}
              toast={toast}
              sorted={reordered}
              onClose={() => setClosing(risk)}
              onHistory={() => setHistoryOf(risk.id)}
              dragging={drag?.id === risk.id}
              onGrab={(e) => startDrag(e, risk)}
              onGripKey={(e) => moveByKey(e, risk)}
            />
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={8} className="risk-empty">
              {show === 'open' ? `No open ${what}. ${closedCount} closed.` : show === 'closed' ? `No closed ${what}.` : `No ${what} logged.`}
            </td></tr>
          )}
        </tbody>
      </table>
      <div className="g-add">
        <button className="btn ghost small" onClick={() => addRisk()}>+ Add {kindLabel(adding).toLowerCase()}</button>
        {typeFilter === 'decision' && <button className="btn ghost small" onClick={() => addRisk('dependency')}>+ Add dependency</button>}
      </div>
    </div>
    {closing && (
      <CloseRiskDialog
        risk={closing}
        onCancel={() => setClosing(null)}
        onClose={(resolution) => {
          dispatch({ type: 'closeRisk', id: closing.id, on: fromDay(today()), resolution })
          toast(`Closed ${closing.name || 'it'}.${show === 'open' ? ' Find it under Closed.' : ''}`)
          setClosing(null)
        }}
      />
    )}
    {viewed && (
      <RiskHistoryDialog
        risk={viewed}
        num={numById.get(viewed.id)!}
        onDone={() => setHistoryOf(null)}
        onReopen={() => { dispatch({ type: 'reopenRisk', id: viewed.id, on: fromDay(today()) }); toast(`Reopened ${viewed.name || 'it'}`) }}
      />
    )}
    </>
  )
}

const RESOLUTION_HINT: Record<RiskKind, string> = {
  risk: 'Why it no longer applies, e.g. passed without happening, or mitigated',
  assumption: 'Whether it held, e.g. confirmed by the client, or proved wrong and what changed',
  issue: 'How it was resolved',
  decision: 'What was decided, and by whom',
  dependency: 'Whether it arrived, e.g. delivered by the vendor on 3 March',
}

function CloseRiskDialog({ risk, onCancel, onClose }: { risk: Risk; onCancel: () => void; onClose: (resolution: string) => void }) {
  const [resolution, setResolution] = useState('')
  return (
    <Modal
      title={`Close ${kindLabel(risk.kind).toLowerCase()}`}
      onClose={onCancel}
      onSubmit={() => onClose(resolution)}
      footer={<div className="r">
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary">Close it</button>
      </div>}
    >
      <p><b>{risk.name || 'Untitled'}</b></p>
      <Field label="Resolution">
        <textarea className="input" rows={3} value={resolution} placeholder={RESOLUTION_HINT[risk.kind]} onChange={(e) => setResolution(e.target.value)} />
      </Field>
      <p className="note">It stays in the log with its history, under Closed, and can be reopened.</p>
    </Modal>
  )
}

function RiskHistoryDialog({ risk, num, onDone, onReopen }: { risk: Risk; num: string; onDone: () => void; onReopen: () => void }) {
  const entries = [...(risk.history ?? [])].reverse()
  return (
    <Modal
      title={`History of ${num}`}
      onClose={onDone}
      onSubmit={onDone}
      footer={<>
        {risk.closed && <button type="button" className="btn" onClick={onReopen}>Reopen</button>}
        <div className="r"><button className="btn primary">Done</button></div>
      </>}
    >
      <p><b>{risk.name || 'Untitled'}</b></p>
      <p className="note">
        {risk.closed ? `Closed ${longDay(risk.closed)}${risk.resolution ? `: ${risk.resolution.replace(/[.!?]$/, '')}` : ''}.` : 'Open.'}
        {risk.logged ? ` Logged ${longDay(risk.logged)}.` : ''}
      </p>
      {entries.length ? (
        <ol className="risk-history">
          {entries.map((c, i) => (
            <li key={i}><span className="mono">{longDay(c.on)}</span>{describeChange(c)}</li>
          ))}
        </ol>
      ) : (
        <p className="note">No changes recorded yet. Changes to the type, impact, likelihood or name are recorded from now on.</p>
      )}
    </Modal>
  )
}

interface RiskRowProps {
  risk: Risk
  num: string
  tasks: Task[]
  dispatch: Dispatch<Action>
  toast: (message: string) => void
  sorted: boolean
  dragging: boolean
  onGrab: (e: ReactPointerEvent<HTMLButtonElement>) => void
  onGripKey: (e: KeyboardEvent<HTMLButtonElement>) => void
  onClose: () => void
  onHistory: () => void
}

const article = (kind: RiskKind) => (kind === 'assumption' || kind === 'issue' ? 'An' : 'A')
const PLURAL_KIND: Record<RiskKind, string> = { risk: 'Risks', assumption: 'Assumptions', issue: 'Issues', decision: 'Decisions', dependency: 'Dependencies' }

function RiskRow({ risk, num, tasks, dispatch, toast, sorted, dragging, onGrab, onGripKey, onClose, onHistory }: RiskRowProps) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const id = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(id)
  }, [armed])
  const update = (patch: Partial<Omit<Risk, 'id'>>) => dispatch({ type: 'updateRisk', id: risk.id, patch, on: fromDay(today()) })
  const name = risk.name || 'Untitled'

  const commitLikelihood = (v: string) => {
    const n = Math.round(Number(v.replace('%', '')))
    if (!v.trim() || !Number.isFinite(n) || n < 0 || n > 100) return toast('Likelihood is a percentage from 0 to 100.')
    update({ likelihood: n })
  }

  return (
    <tr data-id={risk.id} className={[dragging && 'row-dragging', risk.closed && 'closed'].filter(Boolean).join(' ') || undefined}>
      <td className="r-id mono">
        <button
          className="grip"
          disabled={sorted}
          onPointerDown={onGrab}
          onKeyDown={onGripKey}
          aria-label={`Move ${risk.name || 'Untitled'}: drag, or press the up and down arrow keys`}
          title={sorted ? 'Sort by Your order to move rows' : 'Drag to move this row'}
        >{num}</button>
      </td>
      <td className="r-name">
        <TextCell value={risk.name} label={`Item ${num}`} onCommit={(v) => v.trim() ? update({ name: v.trim() }) : toast(`${article(risk.kind)} ${kindLabel(risk.kind).toLowerCase()} needs a name.`)} />
        {risk.closed && <span className="closed-note">Closed {longDay(risk.closed)}{risk.resolution ? `: ${risk.resolution}` : ''}</span>}
      </td>
      <td className="r-kind">
        <select
          className="cell kind"
          data-kind={risk.kind}
          value={risk.kind}
          aria-label={`Type of ${name}`}
          onChange={(e) => update({ kind: e.target.value as RiskKind, ...(e.target.value === 'issue' ? { likelihood: 100 } : {}) })}
        >
          {RISK_KINDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </td>
      <td className="r-impact">
        <select
          className="cell impact"
          data-impact={risk.impact}
          value={risk.impact}
          aria-label={`Impact of ${name}`}
          onChange={(e) => update({ impact: e.target.value as Impact })}
        >
          {IMPACTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </td>
      <td className="r-likely">
        {usesLikelihood(risk.kind) ? (
          <span className="pct">
            <TextCell value={String(risk.likelihood)} label={`Likelihood of ${name}, in percent`} inputMode="numeric" className="mono" onCommit={commitLikelihood} />
            <span aria-hidden="true">%</span>
          </span>
        ) : <span className="na" title={`${PLURAL_KIND[risk.kind]} don't have a likelihood`}>—</span>}
      </td>
      <td className="r-due">
        <DueCell risk={risk} name={name} tasks={tasks} onChange={update} />
      </td>
      <td className="r-notes">
        <NotesCell value={risk.notes} label={`Notes for ${name}`} onCommit={(v) => update({ notes: v })} />
      </td>
      <td className="r-actions">
        {!armed && <>
          {risk.closed
            ? <button className="row-btn" onClick={() => { dispatch({ type: 'reopenRisk', id: risk.id, on: fromDay(today()) }); toast(`Reopened ${name}`) }} aria-label={`Reopen ${name}`} title="Reopen">↺</button>
            : <button className="row-btn" onClick={onClose} aria-label={`Close ${name}`} title="Close out, keeping its history">✓</button>}
          <button className="row-btn" onClick={onHistory} aria-label={`History of ${name}`} title="History">🕘</button>
        </>}
        {armed
          ? <button className="row-btn confirm" onClick={() => dispatch({ type: 'deleteRisk', id: risk.id })} aria-label={`Confirm delete ${name}`}>Delete?</button>
          : <button className="row-btn danger" onClick={() => setArmed(true)} aria-label={`Delete ${name}`} title="Delete">🗑</button>}
      </td>
    </tr>
  )
}

/**
 * The key date: a date field labelled for the type (decide by, needed by…),
 * the countdown or overdue flag under it, and for a dependency the task that
 * waits on it.
 */
function DueCell({ risk, name, tasks, onChange }: { risk: Risk; name: string; tasks: Task[]; onChange: (patch: Partial<Omit<Risk, 'id'>>) => void }) {
  const timing = raidTiming(risk, today(), tasks)
  const date = raidDate(risk, tasks)
  const linked = waitingTask(risk, tasks)
  const label = DATE_LABEL[risk.kind]
  return (
    <div className="due-cell">
      <TextCell
        type="date"
        value={risk.due ?? ''}
        label={`${label} date for ${name}`}
        title={DATE_HINT[risk.kind]}
        className={`due-input${!risk.due && date ? ' follows' : ''}`}
        onCommit={(v) => onChange({ due: v || undefined })}
      />
      <span className={`due-flag${timing ? ` ${timing.state}` : ''}`} title={DATE_HINT[risk.kind]}>
        {date
          ? <>{dateText(risk.kind, date.day, new Date().getFullYear())}{timing && <b>{countdown(timing, risk.kind)}</b>}</>
          : <>{label}: no date</>}
      </span>
      {risk.kind === 'dependency' && (
        <select
          className="cell due-task"
          value={linked?.id ?? ''}
          aria-label={`Task waiting on ${name}`}
          title={risk.due ? 'The task that waits on it. Clear the date to follow its start.' : "The task that waits on it. With no date of its own, it's needed by the task's start."}
          onChange={(e) => onChange({ task: e.target.value || undefined })}
        >
          <option value="">For no task</option>
          {tasks.map((t) => <option key={t.id} value={t.id}>For {t.name.trim() || 'Untitled task'}</option>)}
        </select>
      )}
    </div>
  )
}

/** A text field that saves when you leave it, and reverts on Escape. */
function TextCell({ value, label, onCommit, className = '', inputMode, type, title }: {
  value: string
  label: string
  onCommit: (value: string) => void
  className?: string
  inputMode?: 'numeric'
  type?: 'date'
  title?: string
}) {
  return (
    <input
      key={value}
      type={type}
      title={title}
      className={`cell ${className}`}
      defaultValue={value}
      aria-label={label}
      inputMode={inputMode}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.currentTarget.value = value; e.currentTarget.blur() } }}
      onBlur={(e) => { if (e.currentTarget.value !== value) onCommit(e.currentTarget.value) }}
    />
  )
}

/** A notes field that wraps and grows taller as you type. */
function NotesCell({ value, label, onCommit }: { value: string; label: string; onCommit: (value: string) => void }) {
  const area = useRef<HTMLTextAreaElement>(null)
  const fit = () => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px`
  }
  useLayoutEffect(fit, [value])
  // Re-fit when the column is resized, since the text wraps differently.
  useEffect(() => {
    const el = area.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let width = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      fit()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <textarea
      key={value}
      ref={area}
      className="cell notes"
      rows={1}
      defaultValue={value}
      aria-label={label}
      placeholder="Add notes"
      onInput={fit}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.currentTarget.value = value; fit(); e.currentTarget.blur() } }}
      onBlur={(e) => { if (e.currentTarget.value !== value) onCommit(e.currentTarget.value) }}
    />
  )
}
