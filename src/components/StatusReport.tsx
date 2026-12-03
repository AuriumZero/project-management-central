import { useEffect, useMemo, useRef, useState } from 'react'
import { fromDay, isValidDate, toDay, today } from '../lib/dates'
import { currentScope, HEALTHS, reportScopes, statusReport } from '../lib/statusReport'
import type { Health } from '../lib/statusReport'
import type { Project } from '../lib/types'
import { Field, Modal } from './Modal'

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
  const [scope, setScope] = useState(() => currentScope(project, asOfDay))
  const [health, setHealth] = useState<Health>('auto')
  const [summary, setSummary] = useState(() => loadSummary(project.id))
  const [tickets, setTickets] = useState(true)
  const [risks, setRisks] = useState(true)
  const [people, setPeople] = useState(true)
  const hasPeople = (project.stakeholders?.length ?? 0) > 0
  const output = useRef<HTMLTextAreaElement>(null)

  // A scope whose task was deleted falls back to the whole project.
  const scopeId = scopes.some((t) => t.id === scope) ? scope : ''

  const generated = useMemo(
    () => statusReport(project, { scope: scopeId, asOf: asOfDay, health, summary, tickets, risks: risks && project.risks.length > 0, stakeholders: people }),
    [project, scopeId, asOfDay, health, summary, tickets, risks, people],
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
        <span className="note">Edit the text below before copying if you like. Changing an option rebuilds it.</span>
        <div className="r">
          <button type="button" className="btn" onClick={onClose}>Close</button>
          <button className="btn primary">Copy report</button>
        </div>
      </>}
    >
      <div className="fgrid report-opts">
        <Field label="Report on">
          <select className="input" value={scopeId} onChange={(e) => setScope(e.target.value)}>
            <option value="">Whole project</option>
            {scopes.map((t) => <option key={t.id} value={t.id}>{t.name.trim() || 'Untitled task'}</option>)}
          </select>
        </Field>
        <Field label="As of">
          <input className="input" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </Field>
        <Field label="Overall status">
          <select className="input" value={health} onChange={(e) => setHealth(e.target.value as Health)}>
            {HEALTHS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <fieldset className="field">
          <legend>Include</legend>
          <label className="report-check"><input type="checkbox" checked={tickets} onChange={(e) => setTickets(e.target.checked)} /> Open tickets</label>
          <label className="report-check" title={hasPeople ? 'Who owns or is affected by the tasks in this report' : 'The stakeholder register is empty'}>
            <input type="checkbox" checked={people && hasPeople} disabled={!hasPeople} onChange={(e) => setPeople(e.target.checked)} /> Stakeholders
          </label>
          <label className="report-check" title={project.risks.length ? 'Open risks and issues, plus any open assumptions and decisions, from the RAID log' : 'The RAID log is empty'}>
            <input type="checkbox" checked={risks && project.risks.length > 0} disabled={!project.risks.length} onChange={(e) => setRisks(e.target.checked)} /> RAID log
          </label>
        </fieldset>
        <Field label="Summary (optional): highlights, decisions or asks" full>
          <textarea className="input" rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="e.g. Design sign-off moved to next week while legal reviews the copy." />
        </Field>
      </div>
      {!project.baseline && <p className="note">Save a baseline (Plan &amp; Gantt, Baseline) to show how dates have changed since the plan was agreed.</p>}
      <textarea
        ref={output}
        className="input report-text mono"
        aria-label="Report text"
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </Modal>
  )
}
