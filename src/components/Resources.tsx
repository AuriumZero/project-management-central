import { useMemo, useState } from 'react'
import { formatDay, today } from '../lib/dates'
import {
  busyOn, clampCapacity, dayRange, describeOverload, FULL_TIME, overloads, resources, unassigned, weeklyLoad, weekStart,
} from '../lib/resources'
import type { Assignment, Resource, WeekLoad } from '../lib/resources'
import type { AppState, Project, Task } from '../lib/types'
import type { Action } from '../state/reducer'

interface ResourceViewProps {
  state: AppState
  dispatch: (action: Action) => void
  /** Shows the people working on this project (with their load across every project). The whole program when absent. */
  project?: Project
  /** Opens a task in its project. */
  onOpenTask: (projectId: string, task: Task) => void
  /** The day to judge from; today unless a test fixes it. */
  asOf?: number
}

/** Weeks shown at once. */
const WEEKS = 12

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const taskName = (t: Task) => t.name.trim() || 'Untitled task'
const short = (day: number) => formatDay(day, { month: 'short', day: 'numeric' })

/** How full a week is, for the cell's colour. */
function fill(w: WeekLoad, capacity: number): string {
  if (!w.peak) return ''
  if (w.over) return 'over'
  return w.peak >= capacity ? 'full' : 'part'
}

/**
 * Who is assigned to what, and how much of each week they're booked for. A
 * person's load counts their unfinished tasks in every project, so a clash
 * between two projects shows in both.
 */
export function ResourceView({ state, dispatch, project, onOpenTask, asOf = today() }: ResourceViewProps) {
  const thisWeek = weekStart(asOf)
  const [first, setFirst] = useState(thisWeek)
  const weeks = useMemo(() => Array.from({ length: WEEKS }, (_, i) => first + i * 7), [first])
  const everyone = useMemo(() => resources(state), [state])
  // On a project, the people with work in it.
  const people = useMemo(
    () => (project ? everyone.filter((r) => r.work.some((a) => a.project.id === project.id)) : everyone),
    [everyone, project])
  const over = useMemo(() => {
    const keys = new Set(people.map((r) => r.key))
    return overloads(state, asOf).filter((o) => keys.has(o.key))
  }, [state, asOf, people])
  const overPeople = new Set(over.map((o) => o.key))
  const open = useMemo(() => unassigned(project ? [project] : state.projects), [state, project])
  const [shut, setShut] = useState<Set<string>>(() => new Set())
  const toggle = (key: string) => setShut((s) => {
    const next = new Set(s)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })
  const home = project?.id
  const multi = state.projects.length > 1

  if (!people.length) {
    return (
      <div className="blank">
        <h2>No one is assigned yet</h2>
        <p>Type a name in a task's Assignee column, or several separated by commas. Each person's unfinished tasks show here by week, with anyone booked for more than a full day flagged.</p>
      </div>
    )
  }

  const verdict = over.length
    ? `${overPeople.size === 1 ? '1 person is' : `${overPeople.size} people are`} booked for more than they have from today on.`
    : 'Nobody is booked for more than they have from today on.'

  return (
    <div className="resources">
      <section className={`budget-summary res-summary ${over.length ? 'over' : 'ok'}`} aria-label="Resource summary">
        <dl className="dash-figures">
          <div><dt>People</dt><dd>{people.length}</dd></div>
          <div><dt>Over-allocated</dt><dd className={over.length ? 'late' : ''}>{overPeople.size}</dd></div>
          <div><dt>Unassigned tasks</dt><dd>{open.length}</dd></div>
        </dl>
        <p className={`budget-verdict ${over.length ? 'over' : ''}`}>{verdict}{project && multi ? ' Loads count work in every project.' : ''}</p>
        {over.length > 0 && (
          <ul className="res-overloads" aria-label="Over-allocations">
            {over.map((o) => (
              <li key={`${o.key}-${o.from}`}>
                <span className="flag overdue">{o.peak}%</span>
                <span>
                  <b>{o.person}</b> {dayRange(o.from, o.to)}
                  {o.capacity !== FULL_TIME && <span className="muted"> (capacity {o.capacity}%)</span>}:{' '}
                  {o.work.map((a, i) => (
                    <span key={`${a.project.id}-${a.task.id}`}>
                      {i ? ', ' : ''}
                      <button className="link-btn" title={describeOverload(o, home)} onClick={() => onOpenTask(a.project.id, a.task)}>
                        {multi && a.project.id !== home && <span className="k">{a.project.key}</span>}{taskName(a.task)}
                      </button>
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="filters res-nav">
        <div className="seg" role="group" aria-label="Weeks shown">
          <button onClick={() => setFirst((f) => f - 28)} title="Four weeks earlier">‹ Earlier</button>
          <button aria-pressed={first === thisWeek} onClick={() => setFirst(thisWeek)}>This week</button>
          <button onClick={() => setFirst((f) => f + 28)} title="Four weeks later">Later ›</button>
        </div>
        <span className="note">Weeks of {short(weeks[0])} – {formatDay(weeks[WEEKS - 1] + 6, { month: 'short', day: 'numeric', year: 'numeric' })}. Each cell is the busiest day that week, as a share of a full day.</span>
        <button className="btn ghost small" onClick={() => setShut(shut.size ? new Set() : new Set(people.map((r) => r.key)))}>
          {shut.size ? 'Show all tasks' : 'Hide tasks'}
        </button>
      </div>

      <div className="risks budget-wrap">
        <table className="risk-table res-table" aria-label="Workload by week">
          <thead>
            <tr>
              <th className="res-who">Person</th>
              <th className="res-cap" title="How much of a full day they can work. Set it lower for part-timers.">Capacity</th>
              {weeks.map((w) => <th key={w} className={`res-week${w === thisWeek ? ' now' : ''}`} title={`Week of ${short(w)}`}>{short(w)}</th>)}
            </tr>
          </thead>
          <tbody>
            {people.map((r) => (
              <PersonRows
                key={r.key}
                r={r}
                weeks={weeks}
                thisWeek={thisWeek}
                expanded={!shut.has(r.key)}
                flagged={overPeople.has(r.key)}
                home={home}
                multi={multi}
                onToggle={() => toggle(r.key)}
                onCapacity={(capacity) => dispatch({ type: 'setCapacity', name: r.name, capacity })}
                onOpenTask={onOpenTask}
              />
            ))}
          </tbody>
        </table>
      </div>

      {open.length > 0 && (
        <p className="note res-unassigned">
          Nobody is assigned to {plural(open.length, 'unfinished task')}:{' '}
          {open.slice(0, 12).map(({ project: p, task }, i) => (
            <span key={`${p.id}-${task.id}`}>
              {i ? ', ' : ''}
              <button className="link-btn" onClick={() => onOpenTask(p.id, task)}>{multi && !project && <span className="k">{p.key}</span>}{taskName(task)}</button>
            </span>
          ))}
          {open.length > 12 ? `, and ${open.length - 12} more` : ''}.
        </p>
      )}
    </div>
  )
}

interface PersonRowsProps {
  r: Resource
  weeks: readonly number[]
  thisWeek: number
  expanded: boolean
  flagged: boolean
  home?: string
  multi: boolean
  onToggle: () => void
  onCapacity: (capacity: number) => void
  onOpenTask: (projectId: string, task: Task) => void
}

function PersonRows({ r, weeks, thisWeek, expanded, flagged, home, multi, onToggle, onCapacity, onOpenTask }: PersonRowsProps) {
  const load = weeklyLoad(r.work, r.capacity, weeks)
  // Only the work that falls in or after the weeks shown, or is still running.
  const shown = r.work.filter((a) => a.end >= weeks[0] && a.start < weeks[weeks.length - 1] + 7)
  const commit = (text: string) => {
    const n = clampCapacity(Number(text))
    if (text.trim() !== '' && n !== r.capacity) onCapacity(n)
  }
  return (
    <>
      <tr className={`res-person${flagged ? ' flagged' : ''}`}>
        <td className="res-who">
          <button className="twisty" aria-expanded={expanded} aria-label={`${expanded ? 'Hide' : 'Show'} ${r.name}'s tasks`} onClick={onToggle}>{expanded ? '▾' : '▸'}</button>
          <b>{r.name}</b>
          <span className="note"> {plural(r.work.length, 'task')}</span>
          {flagged && <span className="flag overdue" title="Booked for more than their capacity from today on">Over</span>}
        </td>
        <td className="res-cap">
          <input
            key={r.capacity}
            className="input mono"
            type="number"
            min={0}
            max={500}
            step={10}
            defaultValue={r.capacity}
            aria-label={`Capacity of ${r.name}, percent of a full day`}
            onBlur={(e) => commit(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') commit(e.currentTarget.value) }}
          />%
        </td>
        {load.map((w, i) => (
          <td
            key={weeks[i]}
            className={`res-cell ${fill(w, r.capacity)}${weeks[i] === thisWeek ? ' now' : ''}`}
            title={w.peak ? `Week of ${short(weeks[i])}: up to ${w.peak}% of a day${w.over ? `, over capacity on ${plural(w.over, 'day')}` : ''}\n${w.items.map((a) => `${taskName(a.task)} (${a.allocation}%)`).join('\n')}` : `Week of ${short(weeks[i])}: nothing booked`}
          >{w.peak ? `${w.peak}%` : ''}</td>
        ))}
      </tr>
      {expanded && shown.map((a) => <TaskRow key={`${a.project.id}-${a.task.id}`} a={a} weeks={weeks} thisWeek={thisWeek} home={home} multi={multi} onOpenTask={onOpenTask} />)}
    </>
  )
}

function TaskRow({ a, weeks, thisWeek, home, multi, onOpenTask }: { a: Assignment; weeks: readonly number[]; thisWeek: number; home?: string; multi: boolean; onOpenTask: (projectId: string, task: Task) => void }) {
  const other = home !== undefined && a.project.id !== home
  return (
    <tr className={`res-task${other ? ' other' : ''}`}>
      <td className="res-who">
        <button className="link-btn" onClick={() => onOpenTask(a.project.id, a.task)} title={`${taskName(a.task)}: ${dayRange(a.start, a.end)}${other ? ` in ${a.project.name}` : ''}`}>
          {multi && (other || home === undefined) && <span className="k">{a.project.key}</span>}{taskName(a.task)}
        </button>
        <span className="note"> {dayRange(a.start, a.end)}</span>
      </td>
      <td className="res-cap mono">{a.allocation}%</td>
      {weeks.map((w) => {
        let on = false
        for (let d = w; d < w + 7 && !on; d++) on = busyOn(a, d)
        return <td key={w} className={`res-cell task${on ? ' on' : ''}${w === thisWeek ? ' now' : ''}`}>{on ? <i aria-label={`${a.allocation}%`} /> : null}</td>
      })}
    </tr>
  )
}
