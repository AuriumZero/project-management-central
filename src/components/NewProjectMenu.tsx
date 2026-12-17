import { useEffect, useRef, useState } from 'react'

interface Props {
  onNew: () => void
  onTemplate: () => void
  onImport: () => void
}

/** + New project, with a menu beside it to start from a template or from an Excel file. */
export function NewProjectMenu({ onNew, onTemplate, onImport }: Props) {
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
    <div className="split new-project" ref={box}>
      <button className="btn" onClick={onNew}>+ New project</button>
      <button
        className="btn caret" onClick={() => setOpen((o) => !o)}
        aria-label="More ways to start a project" aria-haspopup="menu" aria-expanded={open} title="Start from a template or an Excel file"
      >▾</button>
      {open && (
        <div className="menu" role="menu" aria-label="New project">
          <button role="menuitem" onClick={() => pick(onTemplate)}>
            <b>From a template…</b>
            <small>A built-in plan or one you saved, moved to your start date</small>
          </button>
          <button role="menuitem" onClick={() => pick(onImport)}>
            <b>Import from Excel…</b>
            <small>Tasks, RAID log items and tickets from an .xlsx or .csv file, to a new project or this one</small>
          </button>
        </div>
      )}
    </div>
  )
}
