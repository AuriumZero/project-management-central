import { useImperativeHandle, useMemo, useState } from 'react'
import type { Ref } from 'react'
import { baselineName } from './Dialogs'
import { formatVariance } from '../lib/baseline'
import { money, shareText } from '../lib/budget'
import { costText, daysText } from '../lib/changes'
import {
  areaName, baselinesOf, checklistOf, checklistProgress, checkState, closeProject, finalVariance,
  lessonKindName, orderLessons, programLessons, reopenProject, tallyLessons, tickItem, withChecklist, workdaysText,
} from '../lib/closeout'
import { formatDay, fromDay, isValidDate, toDay, today } from '../lib/dates'
import { makeId } from '../lib/storage'
import { LESSON_AREAS, LESSON_KINDS } from '../lib/types'
import type { AppState, Lesson, LessonArea, LessonKind, Project, View } from '../lib/types'
import type { Action } from '../state/reducer'
import { DeleteButton, Field, FormError, Modal } from './Modal'

const longDay = (d: number) => formatDay(d, { month: 'short', day: 'numeric', year: 'numeric' })
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const projectName = (p: Project) => p.name.trim() || 'Untitled project'
const slipClass = (n: number | null) => (n === null || n === 0 ? '' : n > 0 ? 'late' : 'ok')

export interface CloseoutHandle {
  addLesson: () => void
}

interface Props {
  project: Project
  dispatch: (action: Action) => void
  toast: (message: string) => void
  /** Opens another tab, e.g. the ticket board to close what's left. */
  onView: (view: View) => void
  asOf?: number
  ref?: Ref<CloseoutHandle>
}

type Dialog = { kind: 'lesson'; lesson?: Lesson } | { kind: 'close' }

/**
 * The Close-out tab: the closure checklist, the final variance against a
 * baseline, and the lessons learned log. Lessons can be logged at any time,
 * not only at the end.
 */
export function CloseoutView({ project, dispatch, toast, onView, asOf = today(), ref }: Props) {
  const [dialog, setDialog] = useState<Dialog | null>(null)
  useImperativeHandle(ref, () => ({ addLesson: () => setDialog({ kind: 'lesson' }) }))
  const closed = project.closeout?.closed
  const progress = checklistProgress(project)

  return (
    <div className="closeout">
      <section className={`dash-card close-status${closed ? ' closed' : ''}`} aria-labelledby="co-status">
        <div className="dash-verdict">
          <h2 id="co-status" className="dash-label">Project close-out</h2>
          <b className="verdict">{closed ? `Closed ${longDay(toDay(closed))}` : 'Still running'}</b>
          <span className="why">
            {closed
              ? project.closeout?.summary || 'No closing note.'
              : progress.done === progress.total
                ? 'Every closure step is done. Close the project to record the date.'
                : `${progress.done} of ${progress.total} closure steps done.`}
          </span>
        </div>
        <div className="close-actions">
          {closed ? (
            <button className="btn" onClick={() => { dispatch({ type: 'saveCloseout', closeout: reopenProject(project) }); toast('Project reopened') }}>Reopen project</button>
          ) : (
            <button className="btn primary" onClick={() => setDialog({ kind: 'close' })}>Close project…</button>
          )}
        </div>
      </section>

      <Checklist project={project} dispatch={dispatch} onView={onView} asOf={asOf} />
      <Variance project={project} />
      <LessonsLog project={project} onEdit={(lesson) => setDialog({ kind: 'lesson', lesson })} />

      {dialog?.kind === 'lesson' && <LessonDialog lesson={dialog.lesson} dispatch={dispatch} onClose={() => setDialog(null)} asOf={asOf} />}
      {dialog?.kind === 'close' && <CloseDialog project={project} dispatch={dispatch} toast={toast} onClose={() => setDialog(null)} asOf={asOf} />}
    </div>
  )
}

function Checklist({ project, dispatch, onView, asOf }: { project: Project; dispatch: Props['dispatch']; onView: Props['onView']; asOf: number }) {
  const [text, setText] = useState('')
  const list = checklistOf(project)
  const { done, total } = checklistProgress(project)
  const add = () => {
    const t = text.trim()
    if (!t) return
    dispatch({ type: 'saveCloseout', closeout: withChecklist(project, [...list, { id: makeId(), text: t }]) })
    setText('')
  }
  return (
    <section className="dash-card close-checklist" aria-labelledby="co-checklist">
      <header>
        <h2 id="co-checklist">Closure checklist <span className="n">{done}/{total}</span></h2>
      </header>
      <ul className="checklist">
        {list.map((item) => {
          const state = item.check ? checkState(project, item.check) : null
          return (
            <li key={item.id} className={item.done ? 'done' : ''}>
              <label>
                <input
                  type="checkbox"
                  checked={!!item.done}
                  onChange={(e) => dispatch({ type: 'saveCloseout', closeout: tickItem(project, item.id, e.target.checked ? fromDay(asOf) : null) })}
                />
                <span className="txt">{item.text || 'Untitled step'}</span>
              </label>
              <span className="meta">
                {item.done && <small className="note">Done {formatDay(toDay(item.done))}</small>}
                {state && !item.done && (
                  state.view === 'closeout'
                    ? <small className={state.ok ? 'ok' : 'warn'}>{state.text}</small>
                    : <button className={`link-btn small ${state.ok ? 'ok' : 'warn'}`} onClick={() => onView(state.view)} title="Open the tab where this is tracked">{state.text}</button>
                )}
                <button
                  className="row-btn danger"
                  aria-label={`Remove “${item.text}”`}
                  title="Remove this step"
                  onClick={() => dispatch({ type: 'saveCloseout', closeout: withChecklist(project, list.filter((i) => i.id !== item.id)) })}
                >×</button>
              </span>
            </li>
          )
        })}
      </ul>
      <form className="add-step" onSubmit={(e) => { e.preventDefault(); add() }}>
        <input className="input" placeholder="Add a step, e.g. Licences cancelled" aria-label="New checklist step" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn" disabled={!text.trim()}>Add</button>
      </form>
    </section>
  )
}

function Variance({ project }: { project: Project }) {
  const baselines = baselinesOf(project)
  const [pick, setPick] = useState(0)
  const baseline = baselines[Math.min(pick, baselines.length - 1)]
  const v = useMemo(() => finalVariance(project, baseline), [project, baseline])
  const day = (d: number) => longDay(d)

  return (
    <section className="dash-card close-variance" aria-labelledby="co-variance">
      <header>
        <h2 id="co-variance">Final variance</h2>
        {baselines.length > 1 && (
          <select className="input" aria-label="Compare with" value={pick} onChange={(e) => setPick(Number(e.target.value))}>
            {baselines.map((b, i) => <option key={b.id ?? i} value={i}>vs {baselineName(b)}{i === 0 ? ' (in use)' : ''}</option>)}
          </select>
        )}
      </header>
      {!v ? (
        <p className="note">Add dated tasks to the plan to compare the finish with a baseline.</p>
      ) : (
        <>
          {!baseline && <p className="note">No baseline saved, so there's nothing to compare against. Save one from Plan &amp; Gantt → Baseline.</p>}
          <dl className="dash-figures">
            <div>
              <dt>Finish</dt>
              <dd>{day(v.end)}{v.finishSlip !== null && <small className={slipClass(v.finishSlip)}>{v.finishSlip === 0 ? 'on the baseline' : `${formatVariance(v.finishSlip)} vs ${day(v.planned![1])}`}</small>}</dd>
            </div>
            <div>
              <dt>Start</dt>
              <dd>{day(v.start)}{v.startSlip !== null && <small className={slipClass(v.startSlip)}>{v.startSlip === 0 ? 'on the baseline' : formatVariance(v.startSlip)}</small>}</dd>
            </div>
            <div>
              <dt>Duration</dt>
              <dd>{workdaysText(v.duration)}{v.plannedDuration !== null && <small className={slipClass(v.duration - v.plannedDuration)}>planned {v.plannedDuration}</small>}</dd>
            </div>
            {v.budget && (
              <div>
                <dt>Budget</dt>
                <dd className={v.budget.state === 'over' ? 'late' : ''}>
                  {money(v.budget.used)}
                  <small className={v.budget.remaining < 0 ? 'late' : ''}>
                    {v.budget.remaining < 0 ? `${money(-v.budget.remaining)} over ${money(v.budget.approved)}` : `${shareText(v.budget)} of ${money(v.budget.approved)}`}
                  </small>
                </dd>
              </div>
            )}
          </dl>
          {baseline && (
            <p className="close-tally">
              Against the baseline, {plural(v.late, 'task')} finish late, {v.onTime} on time and {v.early} early
              {v.added > 0 && `; ${plural(v.added, 'task')} ${v.added === 1 ? 'was' : 'were'} added since`}.
              {v.unfinished > 0 && <> <b className="late">{plural(v.unfinished, 'task')} still not complete.</b></>}
              {v.approvedChanges.count > 0 && <> {plural(v.approvedChanges.count, 'approved change request')} {v.approvedChanges.count === 1 ? 'accounts' : 'account'} for {costText(v.approvedChanges.cost)} and {daysText(v.approvedChanges.days)}.</>}
            </p>
          )}
          {v.milestones.length > 0 && (
            <div className="table-scroll">
              <table className="risk-table close-table" aria-label="Milestones against the baseline">
                <thead><tr><th>Milestone</th><th>Baseline</th><th>Actual</th><th>Variance</th></tr></thead>
                <tbody>
                  {v.milestones.map((m) => (
                    <tr key={m.task.id}>
                      <td>{m.task.name || 'Untitled milestone'}</td>
                      <td className="mono">{formatDay(toDay(m.was.end))}</td>
                      <td className="mono">{formatDay(toDay(m.task.end))}</td>
                      <td className={slipClass(m.finish)}>{formatVariance(m.finish)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {v.slips.length > 0 && (
            <>
              <h3 className="dash-label">Biggest slips</h3>
              <ul className="dash-list compact">
                {v.slips.map((s) => (
                  <li key={s.task.id} className="dash-row static">
                    <span className="what"><span className="nm">{s.task.name || 'Untitled task'}</span><small>due {formatDay(toDay(s.was.end))}, finished {formatDay(toDay(s.task.end))}</small></span>
                    <span className="late mono">{formatVariance(s.finish)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  )
}

function KindPill({ kind }: { kind: LessonKind }) {
  return <span className={`lesson-kind ${kind}`}>{lessonKindName(kind)}</span>
}

/** Lessons table with filters, for one project or (with `projectOf`) the whole program. */
function LessonTable({ lessons, onEdit, projectOf, label }: {
  lessons: Lesson[]
  onEdit?: (lesson: Lesson) => void
  projectOf?: (lesson: Lesson) => Project
  label: string
}) {
  return (
    <div className="table-scroll">
      <table className="risk-table lesson-table" aria-label={label}>
        <thead>
          <tr>
            {projectOf && <th className="l-project">Project</th>}
            <th className="l-kind">Type</th>
            <th className="l-area">Area</th>
            <th>Lesson</th>
            <th>Next time</th>
            <th className="l-by">Raised</th>
          </tr>
        </thead>
        <tbody>
          {lessons.map((l) => {
            const p = projectOf?.(l)
            return (
              <tr key={l.id}>
                {p && <td className="l-project"><span className="k mono">{p.key}</span> {projectName(p)}</td>}
                <td><KindPill kind={l.kind} /></td>
                <td>{areaName(l.area)}</td>
                <td>
                  {onEdit
                    ? <button className="link-btn" onClick={() => onEdit(l)}>{l.title || 'Untitled lesson'}</button>
                    : <b>{l.title || 'Untitled lesson'}</b>}
                  {l.detail && <div className="note">{l.detail}</div>}
                </td>
                <td>{l.action || <span className="note">–</span>}</td>
                <td className="l-by">{l.by && <div>{l.by}</div>}<small className="note">{formatDay(toDay(l.logged))}</small></td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

type KindFilter = LessonKind | 'all'

function useLessonFilters<T>(items: T[], lessonOf: (x: T) => Lesson, extra: (x: T) => string = () => '') {
  const [kind, setKind] = useState<KindFilter>('all')
  const [area, setArea] = useState<LessonArea | ''>('')
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = items.filter((x) => {
    const l = lessonOf(x)
    return (kind === 'all' || l.kind === kind) && (!area || l.area === area)
      && (!q || [l.title, l.detail, l.action, l.by, areaName(l.area), extra(x)].join(' ').toLowerCase().includes(q))
  })
  const count = (k: KindFilter) => items.filter((x) => k === 'all' || lessonOf(x).kind === k).length
  const filtered = kind !== 'all' || !!area || !!q
  const bar = (
    <div className="filters" role="search" aria-label="Lesson filters">
      <div className="seg" role="group" aria-label="Show">
        {(['all', ...LESSON_KINDS.map(([k]) => k)] as KindFilter[]).map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {k === 'all' ? 'All' : lessonKindName(k)} <span className="seg-n">{count(k)}</span>
          </button>
        ))}
      </div>
      <select className="input" aria-label="Area" value={area} onChange={(e) => setArea(e.target.value as LessonArea | '')}>
        <option value="">All areas</option>
        {LESSON_AREAS.map(([a, label]) => <option key={a} value={a}>{label}</option>)}
      </select>
      <input className="input filter" type="search" placeholder="Filter lessons" aria-label="Filter lessons" value={query} onChange={(e) => setQuery(e.target.value)} />
      {filtered && <button className="btn ghost small" onClick={() => { setKind('all'); setArea(''); setQuery('') }}>Clear filters</button>}
    </div>
  )
  return { shown, bar, setArea }
}

function LessonsLog({ project, onEdit }: { project: Project; onEdit: (lesson?: Lesson) => void }) {
  const all = orderLessons(project.lessons)
  const { shown, bar } = useLessonFilters(all, (l) => l)
  const tally = tallyLessons(all)
  return (
    <section className="dash-card close-lessons" aria-labelledby="co-lessons">
      <header>
        <h2 id="co-lessons">Lessons learned {all.length > 0 && <span className="n">{all.length}</span>}</h2>
        <button className="btn primary small" onClick={() => onEdit()}>+ Lesson</button>
      </header>
      {!all.length ? (
        <p className="note">Log what went well and what to do differently, while it's fresh. You don't have to wait for the end of the project. Lessons from every project come together in the program view.</p>
      ) : (
        <>
          <p className="note">
            {tally.slice(0, 3).map((t) => `${areaName(t.area)} (${t.keep + t.change})`).join(', ')}
            {tally.length > 3 ? ` and ${tally.length - 3} more areas` : ''}.
          </p>
          {bar}
          {shown.length
            ? <LessonTable lessons={shown} onEdit={onEdit} label="Lessons learned" />
            : <p className="note">No lessons match these filters.</p>}
        </>
      )}
    </section>
  )
}

export function LessonDialog({ lesson, dispatch, onClose, asOf = today() }: { lesson?: Lesson; dispatch: Props['dispatch']; onClose: () => void; asOf?: number }) {
  const [title, setTitle] = useState(lesson?.title ?? '')
  const [kind, setKind] = useState<LessonKind>(lesson?.kind ?? 'change')
  const [area, setArea] = useState<LessonArea>(lesson?.area ?? 'process')
  const [detail, setDetail] = useState(lesson?.detail ?? '')
  const [action, setAction] = useState(lesson?.action ?? '')
  const [by, setBy] = useState(lesson?.by ?? '')
  const [logged, setLogged] = useState(lesson?.logged ?? fromDay(asOf))
  const [error, setError] = useState('')

  const save = () => {
    if (!title.trim()) return setError('Say what happened in a line.')
    if (!isValidDate(logged)) return setError('Pick the date it was logged.')
    dispatch({
      type: 'saveLesson',
      lesson: { id: lesson?.id ?? makeId(), title: title.trim(), kind, area, detail: detail.trim(), action: action.trim(), by: by.trim(), logged },
    })
    onClose()
  }

  return (
    <Modal
      title={lesson ? 'Edit lesson' : 'Log a lesson learned'}
      onClose={onClose}
      onSubmit={save}
      footer={<>
        {lesson && <DeleteButton label="Delete lesson" onConfirm={() => { dispatch({ type: 'deleteLesson', id: lesson.id }); onClose() }} />}
        <div className="r">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">{lesson ? 'Save' : 'Log lesson'}</button>
        </div>
      </>}
    >
      <div className="fgrid">
        <Field label="What happened" full><input className="input" placeholder="e.g. Content sign-off took twice as long as planned" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <fieldset className="field">
          <legend>Type</legend>
          <div className="seg" role="group" aria-label="Type">
            {LESSON_KINDS.map(([k, label]) => (
              <button type="button" key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>
            ))}
          </div>
        </fieldset>
        <Field label="Area">
          <select className="input" value={area} onChange={(e) => setArea(e.target.value as LessonArea)}>
            {LESSON_AREAS.map(([a, label]) => <option key={a} value={a}>{label}</option>)}
          </select>
        </Field>
        <Field label="Detail" full><textarea className="input" placeholder="What happened and why" value={detail} onChange={(e) => setDetail(e.target.value)} /></Field>
        <Field label={kind === 'keep' ? 'Keep doing' : 'Next time'} full>
          <textarea className="input" placeholder={kind === 'keep' ? 'What to repeat on the next project' : 'What to do differently'} value={action} onChange={(e) => setAction(e.target.value)} />
        </Field>
        <Field label="Raised by"><input className="input" value={by} onChange={(e) => setBy(e.target.value)} /></Field>
        <Field label="Logged"><input className="input" type="date" value={logged} onChange={(e) => setLogged(e.target.value)} /></Field>
      </div>
      <FormError message={error} />
    </Modal>
  )
}

function CloseDialog({ project, dispatch, toast, onClose, asOf }: { project: Project; dispatch: Props['dispatch']; toast: Props['toast']; onClose: () => void; asOf: number }) {
  const [on, setOn] = useState(fromDay(asOf))
  const [summary, setSummary] = useState(project.closeout?.summary ?? '')
  const [error, setError] = useState('')
  const left = checklistOf(project).filter((i) => !i.done)
  const save = () => {
    if (!isValidDate(on)) return setError('Pick the day it closed.')
    dispatch({ type: 'saveCloseout', closeout: closeProject(project, on, summary) })
    toast(`${projectName(project)} is closed`)
    onClose()
  }
  return (
    <Modal
      title="Close the project"
      onClose={onClose}
      onSubmit={save}
      footer={<div className="r">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary">Close project</button>
      </div>}
    >
      {left.length > 0 && (
        <p className="note warn">
          {plural(left.length, 'closure step')} {left.length === 1 ? 'is' : 'are'} not ticked off: {left.slice(0, 3).map((i) => i.text).join('; ')}{left.length > 3 ? '; …' : ''}. You can still close it, and reopen it later.
        </p>
      )}
      <div className="fgrid">
        <Field label="Closed on"><input className="input" type="date" value={on} onChange={(e) => setOn(e.target.value)} /></Field>
        <Field label="Closing note" full>
          <textarea className="input" placeholder="The outcome, what was handed over and to whom" value={summary} onChange={(e) => setSummary(e.target.value)} />
        </Field>
      </div>
      <FormError message={error} />
    </Modal>
  )
}

/**
 * The program's Lessons tab: where each project is with closing, the areas
 * lessons cluster in across projects, and every lesson in one log.
 */
export function ProgramLessons({ state, onOpenProject }: { state: AppState; onOpenProject: (projectId: string, view?: View) => void }) {
  const data = useMemo(() => programLessons(state), [state])
  const { shown, bar, setArea } = useLessonFilters(data.lessons, (x) => x.lesson, (x) => `${x.project.key} ${x.project.name}`)
  const projectOf = new Map(data.lessons.map((x) => [x.lesson.id, x.project]))
  const closedCount = data.projects.filter((p) => p.closed).length

  return (
    <div className="closeout program-lessons">
      <section className="dash-card" aria-labelledby="pl-projects">
        <header><h2 id="pl-projects">Close-out by project <span className="n">{closedCount}/{data.projects.length} closed</span></h2></header>
        <div className="table-scroll">
          <table className="risk-table program-table close-projects">
            <thead><tr><th>Project</th><th>Status</th><th>Checklist</th><th>Finish vs baseline</th><th>Lessons</th></tr></thead>
            <tbody>
              {data.projects.map((p) => (
                <tr key={p.project.id}>
                  <td><button className="link-btn" onClick={() => onOpenProject(p.project.id, 'closeout')}><span className="k mono">{p.project.key}</span> {projectName(p.project)}</button></td>
                  <td>{p.closed ? <span className="lesson-kind keep">Closed {formatDay(toDay(p.closed))}</span> : <span className="note">Running</span>}</td>
                  <td className="mono">{p.checklist.done}/{p.checklist.total}</td>
                  <td className={slipClass(p.finishSlip)}>{p.finishSlip === null ? '–' : formatVariance(p.finishSlip)}</td>
                  <td className="mono">{p.lessons}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="dash-card" aria-labelledby="pl-areas">
        <header><h2 id="pl-areas">Themes across the program</h2></header>
        {data.areas.length ? (
          <ul className="lesson-areas">
            {data.areas.map((a) => (
              <li key={a.area}>
                <button className="dash-row" onClick={() => setArea(a.area)} title={`Show ${areaName(a.area).toLowerCase()} lessons`}>
                  <span className="what"><span className="nm">{areaName(a.area)}</span><small>{plural(a.projects, 'project')}</small></span>
                  <span className="area-counts">
                    {a.change > 0 && <span className="lesson-kind change">{a.change} to improve</span>}
                    {a.keep > 0 && <span className="lesson-kind keep">{a.keep} went well</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="note">No lessons logged in any project yet. Log them from each project's Close-out tab.</p>}
      </section>

      {data.lessons.length > 0 && (
        <section className="dash-card close-lessons" aria-labelledby="pl-log">
          <header><h2 id="pl-log">Every lesson <span className="n">{data.lessons.length}</span></h2></header>
          {bar}
          {shown.length
            ? <LessonTable lessons={shown.map((x) => x.lesson)} projectOf={(l) => projectOf.get(l.id)!} label="Lessons across the program" />
            : <p className="note">No lessons match these filters.</p>}
        </section>
      )}
    </div>
  )
}

