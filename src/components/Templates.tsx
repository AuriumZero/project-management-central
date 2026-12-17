import { useState } from 'react'
import type { Dispatch } from 'react'
import { formatDay, fromDay, toDay, today } from '../lib/dates'
import { makeId } from '../lib/storage'
import { BUILT_IN_TEMPLATES, templateFromProject, templateShape } from '../lib/templates'
import type { TemplateOptions } from '../lib/templates'
import type { Project, ProjectTemplate } from '../lib/types'
import type { Action } from '../state/reducer'
import { DeleteButton, Field, FormError, Modal } from './Modal'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** `23 working days · 15 tasks · 5 milestones · 3 RAID items · 3 stakeholders` */
export function shapeText(t: ProjectTemplate): string {
  const s = templateShape(t)
  return [
    plural(s.days, 'working day'),
    plural(s.tasks, 'task'),
    s.milestones && plural(s.milestones, 'milestone'),
    t.risks?.length && plural(t.risks.length, 'RAID item'),
    t.stakeholders?.length && plural(t.stakeholders.length, 'stakeholder'),
    t.raci?.rows.length && `RACI (${plural(t.raci.rows.length, 'row')})`,
  ].filter(Boolean).join(' · ')
}

/** Built-in templates first, then the user's own. */
export function allTemplates(own: ProjectTemplate[] = []): ProjectTemplate[] {
  return [...BUILT_IN_TEMPLATES, ...own]
}

export const isBuiltIn = (t: ProjectTemplate) => BUILT_IN_TEMPLATES.some((b) => b.id === t.id)

interface PickerProps {
  templates: ProjectTemplate[]
  value: string
  onChange: (id: string) => void
  start: string
  onStart: (date: string) => void
  dispatch: Dispatch<Action>
}

/** The "Start from" part of the New project dialog. */
export function TemplatePicker({ templates, value, onChange, start, onStart, dispatch }: PickerProps) {
  const own = templates.filter((t) => !isBuiltIn(t))
  const picked = templates.find((t) => t.id === value)
  return (
    <>
      <Field label="Start from">
        <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Blank project</option>
          <optgroup label="Templates">
            {BUILT_IN_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </optgroup>
          {own.length > 0 && (
            <optgroup label="Your templates">
              {own.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </optgroup>
          )}
        </select>
      </Field>
      {picked ? (
        <Field label="Start date"><input className="input" type="date" value={start} onChange={(e) => onStart(e.target.value)} /></Field>
      ) : <span />}
      {picked && (
        <div className="field full template-info">
          {picked.description && <p>{picked.description}</p>}
          <p className="note">{shapeText(picked)}{picked.saved ? ` · saved ${formatDay(toDay(picked.saved), { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}</p>
          {!isBuiltIn(picked) && (
            <div>
              <DeleteButton label="Delete this template" onConfirm={() => { dispatch({ type: 'deleteTemplate', id: picked.id }); onChange('') }} />
            </div>
          )}
        </div>
      )}
    </>
  )
}

interface SaveProps {
  project: Project
  templates: ProjectTemplate[]
  dispatch: Dispatch<Action>
  toast: (message: string) => void
  onClose: () => void
}

/** Saves the project's plan structure as a template to start new projects from. */
export function SaveTemplateDialog({ project, templates, dispatch, toast, onClose }: SaveProps) {
  const [name, setName] = useState(project.name)
  const [description, setDescription] = useState(project.description)
  const [opts, setOpts] = useState<TemplateOptions>({ assignees: true, risks: true, stakeholders: true, raci: true })
  const [error, setError] = useState('')
  const openRisks = project.risks.filter((r) => !r.closed).length
  const people = project.stakeholders?.length ?? 0
  const raciRows = project.raci?.rows.length ?? 0
  const same = templates.find((t) => !isBuiltIn(t) && t.name.trim().toLowerCase() === name.trim().toLowerCase())
  const clash = BUILT_IN_TEMPLATES.some((t) => t.name.toLowerCase() === name.trim().toLowerCase())

  const save = () => {
    if (!name.trim()) return setError('Give the template a name.')
    if (clash) return setError('A built-in template has that name. Pick another.')
    if (!project.tasks.length) return setError('The plan has no tasks to save.')
    const template = templateFromProject(project, name, opts, same?.id ?? makeId(), fromDay(today()), description)
    dispatch({ type: 'saveTemplate', template })
    toast(`${same ? 'Updated' : 'Saved'} template “${template.name}”. Pick it under + New project.`)
    onClose()
  }
  const check = (key: keyof TemplateOptions, label: string, disabled = false) => (
    <label className="report-check">
      <input type="checkbox" checked={!!opts[key] && !disabled} disabled={disabled} onChange={(e) => setOpts((o) => ({ ...o, [key]: e.target.checked }))} />
      {label}
    </label>
  )

  return (
    <Modal
      title="Save as template"
      onClose={onClose}
      onSubmit={save}
      footer={<div className="r">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary">{same ? 'Replace template' : 'Save template'}</button>
      </div>}
    >
      <p className="note">
        Saves the plan's structure: {plural(project.tasks.length, 'task')} with their links and lengths in working days, but not the dates, progress or tickets.
        New projects from it are laid out from the start date you pick.
      </p>
      <div className="fgrid">
        <Field label="Template name" full><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Description" full><textarea className="input" value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <fieldset className="field full">
          <legend>Also keep</legend>
          {check('assignees', 'Who each task is assigned to')}
          {check('risks', openRisks ? `Open RAID items (${openRisks}), without dates` : 'Open RAID items (none)', !openRisks)}
          {check('stakeholders', people ? `Stakeholders (${people}), without contact details` : 'Stakeholders (none)', !people)}
          {check('raci', raciRows ? `RACI matrix (${plural(raciRows, 'row')}), with roles in place of people's names` : 'RACI matrix (none)', !raciRows)}
        </fieldset>
      </div>
      {same && <p className="note warn">You already have a template called “{same.name}”. Saving replaces it.</p>}
      <FormError message={error} />
    </Modal>
  )
}
