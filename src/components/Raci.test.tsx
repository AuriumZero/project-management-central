import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { seedOnPlan } from '../test/seed'

const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('tab', { name: 'RACI' }))
}

describe('RACI tab', () => {
  it('starts empty, then takes rows from the plan or typed, and columns from the register or typed', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await open(user)
    expect(screen.getByRole('heading', { name: 'No RACI yet' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add rows' }))
    let dialog = screen.getByRole('dialog', { name: 'Add RACI rows' })
    await user.click(within(dialog).getByRole('button', { name: 'Select every deliverable' }))
    await user.click(within(dialog).getByLabelText(/Design review/))
    await user.type(within(dialog).getByLabelText('Other activities, one per line'), 'Approve budget')
    await user.click(within(dialog).getByRole('button', { name: 'Add rows' }))

    const table = screen.getByRole('table', { name: 'RACI matrix' })
    const names = () => within(table).getAllByRole('rowheader').map((h) => h.querySelector('input')?.value ?? h.textContent)
    // Nothing is filled in for you: no columns, no letters.
    expect(names()).toEqual(['1Discovery', '4Design', '7Design review', '8Build', '12◆ Launch', 'Approve budget', 'Letters per column'].filter((n) => n !== 'Letters per column'))

    await user.click(screen.getByRole('button', { name: '+ Person or role' }))
    dialog = screen.getByRole('dialog', { name: 'Add people or roles' })
    await user.click(within(dialog).getByLabelText(/Morgan Reyes/))
    await user.type(within(dialog).getByLabelText('Names or roles, one per line'), 'Legal')
    await user.click(within(dialog).getByRole('button', { name: 'Add columns' }))
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Activity', 'Morgan Reyes×Marketing director (sponsor)', 'Legal×+ Add to stakeholders', 'Check', 'Actions',
    ])
    expect(screen.getByText(/6 rows need attention/)).toBeInTheDocument()
  })

  it('cycles a cell on click, takes typed letters, and flags rows until they have one A and an R', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await open(user)
    await user.click(screen.getByRole('button', { name: 'Add rows' }))
    let dialog = screen.getByRole('dialog', { name: 'Add RACI rows' })
    await user.type(within(dialog).getByLabelText('Other activities, one per line'), 'Approve budget')
    await user.click(within(dialog).getByRole('button', { name: 'Add rows' }))
    await user.click(screen.getByRole('button', { name: '+ Person or role' }))
    dialog = screen.getByRole('dialog', { name: 'Add people or roles' })
    await user.type(within(dialog).getByLabelText('Names or roles, one per line'), 'Finance{Enter}Legal')
    await user.click(within(dialog).getByRole('button', { name: 'Add columns' }))

    const finance = screen.getByRole('button', { name: 'Approve budget, Finance: blank' })
    await user.click(finance)
    await user.click(screen.getByRole('button', { name: 'Approve budget, Finance: Responsible' }))
    expect(screen.getByRole('button', { name: 'Approve budget, Finance: Accountable' })).toHaveTextContent('A')
    const row = screen.getByRole('rowheader', { name: /Approve budget/ }).closest('tr')!
    expect(row).toHaveTextContent('No R')
    expect(screen.getByRole('button', { name: /Needs attention/ })).toHaveTextContent('1')

    // Arrow over to Legal and type the letter.
    screen.getByRole('button', { name: 'Approve budget, Finance: Accountable' }).focus()
    await user.keyboard('{ArrowRight}r')
    expect(screen.getByRole('button', { name: 'Approve budget, Legal: Responsible' })).toHaveFocus()
    expect(row).not.toHaveTextContent('No R')
    expect(screen.getByText('Every row has one A and at least one R.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Needs attention/ }))
    await user.click(screen.getByRole('button', { name: 'Show all rows' }))
    expect(screen.getByRole('button', { name: 'All rows' })).toHaveAttribute('aria-pressed', 'true')

    // Each click is one undo step.
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByRole('button', { name: 'Approve budget, Legal: blank' })).toBeInTheDocument()
  })

  it('adds a typed name to the stakeholder register, keeping its letters', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await open(user)
    await user.click(screen.getByRole('button', { name: 'Add rows' }))
    let dialog = screen.getByRole('dialog', { name: 'Add RACI rows' })
    await user.type(within(dialog).getByLabelText('Other activities, one per line'), 'Sign contract')
    await user.click(within(dialog).getByRole('button', { name: 'Add rows' }))
    await user.click(screen.getByRole('button', { name: '+ Person or role' }))
    dialog = screen.getByRole('dialog', { name: 'Add people or roles' })
    await user.type(within(dialog).getByLabelText('Names or roles, one per line'), 'Vendor PM')
    await user.click(within(dialog).getByRole('button', { name: 'Add columns' }))
    await user.click(screen.getByRole('button', { name: 'Sign contract, Vendor PM: blank' }))

    await user.click(screen.getByRole('button', { name: '+ Add to stakeholders' }))
    expect(screen.getByRole('status')).toHaveTextContent('Added Vendor PM to the stakeholder register')
    expect(screen.queryByRole('button', { name: '+ Add to stakeholders' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign contract, Vendor PM: Responsible' })).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Stakeholders' }))
    expect(screen.getByRole('button', { name: 'Vendor PM' })).toBeInTheDocument()

    // Deleting them from the register keeps the column, typed again.
    await user.click(screen.getByRole('button', { name: 'Vendor PM' }))
    const edit = screen.getByRole('dialog', { name: 'Edit stakeholder' })
    await user.click(within(edit).getByRole('button', { name: 'Delete' }))
    await user.click(within(edit).getByRole('button', { name: 'Click again to delete' }))
    await open(user)
    expect(screen.getByRole('button', { name: 'Sign contract, Vendor PM: Responsible' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Add to stakeholders' })).toBeInTheDocument()
  })

  it('opens with key 6, adds rows with N, and opens a row from search', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.keyboard('6')
    expect(screen.getByRole('tab', { name: 'RACI' })).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('n')
    const dialog = screen.getByRole('dialog', { name: 'Add RACI rows' })
    await user.type(within(dialog).getByLabelText('Other activities, one per line'), 'Approve launch date')
    await user.click(within(dialog).getByRole('button', { name: 'Add rows' }))

    await user.click(screen.getByRole('tab', { name: 'Tickets' }))
    await user.keyboard('/')
    const search = screen.getByRole('dialog', { name: /Search/ })
    await user.type(within(search).getByRole('combobox', { name: 'Search' }), 'launch date')
    await user.click(within(search).getByRole('option', { name: /Approve launch date/ }))
    expect(screen.getByRole('tab', { name: 'RACI' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByLabelText('Activity: Approve launch date')).toHaveFocus()
  })

  it('offers a RACI section in the status report once there are rows', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('button', { name: 'Status report' }))
    expect(screen.getByLabelText('RACI')).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await open(user)
    await user.click(screen.getByRole('button', { name: 'Add rows' }))
    const dialog = screen.getByRole('dialog', { name: 'Add RACI rows' })
    await user.type(within(dialog).getByLabelText('Other activities, one per line'), 'Approve budget')
    await user.click(within(dialog).getByRole('button', { name: 'Add rows' }))
    await user.click(screen.getByRole('button', { name: 'Status report' }))
    const box = screen.getByLabelText('RACI')
    expect(box).not.toBeChecked()
    await user.click(box)
    expect((screen.getByLabelText('Report text') as HTMLTextAreaElement).value).toContain('RACI\n• Approve budget: Nobody yet [No A, No R]')
  })
})
