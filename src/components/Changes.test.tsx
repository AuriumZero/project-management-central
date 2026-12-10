import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { seedState } from '../lib/storage'
import { seedOnPlan, seedProgram } from '../test/seed'

describe('Change requests', () => {
  it('lists the sample log, waiting ones first, and filters by status', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('tab', { name: 'Changes' }))
    const table = screen.getByRole('table', { name: 'Change requests' })
    const ids = within(table).getAllByRole('row').slice(1).map((r) => r.querySelector('.cr-id')!.textContent)
    expect(ids).toEqual(['CR3', 'CR4', 'CR1', 'CR2'])
    expect(screen.getByRole('region', { name: 'Change request totals' })).toHaveTextContent('Approved changes have added $3,000 to the budget and moved the finish by +2 days.')
    await user.click(screen.getByRole('button', { name: /^Rejected/ }))
    expect(within(table).getAllByRole('row')).toHaveLength(2)
    expect(within(table).getByText('Redesign the blog templates too')).toBeInTheDocument()
  })

  it('raises a change, then approves it into the budget and a new baseline', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('tab', { name: 'Changes' }))
    await user.click(screen.getByRole('button', { name: '+ Change request' }))
    let dialog = screen.getByRole('dialog', { name: 'New change request' })
    await user.click(within(dialog).getByRole('button', { name: 'Raise change request' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Give the change a short title.')
    await user.type(within(dialog).getByLabelText('Title'), 'Cookie consent banner')
    await user.type(within(dialog).getByLabelText('Requested by'), 'Legal')
    await user.type(within(dialog).getByLabelText('Cost impact ($)'), '2,000')
    await user.type(within(dialog).getByLabelText('Schedule impact (working days)'), '1')
    await user.selectOptions(within(dialog).getByLabelText('Charge to budget line'), within(dialog).getByRole('option', { name: /PO-40218/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Raise change request' }))
    expect(screen.getByRole('status')).toHaveTextContent('CR5 raised')

    await user.click(screen.getByRole('button', { name: 'Cookie consent banner' }))
    dialog = screen.getByRole('dialog', { name: /CR5/ })
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter who approved it.')
    await user.type(within(dialog).getByLabelText('Decided by'), 'Morgan Reyes')
    expect(within(dialog).getByLabelText(/Add \$2,000 to PO-40218's approved amount \(\$18,000 → \$20,000\)/)).toBeChecked()
    expect(within(dialog).getByLabelText(/new baseline, “After CR5”/)).toBeChecked()
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }))
    expect(screen.getByRole('status')).toHaveTextContent('CR5 approved')

    const row = screen.getByRole('button', { name: 'Cookie consent banner' }).closest('tr')!
    expect(row).toHaveTextContent('Approved')
    expect(row).toHaveTextContent('+$2,000 to PO-40218 · baseline “After CR5”')
    await user.click(screen.getByRole('tab', { name: 'Plan & Gantt' }))
    expect(screen.getByRole('button', { name: 'Baseline: After CR5' })).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Budget' }))
    await user.click(screen.getByRole('button', { name: 'Lines' }))
    const budget = screen.getByRole('table', { name: 'Budget lines' })
    expect(within(budget).getByRole('button', { name: 'PO-40218' }).closest('tr')).toHaveTextContent('$20,000')
    // One undo takes back the approval, budget and baseline together.
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByRole('button', { name: 'Cookie consent banner' }).closest('tr')).toHaveTextContent('Proposed')
    await user.click(screen.getByRole('tab', { name: 'Budget' }))
    expect(within(screen.getByRole('table', { name: 'Budget lines' })).getByRole('button', { name: 'PO-40218' }).closest('tr')).toHaveTextContent('$18,000')
  })

  it('shows waiting changes and earned value on the dashboard', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedState()} />)
    const card = screen.getByRole('region', { name: /Change requests/ })
    expect(card).toHaveTextContent('Approved: 1 (+$3,000, +2 days)')
    await user.click(within(card).getByRole('button', { name: /CR3 Add a store locator page/ }))
    expect(screen.getByRole('dialog', { name: /CR3/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    const ev = screen.getByRole('region', { name: 'Earned value' })
    expect(ev).toHaveTextContent(/CPI\s*\d\.\d\d/)
    await user.click(within(ev).getByRole('button', { name: 'Open earned value' }))
    expect(screen.getByRole('button', { name: 'Earned value' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('table', { name: 'Earned value by budget line' })).toHaveTextContent('PO-40218')
    expect(screen.getByText('How these figures are worked out')).toBeInTheDocument()
  })

  it('rolls change requests and earned value up in the program', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedProgram()} />)
    await user.click(screen.getByRole('button', { name: /Digital launch/ }))
    const card = screen.getByRole('region', { name: /Change requests/ })
    expect(within(card).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('WEB CR3 Add a store locator page'),
      expect.stringContaining('WEB CR4 Second hosting region'),
    ])
    expect(screen.getByRole('region', { name: 'Earned value' })).toHaveTextContent('WEB Website relaunch')
    await user.click(screen.getByRole('tab', { name: 'Budget' }))
    expect(screen.getByRole('table', { name: 'Earned value by project' })).toHaveTextContent('Program')
  })
})
