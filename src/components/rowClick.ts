import type { MouseEvent } from 'react'

/**
 * Lets a click anywhere on a table row open it, like clicking its name.
 * Clicks on the row's own buttons, fields and links do their own thing, and
 * dragging to select text doesn't open anything.
 */
export function openOnRowClick(open: () => void) {
  return (e: MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button, input, select, textarea, a, label, [contenteditable="true"]')) return
    if (window.getSelection?.()?.toString()) return
    open()
  }
}
