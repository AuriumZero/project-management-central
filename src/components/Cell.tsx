import type { InputHTMLAttributes, KeyboardEvent } from 'react'

/** A text input that saves when you leave it or press Enter, and reverts on Escape. */
export function Cell({ value, onCommit, label, className = '', onKeyDown: extraKeyDown, onBlur: extraBlur, ...rest }: {
  value: string
  onCommit: (value: string) => void
  label: string
  className?: string
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'className'>) {
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur()
    if (e.key === 'Escape') { e.currentTarget.value = value; e.currentTarget.blur() }
    extraKeyDown?.(e)
  }
  return (
    <input
      key={value}
      className={`cell ${className}`}
      defaultValue={value}
      aria-label={label}
      onKeyDown={onKeyDown}
      onBlur={(e) => { if (e.currentTarget.value !== value) onCommit(e.currentTarget.value); extraBlur?.(e) }}
      {...rest}
    />
  )
}
