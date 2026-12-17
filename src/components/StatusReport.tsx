import { useEffect, useMemo, useRef, useState } from 'react'
import { fromDay, isValidDate, toDay, today } from '../lib/dates'
import { HEALTHS, reportScopes, statusReport } from '../lib/statusReport'
import type { Health } from '../lib/statusReport'
import { earnedValue, hasEarnedValue } from '../lib/earnedValue'
import { RISK_KINDS } from '../lib/types'
import type { Project, RiskKind } from '../lib/types'
import { Field, Modal } from './Modal'

const PLURAL: Record<RiskKind, string> = { risk: 'Risks', assumption: 'Assumptions', issue: 'Issues', decision: 'Decisions needed', dependency: 'Dependencies' }

const summaryKey = (projectId: string) => `pmc.report.summary.${projectId}`

function loadSummary(projectId: string): string {
  try { return localStorage.getItem(summaryKey(projectId)) ?? '' } catch { return '' }
}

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

interface StatusReportProps {
  project: Project
  onClose: () => void
  toast: (message: string) => void
}

/** Builds a plain-text status update to copy into an email or chat. */
export function StatusReportDialog({ project, onClose, toast }: StatusReportProps) {
  const [asOf, setAsOf] = useState(() => fromDay(today()))
  const asOfDay = isValidDate(asOf) ? toDay(asOf) : today()
  const scopes = reportScopes(project)
  // The whole project by default: the usual weekly update. Pick a parent task to report on one part.
  const [scope, setScope] = useState('')
  const [health, setHealth] = useState<Health>('auto')
  const [summary, setSummary] = useState(() => loadSummary(project.id))
  const [tickets, setTickets] = useState(true)
  const [raid, setRaid] = useState<Record<RiskKind, boolean>>({ risk: true, assumption: true, issue: true, decision: true, dependency: true })
  const openOf = (kind: RiskKind) => project.risks.filter((r) => r.kind === kind && !r.closed).length
  // A type with nothing open is left out, and its box is greyed.
  const raidShown = Object.fromEntries(RISK_KINDS.map(([k]) => [k, raid[k] && openOf(k) > 0])) as Record<RiskKind, boolean>
  const [people, setPeople] = useState(true)
  const hasPeople = (project.stakeholders?.length ?? 0) > 0
  // Off to start with: the matrix rarely changes week to week.
  const [withRaci, setWithRaci] = useState(false)
  const hasRaciRows = (project.raci?.rows.length ?? 0) > 0
  const [withBudget, setWithBudget] = useState(true)
  const hasBudget = (project.budget?.length ?? 0) > 0
  const [withEv, setWithEv] = useState(true)
  const hasEv = useMemo(() => hasEarnedValue(earnedValue(project, asOfDay)), [project, asOfDay])
  const [withChanges, setWithChanges] = useState(true)
  const hasChanges = (project.changes?.length ?? 0) > 0
  const output = useRef<HTMLTextAreaElement>(null)

  // A scope whose task was deleted falls back to the whole project.
  const scopeId = scopes.some((t) => t.id === scope) ? scope : ''

  const generated = useMemo(
    () => statusReport(project, { scope: scopeId, asOf: asOfDay, health, summary, tickets, raid: raidShown, stakeholders: people, raci: withRaci && hasRaciRows, budget: withBudget, earnedValue: withEv && hasEv, changes: withChanges }),
    // raidShown follows from raid and the project.
    [project, scopeId, asOfDay, health, summary, tickets, raid, people, withRaci, hasRaciRows, withBudget, withEv, hasEv, withChanges],
  )
  // The text can be touched up before copying; changing an option rebuilds it.
  const [text, setText] = useState(generated)
  useEffect(() => setText(generated), [generated])

  useEffect(() => {
    try { localStorage.setItem(summaryKey(project.id), summary) } catch { /* not critical */ }
  }, [project.id, summary])

  const copy = async () => {
    toast((await copyText(text, output.current)) ? 'Report copied. Paste it into your email or chat.' : 'Copy was blocked. The report is selected: press Ctrl+C (⌘C on a Mac).')
  }

  return (
    <Modal
      title="Status report"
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
          <Field label="Report on">
            <select className="input" value={scopeId} onChange={(e) => setScope(e.target.value)}>
              <option value="">Whole project</option>
              {scopes.map((t) => <option key={t.id} value={t.id}>{t.name.trim() || 'Untitled task'}</option>)}
            </select>
          </Field>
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
            <textarea className="input" rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="e.g. Design sign-off moved to next week while legal reviews the copy." />
          </Field>
          <div className="report-pair">
            <fieldset className="field">
              <legend>Include</legend>
              <label className="report-check"><input type="checkbox" checked={tickets} onChange={(e) => setTickets(e.target.checked)} /> Open tickets</label>
              <label className="report-check" title={hasPeople ? 'Who owns or is affected by the tasks in this report' : 'The stakeholder register is empty'}>
                <input type="checkbox" checked={people && hasPeople} disabled={!hasPeople} onChange={(e) => setPeople(e.target.checked)} /> Stakeholders
              </label>
              <label className="report-check" title={hasRaciRows ? 'Who is responsible, accountable, consulted and informed for each row in scope, from the RACI tab' : 'The RACI matrix has no rows'}>
                <input type="checkbox" checked={withRaci && hasRaciRows} disabled={!hasRaciRows} onChange={(e) => setWithRaci(e.target.checked)} /> RACI
              </label>
              <label className="report-check" title={hasBudget ? 'Budget totals, and IO/PO lines that are over or close' : 'No budget lines on the Budget tab'}>
                <input type="checkbox" checked={withBudget && hasBudget} disabled={!hasBudget} onChange={(e) => setWithBudget(e.target.checked)} /> Budget
              </label>
              <label className="report-check" title={hasEv ? 'CPI, SPI and the cost forecast, for the whole project' : 'Needs approved budget lines and a plan'}>
                <input type="checkbox" checked={withEv && hasEv} disabled={!hasEv || !!scopeId} onChange={(e) => setWithEv(e.target.checked)} /> Earned value
              </label>
              <label className="report-check" title={hasChanges ? 'Change requests waiting for a decision, and those decided in the last 30 days' : 'No change requests logged'}>
                <input type="checkbox" checked={withChanges && hasChanges} disabled={!hasChanges} onChange={(e) => setWithChanges(e.target.checked)} /> Change requests
              </label>
            </fieldset>
            <fieldset className="field">
              <legend>From the RAID log</legend>
              {RISK_KINDS.map(([kind]) => {
                const n = openOf(kind)
                return (
                  <label key={kind} className="report-check" title={n ? `Open ${PLURAL[kind].toLowerCase()} from the RAID log` : `No open ${PLURAL[kind].toLowerCase()} in the RAID log`}>
                    <input type="checkbox" checked={raidShown[kind]} disabled={!n} onChange={(e) => setRaid((r) => ({ ...r, [kind]: e.target.checked }))} /> {PLURAL[kind]}
                  </label>
                )
              })}
            </fieldset>
          </div>
          {!project.baseline && <p className="note">Save a baseline (Plan &amp; Gantt, Baseline) to show how dates have changed since the plan was agreed.</p>}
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
