import { useMemo } from 'react'
import { formatVariance } from '../lib/baseline'
import { dashboard, relativeDays } from '../lib/dashboard'
import { formatDay, toDay, today } from '../lib/dates'
import { HEALTH_NAMES } from '../lib/statusReport'
import { raidTiming } from '../lib/raidDates'
import { isAwaited, kindLabel } from '../lib/riskHistory'
import { DueNote } from './RaidDate'
import { BudgetBar, BudgetFlag } from './Budget'
import { flaggedLines, flagText, money, projectBudget, refLabel, shareText } from '../lib/budget'
import { showRaidType } from './RiskLog'
import { ChangeCard } from './Changes'
import { EarnedValueCard } from './EarnedValue'
import type { ChangeRequest, Project, Task, Ticket, View } from '../lib/types'

interface DashboardProps {
  project: Project
  onOpenTask: (task: Task) => void
  onOpenTicket: (ticket: Ticket) => void
  onView: (view: View) => void
  /** Opens the board showing only past-due tickets. */
  onOverdueTickets: () => void
  /** Opens a change request. */
  onOpenChange?: (change: ChangeRequest) => void
  /** Opens the Budget tab on earned value. */
  onEarnedValue?: () => void
  /** The day to judge from; today unless a test fixes it. */
  asOf?: number
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const clip = (s: string) => (s.length > 70 ? `${s.slice(0, 68).trimEnd()}…` : s)
const name = (t: { name: string }) => t.name.trim() || 'Untitled task'

/** One screen that says how the project is doing and what needs attention. */
export function Dashboard({ project, onOpenTask, onOpenTicket, onView, onOverdueTickets, onOpenChange, onEarnedValue, asOf = today() }: DashboardProps) {
  const d = useMemo(() => dashboard(project, asOf), [project, asOf])
  const { health, tickets } = d
  // Opens the RAID log showing only decisions and dependencies.
  const openDecisions = () => { showRaidType('decision', 'due'); onView('risks') }
  // Opens the whole RAID log, soonest date first.
  const openByDate = () => { showRaidType('all', 'due'); onView('risks') }
  const lateRaid = d.raidDue.some((r) => (raidTiming(r, asOf, project.tasks)?.state === 'overdue'))
  const openRisks = project.risks.filter((r) => !r.closed && (r.kind === 'risk' || r.kind === 'issue')).length
  const budget = useMemo(() => projectBudget(project), [project])
  const overBudget = useMemo(() => flaggedLines(project), [project])
  const year = new Date(asOf * 86_400_000).getUTCFullYear()
  const day = (n: number) => formatDay(n, new Date(n * 86_400_000).getUTCFullYear() === year
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' })

  return (
    <div className="dash">
      <section className={`dash-card dash-health ${health?.health ?? 'none'}`} aria-labelledby="dash-health">
        <div className="dash-verdict">
          <h2 id="dash-health" className="dash-label">Overall status</h2>
          {health ? (
            <>
              <b className="verdict">{HEALTH_NAMES[health.health]}</b>
              <span className="why">{health.why[0].toUpperCase() + health.why.slice(1)}</span>
            </>
          ) : (
            <>
              <b className="verdict">No plan yet</b>
              <span className="why">Add tasks on the Plan &amp; Gantt tab to see how the project is doing.</span>
            </>
          )}
        </div>
        {health && (
          <dl className="dash-figures">
            <div>
              <dt>Complete</dt>
              <dd>{health.progress}%<span className="meter" aria-hidden="true"><i style={{ width: `${health.progress}%` }} /></span></dd>
            </div>
            <div>
              <dt>Finish</dt>
              <dd>
                {day(health.end)}
                {health.slip !== null && <small className={health.slip > 0 ? 'late' : 'ok'}>{health.slip === 0 ? 'on the baseline' : `${formatVariance(health.slip)} vs baseline`}</small>}
              </dd>
            </div>
            <div>
              <dt>Milestones</dt>
              <dd>{d.milestonesDone} of {d.milestonesTotal}<small>done</small></dd>
            </div>
            <div>
              <dt>Past due</dt>
              <dd className={health.overdue.length ? 'late' : ''}>{health.overdue.length}<small>{health.overdue.length === 1 ? 'task' : 'tasks'}</small></dd>
            </div>
          </dl>
        )}
      </section>

      <section className="dash-card" aria-labelledby="dash-milestones">
        <header>
          <h2 id="dash-milestones">Next milestones</h2>
          <button className="btn ghost small" onClick={() => onView('gantt')}>Open plan</button>
        </header>
        {d.milestones.length ? (
          <ul className="dash-list">
            {d.milestones.map(({ task, state, days, variance }) => (
              <li key={task.id}>
                <button className="dash-row" onClick={() => onOpenTask(task)}>
                  <span className="diamond" aria-hidden="true" />
                  <span className="what">
                    <span className="nm">{name(task)}</span>
                    {variance !== null && variance !== 0 && <small className={variance > 0 ? 'late' : 'ok'}>{formatVariance(variance)} vs baseline</small>}
                  </span>
                  <span className={`when${state === 'overdue' ? ' late' : ''}`}>
                    <span className="mono">{day(toDay(task.end))}</span>
                    <small>{state === 'overdue' ? `Overdue, ${-days} day${days === -1 ? '' : 's'}` : relativeDays(days)}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="note">{d.milestonesTotal ? 'Every milestone is done.' : 'No milestones in the plan. Tick “Milestone” on a task to track it here.'}</p>
        )}
      </section>

      <section className="dash-card" aria-labelledby="dash-overdue">
        <header>
          <h2 id="dash-overdue">Overdue tasks{d.overdue.length > 0 && <span className="n late">{d.overdue.length}</span>}</h2>
        </header>
        {d.overdue.length ? (
          <ul className="dash-list">
            {d.overdue.slice(0, 6).map(({ task, parent, daysLate }) => (
              <li key={task.id}>
                <button className="dash-row" onClick={() => onOpenTask(task)}>
                  <span className="what">
                    <span className="nm">{name(task)}</span>
                    <small>{[parent && name(parent), task.assignee.trim(), `${task.progress}% done`].filter(Boolean).join(' · ')}</small>
                  </span>
                  <span className="when late">
                    <span className="mono">{day(toDay(task.end))}</span>
                    <small>{plural(daysLate, 'day')} late</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="note">Nothing is past due.</p>
        )}
        {d.overdue.length > 6 && <p className="note">…and {d.overdue.length - 6} more.</p>}
      </section>

      <section className="dash-card" aria-labelledby="dash-soon">
        <header>
          <h2 id="dash-soon">Due in the next 14 days{d.dueSoon.length > 0 && <span className="n">{d.dueSoon.length}</span>}</h2>
        </header>
        {d.dueSoon.length ? (
          <ul className="dash-list">
            {d.dueSoon.slice(0, 6).map(({ task, parent, days }) => (
              <li key={task.id}>
                <button className="dash-row" onClick={() => onOpenTask(task)}>
                  <span className="what">
                    <span className="nm">{name(task)}</span>
                    <small>{[parent && name(parent), task.assignee.trim(), `${task.progress}% done`].filter(Boolean).join(' · ')}</small>
                  </span>
                  <span className="when">
                    <span className="mono">{day(toDay(task.end))}</span>
                    <small>{relativeDays(days)}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="note">Nothing else is due in the next two weeks.</p>
        )}
        {d.dueSoon.length > 6 && <p className="note">…and {d.dueSoon.length - 6} more.</p>}
      </section>

      <section className="dash-card" aria-labelledby="dash-tickets">
        <header>
          <h2 id="dash-tickets">Open tickets<span className="n">{tickets.open}</span></h2>
          <button className="btn ghost small" onClick={() => onView('board')}>Open board</button>
        </header>
        {tickets.open > 0 && (
          <>
            <div className="dash-stack" role="img" aria-label={tickets.byStatus.map((s) => `${s.count} ${s.label.toLowerCase()}`).join(', ')}>
              {tickets.byStatus.map((s) => s.count > 0 && <i key={s.status} className={s.status} style={{ flexGrow: s.count }} />)}
            </div>
            <ul className="dash-legend" aria-hidden="true">
              {tickets.byStatus.map((s) => <li key={s.status}><i className={s.status} />{s.label} <b>{s.count}</b></li>)}
            </ul>
          </>
        )}
        {tickets.overdue > 0 && (
          <button className="btn small dash-late" onClick={onOverdueTickets}>{plural(tickets.overdue, 'ticket')} past due</button>
        )}
        {tickets.notable.length ? (
          <ul className="dash-list">
            {tickets.notable.map((k) => {
              const late = !!k.due && toDay(k.due) < asOf
              return (
                <li key={k.id}>
                  <button className="dash-row" onClick={() => onOpenTicket(k)}>
                    <span className="what">
                      <span className="nm"><span className="k">{project.key}-{k.num}</span> {k.title.trim() || 'Untitled'}</span>
                      <small><span className={`pill ${k.priority}`}>{cap(k.priority)}</span></small>
                    </span>
                    {k.due && (
                      <span className={`when${late ? ' late' : ''}`}>
                        <span className="mono">{day(toDay(k.due))}</span>
                        <small>{late ? 'Past due' : relativeDays(toDay(k.due) - asOf)}</small>
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="note">{tickets.open ? 'Nothing urgent or past due.' : 'No open tickets.'}</p>
        )}
      </section>

      <section className="dash-card" aria-labelledby="dash-risks">
        <header>
          <h2 id="dash-risks">Top risks and issues{openRisks > 0 && <span className="n">{openRisks}</span>}</h2>
          <button className="btn ghost small" onClick={() => onView('risks')}>Open log</button>
        </header>
        {d.risks.length ? (
          <ul className="dash-list">
            {d.risks.map((r) => (
              <li key={r.id}>
                <button className="dash-row" onClick={() => onView('risks')}>
                  <span className="what">
                    <span className="nm">{r.name.trim() || 'Untitled'}</span>
                    <small>{r.kind === 'issue' ? 'Issue' : `Risk, ${r.likelihood}% likely`}{raidTiming(r, asOf, project.tasks) && <> · <DueNote risk={r} tasks={project.tasks} asOf={asOf} /></>}</small>
                  </span>
                  <span className={`pill ${r.impact === 'medium' ? 'medium' : r.impact === 'high' ? 'urgent' : 'low'}`}>{cap(r.impact)} impact</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="note">{project.risks.some((r) => r.kind === 'risk' || r.kind === 'issue') ? 'No open risks or issues.' : 'No risks or issues logged.'}</p>
        )}
      </section>

      <section className="dash-card" aria-labelledby="dash-decisions">
        <header>
          <h2 id="dash-decisions">Decisions &amp; dependencies{d.decisionsOpen > 0 && <span className="n">{d.decisionsOpen}</span>}</h2>
          <button className="btn ghost small" onClick={openDecisions}>Open in RAID log</button>
        </header>
        {d.decisions.length ? (
          <>
            <ul className="dash-list">
              {d.decisions.map((r) => (
                <li key={r.id}>
                  <button className="dash-row" onClick={openDecisions}>
                    <span className="what">
                      <span className="nm">{r.name.trim() || 'Untitled'}</span>
                      <small>
                        {kindLabel(r.kind)}
                        {r.due || r.task ? <> · <DueNote risk={r} tasks={project.tasks} asOf={asOf} /></> : r.logged && ` · Logged ${day(toDay(r.logged))}`}
                        {r.notes.trim() && ` · ${clip(r.notes.trim())}`}
                      </small>
                    </span>
                    <span className={`pill ${r.impact === 'medium' ? 'medium' : r.impact === 'high' ? 'urgent' : 'low'}`}>{cap(r.impact)} impact</span>
                  </button>
                </li>
              ))}
            </ul>
            {d.decisionsOpen > d.decisions.length && <p className="note">And {d.decisionsOpen - d.decisions.length} more in the RAID log.</p>}
          </>
        ) : (
          <p className="note">Nothing waiting. Log a Decision or a Dependency in the RAID log, and close it once it's decided or has arrived.</p>
        )}
      </section>

      <section className="dash-card" aria-labelledby="dash-raid-due">
        <header>
          <h2 id="dash-raid-due">Coming up in the RAID log{d.raidDue.length > 0 && <span className={`n${lateRaid ? ' late' : ''}`}>{d.raidDue.length}</span>}</h2>
          <button className="btn ghost small" onClick={openByDate}>Open by date</button>
        </header>
        {d.raidDue.length ? (
          <ul className="dash-list">
            {d.raidDue.map((r) => (
              <li key={r.id}>
                <button className="dash-row" onClick={openByDate}>
                  <span className="what">
                    <span className="nm">{r.name.trim() || 'Untitled'}</span>
                    <small>{kindLabel(r.kind)} · <DueNote risk={r} tasks={project.tasks} asOf={asOf} /></small>
                  </span>
                  <span className={`pill ${r.impact === 'medium' ? 'medium' : r.impact === 'high' ? 'urgent' : 'low'}`}>{cap(r.impact)} impact</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="note">{project.risks.some((r) => !r.closed && r.due && !isAwaited(r))
            ? 'No risk, assumption or issue dates in the next two weeks.'
            : 'Give risks, assumptions and issues a date in the RAID log (watch from, check by, resolve by) to see what comes up.'}</p>
        )}
      </section>

      <section className="dash-card" aria-labelledby="dash-budget">
        <header>
          <h2 id="dash-budget">Budget{overBudget.length > 0 && <span className={`n${overBudget.some((x) => x.totals.state !== 'near') ? ' late' : ''}`}>{overBudget.length}</span>}</h2>
          <button className="btn ghost small" onClick={() => onView('budget')}>Open budget</button>
        </header>
        {budget.lines.length ? (
          <>
            <div className="dash-budget-head">
              <span><b className="mono">{money(budget.totals.used)}</b> of <b className="mono">{money(budget.totals.approved)}</b> used</span>
              <span className={budget.totals.remaining < 0 ? 'late' : ''}>{budget.totals.remaining < 0 ? `${money(-budget.totals.remaining)} over` : `${money(budget.totals.remaining)} left`} · {shareText(budget.totals)}</span>
            </div>
            <BudgetBar t={budget.totals} />
            {overBudget.length ? (
              <ul className="dash-list">
                {overBudget.slice(0, 4).map(({ line, totals: t }) => (
                  <li key={line.id}>
                    <button className="dash-row" onClick={() => onView('budget')}>
                      <span className="what">
                        <span className="nm">{refLabel(line) || 'No number'}{line.vendor.trim() && ` · ${line.vendor.trim()}`}</span>
                        <small className={t.state === 'near' ? '' : 'late'}>{flagText(t)[0].toUpperCase() + flagText(t).slice(1)}</small>
                      </span>
                      <BudgetFlag state={t.state} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="note">Every IO and PO line is within budget.</p>}
          </>
        ) : (
          <p className="note">No budget yet. Add the IO and PO numbers this project is funded from on the Budget tab.</p>
        )}
      </section>

      {(budget.lines.length > 0 || onEarnedValue) && <EarnedValueCard project={project} asOf={asOf} onOpen={onEarnedValue ?? (() => onView('budget'))} />}

      <ChangeCard project={project} asOf={asOf} onOpen={() => onView('changes')} onOpenChange={onOpenChange ?? (() => onView('changes'))} />
    </div>
  )
}
