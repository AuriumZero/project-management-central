import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { seedProgram } from '../test/seed'

describe('Schedule what-if', () => {
  it('previews a slip without changing the plan, then applies it as one undo step', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedProgram()} />)
    await user.click(screen.getByRole('button', { name: 'What-if' }))
    const panel = screen.getByRole('region', { name: 'Schedule what-if' })
    await user.selectOptions(within(panel).getByLabelText('Task to slip'), within(panel).getByRole('option', { name: /Front end/ }))
    await user.clear(within(panel).getByLabelText('Working days to slip the start'))
    await user.type(within(panel).getByLabelText('Working days to slip the start'), '3')
    await user.click(within(panel).getByRole('button', { name: 'Try it' }))

    expect(within(panel).getByRole('list', { name: 'Changes tried' })).toHaveTextContent('Slip Front end by 3 working days')
    expect(within(panel).getByText('3 working days later')).toBeInTheDocument()
    // The app and support projects wait on the launch, so they move too.
    expect(within(panel).getByText(/APP/)).toBeInTheDocument()

    // Discarding leaves the plan as it was.
    await user.click(within(panel).getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('region', { name: 'Schedule what-if' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()

    // Try again and apply.
    await user.click(screen.getByRole('button', { name: 'What-if' }))
    const again = screen.getByRole('region', { name: 'Schedule what-if' })
    await user.selectOptions(within(again).getByLabelText('Task to slip'), within(again).getByRole('option', { name: /Front end/ }))
    await user.click(within(again).getByRole('button', { name: 'Try it' }))
    await user.click(within(again).getByRole('button', { name: 'Apply 1 change' }))
    expect(screen.queryByRole('region', { name: 'Schedule what-if' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
  })

  it('tries out edits made in the grid, and Undo takes them back', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedProgram()} />)
    await user.click(screen.getByRole('button', { name: 'What-if' }))
    if (screen.queryByRole('button', { name: 'Show columns' })) await user.click(screen.getByRole('button', { name: 'Show columns' }))
    const days = screen.getByLabelText('Days for Front end')
    await user.clear(days)
    await user.type(days, '20{Enter}')
    const panel = screen.getByRole('region', { name: 'Schedule what-if' })
    expect(within(panel).getByRole('list', { name: 'Changes tried' })).toHaveTextContent('Make Front end 20 working days')
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(within(panel).queryByRole('list', { name: 'Changes tried' })).not.toBeInTheDocument()
  })

  it('raises a schedule change request from the trial', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedProgram()} />)
    await user.click(screen.getByRole('button', { name: 'What-if' }))
    const panel = screen.getByRole('region', { name: 'Schedule what-if' })
    await user.selectOptions(within(panel).getByLabelText('Task to slip'), within(panel).getByRole('option', { name: /Front end/ }))
    await user.click(within(panel).getByRole('button', { name: 'Try it' }))
    await user.click(within(panel).getByRole('button', { name: 'Raise change request' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByDisplayValue('Slip Front end by 5 working days')).toBeInTheDocument()
    expect(within(dialog).getByDisplayValue(/Tried out in the schedule what-if/)).toBeInTheDocument()
  })
})
