import { useMemo, useState } from 'react'
import type { Dispatch } from 'react'
import { auditCsv, describeEntry, diffStates, loadUserName, saveUserName, summarize } from '../lib/audit'
import { fromDay, today } from '../lib/dates'
import type { AuditEntry } from '../lib/types'
import type { History, HistoryAction } from '../state/history'
import { Field, Modal } from './Modal'

type Tab = 'steps' | 'trail'
/** Entries shown before "Show older". */
const PAGE = 100

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const dayKey = (iso: string) => new Date(iso).toDateString()
function dayLabel(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (d.toDateString() === now.toDateString()) return 'Today'
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

interface HistoryDialogProps {
  history: History
  dispatch: Dispatch<HistoryAction>
  onClose: () => void
}

/**
 * This session's undo steps, to go back several at once, and the audit
 * trail: every change saved with the data, with when and who.
 */
export function HistoryDialog({ history, dispatch, onClose }: HistoryDialogProps) {
  const state = history.present
  const [tab, setTab] = useState<Tab>('steps')
  const [name, setName] = useState(loadUserName)
  const [everywhere, setEverywhere] = useState(false)
  const [filter, setFilter] = useState('')
  const [shown, setShown] = useState(PAGE)
  const multi = state.projects.length > 1
  const project = state.projects.find((p) => p.id === state.current)

  // Each undo step, described by comparing it with the step after it.
  const steps = useMemo(() => {
    const timeline = [...history.past, history.present, ...history.future]
    return timeline.slice(1).map((s, i) => summarize(diffStates(timeline[i], s)))
  }, [history.past, history.present, history.future])
  const done = history.past.length

  const trail = useMemo(() => {
    const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return (state.audit ?? [])
      .filter((e) => everywhere || !multi || !e.project || e.project === state.current)
      .map((e) => ({ e, lines: describeEntry(e) }))
      .filter(({ e, lines }) => {
        if (!words.length) return true
        const text = `${e.by ?? ''} ${e.projectName ?? ''} ${lines.join(' ')}`.toLowerCase()
        return words.every((w) => text.includes(w))
      })
      .reverse()
  }, [state.audit, state.current, everywhere, multi, filter])

  const changeName = (v: string) => { setName(v); saveUserName(v) }

  return (
    <Modal
      title="History"
      onClose={onClose}
      onSubmit={onClose}
      className="wide history"
      footer={
        <>
          {tab === 'trail' && (
            <button
              type="button"
              className="btn"
              disabled={!trail.length}
              onClick={() => download(auditCsv([...trail].reverse().map(({ e }) => e)), `audit-trail-${fromDay(today())}.csv`)}
              title="Download the entries shown as a CSV file for Excel"
            >Download CSV</button>
          )}
          <div className="r"><button className="btn primary">Close</button></div>
        </>
      }
    >
      <div className="hist-top">
        <div className="tabs" role="tablist" aria-label="History">
          <button type="button" role="tab" aria-selected={tab === 'steps'} onClick={() => setTab('steps')}>Undo steps</button>
          <button type="button" role="tab" aria-selected={tab === 'trail'} onClick={() => setTab('trail')}>Audit trail</button>
        </div>
        <Field label="Your name">
          <input
            className="input"
            value={name}
            onChange={(e) => changeName(e.target.value)}
            placeholder="Shown on changes you make"
            title="Recorded with each change you make from now on, in this browser"
          />
        </Field>
      </div>

      {tab === 'steps' ? (
        <>
          <p className="note">Changes made since this page opened, newest first. Undo goes back to just before a step; the audit trail keeps a record either way.</p>
          {!steps.length ? (
            <p className="note hist-empty">Nothing to undo yet.</p>
          ) : (
            <ol className="hist-steps">
              {steps.map((text, i) => ({ text, i })).reverse().map(({ text, i }) => {
                const undone = i >= done
                return (
                  <li key={i} className={undone ? 'undone' : i === done - 1 ? 'latest' : undefined}>
                    <span className="hist-text">{text}</span>
                    {undone ? (
                      <button type="button" className="btn small" onClick={() => dispatch({ type: 'redoTo', steps: i - done + 1 })}>
                        {i === done ? 'Redo' : 'Redo to here'}
                      </button>
                    ) : (
                      <button type="button" className="btn small" onClick={() => dispatch({ type: 'undoTo', steps: done - i })}>
                        {i === done - 1 ? 'Undo' : 'Undo to here'}
                      </button>
                    )}
                  </li>
                )
              })}
            </ol>
          )}
        </>
      ) : (
        <>
          <div className="hist-filters">
            <input className="input" type="search" aria-label="Filter the audit trail" placeholder="Filter by name, field or person" value={filter} onChange={(e) => { setFilter(e.target.value); setShown(PAGE) }} />
            {multi && (
              <div className="seg" role="group" aria-label="Where">
                <button type="button" aria-pressed={!everywhere} onClick={() => setEverywhere(false)}>{project ? project.name : 'This project'}</button>
                <button type="button" aria-pressed={everywhere} onClick={() => setEverywhere(true)}>All projects</button>
              </div>
            )}
          </div>
          {!trail.length ? (
            <p className="note hist-empty">{state.audit?.length ? 'No changes match.' : 'No changes recorded yet. From now on, each change is kept here with the data, with when and who made it.'}</p>
          ) : (
            <TrailList entries={trail.slice(0, shown)} showProject={multi && everywhere} />
          )}
          {trail.length > shown && <button type="button" className="btn ghost small" onClick={() => setShown((n) => n + PAGE)}>Show older ({trail.length - shown} more)</button>}
        </>
      )}
    </Modal>
  )
}

function TrailList({ entries, showProject }: { entries: { e: AuditEntry; lines: string[] }[]; showProject: boolean }) {
  const groups: { key: string; label: string; items: typeof entries }[] = []
  for (const item of entries) {
    const key = dayKey(item.e.at)
    const last = groups[groups.length - 1]
    if (last?.key === key) last.items.push(item)
    else groups.push({ key, label: dayLabel(item.e.at), items: [item] })
  }
  return (
    <div className="hist-trail" aria-label="Audit trail">
      {groups.map((g) => (
        <section key={g.key}>
          <h3>{g.label}</h3>
          <ul>
            {g.items.map(({ e, lines }) => (
              <li key={e.id} className={e.undo ? 'undo' : undefined}>
                <div className="hist-meta">
                  <time dateTime={e.at}>{time(e.at)}</time>
                  {e.by && <span className="hist-by">{e.by}</span>}
                  {showProject && e.projectName && <span className="hist-proj">{e.projectName}</span>}
                </div>
                <div className="hist-lines">
                  {lines.map((l, i) => <div key={i}>{l}</div>)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
