import { useEffect, useRef, useState } from 'react'
import type { WorkWeek } from '../lib/calendar'

interface Props {
  details: boolean
  onDetails: () => void
  workWeek: WorkWeek
  onWorkWeek: (workWeek: WorkWeek) => void
  /** e.g. " · US + 1", or '' with no holidays. */
  holidays: string
  onHolidays: () => void
}

/** The plan settings you change now and then: task columns, working days and holidays, in one menu. */
export function PlanOptions({ details, onDetails, workWeek, onWorkWeek, holidays, onHolidays }: Props) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const pick = (run: () => void) => { setOpen(false); run() }

  return (
    <div className="split" ref={box}>
      <button
        className="btn" onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu" aria-expanded={open}
        title="Task columns, working days and holidays"
      >Options ▾</button>
      {open && (
        <div className="menu options" role="menu" aria-label="Plan options">
          <button role="menuitemcheckbox" aria-checked={details} onClick={() => pick(onDetails)} className="hide-narrow">
            <b>Task columns</b>
            <small>Show the start, finish and other columns beside the task names</small>
          </button>
          <div className="menu-label" role="presentation">Working days</div>
          <button role="menuitemradio" aria-checked={workWeek === 'weekdays'} onClick={() => pick(() => onWorkWeek('weekdays'))}>
            <b>Mon–Fri</b>
          </button>
          <button role="menuitemradio" aria-checked={workWeek === 'all'} onClick={() => pick(() => onWorkWeek('all'))}>
            <b>7 days a week</b>
          </button>
          <button role="menuitem" aria-haspopup="dialog" onClick={() => pick(onHolidays)}>
            <b>Holidays{holidays}…</b>
            <small>US federal holidays and your own days off</small>
          </button>
        </div>
      )}
    </div>
  )
}
