import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import App from '../App'
import { monthStart } from '../lib/agenda'
import { formatDay, today } from '../lib/dates'
import { seedOnPlan, seedProgram } from '../test/seed'

describe('Calendar', () => {
  it('shows this month with its dates, and opens one', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.keyboard('c')
    expect(screen.getByRole('tab', { name: 'Calendar' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('grid', { name: formatDay(today(), { month: 'long', year: 'numeric' }) })).toBeInTheDocument()
    // On the 1st, yesterday is last month.
    if (monthStart(today()) === today()) await user.click(screen.getByRole('button', { name: 'Previous month' }))
    const grid = screen.getByRole('grid')
    const cell = within(grid).getByRole('gridcell', { name: new RegExp(`^${formatDay(today() - 1, { weekday: 'long', month: 'long', day: 'numeric' })}`) })
    // The assumption's check-by date was yesterday, so it is overdue.
    const item = within(cell).getByRole('button', { name: /A1.*Product data/ })
    expect(item).toHaveClass('late')
    await user.click(item)
    expect(screen.getByRole('tab', { name: 'RAID log' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByDisplayValue('Product data from the old CMS exports cleanly')).toHaveFocus()
  })

  it('lists the month, filters by kind, and opens a task', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('tab', { name: 'Calendar' }))
    await user.click(screen.getByRole('button', { name: 'List' }))
    await user.click(screen.getByRole('button', { name: 'Tickets' }))
    await user.click(screen.getByRole('button', { name: 'RAID' }))
    // Only milestones and deliverables are left; find the next one in the coming months.
    for (let i = 0; i < 2 && !screen.queryByRole('button', { name: /Design/ }); i++) await user.click(screen.getByRole('button', { name: 'Next month' }))
    expect(screen.queryByText(/WEB-\d/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Deliverable due\s*Design/ }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Edit task')
  })

  it('shows every project when asked and exports an .ics file', async () => {
    const user = userEvent.setup()
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:x')
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() })
    render(<App initialState={seedProgram()} />)
    await user.click(screen.getByRole('tab', { name: 'Calendar' }))
    await user.click(screen.getByRole('button', { name: 'All projects' }))
    await user.click(screen.getByRole('button', { name: 'Export .ics' }))
    const ics = await createObjectURL.mock.calls[0][0].text()
    expect(ics).toContain('X-WR-CALNAME:')
    expect(ics).toMatch(/SUMMARY:\[APP\] ◆ Beta release/)
    expect(ics).toMatch(/SUMMARY:\[SUP\] ◆ Support ready/)
    expect(screen.getByRole('status')).toHaveTextContent(/Exported \d+ dates to an \.ics file/)
  })
})
