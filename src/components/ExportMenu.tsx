import { useEffect, useRef, useState } from 'react'

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

interface Props {
  /** Says what the full workbook holds on this tab. */
  title: string
  disabled: boolean
  onExcel: () => void
  onSmartsheet: () => void
}

/** Export to Excel, with a menu beside it for the Smartsheet-ready file. */
export function ExportMenu({ title, disabled, onExcel, onSmartsheet }: Props) {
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
      <button className="btn" onClick={onExcel} disabled={disabled} title={title} aria-label="Export to Excel">Export</button>
      <button
        className="btn caret" onClick={() => setOpen((o) => !o)} disabled={disabled}
        aria-label="More export options" aria-haspopup="menu" aria-expanded={open} title="More export options"
      >▾</button>
      {open && (
        <div className="menu" role="menu" aria-label="Export">
          <button role="menuitem" onClick={() => pick(onExcel)}>
            <b>Excel workbook</b>
            <small>{sentence(title.replace(/^Download /, '').replace(/ as an Excel file$/, ''))}</small>
          </button>
          <button role="menuitem" onClick={() => pick(onSmartsheet)}>
            <b>Smartsheet-ready Excel</b>
            <small>The plan as one sheet with hierarchy and predecessors, ready for Smartsheet's Import</small>
          </button>
        </div>
      )}
    </div>
  )
}
