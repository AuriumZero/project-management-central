import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { seedOnPlan, seedProgram } from '../test/seed'

describe('Search', () => {
  it('opens with / and takes you to a ticket', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.keyboard('/')
    const dialog = screen.getByRole('dialog', { name: 'Search' })
    expect(within(dialog).getByRole('combobox', { name: 'Search' })).toHaveFocus()
    await user.keyboard('redirects')
    const results = within(dialog).getByRole('listbox', { name: 'Results' })
    expect(within(results).getByRole('option', { selected: true })).toHaveTextContent(/WEB-5.*Old blog URLs return 404/)
    await user.keyboard('{Enter}')
    expect(screen.getByRole('tab', { name: 'Tickets' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('dialog')).toHaveTextContent('WEB-5')
  })

  it('moves with the arrow keys and opens a RAID item in the log, even a closed one', async () => {
    const user = userEvent.setup()
    const state = seedOnPlan()
    const risk = state.projects[0].risks[1]
    state.projects[0].risks[1] = { ...risk, closed: '2026-01-01', resolution: 'Redirect map done' }
    render(<App initialState={state} />)
    await user.click(screen.getByRole('button', { name: /^Search/ }))
    await user.click(screen.getByRole('button', { name: 'RAID' }))
    await user.type(screen.getByRole('combobox', { name: 'Search' }), 'blog')
    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(options).toHaveLength(1)
    await user.keyboard('{ArrowDown}{Enter}')
    expect(screen.getByRole('tab', { name: 'RAID log' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByDisplayValue('Old blog URLs break on launch')).toHaveFocus()
  })

  it('lists everything a quick filter matches across projects, and opens a task in its own project', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedProgram()} />)
    await user.keyboard('{Control>}k{/Control}')
    const dialog = screen.getByRole('dialog', { name: 'Search' })
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Assigned to' }), 'Casey')
    const option = within(within(dialog).getByRole('listbox')).getByRole('option')
    expect(option).toHaveTextContent(/Train support team.*Support readiness/)
    await user.click(option)
    expect(screen.getByRole('heading', { level: 1, name: 'Support readiness' })).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveTextContent('Edit task')
  })

  it('says when nothing matches', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.keyboard('/')
    await user.keyboard('zebra')
    expect(screen.getByRole('status')).toHaveTextContent('Nothing matches “zebra”.')
  })
})
