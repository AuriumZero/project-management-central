import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { seedOnPlan } from '../test/seed'

describe('Sidebar and row editing', () => {
  it('puts the theme switch above Search, and where data is saved just under it', () => {
    render(<App initialState={seedOnPlan()} />)
    const rail = document.querySelector('.rail')!
    const theme = within(rail as HTMLElement).getByRole('group', { name: 'Theme' })
    const search = within(rail as HTMLElement).getByRole('button', { name: /Search/ })
    const saved = within(rail as HTMLElement).getByLabelText('Data file')
    const projects = within(rail as HTMLElement).getByRole('navigation', { name: 'Projects' })
    expect(theme.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(search.compareDocumentPosition(saved) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(saved.compareDocumentPosition(projects) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(rail as HTMLElement).queryByRole('button', { name: 'Import from Excel' })).not.toBeInTheDocument()
  })

  it('starts a project from a template or an Excel file from the + New project menu', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('button', { name: 'More ways to start a project' }))
    await user.click(screen.getByRole('menuitem', { name: /From a template/ }))
    const dialog = screen.getByRole('dialog', { name: 'New project' })
    expect(within(dialog).getByLabelText('Start from')).not.toHaveDisplayValue(/Blank/)
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    const input = screen.getByTestId('import-input') as HTMLInputElement
    let picked = false
    input.addEventListener('click', (e) => { picked = true; e.preventDefault() })
    await user.click(screen.getByRole('button', { name: 'More ways to start a project' }))
    await user.click(screen.getByRole('menuitem', { name: /Import from Excel/ }))
    expect(picked).toBe(true)
  })

  it('opens a change request or stakeholder by clicking anywhere on its row', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('tab', { name: 'Changes' }))
    const table = screen.getByRole('table', { name: 'Change requests' })
    const row = within(table).getAllByRole('row')[1]
    await user.click(row.querySelector('.cr-id')!)
    expect(screen.getByRole('dialog')).toHaveTextContent('CR3')
    await user.keyboard('{Escape}')
    // A change still waiting is decided from a plain button, not an icon.
    expect(within(row).getByRole('button', { name: 'Decide CR3' })).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Stakeholders' }))
    const sh = within(screen.getByRole('table')).getAllByRole('row')[1]
    await user.click(sh.querySelectorAll('td')[1])
    expect(screen.getByRole('dialog', { name: /stakeholder/i })).toBeInTheDocument()
  })
})
