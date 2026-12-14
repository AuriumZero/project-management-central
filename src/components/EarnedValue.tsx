import { useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { money as exactMoney, refLabel, shortMoney } from '../lib/budget'
import { formatDay } from '../lib/dates'
import { costVerdict, earnedValue, EV_STATE_NAMES, hasEarnedValue, indexState, indexText, programEarnedValue, pvCurve, scheduleVerdict } from '../lib/earnedValue'
import type { EarnedValue, EvFigures, EvState } from '../lib/earnedValue'
import type { AppState, Project } from '../lib/types'

/** Earned value figures are estimates, so whole dollars. */
const money = (n: number) => exactMoney(Math.round(n))
const pct = (n: number) => `${Math.round(n * 100)}%`
const signed = (n: number) => (n > 0 ? `+${money(n)}` : money(n))

/** An index with its state, e.g. `0.87 Watch`. */
export function IndexBadge({ value, state }: { value: number | null; state: EvState }) {
  return (
    <span className={`ev-index ${state}`}>
      <b className="mono">{indexText(value)}</b>
      {state !== 'none' && <span className="ev-state">{EV_STATE_NAMES[state]}</span>}
    </span>
  )
}

/** CPI, SPI, EAC and VAC side by side. */
export function EvIndices({ f, cost, schedule }: { f: EvFigures; cost: EvState; schedule: EvState }) {
  return (
    <dl className="dash-figures ev-figures">
      <div><dt title="Cost performance index: earned value ÷ actual cost">CPI</dt><dd><IndexBadge value={f.cpi} state={cost} /></dd></div>
      <div><dt title="Schedule performance index: earned value ÷ planned value">SPI</dt><dd><IndexBadge value={f.spi} state={schedule} /></dd></div>
      <div>
        <dt title="Estimate at completion: budget ÷ CPI">Forecast (EAC)</dt>
        <dd>{f.eac === null ? '–' : money(f.eac)}<small>of {money(f.bac)} budget</small></dd>
      </div>
      <div>
        <dt title="Variance at completion: budget − EAC">At completion</dt>
        <dd className={f.vac !== null && f.vac < 0 ? 'late' : ''}>{f.vac === null ? '–' : f.vac < 0 ? `${money(-f.vac)} over` : `${money(f.vac)} under`}</dd>
      </div>
    </dl>
  )
}

/** BAC, PV, EV and AC side by side. */
function EvAmounts({ f }: { f: EvFigures }) {
  return (
    <dl className="dash-figures ev-figures">
      <div><dt title="Budget at completion: every line's approved amount">Budget (BAC)</dt><dd>{money(f.bac)}</dd></div>
      <div><dt title="Planned value: the budget for the work planned to be done by now">Planned (PV)</dt><dd>{money(f.pv)}<small>{f.bac ? `${pct(f.pv / f.bac)} of budget` : ''}</small></dd></div>
      <div><dt title="Earned value: the budget for the work actually done">Earned (EV)</dt><dd>{money(f.ev)}<small>{f.bac ? `${pct(f.ev / f.bac)} of budget` : ''}</small></dd></div>
      <div><dt title="Actual cost: what has been spent (invoiced or paid)">Spent (AC)</dt><dd>{money(f.ac)}<small>{f.bac ? `${pct(f.ac / f.bac)} of budget` : ''}</small></dd></div>
    </dl>
  )
}

const H = 230
const PAD = { l: 52, r: 96, t: 14, b: 26 }

/**
 * Planned value through the plan (the S-curve), with what's been earned and
 * spent so far marked on the as-of day, and the budget as a dashed line.
 */
export function EvChart({ project, ev }: { project: Project; ev: EarnedValue }) {
  const points = useMemo(() => pvCurve(project, ev), [project, ev])
  const [hover, setHover] = useState<number | null>(null)
  const svg = useRef<SVGSVGElement>(null)
  const box = useRef<HTMLElement>(null)
  // Drawn at the width it's shown at, so text stays its normal size.
  const [W, setW] = useState(640)
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => setW(Math.max(320, Math.round(entry.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  if (points.length < 2) return null
  const x0 = points[0].day
  const x1 = points[points.length - 1].day
  const top = Math.max(ev.bac, ev.ac, ev.ev, ...points.map((p) => p.pv)) * 1.08 || 1
  const x = (d: number) => PAD.l + ((d - x0) / Math.max(1, x1 - x0)) * (W - PAD.l - PAD.r)
  const y = (v: number) => H - PAD.b - (v / top) * (H - PAD.t - PAD.b)
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.day).toFixed(1)},${y(p.pv).toFixed(1)}`).join('')
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => top / 1.08 * f)
  const asOfX = x(Math.min(Math.max(ev.asOf, x0), x1))
  const months = monthTicks(x0, x1)
  const hp = hover === null ? null : points[hover]

  const onMove = (e: MouseEvent) => {
    const box = svg.current?.getBoundingClientRect()
    if (!box) return
    const px = ((e.clientX - box.left) / box.width) * W
    let best = 0
    for (let i = 1; i < points.length; i++) if (Math.abs(x(points[i].day) - px) < Math.abs(x(points[best].day) - px)) best = i
    setHover(best)
  }

  // Direct labels for EV and AC, kept apart when they're close.
  const evY = y(ev.ev)
  const acY = y(ev.ac)
  const gap = Math.abs(evY - acY) < 14 ? (14 - Math.abs(evY - acY)) / 2 : 0
  const [evLY, acLY] = evY <= acY ? [evY - gap, acY + gap] : [evY + gap, acY - gap]

  return (
    <figure className="ev-chart" ref={box}>
      <figcaption>
        <span className="ev-legend">
          <span><i className="pv" />Planned value</span>
          <span><i className="ev dot" />Earned value</span>
          <span><i className="ac dot" />Spent</span>
          <span><i className="bac" />Budget</span>
        </span>
      </figcaption>
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        role="img"
        aria-label={`Planned value rises to ${money(ev.bac)} by ${formatDay(x1)}. As of ${formatDay(ev.asOf)}: planned ${money(ev.pv)}, earned ${money(ev.ev)}, spent ${money(ev.ac)}.`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((v) => (
          <g key={v} className="ev-grid">
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} />
            <text x={PAD.l - 6} y={y(v) + 4} textAnchor="end">{shortMoney(v)}</text>
          </g>
        ))}
        {months.map((d) => (
          <text key={d} className="ev-axis" x={x(d)} y={H - 8} textAnchor="middle">{formatDay(d, { month: 'short', day: 'numeric' })}</text>
        ))}
        <line className="ev-bac" x1={PAD.l} x2={W - PAD.r} y1={y(ev.bac)} y2={y(ev.bac)} />
        <text className="ev-label" x={W - PAD.r + 6} y={y(ev.bac) + 4}>Budget {shortMoney(ev.bac)}</text>
        <path className="ev-pv" d={path} />
        <line className="ev-today" x1={asOfX} x2={asOfX} y1={PAD.t} y2={H - PAD.b} />
        <circle className="ev-ac" cx={asOfX} cy={acY} r={5} />
        <circle className="ev-ev" cx={asOfX} cy={evY} r={5} />
        <text className="ev-label" x={asOfX + 9} y={evLY + 4}>Earned {shortMoney(ev.ev)}</text>
        <text className="ev-label" x={asOfX + 9} y={acLY + 4}>Spent {shortMoney(ev.ac)}</text>
        {hp && (
          <g className="ev-hover">
            <line x1={x(hp.day)} x2={x(hp.day)} y1={PAD.t} y2={H - PAD.b} />
            <circle cx={x(hp.day)} cy={y(hp.pv)} r={4} />
          </g>
        )}
      </svg>
      {hp && (
        <div className="ev-tip" style={{ left: `${(x(hp.day) / W) * 100}%` }} role="status">
          <b>{formatDay(hp.day, { month: 'short', day: 'numeric', year: 'numeric' })}</b>
          <span>Planned by then: {money(hp.pv)}</span>
        </div>
      )}
    </figure>
  )
}

/** Up to six evenly spaced day ticks. */
function monthTicks(a: number, b: number): number[] {
  const n = Math.min(6, Math.max(2, b - a))
  return Array.from({ length: n }, (_, i) => Math.round(a + ((b - a) * i) / (n - 1)))
}

interface PanelProps {
  project: Project
  asOf: number
  onLines: () => void
}

/** The project's earned value: indices, forecast, the S-curve, and the figures by budget line and by task. */
export function EarnedValuePanel({ project, asOf, onLines }: PanelProps) {
  const ev = useMemo(() => earnedValue(project, asOf), [project, asOf])
  const [tasksOpen, setTasksOpen] = useState(false)
  if (!hasEarnedValue(ev)) {
    return (
      <div className="blank">
        <h2>Earned value needs a budget and a plan</h2>
        <p>{!ev.bac ? 'Add budget lines with approved amounts' : 'Add tasks to the plan'}, then link each line to the tasks it pays for. Earned value compares the budget for the work done with what was planned and what's been spent.</p>
        {!ev.bac && <button className="btn primary" onClick={onLines}>Go to budget lines</button>}
      </div>
    )
  }
  const worst: EvState = [ev.cost, ev.schedule].includes('poor') ? 'poor' : [ev.cost, ev.schedule].includes('watch') ? 'watch' : 'good'
  const cls = worst === 'poor' ? 'over' : worst === 'watch' ? 'watch' : 'ok'
  return (
    <div className="ev-panel">
      <section className={`budget-summary ${cls}`} aria-label="Earned value">
        <EvIndices f={ev} cost={ev.cost} schedule={ev.schedule} />
        <EvAmounts f={ev} />
        <div className="budget-verdict ev-verdicts">
          <p>{costVerdict(ev)}</p>
          <p>{scheduleVerdict(ev)}</p>
          {ev.eac !== null && (
            <p>
              At this rate the work will cost {money(ev.eac)}, {ev.vac! < 0 ? `${money(-ev.vac!)} over` : `${money(ev.vac!)} under`} budget.
              {ev.tcpi !== null && ev.tcpi > 1 && ` To finish on budget, the rest of the work needs a CPI of ${ev.tcpi.toFixed(2)}.`}
            </p>
          )}
        </div>
      </section>
      {ev.basis !== 'baseline' && (
        <p className="note ev-warn">
          {ev.basis === 'current' ? 'There is no baseline, so planned value follows today’s dates and SPI compares against the current plan rather than the agreed one.' : 'Some tasks were added after the baseline, so their planned value follows today’s dates.'}
          {' '}Save a baseline on the Plan &amp; Gantt tab to measure against the agreed plan.
        </p>
      )}
      {ev.unplaced > 0 && <p className="note ev-warn">{ev.unplaced} budget line{ev.unplaced === 1 ? '' : 's'} could not be spread over any task, so {ev.unplaced === 1 ? 'it adds' : 'they add'} to the budget but earn nothing.</p>}

      <section className="dash-card" aria-labelledby="ev-curve">
        <header><h2 id="ev-curve">Planned value over time</h2><span className="note">As of {formatDay(asOf, { month: 'short', day: 'numeric', year: 'numeric' })}</span></header>
        <EvChart project={project} ev={ev} />
      </section>

      <section className="dash-card" aria-labelledby="ev-lines">
        <header><h2 id="ev-lines">By budget line</h2></header>
        <div className="table-scroll">
          <table className="risk-table budget-table ev-table" aria-label="Earned value by budget line">
            <thead>
              <tr>
                <th className="b-ref">IO / PO</th><th className="b-vendor">Spread over</th>
                <th className="b-num">Budget</th><th className="b-num">Planned</th><th className="b-num">Earned</th><th className="b-num">Spent</th>
                <th className="b-num" title="Earned − spent">Cost var.</th><th className="b-num">CPI</th><th className="b-num">SPI</th>
              </tr>
            </thead>
            <tbody>
              {ev.lines.map((l) => (
                <tr key={l.line.id}>
                  <td className="b-ref">{refLabel(l.line)}<div className="b-kind">{l.line.vendor.trim()}</div></td>
                  <td className="b-vendor">{l.tasks ? (l.wholePlan ? `Whole plan (${l.tasks} tasks)` : `${l.tasks} task${l.tasks === 1 ? '' : 's'}`) : <span className="note">No tasks</span>}</td>
                  <td className="b-num mono">{money(l.bac)}</td>
                  <td className="b-num mono">{money(l.pv)}</td>
                  <td className="b-num mono">{money(l.ev)}</td>
                  <td className="b-num mono">{money(l.ac)}</td>
                  <td className={`b-num mono${l.cv < 0 ? ' late' : ''}`}>{signed(l.cv)}</td>
                  <td className="b-num"><IndexBadge value={l.cpi} state={indexState(l.cpi)} /></td>
                  <td className="b-num"><IndexBadge value={l.spi} state={indexState(l.spi)} /></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan={2} scope="row">Project</th>
                <td className="b-num mono">{money(ev.bac)}</td><td className="b-num mono">{money(ev.pv)}</td><td className="b-num mono">{money(ev.ev)}</td><td className="b-num mono">{money(ev.ac)}</td>
                <td className={`b-num mono${ev.cv < 0 ? ' late' : ''}`}>{signed(ev.cv)}</td>
                <td className="b-num mono">{indexText(ev.cpi)}</td><td className="b-num mono">{indexText(ev.spi)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="dash-card" aria-labelledby="ev-tasks">
        <header>
          <h2 id="ev-tasks">By task</h2>
          <button className="btn ghost small" aria-expanded={tasksOpen} onClick={() => setTasksOpen((v) => !v)}>{tasksOpen ? 'Hide' : `Show ${ev.tasks.length} tasks`}</button>
        </header>
        {tasksOpen && (
          <div className="table-scroll">
            <table className="risk-table budget-table ev-table" aria-label="Earned value by task">
              <thead>
                <tr>
                  <th className="b-vendor">Task</th><th className="b-num">Budget share</th><th>Planned dates</th>
                  <th className="b-num">Planned by now</th><th className="b-num">Planned</th><th className="b-num">Complete</th><th className="b-num">Earned</th>
                </tr>
              </thead>
              <tbody>
                {ev.tasks.map((t) => (
                  <tr key={t.task.id}>
                    <td className="b-vendor">{t.task.milestone ? '◆ ' : ''}{t.task.name.trim() || 'Untitled'}</td>
                    <td className="b-num mono">{money(t.budget)}</td>
                    <td className="mono">{formatDay(t.start)} – {formatDay(t.end)}{!t.baselined && <span className="note" title="Not in the baseline: today's dates"> *</span>}</td>
                    <td className="b-num mono">{pct(t.planned)}</td>
                    <td className="b-num mono">{money(t.pv)}</td>
                    <td className={`b-num mono${t.task.progress / 100 < t.planned ? ' late' : ''}`}>{t.task.progress}%</td>
                    <td className="b-num mono">{money(t.ev)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <details className="dash-card ev-how">
        <summary>How these figures are worked out</summary>
        <ul>
          <li><b>Budget (BAC)</b> is the approved amount of every budget line, including changes approved into it.</li>
          <li>Each line's approved amount is spread over the tasks it pays for (a parent task covers its subtasks), in proportion to each task's baselined length in working days. A line linked to no task is spread over the whole plan.</li>
          <li><b>Planned value (PV)</b> assumes each task earns its share evenly across its baselined working days. Tasks not in the baseline use today's dates.</li>
          <li><b>Earned value (EV)</b> is each task's share times its % complete.</li>
          <li><b>Spent (AC)</b> is what's been invoiced or paid. Committed money isn't a cost until it's spent.</li>
          <li><b>CPI</b> = EV ÷ AC, <b>SPI</b> = EV ÷ PV. 0.95 and above is on track, below 0.85 is poor. <b>EAC</b> = BAC ÷ CPI; <b>VAC</b> = BAC − EAC.</li>
          <li>Days behind come from earned schedule: the day by which the plan expected the work done so far.</li>
        </ul>
      </details>
    </div>
  )
}

/** Dashboard card: CPI, SPI and the forecast in one glance. */
export function EarnedValueCard({ project, asOf, onOpen }: { project: Project; asOf: number; onOpen: () => void }) {
  const ev = useMemo(() => earnedValue(project, asOf), [project, asOf])
  return (
    <section className="dash-card" aria-labelledby="dash-ev">
      <header>
        <h2 id="dash-ev">Earned value</h2>
        <button className="btn ghost small" onClick={onOpen}>Open earned value</button>
      </header>
      {hasEarnedValue(ev) ? (
        <>
          <div className="ev-card-indices">
            <span title="Cost performance index: earned value ÷ spent">CPI <IndexBadge value={ev.cpi} state={ev.cost} /></span>
            <span title="Schedule performance index: earned value ÷ planned value">SPI <IndexBadge value={ev.spi} state={ev.schedule} /></span>
          </div>
          <div className="dash-budget-head">
            <span>Earned <b className="mono">{money(ev.ev)}</b> · spent <b className="mono">{money(ev.ac)}</b></span>
            {ev.vac !== null && <span className={ev.vac < 0 ? 'late' : ''}>Forecast {money(ev.eac!)}{ev.vac < 0 ? `, ${money(-ev.vac)} over` : ''}</span>}
          </div>
          <p className="note">{scheduleVerdict(ev)}</p>
        </>
      ) : <p className="note">Add approved amounts on the Budget tab and link them to plan tasks to see cost and schedule performance.</p>}
    </section>
  )
}

/** The program's earned value by project, for the program's Budget tab. */
export function ProgramEarnedValue({ state, asOf, onOpenProject }: { state: AppState; asOf: number; onOpenProject: (id: string) => void }) {
  const p = useMemo(() => programEarnedValue(state, asOf), [state, asOf])
  const rows = p.byProject.filter((x) => hasEarnedValue(x.ev))
  if (!rows.length) return null
  return (
    <section className="dash-card" aria-labelledby="pb-ev">
      <header>
        <h2 id="pb-ev">Earned value</h2>
        <span className="note">Added up across projects; the indices come from the totals.</span>
      </header>
      <EvIndices f={p} cost={p.cost} schedule={p.schedule} />
      <div className="table-scroll">
        <table className="risk-table budget-table ev-table program-budget-table" aria-label="Earned value by project">
          <thead>
            <tr>
              <th className="b-vendor">Project</th><th className="b-num">Budget</th><th className="b-num">Planned</th><th className="b-num">Earned</th><th className="b-num">Spent</th>
              <th className="b-num">CPI</th><th className="b-num">SPI</th><th className="b-num">Forecast</th><th className="b-num">At completion</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ project, ev }) => (
              <tr key={project.id}>
                <td className="b-vendor"><button className="link-btn" onClick={() => onOpenProject(project.id)}><span className="k mono">{project.key}</span> {project.name.trim() || 'Untitled project'}</button></td>
                <td className="b-num mono">{money(ev.bac)}</td><td className="b-num mono">{money(ev.pv)}</td><td className="b-num mono">{money(ev.ev)}</td><td className="b-num mono">{money(ev.ac)}</td>
                <td className="b-num"><IndexBadge value={ev.cpi} state={ev.cost} /></td>
                <td className="b-num"><IndexBadge value={ev.spi} state={ev.schedule} /></td>
                <td className="b-num mono">{ev.eac === null ? '–' : money(ev.eac)}</td>
                <td className={`b-num mono${ev.vac !== null && ev.vac < 0 ? ' late' : ''}`}>{ev.vac === null ? '–' : signed(ev.vac)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Program</th>
              <td className="b-num mono">{money(p.bac)}</td><td className="b-num mono">{money(p.pv)}</td><td className="b-num mono">{money(p.ev)}</td><td className="b-num mono">{money(p.ac)}</td>
              <td className="b-num mono">{indexText(p.cpi)}</td><td className="b-num mono">{indexText(p.spi)}</td>
              <td className="b-num mono">{p.eac === null ? '–' : money(p.eac)}</td>
              <td className={`b-num mono${p.vac !== null && p.vac < 0 ? ' late' : ''}`}>{p.vac === null ? '–' : signed(p.vac)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  )
}
