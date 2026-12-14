import { useEffect, useMemo, useState } from 'react'
import { addMonths, collectEvents, DEFAULT_KINDS, downloadIcs, EVENT_KINDS, eventSummary, holidaysIn, monthStart, monthWeeks } from '../lib/agenda'
import type { CalEvent, EventKind } from '../lib/agenda'
import { dayOfMonth, formatDay, today } from '../lib/dates'
import type { Target } from '../lib/search'
import type { AppState, Project } from '../lib/types'

const PREF_KEY = 'pmc.ui.calendar'
interface Prefs { kinds: EventKind[]; everywhere: boolean; hideDone: boolean; mode: 'month' | 'list' }
const DEFAULT_PREFS: Prefs = { kinds: [...DEFAULT_KINDS], everywhere: false, hideDone: false, mode: 'month' }

function loadPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREF_KEY) ?? 'null')
    if (saved && typeof saved === 'object') {
      const kinds = Array.isArray(saved.kinds) ? saved.kinds.filter((k: unknown) => EVENT_KINDS.some(([x]) => x === k)) : DEFAULT_PREFS.kinds
      return { kinds, everywhere: !!saved.everywhere, hideDone: !!saved.hideDone, mode: saved.mode === 'list' ? 'list' : 'month' }
    }
  } catch { /* storage blocked or garbled */ }
  return DEFAULT_PREFS
}

/** Most events listed in one day's box before it says how many more. */
const PER_DAY = 3
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const KIND_NAME = Object.fromEntries(EVENT_KINDS.map(([k, , one]) => [k, one])) as Record<EventKind, string>

/** Where an event goes when clicked: tasks open in the task editor. */
export function eventTarget(e: CalEvent): Target {
  if (e.kind === 'ticket') return { kind: 'ticket', item: e.item, project: e.project }
  if (e.kind === 'raid') return { kind: 'raid', item: e.item, project: e.project }
  return { kind: 'task', item: e.item, project: e.project }
}

const fileName = (s: string) => s.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'calendar'

interface CalendarViewProps {
  state: AppState
  project: Project
  onOpen: (target: Target) => void
  toast: (message: string) => void
}

/**
 * A month of milestones, deliverable and ticket due dates and RAID key dates,
 * for this project or every project, with a list view and an .ics export.
 */
export function CalendarView({ state, project, onOpen, toast }: CalendarViewProps) {
  const [prefs, setPrefs] = useState(loadPrefs)
  const asOf = today()
  const [month, setMonth] = useState(() => monthStart(asOf))
  useEffect(() => {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)) } catch { /* not critical */ }
  }, [prefs])
  const set = (patch: Partial<Prefs>) => setPrefs((p) => ({ ...p, ...patch }))
  const toggleKind = (k: EventKind) => set({ kinds: prefs.kinds.includes(k) ? prefs.kinds.filter((x) => x !== k) : [...prefs.kinds, k] })

  const multi = state.projects.length > 1
  const everywhere = multi && prefs.everywhere
  const events = useMemo(
    () => collectEvents(state, { kinds: prefs.kinds, everywhere, hideDone: prefs.hideDone }, asOf),
    [state, prefs.kinds, prefs.hideDone, everywhere, asOf],
  )
  const end = addMonths(month, 1) - 1
  const weeks = monthWeeks(month)
  const first = weeks[0][0]
  const last = weeks[weeks.length - 1][6]
  const holidays = useMemo(() => holidaysIn(state, everywhere, first, last), [state, everywhere, first, last])
  const byDay = useMemo(() => {
    const map = new Map<number, CalEvent[]>()
    for (const e of events) map.set(e.day, [...(map.get(e.day) ?? []), e])
    return map
  }, [events])
  const inMonth = events.filter((e) => e.day >= month && e.day <= end)
  const lateCount = events.filter((e) => e.late).length

  // Jumps to the first month with something in it after (or before) this one.
  const nextWith = (dir: 1 | -1) => {
    const e = dir > 0 ? events.find((x) => x.day > end) : [...events].reverse().find((x) => x.day < month)
    return e ? monthStart(e.day) : null
  }

  const exportIcs = () => {
    if (!events.length) return toast('Nothing to export: turn on some of the kinds above.')
    const name = everywhere ? (state.program?.name || 'Program') : project.name
    downloadIcs(events, `${name} (Project Management Central)`, `${fileName(everywhere ? name : project.key || project.name)}-calendar.ics`)
    toast(`Exported ${events.length} date${events.length === 1 ? '' : 's'} to an .ics file. Import it into Outlook, Google Calendar or Apple Calendar.`)
  }

  const chip = (e: CalEvent) => (
    <button
      key={e.uid}
      className={`cal-ev k-${e.kind}${e.done ? ' done' : ''}${e.late ? ' late' : ''}`}
      onClick={() => onOpen(eventTarget(e))}
      title={`${eventSummary(e, everywhere)}${e.late ? ' (overdue)' : e.done ? ' (done)' : ''}\n${everywhere ? `${e.project.name} · ` : ''}${KIND_NAME[e.kind]}${e.kind === 'raid' ? ` · ${e.what}` : ''}`}
    >
      {everywhere && <span className="cal-key">{e.project.key}</span>}
      {e.ref && <span className="cal-ref">{e.ref}</span>}
      {e.kind === 'milestone' && <span aria-hidden="true">◆ </span>}
      <span className="cal-title">{e.title}</span>
    </button>
  )

  const monthName = formatDay(month, { month: 'long', year: 'numeric' })
  const prev = nextWith(-1)
  const next = nextWith(1)

  return (
    <section className="calendar" aria-label="Calendar">
      <div className="cal-top">
        <div className="cal-nav">
          <button className="btn small" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">‹</button>
          <h2 aria-live="polite">{monthName}</h2>
          <button className="btn small" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">›</button>
          <button className="btn small" onClick={() => setMonth(monthStart(asOf))} disabled={month === monthStart(asOf)}>Today</button>
        </div>
        <div className="seg" role="group" aria-label="Layout">
          <button aria-pressed={prefs.mode === 'month'} onClick={() => set({ mode: 'month' })}>Month</button>
          <button aria-pressed={prefs.mode === 'list'} onClick={() => set({ mode: 'list' })}>List</button>
        </div>
        <button className="btn" onClick={exportIcs} title="Download every date shown (all months, with these filters) as an .ics file for Outlook, Google Calendar or Apple Calendar">Export .ics</button>
      </div>
      <div className="filters cal-bar">
        <div className="seg" role="group" aria-label="Show">
          {EVENT_KINDS.map(([k, label]) => (
            <button key={k} className={`k-${k}`} aria-pressed={prefs.kinds.includes(k)} onClick={() => toggleKind(k)}>{label}</button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Done items">
          <button aria-pressed={prefs.hideDone} onClick={() => set({ hideDone: !prefs.hideDone })} title="Leave out finished tasks and done tickets. Closed RAID items never show.">Hide done</button>
        </div>
        {multi && (
          <div className="seg" role="group" aria-label="Where">
            <button aria-pressed={!everywhere} onClick={() => set({ everywhere: false })}>This project</button>
            <button aria-pressed={everywhere} onClick={() => set({ everywhere: true })}>All projects</button>
          </div>
        )}
      </div>
      <p className="note cal-summary">
        {inMonth.length ? `${inMonth.length} date${inMonth.length === 1 ? '' : 's'} in ${formatDay(month, { month: 'long' })}` : `Nothing in ${formatDay(month, { month: 'long' })}`}
        {lateCount > 0 && <>{' · '}<span className="cal-late-note">{lateCount} overdue</span></>}
        {!inMonth.length && (prev !== null || next !== null) && (
          <>
            {prev !== null && <> · <button className="btn ghost small" onClick={() => setMonth(prev)}>Earlier: {formatDay(prev, { month: 'short', year: 'numeric' })}</button></>}
            {next !== null && <> · <button className="btn ghost small" onClick={() => setMonth(next)}>Next: {formatDay(next, { month: 'short', year: 'numeric' })}</button></>}
          </>
        )}
      </p>

      {prefs.mode === 'month' ? (
        <div className="cal-grid" role="grid" aria-label={monthName}>
          <div className="cal-row cal-head" role="row">
            {WEEKDAYS.map((d) => <div key={d} role="columnheader">{d}</div>)}
          </div>
          {weeks.map((week) => (
            <div key={week[0]} className="cal-row" role="row">
              {week.map((day, i) => {
                const list = byDay.get(day) ?? []
                const holiday = holidays.get(day)
                const outside = day < month || day > end
                const cls = ['cal-day', outside && 'outside', i >= 5 && 'weekend', day === asOf && 'today', holiday && 'holiday'].filter(Boolean).join(' ')
                return (
                  <div key={day} className={cls} role="gridcell" aria-label={`${formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' })}${list.length ? `, ${list.length} item${list.length === 1 ? '' : 's'}` : ''}`}>
                    <div className="cal-date">
                      <span>{dayOfMonth(day)}</span>
                      {holiday && <span className="cal-hol" title={holiday}>{holiday}</span>}
                    </div>
                    {list.slice(0, list.length > PER_DAY ? PER_DAY - 1 : PER_DAY).map(chip)}
                    {list.length > PER_DAY && (
                      <button className="cal-more" onClick={() => { set({ mode: 'list' }); if (outside) setMonth(monthStart(day)) }}>
                        +{list.length - PER_DAY + 1} more
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      ) : (
        <CalendarList days={[...new Set([...inMonth.map((e) => e.day), ...[...holidays.keys()].filter((d) => d >= month && d <= end)])].sort((a, b) => a - b)} byDay={byDay} holidays={holidays} asOf={asOf} everywhere={everywhere} onOpen={onOpen} />
      )}
      <div className="cal-legend" aria-hidden="true">
        {EVENT_KINDS.filter(([k]) => prefs.kinds.includes(k)).map(([k, , one]) => <span key={k} className={`k-${k}`}><i />{one}</span>)}
        <span className="late"><i />Overdue</span>
      </div>
    </section>
  )
}

function CalendarList({ days, byDay, holidays, asOf, everywhere, onOpen }: {
  days: number[]
  byDay: Map<number, CalEvent[]>
  holidays: Map<number, string>
  asOf: number
  everywhere: boolean
  onOpen: (t: Target) => void
}) {
  if (!days.length) return <p className="note cal-empty">No dates this month with the kinds you're showing.</p>
  return (
    <ol className="cal-list">
      {days.map((day) => (
        <li key={day} className={day === asOf ? 'today' : day < asOf ? 'past' : undefined}>
          <h3>
            {formatDay(day, { weekday: 'short', month: 'short', day: 'numeric' })}
            {day === asOf && <span className="cal-tag">Today</span>}
            {holidays.get(day) && <span className="cal-hol">{holidays.get(day)}</span>}
          </h3>
          <ul>
            {(byDay.get(day) ?? []).map((e) => (
              <li key={e.uid}>
                <button className={`cal-item k-${e.kind}${e.done ? ' done' : ''}${e.late ? ' late' : ''}`} onClick={() => onOpen(eventTarget(e))}>
                  <span className="cal-kind"><i />{e.kind === 'raid' ? e.what : KIND_NAME[e.kind]}</span>
                  <span className="cal-main">
                    {e.ref && <span className="cal-ref">{e.ref}</span>}
                    {e.title}
                    {everywhere && <span className="cal-proj"> · {e.project.name}</span>}
                  </span>
                  {e.late && <span className="cal-flag">Overdue</span>}
                  {e.done && <span className="cal-flag ok">Done</span>}
                </button>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  )
}
