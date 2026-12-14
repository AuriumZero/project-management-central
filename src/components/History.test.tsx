import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { seedOnPlan } from '../test/seed'

describe('History', () => {
  it('lists undo steps and goes back several at once', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    for (const [from, to] of [['Wireframes', 'Wireframes v2'], ['Visual design', 'Visual v2']]) {
      const cell = screen.getByDisplayValue(from)
      await user.clear(cell)
      await user.type(cell, `${to}{Enter}`)
    }
    await user.click(screen.getByRole('button', { name: 'History' }))
    const dialog = screen.getByRole('dialog', { name: 'History' })
    const steps = within(dialog).getAllByRole('listitem')
    expect(steps).toHaveLength(2)
    expect(steps[0]).toHaveTextContent('Task “Visual v2”: Name Visual design → Visual v2')
    expect(steps[1]).toHaveTextContent('Task “Wireframes v2”: Name Wireframes → Wireframes v2')
    await user.click(within(steps[1]).getByRole('button', { name: 'Undo to here' }))
    expect(screen.getByDisplayValue('Wireframes')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Visual design')).toBeInTheDocument()
    expect(within(dialog).getAllByRole('button', { name: /^Redo/ })).toHaveLength(2)
  })

  it('keeps an audit trail with who made each change', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.keyboard('h')
    const dialog = screen.getByRole('dialog', { name: 'History' })
    await user.type(within(dialog).getByLabelText('Your name'), 'Jeno')
    await user.keyboard('{Escape}')
    expect(localStorage.getItem('pmc.user.name')).toBe('Jeno')
    const name = screen.getByDisplayValue('Wireframes')
    await user.clear(name)
    await user.type(name, 'Wireframes v2{Enter}')
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await user.click(screen.getByRole('button', { name: 'History' }))
    await user.click(screen.getByRole('tab', { name: 'Audit trail' }))
    const trail = screen.getByLabelText('Audit trail')
    expect(within(trail).getByText('Today')).toBeInTheDocument()
    const entries = within(trail).getAllByRole('listitem')
    expect(entries[0]).toHaveTextContent(/Jeno.*Undid:.*Name Wireframes v2 → Wireframes/)
    expect(entries[1]).toHaveTextContent(/Jeno.*Task “Wireframes v2”: Name Wireframes → Wireframes v2/)
    await user.type(screen.getByRole('searchbox', { name: 'Filter the audit trail' }), 'nothing like this')
    expect(screen.getByText('No changes match.')).toBeInTheDocument()
  })
})
