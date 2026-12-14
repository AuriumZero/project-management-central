import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { loadState, seedState } from '../lib/storage'
import type { AppState } from '../lib/types'
import { seedOnPlan, seedProgram } from '../test/seed'

describe('Budget', () => {
  it('lists the sample budget with totals and flags', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('tab', { name: 'Budget' }))
    const totals = screen.getByRole('region', { name: 'Budget totals' })
    expect(within(totals).getByText('$61,000')).toBeInTheDocument()
    expect(within(totals).getByText('2 lines need attention.')).toBeInTheDocument()
    const table = screen.getByRole('table', { name: 'Budget lines' })
    const row = (ref: string) => within(table).getByRole('button', { name: ref }).closest('tr')!
    expect(row('PO-40251')).toHaveTextContent('over by $1,200')
    expect(row('PO-40218')).toHaveTextContent('Close')
    expect(row('IO-7731')).not.toHaveTextContent(/Over|Close/)
    // Only the flagged ones.
    await user.click(screen.getByLabelText('Only over or close'))
    expect(within(table).getAllByRole('row')).toHaveLength(4) // head, two lines, total
    expect(within(table).getByText('Total of 2 shown')).toBeInTheDocument()
  })

  it('adds a line and links it to a task', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('tab', { name: 'Budget' }))
    await user.click(screen.getByRole('button', { name: '+ Budget line' }))
    const dialog = screen.getByRole('dialog', { name: 'New budget line' })
    await user.click(within(dialog).getByRole('button', { name: 'Add line' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter the IO or PO number.')
    await user.type(within(dialog).getByLabelText('IO / PO number'), 'PO-40300')
    await user.type(within(dialog).getByLabelText('Vendor or description'), 'Analytics licence')
    await user.type(within(dialog).getByLabelText('Approved'), '4,000')
    await user.type(within(dialog).getByLabelText('Spent'), '$4,250.50')
    expect(within(dialog).getByText('Over budget by $250.50.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('checkbox', { name: /Front end/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Add line' }))
    const saved = loadState()!.projects[0].budget!.find((l) => l.ref === 'PO-40300')!
    expect(saved).toMatchObject({ kind: 'po', vendor: 'Analytics licence', approved: 4000, committed: 0, spent: 4250.5 })
    expect(saved.tasks).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'PO-40300' }).closest('tr')).toHaveTextContent('Front end')
  })

  it('shows over and close lines on the dashboard', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedState()} />)
    const card = screen.getByRole('region', { name: /^Budget/ })
    expect(card).toHaveTextContent('$45,700 of $61,000 used')
    expect(within(card).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('PO-40251'), expect.stringContaining('PO-40218'),
    ])
    await user.click(within(card).getByRole('button', { name: 'Open budget' }))
    expect(screen.getByRole('tab', { name: 'Budget' })).toHaveAttribute('aria-selected', 'true')
  })

  it('rolls up the program by project and by PO, with a shared PO as one line', async () => {
    const user = userEvent.setup()
    const base = seedProgram()
    const state: AppState = {
      ...base,
      projects: base.projects.map((p) => (p.id === 'p2'
        ? { ...p, budget: [{ id: 'b1', ref: 'po 40218', kind: 'po', vendor: 'Northwind Design Studio', approved: 6000, committed: 2000, spent: 3500 }] }
        : p)),
    }
    render(<App initialState={state} />)
    await user.click(screen.getByRole('button', { name: /Digital launch/ }))
    expect(screen.getByRole('region', { name: /^Budget/ })).toHaveTextContent('$51,200 of $67,000 used')
    await user.click(screen.getByRole('tab', { name: 'Budget' }))
    const [byProject, byRef] = screen.getAllByRole('table')
    expect(within(byProject).getAllByRole('row').map((r) => r.textContent)).toEqual([
      expect.stringContaining('Project'),
      expect.stringContaining('$61,000'),
      expect.stringContaining('$6,000'),
      expect.stringContaining('none'),
      expect.stringContaining('$67,000'),
    ])
    const shared = within(byRef).getByRole('button', { name: /PO-40218/ })
    expect(shared.closest('tr')).toHaveTextContent('$24,000')
    expect(shared.closest('tr')).toHaveTextContent('WEBAPP')
    await user.click(shared)
    expect(within(byRef).getAllByText('share')).toHaveLength(2)
    // Opening a project goes to its Budget tab.
    await user.click(within(byProject).getByRole('button', { name: /Mobile app/ }))
    expect(screen.getByRole('tab', { name: 'Budget' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'po 40218' }).closest('tr')).toHaveTextContent('shared with WEB')
  })
  it('edits amounts straight in the table, with undo and the audit trail', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('tab', { name: 'Budget' }))
    const spent = screen.getByLabelText('Spent for IO-7731')
    expect(spent).toHaveValue('$11,200')
    await user.clear(spent)
    await user.type(spent, '15,000{Enter}')
    const line = () => loadState()!.projects[0].budget!.find((l) => l.ref === 'IO-7731')!
    expect(line().spent).toBe(15000)
    expect(screen.getByRole('button', { name: 'IO-7731' }).closest('tr')).toHaveTextContent('$10,000')
    const committed = screen.getByLabelText('Committed for IO-7731')
    await user.clear(committed)
    await user.type(committed, '2k{Enter}')
    expect(line().committed).toBe(2000)
    // A bad amount is refused and the cell goes back.
    const approved = screen.getByLabelText('Approved for IO-7731')
    await user.clear(approved)
    await user.type(approved, 'lots{Enter}')
    expect(screen.getByText(/Approved must be a number/)).toBeInTheDocument()
    expect(line().approved).toBe(25000)
    // Each edit is its own undo step.
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(line().committed).toBe(0)
    expect(line().spent).toBe(15000)
    await user.click(screen.getByRole('button', { name: 'History' }))
    await user.click(screen.getByRole('tab', { name: 'Audit trail' }))
    expect(within(screen.getByLabelText('Audit trail')).getAllByRole('listitem').map((li) => li.textContent).join('\n')).toMatch(/Budget line.*Spent \$11,200 → \$15,000/)
  })

  it('edits every field of a line in the dialog', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('tab', { name: 'Budget' }))
    await user.click(screen.getByRole('button', { name: 'Edit PO-40237' }))
    const dialog = screen.getByRole('dialog', { name: 'Edit budget line' })
    const ref = within(dialog).getByLabelText('IO / PO number')
    await user.clear(ref)
    await user.type(ref, 'IO-9000')
    await user.selectOptions(within(dialog).getByLabelText('Type'), 'io')
    await user.clear(within(dialog).getByLabelText('Committed'))
    await user.type(within(dialog).getByLabelText('Committed'), '2500')
    await user.type(within(dialog).getByLabelText('Notes'), 'Moved to an internal order.')
    await user.click(within(dialog).getByRole('checkbox', { name: /Launch/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    const lines = loadState()!.projects[0].budget!
    expect(lines).toHaveLength(4)
    expect(lines.find((l) => l.ref === 'IO-9000')).toMatchObject({ kind: 'io', committed: 2500, notes: 'Moved to an internal order.' })
    expect(lines.find((l) => l.ref === 'IO-9000')!.tasks).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(loadState()!.projects[0].budget!.find((l) => l.ref === 'PO-40237')).toMatchObject({ kind: 'po', committed: 4800 })
  })

  it('says which approved change requests raised a line, and keeps them on its new number', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('tab', { name: 'Budget' }))
    await user.click(screen.getByRole('button', { name: 'Edit PO-40251' }))
    const dialog = screen.getByRole('dialog', { name: 'Edit budget line' })
    expect(dialog).toHaveTextContent('Approved includes +$3,000 from CR1.')
    const ref = within(dialog).getByLabelText('IO / PO number')
    await user.clear(ref)
    await user.type(ref, 'PO-40299')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    const cr = loadState()!.projects[0].changes!.find((c) => c.num === 1)!
    expect(cr.applied?.budget?.ref).toBe('PO-40299')
  })
})
