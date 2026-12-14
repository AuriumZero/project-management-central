import { useMemo, useState } from 'react'
import { formatDay } from '../lib/dates'
import { outline } from '../lib/plan'
import type { AppState, ChangeRequest, Project, Task } from '../lib/types'
import { compareTrial, formatShift, slipTask, trialSummary } from '../lib/whatIf'
import type { WhatIf } from '../state/useWhatIf'

interface WhatIfPanelProps {
  /** The real plan. */
  state: AppState
  project: Project
  whatIf: WhatIf
  /** Opens a new change request filled in from the trial. */
  onRaiseChange: (preset: Partial<ChangeRequest>) => void
}

const name = (t: Task) => t.name.trim() || 'Untitled task'
const day = (n: number) => formatDay(n, { weekday: 'short', month: 'short', day: 'numeric' })
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const signed = (n: number) => (n > 0 ? `+${n}d` : `${n}d`)

/**
 * Try a slip before committing it: shows how the finish, the critical path
 * and other projects would move. Edits on the chart while it's open are
 * tried out too.
 */
export function WhatIfPanel({ state, project, whatIf, onRaiseChange }: WhatIfPanelProps) {
  const rows = outline(whatIf.active ? whatIf.preview.projects.find((p) => p.id === project.id)?.tasks ?? project.tasks : project.tasks)
  const [taskId, setTaskId] = useState('')
  const [delay, setDelay] = useState('5')
  const [extra, setExtra] = useState('')
  const result = useMemo(() => compareTrial(state, whatIf.preview), [state, whatIf.preview])
  const trialProject = whatIf.preview.projects.find((p) => p.id === project.id) ?? project
  const target = taskId || rows.find((r) => !r.task.milestone || rows.length === 1)?.task.id || ''

  const tryIt = () => {
    const changes = slipTask(trialProject, target, Math.round(Number(delay) || 0), Math.round(Number(extra) || 0))
    if (changes.length) whatIf.add(changes)
  }

  const finishClass = result.days > 0 ? 'late' : result.days < 0 ? 'early' : ''
  const tried = whatIf.changes.length > 0

  return (
    <section className="whatif" aria-label="Schedule what-if">
      <header>
        <div>
          <h2>What-if</h2>
          <p className="note">Nothing is saved until you apply. Grey bars show the plan as it is now; drag bars or edit tasks to try more.</p>
        </div>
        <div className="whatif-actions">
          <button className="btn" onClick={whatIf.discard}>Discard</button>
          <button
            className="btn"
            disabled={!tried}
            onClick={() => onRaiseChange({
              kind: 'schedule',
              title: whatIf.changes.length === 1 ? whatIf.changes[0].label : `Schedule change: ${plural(whatIf.changes.length, 'change')}`,
              days: result.days,
              description: trialSummary(whatIf.changes, result),
              tasks: [...new Set(result.moved.map((m) => m.task.parentId || m.task.id))],
            })}
            title="Log this as a schedule change request to get it approved, before applying it"
          >Raise change request</button>
          <button className="btn primary" disabled={!tried} onClick={whatIf.apply}>Apply {tried ? plural(whatIf.changes.length, 'change') : 'changes'}</button>
        </div>
      </header>

      <form className="whatif-try" onSubmit={(e) => { e.preventDefault(); tryIt() }}>
        <label>
          <span>Task</span>
          <select className="input" value={target} onChange={(e) => setTaskId(e.target.value)} aria-label="Task to slip">
            {rows.map(({ task, depth, num }) => (
              <option key={task.id} value={task.id}>{num}. {depth ? '  ' : ''}{name(task)}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Start later by</span>
          <span className="whatif-num"><input className="input mono" type="number" step={1} value={delay} onChange={(e) => setDelay(e.target.value)} aria-label="Working days to slip the start" /> days</span>
        </label>
        <label>
          <span>Add to length</span>
          <span className="whatif-num"><input className="input mono" type="number" step={1} value={extra} placeholder="0" onChange={(e) => setExtra(e.target.value)} aria-label="Working days to add to the length" /> days</span>
        </label>
        <button className="btn" type="submit" disabled={!target}>Try it</button>
      </form>

      {tried && (
        <ol className="whatif-changes" aria-label="Changes tried">
          {whatIf.changes.map((c, i) => (
            <li key={i}>
              {c.label}
              <button className="row-btn" aria-label={`Take back: ${c.label}`} title="Take this change back" onClick={() => whatIf.remove(i)}>×</button>
            </li>
          ))}
        </ol>
      )}

      <div className="whatif-result" aria-live="polite">
        <div className="whatif-figure">
          <span className="label">Finish</span>
          {result.before !== null && result.after !== null ? (
            <>
              <b className={finishClass}>{day(result.after)}</b>
              <span className="note">{tried ? <>was {day(result.before)}: <span className={finishClass}>{formatShift(result.days)}</span></> : 'as planned now'}</span>
            </>
          ) : <b>No dates yet</b>}
        </div>
        {result.baseline && (
          <div className="whatif-figure">
            <span className="label">Against baseline</span>
            <b className={result.baseline.after > 0 ? 'late' : ''}>{result.baseline.after === 0 ? 'On time' : `${signed(result.baseline.after)}`}</b>
            <span className="note">{tried && result.baseline.after !== result.baseline.before ? `now ${result.baseline.before === 0 ? 'on time' : signed(result.baseline.before)}` : 'working days at the finish'}</span>
          </div>
        )}
        <div className="whatif-figure">
          <span className="label">Critical tasks</span>
          <b>{result.critical}</b>
          <span className="note">
            {result.nowCritical.length || result.noLongerCritical.length
              ? [result.nowCritical.length ? `${result.nowCritical.length} join` : '', result.noLongerCritical.length ? `${result.noLongerCritical.length} leave` : ''].filter(Boolean).join(', ')
              : tried ? 'same tasks' : 'shown in red'}
          </span>
        </div>
        <div className="whatif-figure">
          <span className="label">Tasks moved</span>
          <b>{result.moved.length}</b>
          <span className="note">{result.others.length ? `${plural(result.others.length, 'other project')} too` : 'in this project'}</span>
        </div>
      </div>

      {tried && (result.nowCritical.length > 0 || result.noLongerCritical.length > 0 || result.others.length > 0 || result.moved.length > 0) && (
        <ul className="whatif-detail">
          {result.nowCritical.length > 0 && <li><b className="late">Becomes critical:</b> {result.nowCritical.map(name).join(', ')}</li>}
          {result.noLongerCritical.length > 0 && <li><b>No longer critical:</b> {result.noLongerCritical.map(name).join(', ')}</li>}
          {result.moved.length > 0 && (
            <li>
              <b>Moves:</b> {result.moved.slice(0, 8).map((m) => `${name(m.task)} ${m.finish ? signed(m.finish) : `starts ${signed(m.start)}`}`).join(', ')}
              {result.moved.length > 8 ? `, and ${result.moved.length - 8} more` : ''}
            </li>
          )}
          {result.others.map((o) => (
            <li key={o.project.id}><b>{o.project.key}</b> {o.project.name.trim() || 'Untitled project'} finishes {day(o.after)}, {formatShift(o.days)}</li>
          ))}
        </ul>
      )}
    </section>
  )
}
