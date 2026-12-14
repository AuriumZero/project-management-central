import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { seedProgram } from '../test/seed'

describe('Resources', () => {
  it('shows who is booked over capacity across the program, and takes a capacity', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedProgram()} />)
    await user.click(screen.getByRole('tab', { name: 'Resources' }))
    const table = screen.getByRole('table', { name: 'Workload by week' })
    // Priya is on the website's design and the app's research at once.
    const overs = screen.getByRole('list', { name: 'Over-allocations' })
    expect(within(overs).getAllByText('Priya').length).toBeGreaterThan(0)
    expect(within(overs).getByRole('button', { name: /APP\s*User research/ })).toBeInTheDocument()
    expect(within(table).getByRole('button', { name: /APP\s*User research/ })).toBeInTheDocument()

    const capacity = screen.getByLabelText('Capacity of Priya, percent of a full day')
    await user.clear(capacity)
    await user.type(capacity, '400{Enter}')
    // Alex is still double-booked: the website's front end and the app's screens.
    const after = screen.getByRole('list', { name: 'Over-allocations' })
    expect(within(after).queryByText('Priya')).not.toBeInTheDocument()
    expect(within(after).getByText('Alex')).toBeInTheDocument()
    expect(screen.getByText(/1 person is booked for more than they have/)).toBeInTheDocument()
  })

  it('flags over-allocated tasks on the Gantt', async () => {
    render(<App initialState={seedProgram()} />)
    const flags = screen.getAllByRole('img', { name: /^Over-allocated: Priya is booked/ })
    expect(flags.length).toBeGreaterThan(0)
  })

  it('has a program tab too', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedProgram()} />)
    await user.click(screen.getByRole('button', { name: /Digital launch/ }))
    await user.click(screen.getByRole('tab', { name: 'Resources' }))
    const table = screen.getByRole('table', { name: 'Workload by week' })
    expect(within(table).getByText('Jordan')).toBeInTheDocument()
    expect(within(table).getByText('Casey')).toBeInTheDocument()
  })
})
