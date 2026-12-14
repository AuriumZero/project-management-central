import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { seedOnPlan } from '../test/seed'

describe('Project templates', () => {
  it('starts a project from a built-in template on a chosen date', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('button', { name: '+ New project' }))
    const dialog = screen.getByRole('dialog', { name: 'New project' })
    await user.type(within(dialog).getByLabelText('Name'), 'Payroll rollout')
    await user.selectOptions(within(dialog).getByLabelText('Start from'), 'Standard rollout')
    expect(dialog).toHaveTextContent('47 working days · 13 tasks · 5 milestones · 3 RAID items · 3 stakeholders')
    await user.clear(within(dialog).getByLabelText('Start date'))
    await user.type(within(dialog).getByLabelText('Start date'), '2027-03-01')
    await user.click(within(dialog).getByRole('button', { name: 'Create project' }))

    expect(screen.getByRole('heading', { level: 1, name: 'Payroll rollout' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Started Payroll rollout from “Standard rollout”')
    expect(screen.getByDisplayValue('Kick-off meeting')).toBeInTheDocument()
    expect(screen.getByText(/Mar 1 – .*2027/)).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'RAID log' }))
    expect(screen.getByDisplayValue('Low adoption after go-live')).toBeInTheDocument()
  })

  it('saves a project as a template, reuses it, and deletes it', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save as template…' }))
    let dialog = screen.getByRole('dialog', { name: 'Save as template' })
    await user.clear(within(dialog).getByLabelText('Template name'))
    await user.type(within(dialog).getByLabelText('Template name'), 'Standard rollout')
    await user.click(within(dialog).getByRole('button', { name: 'Save template' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('A built-in template has that name.')
    await user.clear(within(dialog).getByLabelText('Template name'))
    await user.type(within(dialog).getByLabelText('Template name'), 'Site relaunch')
    await user.click(within(dialog).getByLabelText(/Stakeholders \(4\)/))
    await user.click(within(dialog).getByRole('button', { name: 'Save template' }))
    expect(screen.getByRole('status')).toHaveTextContent('Saved template “Site relaunch”')

    await user.click(screen.getByRole('button', { name: '+ New project' }))
    dialog = screen.getByRole('dialog', { name: 'New project' })
    await user.selectOptions(within(dialog).getByLabelText('Start from'), 'Site relaunch')
    expect(dialog).toHaveTextContent('8 tasks · 1 milestone · 6 RAID items · saved')
    expect(dialog).not.toHaveTextContent('stakeholders')
    await user.click(within(dialog).getByRole('button', { name: 'Delete this template' }))
    await user.click(within(dialog).getByRole('button', { name: 'Click again to delete' }))
    expect(within(dialog).queryByRole('option', { name: 'Site relaunch' })).toBeNull()
    expect(within(dialog).getByLabelText('Start from')).toHaveValue('')
  })
})
