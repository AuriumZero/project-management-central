import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { formatVariance } from '../lib/baseline'
import { relativeDays } from '../lib/dashboard'
import { isDemoUrl } from '../lib/demo'
import { formatDay, fromDay, isValidDate, toDay, today } from '../lib/dates'
import { projectSummary } from '../lib/plan'
import { compareUrgency, isDueSoon, raidTiming } from '../lib/raidDates'
import { isAwaited, kindLabel } from '../lib/riskHistory'
import { LINK_STATE_NAMES, nodeKey, programLinks, programName, programReport, programSlack, programSummary } from '../lib/program'
import type { ProgramLink } from '../lib/program'
import { ganttLayout, ROW_HEIGHT } from '../lib/schedule'
import type { ChartRow } from '../lib/schedule'
import { HEALTH_NAMES, HEALTHS } from '../lib/statusReport'
import type { Health } from '../lib/statusReport'
import { RISK_KINDS, ZOOMS } from '../lib/types'
import type { AppState, Project, ProgramView as ProgramTab, Risk, RiskKind, Task, View, Zoom } from '../lib/types'
import type { Action } from '../state/reducer'
import { Field, FormError, Modal } from './Modal'
import { DueNote } from './RaidDate'
import { showRaidType } from './RiskLog'
import { BudgetBar, BudgetFlag, ProgramBudgetView } from './Budget'
import { flagText, isFlagged, money, programBudget, refLabel, shareText } from '../lib/budget'
import { changeId, daysWaiting, impactText, programChanges } from '../lib/changes'
import { hasEarnedValue, programEarnedValue, scheduleVerdict } from '../lib/earnedValue'
import { ChangeStatusPill } from './Changes'
import { ProgramLessons } from './Closeout'
import { IndexBadge } from './EarnedValue'

interface ProgramViewProps {
  state: AppState
  dispatch: (action: Action) => void
  /** Opens a project, on one of its tabs. */
  onOpenProject: (projectId: string, view?: View) => void
  /** Opens a task in its project. */
  onOpenTask: (projectId: string, task: Task) => void
  onRename: () => void
  onReport: () => void
  /** The day to judge from; today unless a test fixes it. */
  asOf?: number
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const taskName = (t: { name: string }) => t.name.trim() || 'Untitled task'
const projectName = (p: Project) => p.name.trim() || 'Untitled project'

const TABS: ReadonlyArray<readonly [ProgramTab, string]> = [
  ['dashboard', 'Dashboard'],
  ['timeline', 'Timeline'],
  ['dependencies', 'Dependencies'],
  ['budget', 'Budget'],
  ['lessons', 'Lessons'],
]

const ZOOM_KEY = 'pmc.ui.programZoom'
const CRITICAL_KEY = 'pmc.ui.programCritical'

function usePrefString<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key) as T | null
      if (saved && allowed.includes(saved)) return saved
    } catch { /* storage blocked */ }
    return fallback
  })
  useEffect(() => {
    try { localStorage.setItem(key, value) } catch { /* not critical */ }
  }, [key, value])
  return [value, setValue]
}

/**
 * Every project in the file side by side: how each is doing, the milestones
 * they wait on from each other, and one timeline. Read-only: edits happen in
 * each project.
 */
export function ProgramView({ state, dispatch, onOpenProject, onOpenTask, onRename, onReport, asOf = today() }: ProgramViewProps) {
  const tab = state.program?.view ?? 'dashboard'
  const summary = useMemo(() => programSummary(state, asOf), [state, asOf])
  const year = new Date(asOf * 86_400_000).getUTCFullYear()
  const day = (n: number) => formatDay(n, new Date(n * 86_400_000).getUTCFullYear() === year
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' })
  const [zoom, setZoom] = usePrefString<Zoom>(ZOOM_KEY, ZOOMS, 'week')
  const [critical, setCritical] = usePrefString(CRITICAL_KEY, ['on', 'off'] as const, 'on')
  const late = summary.links.filter((l) => l.state === 'late').length

  return (
    <>
      <div className="phead">
        <div>
          <div className="title-row">
            <span className="program-tag">Program</span>
            <h1>{programName(state)}</h1>
            <button className="btn ghost small" onClick={onRename}>Rename</button>
            <button
              className="btn small"
              aria-haspopup="dialog"
              onClick={onReport}
              title="Write one status update for every project in the program, ready to copy into an email or chat"
            >Status report</button>
          </div>
          <p className="desc">
            {plural(state.projects.length, 'project')}
            {summary.links.length
              ? `, linked by ${summary.links.length} milestone ${summary.links.length === 1 ? 'dependency' : 'dependencies'}`
              : ', not linked to each other yet'}.
            {' '}Open a task in a project and use “Waits on another project” to link it to a milestone elsewhere.
          </p>
        </div>
        <div className="stats">
          <div className="stat">
            <b>{summary.progress}%</b><span>Complete</span>
            <div className="meter" aria-hidden="true"><i style={{ width: `${summary.progress}%` }} /></div>
          </div>
          <div className="stat"><b>{state.projects.length}</b><span>Projects</span></div>
          <div className="stat"><b className={late ? 'late' : ''}>{summary.links.length}</b><span>{late ? `Links, ${late} late` : 'Links'}</span></div>
          <div className="stat">
            <b className="span">{summary.start !== null && summary.end !== null ? `${formatDay(summary.start)} – ${formatDay(summary.end, { month: 'short', day: 'numeric', year: 'numeric' })}` : 'No dates yet'}</b>
            <span>Timeline</span>
          </div>
        </div>
      </div>
      <div className="toolbar">
        <div className="tabs" role="tablist" aria-label="Program view">
          {TABS.map(([v, label]) => (
            <button key={v} role="tab" aria-selected={tab === v} onClick={() => dispatch({ type: 'openProgram', view: v })}>{label}</button>
          ))}
        </div>
        <div className="tools">
          {tab === 'timeline' && <>
            <div className="seg" role="group" aria-label="Zoom">
              {ZOOMS.map((z) => <button key={z} aria-pressed={zoom === z} onClick={() => setZoom(z)}>{cap(z)}</button>)}
            </div>
            <div className="seg">
              <button
                aria-pressed={critical === 'on'}
                onClick={() => setCritical(critical === 'on' ? 'off' : 'on')}
                title="Highlight the milestones and tasks that set the program's finish, across projects"
              >Critical path</button>
            </div>
          </>}
        </div>
      </div>
      {tab === 'dashboard' ? (
        <ProgramDashboard state={state} summary={summary} asOf={asOf} day={day} onOpenProject={onOpenProject} onOpenTask={onOpenTask} onDependencies={() => dispatch({ type: 'openProgram', view: 'dependencies' })} onBudget={() => dispatch({ type: 'openProgram', view: 'budget' })} />
      ) : tab === 'timeline' ? (
        <ProgramTimeline state={state} zoom={zoom} critical={critical === 'on'} asOf={asOf} onOpenProject={onOpenProject} onOpenTask={onOpenTask} />
      ) : tab === 'budget' ? (
        <ProgramBudgetView state={state} asOf={asOf} onOpenProject={(id) => onOpenProject(id, 'budget')} />
      ) : tab === 'lessons' ? (
        <ProgramLessons state={state} onOpenProject={onOpenProject} />
      ) : (
        <DependencyTable state={state} links={summary.links} day={day} onOpenTask={onOpenTask} />
      )}
    </>
  )
}

const impactPill = (r: Risk) => `pill ${r.impact === 'medium' ? 'medium' : r.impact === 'high' ? 'urgent' : 'low'}`

interface DashProps {
  state: AppState
  summary: ReturnType<typeof programSummary>
  asOf: number
  day: (n: number) => string
  onOpenProject: ProgramViewProps['onOpenProject']
  onOpenTask: ProgramViewProps['onOpenTask']
  onDependencies: () => void
  onBudget: () => void
}

function ProgramDashboard({ state, summary, asOf, day, onOpenProject, onOpenTask, onDependencies, onBudget }: DashProps) {
  const budget = useMemo(() => programBudget(state), [state])
  const changes = useMemo(() => programChanges(state), [state])
  const ev = useMemo(() => programEarnedValue(state, asOf), [state, asOf])
  const evProjects = ev.byProject.filter((x) => hasEarnedValue(x.ev))
  const budgetOf = new Map(budget.byProject.map((x) => [x.project.id, x.totals]))
  const overBudget = budget.byRef.filter((g) => isFlagged(g.totals.state))
  const attention = summary.links.filter((l) => l.state === 'late' || l.state === 'slipping' || l.state === 'no-slack')
  // Every card ranks across the projects by what matters soonest: overdue,
  // then due soon, then by severity (see compareUrgency).
  const urgency = compareUrgency(asOf)
  const ranked = (keep: (r: Risk, p: Project) => boolean) => state.projects
    .flatMap((p) => p.risks.filter((r) => keep(r, p)).map((r) => ({ p, r, tasks: p.tasks })))
    .sort(urgency)
  const risks = ranked((r) => !r.closed && (r.kind === 'risk' || r.kind === 'issue'))
  const decisions = ranked(isAwaited)
  const raidDue = ranked((r, p) => !isAwaited(r) && isDueSoon(r, asOf, p.tasks))
  // Opens a project's RAID log soonest date first, on decisions and dependencies or on every type.
  const openLog = (p: Project, kind: 'decision' | 'all') => { showRaidType(kind, 'due'); onOpenProject(p.id, 'risks') }

  return (
    <div className="dash program-dash">
      <section className={`dash-card dash-health ${summary.health ?? 'none'}`} aria-labelledby="pg-health">
        <div className="dash-verdict">
          <h2 id="pg-health" className="dash-label">Program status</h2>
          <b className="verdict">{summary.health ? HEALTH_NAMES[summary.health] : 'No plans yet'}</b>
          <span className="why">{summary.why}</span>
        </div>
        {summary.end !== null && (
          <dl className="dash-figures">
            <div>
              <dt>Complete</dt>
              <dd>{summary.progress}%<span className="meter" aria-hidden="true"><i style={{ width: `${summary.progress}%` }} /></span></dd>
            </div>
            <div>
              <dt>Finish</dt>
              <dd>{day(summary.end)}{summary.finishedBy && <small>set by {projectName(summary.finishedBy)}</small>}</dd>
            </div>
            <div>
              <dt>Dependencies</dt>
              <dd className={attention.some((l) => l.state === 'late') ? 'late' : ''}>
                {summary.links.length}
                <small>{attention.length ? `${attention.length} need attention` : summary.links.length ? 'all on track' : 'none linked'}</small>
              </dd>
            </div>
          </dl>
        )}
      </section>

      <section className="dash-card program-projects" aria-labelledby="pg-projects">
        <header><h2 id="pg-projects">Projects</h2></header>
        <div className="table-scroll">
          <table className="risk-table program-table">
            <thead>
              <tr>
                <th>Project</th><th>Status</th><th>Complete</th><th>Finish</th><th>vs baseline</th>
                <th title="Unfinished tasks past their finish date">Past due</th><th>Open tickets</th>
                <th title="Open risks and issues">Risks &amp; issues</th><th title="Open decisions and dependencies">Decisions &amp; deps</th>
                <th title="Milestones it waits on from other projects / tasks in other projects waiting on it">Waits on / feeds</th>
                <th title="Spent and committed as a share of the approved budget">Budget used</th>
              </tr>
            </thead>
            <tbody>
              {summary.projects.map(({ project, health, openTickets, openRisks, decisions: open, waitsOn, feeds }) => (
                <tr key={project.id}>
                  <td>
                    <button className="link-btn" onClick={() => onOpenProject(project.id, 'dashboard')}>
                      <span className="k mono">{project.key}</span> {projectName(project)}
                    </button>
                  </td>
                  <td>{health ? <span className={`health-pill ${health.health}`} title={health.why}>{HEALTH_NAMES[health.health]}</span> : <span className="note">No plan</span>}</td>
                  <td className="mono">{health ? `${health.progress}%` : '–'}</td>
                  <td className="mono">{health ? day(health.end) : '–'}</td>
                  <td className={health?.slip ? (health.slip > 0 ? 'late' : 'ok') : ''}>{health?.slip !== null && health?.slip !== undefined ? formatVariance(health.slip) : '–'}</td>
                  <td className={health?.overdue.length ? 'late mono' : 'mono'}>{health ? health.overdue.length : '–'}</td>
                  <td className="mono">{openTickets}</td>
                  <td className="mono">{openRisks}</td>
                  <td className="mono">{open}</td>
                  <td className="mono">{waitsOn} / {feeds}</td>
                  <td className={`mono${budgetOf.get(project.id)?.state === 'over' ? ' late' : ''}`}>
                    {budgetOf.get(project.id)?.state === 'empty' ? '–' : <>{shareText(budgetOf.get(project.id)!)} <BudgetFlag state={budgetOf.get(project.id)!.state} /></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="dash-card" aria-labelledby="pg-attention">
        <header>
          <h2 id="pg-attention">Dependencies to watch{attention.length > 0 && <span className={`n${attention.some((l) => l.state === 'late') ? ' late' : ''}`}>{attention.length}</span>}</h2>
          <button className="btn ghost small" onClick={onDependencies}>All dependencies</button>
        </header>
        {attention.length ? (
          <ul className="dash-list">
            {attention.slice(0, 6).map((l) => (
              <li key={`${l.to.id}-${l.task.id}-${l.feeder.id}`}>
                <button className="dash-row" onClick={() => onOpenTask(l.from.id, l.feeder)}>
                  <span className="what">
                    <span className="nm"><span className="k">{l.from.key}</span> {taskName(l.feeder)} → <span className="k">{l.to.key}</span> {taskName(l.task)}</span>
                    <small>{l.why}</small>
                  </span>
                  <span className={`link-state ${l.state}`}>{LINK_STATE_NAMES[l.state]}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="note">{summary.links.length ? 'Every milestone another project waits on has slack.' : 'No links between projects yet. Open a task and pick a milestone under “Waits on another project”.'}</p>
        )}
      </section>

      <section className="dash-card" aria-labelledby="pg-milestones">
        <header><h2 id="pg-milestones">Next milestones</h2></header>
        {summary.milestones.length ? (
          <ul className="dash-list">
            {summary.milestones.slice(0, 6).map(({ project, task }) => {
              const days = toDay(task.end) - asOf
              return (
                <li key={`${project.id}-${task.id}`}>
                  <button className="dash-row" onClick={() => onOpenTask(project.id, task)}>
                    <span className="diamond" aria-hidden="true" />
                    <span className="what">
                      <span className="nm"><span className="k">{project.key}</span> {taskName(task)}</span>
                      <small>{projectName(project)}</small>
                    </span>
                    <span className={`when${days < 0 ? ' late' : ''}`}>
                      <span className="mono">{day(toDay(task.end))}</span>
                      <small>{days < 0 ? `Overdue, ${plural(-days, 'day')}` : relativeDays(days)}</small>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : <p className="note">No unfinished milestones in any project.</p>}
      </section>

      <section className="dash-card" aria-labelledby="pg-risks">
        <header><h2 id="pg-risks">Top risks and issues{risks.length > 0 && <span className="n">{risks.length}</span>}</h2></header>
        {risks.length ? (
          <ul className="dash-list">
            {risks.slice(0, 5).map(({ p, r }) => (
              <li key={`${p.id}-${r.id}`}>
                <button className="dash-row" onClick={() => onOpenProject(p.id, 'risks')}>
                  <span className="what">
                    <span className="nm"><span className="k">{p.key}</span> {r.name.trim() || 'Untitled'}</span>
                    <small>{r.kind === 'issue' ? 'Issue' : `Risk, ${r.likelihood}% likely`}{raidTiming(r, asOf, p.tasks) && <> · <DueNote risk={r} tasks={p.tasks} asOf={asOf} /></>}</small>
                  </span>
                  <span className={impactPill(r)}>{cap(r.impact)} impact</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="note">No open risks or issues in any project.</p>}
      </section>

      <section className="dash-card" aria-labelledby="pg-decisions">
        <header><h2 id="pg-decisions">Decisions &amp; dependencies{decisions.length > 0 && <span className="n">{decisions.length}</span>}</h2></header>
        {decisions.length ? (
          <ul className="dash-list">
            {decisions.slice(0, 5).map(({ p, r }) => (
              <li key={`${p.id}-${r.id}`}>
                <button className="dash-row" onClick={() => openLog(p, 'decision')}>
                  <span className="what">
                    <span className="nm"><span className="k">{p.key}</span> {r.name.trim() || 'Untitled'}</span>
                    <small>{kindLabel(r.kind)} · {projectName(p)}{raidTiming(r, asOf, p.tasks) && <> · <DueNote risk={r} tasks={p.tasks} asOf={asOf} /></>}</small>
                  </span>
                  <span className={impactPill(r)}>{cap(r.impact)} impact</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="note">No decisions or dependencies waiting in any project.</p>}
      </section>

      <section className="dash-card" aria-labelledby="pg-raid-due">
        <header><h2 id="pg-raid-due">Coming up in the RAID logs{raidDue.length > 0 && <span className="n">{raidDue.length}</span>}</h2></header>
        {raidDue.length ? (
          <ul className="dash-list">
            {raidDue.slice(0, 5).map(({ p, r }) => (
              <li key={`${p.id}-${r.id}`}>
                <button className="dash-row" onClick={() => openLog(p, 'all')}>
                  <span className="what">
                    <span className="nm"><span className="k">{p.key}</span> {r.name.trim() || 'Untitled'}</span>
                    <small>{kindLabel(r.kind)} · <DueNote risk={r} tasks={p.tasks} asOf={asOf} /></small>
                  </span>
                  <span className={impactPill(r)}>{cap(r.impact)} impact</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="note">No risk, assumption or issue dates in the next two weeks in any project.</p>}
      </section>

      <section className="dash-card" aria-labelledby="pg-budget">
        <header>
          <h2 id="pg-budget">Budget{overBudget.length > 0 && <span className="n late">{overBudget.length}</span>}</h2>
          <button className="btn ghost small" onClick={onBudget}>Open budget</button>
        </header>
        {budget.byRef.length ? (
          <>
            <div className="dash-budget-head">
              <span><b className="mono">{money(budget.totals.used)}</b> of <b className="mono">{money(budget.totals.approved)}</b> used</span>
              <span className={budget.totals.remaining < 0 ? 'late' : ''}>{budget.totals.remaining < 0 ? `${money(-budget.totals.remaining)} over` : `${money(budget.totals.remaining)} left`} · {shareText(budget.totals)}</span>
            </div>
            <BudgetBar t={budget.totals} />
            {overBudget.length ? (
              <ul className="dash-list">
                {overBudget.slice(0, 5).map((g) => (
                  <li key={g.key}>
                    <button className="dash-row" onClick={onBudget}>
                      <span className="what">
                        <span className="nm">{refLabel(g) || 'No number'}{g.vendors[0] && ` · ${g.vendors[0]}`}</span>
                        <small className="late">{[...new Set(g.parts.map((x) => x.project.key))].join(', ')} · {flagText(g.totals)}</small>
                      </span>
                      <BudgetFlag state={g.totals.state} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="note">Every IO and PO number is within budget.</p>}
          </>
        ) : <p className="note">No budgets yet. Add IO and PO lines on each project's Budget tab.</p>}
      </section>

      <section className="dash-card" aria-labelledby="pg-ev">
        <header>
          <h2 id="pg-ev">Earned value</h2>
          <button className="btn ghost small" onClick={onBudget}>Open budget</button>
        </header>
        {evProjects.length ? (
          <>
            <div className="ev-card-indices">
              <span title="Cost performance index across the program">CPI <IndexBadge value={ev.cpi} state={ev.cost} /></span>
              <span title="Schedule performance index across the program">SPI <IndexBadge value={ev.spi} state={ev.schedule} /></span>
            </div>
            <ul className="dash-list">
              {evProjects.map(({ project, ev: pe }) => (
                <li key={project.id}>
                  <button className="dash-row" onClick={() => onOpenProject(project.id, 'budget')}>
                    <span className="what">
                      <span className="nm"><span className="k mono">{project.key}</span> {projectName(project)}</span>
                      <small>{scheduleVerdict(pe).split(':')[0]}{pe.vac !== null && pe.vac < 0 ? `, forecast ${money(-pe.vac)} over` : ''}</small>
                    </span>
                    <span className="when ev-pair"><IndexBadge value={pe.cpi} state={pe.cost} /><IndexBadge value={pe.spi} state={pe.schedule} /></span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : <p className="note">Link budget lines to plan tasks in each project to see cost and schedule performance.</p>}
      </section>

      <section className="dash-card" aria-labelledby="pg-changes">
        <header>
          <h2 id="pg-changes">Change requests{changes.waiting.length > 0 && <span className="n">{changes.waiting.length}</span>}</h2>
        </header>
        {changes.byProject.some((x) => x.project.changes?.length) ? (
          <>
            <div className="dash-budget-head">
              <span>Approved: <b>{changes.totals.approved.count}</b>{changes.totals.approved.count ? ` (${impactText(changes.totals.approved)})` : ''}</span>
              <span>Waiting: <b>{changes.totals.proposed.count}</b>{changes.totals.proposed.count ? ` (${impactText(changes.totals.proposed)})` : ''}</span>
            </div>
            {changes.waiting.length ? (
              <ul className="dash-list">
                {changes.waiting.slice(0, 5).map(({ project, change: c }) => (
                  <li key={`${project.id}-${c.id}`}>
                    <button className="dash-row" onClick={() => onOpenProject(project.id, 'changes')}>
                      <span className="what">
                        <span className="nm"><span className="k mono">{project.key}</span> {changeId(c)} {c.title.trim() || 'Untitled change'}</span>
                        <small>{impactText(c)}{c.requester.trim() ? ` · ${c.requester.trim()}` : ''}</small>
                      </span>
                      <span className="when"><ChangeStatusPill status={c.status} /><small>waiting {plural(daysWaiting(c, asOf), 'day')}</small></span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="note">Nothing waiting for a decision.</p>}
          </>
        ) : <p className="note">No change requests yet. Log them on each project's Changes tab.</p>}
      </section>
    </div>
  )
}

interface TimelineRow {
  id: string
  project: Project
  task?: Task
  kind: 'project' | 'milestone' | 'waiting'
}

const LABEL_WIDTH = 280

/**
 * One row per project (its whole span), then its milestones and the tasks
 * that wait on other projects, with a line from each milestone to what waits on it.
 */
function ProgramTimeline({ state, zoom, critical, asOf, onOpenProject, onOpenTask }: {
  state: AppState; zoom: Zoom; critical: boolean; asOf: number
  onOpenProject: ProgramViewProps['onOpenProject']; onOpenTask: ProgramViewProps['onOpenTask']
}) {
  const { rows, chart } = useMemo(() => {
    const rows: TimelineRow[] = []
    const chart: ChartRow[] = []
    for (const project of state.projects) {
      const span = projectSummary(project.tasks)
      if (!span) continue
      const id = nodeKey(project.id, '')
      rows.push({ id, project, kind: 'project' })
      chart.push({ id, start: fromDay(span.start), end: fromDay(span.end), milestone: false, summary: true, deps: [] })
      const shown = project.tasks
        .filter((t) => t.milestone || t.waitsOn?.length)
        .sort((a, b) => toDay(a.start) - toDay(b.start))
      for (const task of shown) {
        const key = nodeKey(project.id, task.id)
        rows.push({ id: key, project, task, kind: task.milestone ? 'milestone' : 'waiting' })
        chart.push({
          id: key, start: task.start, end: task.end, milestone: !!task.milestone, summary: false,
          deps: (task.waitsOn ?? []).map((l) => ({ id: nodeKey(l.project, l.task), type: 'FS' as const, lag: l.lag })),
        })
      }
    }
    return { rows, chart }
  }, [state.projects])
  const layout = useMemo(() => ganttLayout(chart, zoom, asOf, 900), [chart, zoom, asOf])
  const crit = useMemo(() => (critical ? programSlack(state).critical : null), [critical, state])
  const isCrit = (id: string) => !!crit?.has(id)
  const scroller = useRef<HTMLDivElement>(null)

  // Opens scrolled to a week before today, like the plan.
  useEffect(() => {
    if (scroller.current && layout.todayX != null) scroller.current.scrollLeft = Math.max(0, layout.todayX - 7 * layout.dayWidth)
    // Only on first show and zoom changes, not as dates move.
  }, [zoom])

  if (!rows.length) return <div className="blank"><p>None of the projects has tasks yet.</p></div>

  return (
    <div className="gantt program-gantt" ref={scroller} style={{ '--rh': `${ROW_HEIGHT}px` } as CSSProperties}>
      <div className="g-inner" style={{ width: LABEL_WIDTH + layout.width }}>
        <div className="g-head">
          <div className="g-corner" style={{ width: LABEL_WIDTH }}>
            <div className="grid-row"><span className="label pg-label-head">Project, milestones and linked tasks</span></div>
          </div>
          <div className="g-scale" style={{ width: layout.width }}>
            {layout.months.map((m) => <div key={m.x} className="g-mon" style={{ left: m.x }}>{m.label}</div>)}
            {layout.days.map((d) => (
              <div key={d.x} className={`g-day${d.weekStart ? ' wk' : ''}${d.isToday ? ' now' : ''}`} style={{ left: d.x, width: d.width }}>{d.label}</div>
            ))}
            {zoom !== 'day' && layout.todayX != null && <div className="g-today-tag" style={{ left: layout.todayX }}>TODAY</div>}
          </div>
        </div>
        <div className="g-rows">
          <div className="g-names" style={{ width: LABEL_WIDTH }} role="list" aria-label="Program timeline">
            {rows.map((r) => (
              <div key={r.id} role="listitem" className={`pg-row ${r.kind}`}>
                {r.kind === 'project' ? (
                  <button className="link-btn" onClick={() => onOpenProject(r.project.id, 'gantt')} title="Open this project's plan">
                    <span className="k mono">{r.project.key}</span> {projectName(r.project)}
                  </button>
                ) : (
                  <button className="link-btn" onClick={() => onOpenTask(r.project.id, r.task!)} title={r.kind === 'waiting' ? 'Waits on a milestone in another project' : 'Milestone'}>
                    <span aria-hidden="true" className="pg-mark">{r.kind === 'milestone' ? '◆' : '⇠'}</span> {taskName(r.task!)}
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="g-body" style={{ width: layout.width, height: layout.height }}>
            {layout.gridLines.map((x) => <div key={`l${x}`} className="g-line" style={{ left: x }} />)}
            {rows.map((r, i) => <div key={`r${r.id}`} className={`g-rowline${r.kind === 'project' && i ? ' pg-split' : ''}`} style={{ top: i * ROW_HEIGHT - 1 }} />)}
            {layout.todayX != null && <div className="g-today" style={{ left: layout.todayX - 1 }} />}
            <svg className="g-svg" width={layout.width} height={layout.height} aria-hidden="true">
              <defs>
                <marker id="pah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L8 4 L0 8 z" /></marker>
                <marker id="pahc" className="crit" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L8 4 L0 8 z" /></marker>
              </defs>
              {layout.arrows.map((a) => {
                const hot = isCrit(a.from) && isCrit(a.to)
                return <path key={`${a.from}-${a.to}`} d={a.path} className={`pg-link${hot ? ' crit' : ''}`} markerEnd={hot ? 'url(#pahc)' : 'url(#pah)'} />
              })}
            </svg>
            {layout.bars.map((bar, i) => {
              const r = rows[i]
              if (r.kind === 'project') {
                const span = projectSummary(r.project.tasks)!
                return (
                  <div key={bar.id} className="bar summary project" style={{ left: bar.x, top: bar.y, width: bar.width }} title={`${projectName(r.project)}: ${formatDay(span.start)} – ${formatDay(span.end)}, ${span.progress}% complete`}>
                    <div className="fill" style={{ width: `${span.progress}%` }} />
                    <span className="lbl">{projectName(r.project)} · {span.progress}%</span>
                  </div>
                )
              }
              const t = r.task!
              const hot = isCrit(r.id)
              const late = t.progress < 100 && toDay(t.end) < asOf
              return (
                <div
                  key={bar.id}
                  className={`bar ${bar.kind === 'milestone' ? 'ms' : ''}${t.progress >= 100 ? ' done' : ''}${hot ? ' crit' : ''}${late ? ' overdue' : ''} readonly`}
                  style={{ left: bar.x, top: bar.y, width: bar.width }}
                  title={`${r.project.key} ${taskName(t)}: ${formatDay(toDay(t.start))}${t.start === t.end ? '' : ` – ${formatDay(toDay(t.end))}`}${hot ? ' · on the program critical path' : ''}${late ? ' · overdue' : ''}`}
                  data-testid={`pbar-${t.id}`}
                >
                  {bar.kind === 'task' && <div className="fill" style={{ width: `${t.progress}%` }} />}
                  <span className={`lbl${late ? ' late' : ''}`}>{taskName(t)}</span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

function DependencyTable({ state, links, day, onOpenTask }: {
  state: AppState; links: ProgramLink[]; day: (n: number) => string; onOpenTask: ProgramViewProps['onOpenTask']
}) {
  const crit = useMemo(() => programSlack(state).critical, [state])
  if (!links.length) {
    return (
      <div className="blank">
        <h2>No links between projects yet</h2>
        <p>Projects stay independent until you link them. Open a task in one project, and under “Waits on another project” pick the milestone it can't start before.</p>
      </div>
    )
  }
  return (
    <div className="table-scroll dep-wrap">
      <table className="risk-table dep-table">
        <thead>
          <tr>
            <th>Milestone</th><th>Date</th><th>vs baseline</th><th aria-label="waits on" />
            <th>Waiting task</th><th>Starts</th><th>Lag</th>
            <th title="Working days the milestone can slip before the waiting task moves">Slack</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {links.map((l) => {
            const onPath = crit.has(nodeKey(l.from.id, l.feeder.id)) && crit.has(nodeKey(l.to.id, l.task.id))
            return (
              <tr key={`${l.to.id}-${l.task.id}-${l.feeder.id}`} className={l.state}>
                <td>
                  <button className="link-btn" onClick={() => onOpenTask(l.from.id, l.feeder)}>
                    <span className="k mono">{l.from.key}</span> {taskName(l.feeder)}
                  </button>
                </td>
                <td className="mono">{day(toDay(l.feeder.end))}</td>
                <td className={l.slip ? (l.slip > 0 ? 'late' : 'ok') : ''}>{l.slip === null ? '–' : formatVariance(l.slip)}</td>
                <td aria-hidden="true" className="arrow">→</td>
                <td>
                  <button className="link-btn" onClick={() => onOpenTask(l.to.id, l.task)}>
                    <span className="k mono">{l.to.key}</span> {taskName(l.task)}
                  </button>
                </td>
                <td className="mono">{day(toDay(l.task.start))}</td>
                <td className="mono">{l.lag ? `${l.lag > 0 ? '+' : ''}${l.lag}d` : '–'}</td>
                <td className="mono">{l.feeder.progress >= 100 ? '–' : `${l.slack}d`}</td>
                <td>
                  <span className={`link-state ${l.state}`}>{LINK_STATE_NAMES[l.state]}</span>
                  {onPath && <span className="crit-tag" title="On the program's critical path">Critical</span>}
                  <small className="why">{l.why}</small>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Names the program. */
export function ProgramDialog({ state, dispatch, onClose }: { state: AppState; dispatch: (a: Action) => void; onClose: () => void }) {
  const [name, setName] = useState(state.program?.name ?? '')
  const [error, setError] = useState('')
  const save = () => {
    if (name.length > 80) return setError('Keep the name under 80 characters.')
    dispatch({ type: 'renameProgram', name })
    onClose()
  }
  return (
    <Modal
      title="Rename program"
      onClose={onClose}
      onSubmit={save}
      footer={<div className="r">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary">Save</button>
      </div>}
    >
      <div className="fgrid">
        <Field label="Program name" full><input className="input" value={name} placeholder="Program" onChange={(e) => setName(e.target.value)} /></Field>
      </div>
      <p className="note">Every project in this data file belongs to the program. Keep unrelated programs in separate data files.</p>
      <FormError message={error} />
    </Modal>
  )
}

const PLURAL: Record<RiskKind, string> = { risk: 'Risks', assumption: 'Assumptions', issue: 'Issues', decision: 'Decisions needed', dependency: 'Dependencies' }

/** Copies text, falling back to selecting it where the clipboard API is blocked. */
async function copyText(text: string, field: HTMLTextAreaElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    if (!field) return false
    field.select()
    try { return document.execCommand('copy') } catch { return false }
  }
}

const PROGRAM_SUMMARY_KEY = isDemoUrl() ? 'pmc.demo.report.summary.program' : 'pmc.report.summary.program'

/** One status update for the whole program. */
export function ProgramReportDialog({ state, onClose, toast }: { state: AppState; onClose: () => void; toast: (m: string) => void }) {
  const [asOf, setAsOf] = useState(() => fromDay(today()))
  const asOfDay = isValidDate(asOf) ? toDay(asOf) : today()
  const [health, setHealth] = useState<Health>('auto')
  const [summary, setSummary] = useState(() => { try { return localStorage.getItem(PROGRAM_SUMMARY_KEY) ?? '' } catch { return '' } })
  const [details, setDetails] = useState(false)
  const [withBudget, setWithBudget] = useState(true)
  const hasBudget = state.projects.some((p) => p.budget?.length)
  const [withEv, setWithEv] = useState(true)
  const [withChanges, setWithChanges] = useState(true)
  const hasChanges = state.projects.some((p) => p.changes?.length)
  const [raid, setRaid] = useState<Record<RiskKind, boolean>>({ risk: true, assumption: false, issue: true, decision: true, dependency: true })
  const openOf = (kind: RiskKind) => state.projects.reduce((n, p) => n + p.risks.filter((r) => r.kind === kind && !r.closed).length, 0)
  const raidShown = Object.fromEntries(RISK_KINDS.map(([k]) => [k, raid[k] && openOf(k) > 0])) as Record<RiskKind, boolean>
  const output = useRef<HTMLTextAreaElement>(null)
  const generated = useMemo(
    () => programReport(state, { asOf: asOfDay, health, summary, raid: raidShown, projectReports: details, tickets: details, budget: withBudget && hasBudget, earnedValue: withEv && hasBudget, changes: withChanges && hasChanges }),
    [state, asOfDay, health, summary, raid, details, withBudget, hasBudget, withEv, withChanges, hasChanges], // raidShown follows from raid and state
  )
  const [text, setText] = useState(generated)
  useEffect(() => setText(generated), [generated])
  useEffect(() => {
    try { localStorage.setItem(PROGRAM_SUMMARY_KEY, summary) } catch { /* not critical */ }
  }, [summary])
  const copy = async () => {
    toast((await copyText(text, output.current)) ? 'Report copied. Paste it into your email or chat.' : 'Copy was blocked. The report is selected: press Ctrl+C (⌘C on a Mac).')
  }
  // Links are checked for lateness on the report's day, not today.
  const late = programLinks(state, asOfDay).filter((l) => l.state === 'late').length

  return (
    <Modal
      title="Program status report"
      className="wide report"
      onClose={onClose}
      onSubmit={() => void copy()}
      footer={<>
        <span className="note">Edit the text before copying if you like. Changing an option rebuilds it.</span>
        <div className="r">
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </div>
      </>}
    >
      <div className="report-layout">
        <div className="report-opts">
          <div className="report-pair">
            <Field label="As of">
              <input className="input" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
            </Field>
            <Field label="Overall status">
              <select className="input" value={health} onChange={(e) => setHealth(e.target.value as Health)}>
                {HEALTHS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Summary (optional): highlights, decisions or asks">
            <textarea className="input" rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="e.g. Platform API sign-off slipped a week; mobile build now starts on the 15th." />
          </Field>
          <div className="report-pair">
            <fieldset className="field">
              <legend>Include</legend>
              <label className="report-check" title="Adds each project's own status report, with its open tickets, after the program summary">
                <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} /> Each project's full report
              </label>
              <label className="report-check" title={hasBudget ? 'Budget by project, and IO/PO numbers that are over or close' : 'No project has budget lines yet'}>
                <input type="checkbox" checked={withBudget && hasBudget} disabled={!hasBudget} onChange={(e) => setWithBudget(e.target.checked)} /> Budget
              </label>
              <label className="report-check" title={hasBudget ? 'CPI, SPI and the forecast, for the program and each project' : 'No project has budget lines yet'}>
                <input type="checkbox" checked={withEv && hasBudget} disabled={!hasBudget} onChange={(e) => setWithEv(e.target.checked)} /> Earned value
              </label>
              <label className="report-check" title={hasChanges ? 'Change requests waiting for a decision, and those decided in the last 30 days' : 'No project has change requests yet'}>
                <input type="checkbox" checked={withChanges && hasChanges} disabled={!hasChanges} onChange={(e) => setWithChanges(e.target.checked)} /> Change requests
              </label>
            </fieldset>
            <fieldset className="field">
              <legend>From every RAID log</legend>
              {RISK_KINDS.map(([kind]) => {
                const n = openOf(kind)
                return (
                  <label key={kind} className="report-check">
                    <input type="checkbox" checked={raidShown[kind]} disabled={!n} onChange={(e) => setRaid((r) => ({ ...r, [kind]: e.target.checked }))} /> {PLURAL[kind]}
                  </label>
                )
              })}
            </fieldset>
          </div>
          {late > 0 && <p className="note">{plural(late, 'milestone')} another project waits on {late === 1 ? 'is' : 'are'} late as of this date.</p>}
        </div>
        <div className="report-preview">
          <div className="report-preview-head">
            <span className="field-label">Report</span>
            <button className="btn primary">Copy report</button>
          </div>
          <textarea
            ref={output}
            className="input report-text mono"
            aria-label="Report text"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      </div>
    </Modal>
  )
}
