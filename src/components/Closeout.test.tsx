import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { seedOnPlan, seedProgram } from '../test/seed'

describe('Close-out', () => {
  it('ticks off the checklist, adds a step and shows what the data says', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('tab', { name: 'Close-out' }))
    const card = screen.getByRole('region', { name: /Closure checklist/ })
    expect(card).toHaveTextContent('0/10')
    expect(within(card).getByRole('button', { name: '6 RAID items still open' })).toBeInTheDocument()
    await user.click(within(card).getByLabelText('Team released and thanked'))
    expect(card).toHaveTextContent('1/10')
    await user.type(within(card).getByLabelText('New checklist step'), 'Licences cancelled{Enter}')
    expect(card).toHaveTextContent('1/11')
    expect(within(card).getByLabelText('Licences cancelled')).not.toBeChecked()
    await user.click(within(card).getByRole('button', { name: '2 change requests waiting' }))
    expect(screen.getByRole('tab', { name: 'Changes' })).toHaveAttribute('aria-selected', 'true')
  })

  it('shows the final variance against the baseline', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('tab', { name: 'Close-out' }))
    const card = screen.getByRole('region', { name: 'Final variance' })
    expect(within(card).getByText('Finish')).toBeInTheDocument()
    expect(card).toHaveTextContent(/finish late, \d+ on time and \d+ early/)
    expect(card).toHaveTextContent('1 approved change request accounts for +$3,000 and +2 days.')
    expect(within(card).getByRole('table', { name: 'Milestones against the baseline' })).toBeInTheDocument()
  })

  it('logs a lesson, filters, and closes and reopens the project', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    await user.click(screen.getByRole('tab', { name: 'Close-out' }))
    await user.click(screen.getByRole('button', { name: '+ Lesson' }))
    let dialog = screen.getByRole('dialog', { name: 'Log a lesson learned' })
    await user.click(within(dialog).getByRole('button', { name: 'Log lesson' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Say what happened in a line.')
    await user.type(within(dialog).getByLabelText('What happened'), 'Vendor quote missed mobile layouts')
    await user.selectOptions(within(dialog).getByLabelText('Area'), 'Vendors')
    await user.type(within(dialog).getByLabelText('Next time'), 'Ask for every breakpoint')
    await user.click(within(dialog).getByRole('button', { name: 'Log lesson' }))

    // N logs another one from the keyboard.
    await user.keyboard('n')
    dialog = screen.getByRole('dialog', { name: 'Log a lesson learned' })
    await user.type(within(dialog).getByLabelText('What happened'), 'Weekly sponsor demo')
    await user.click(within(dialog).getByRole('button', { name: 'Went well' }))
    expect(within(dialog).getByLabelText('Keep doing')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Log lesson' }))

    const table = screen.getByRole('table', { name: 'Lessons learned' })
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    await user.click(screen.getByRole('button', { name: /^Went well/ }))
    expect(within(table).getAllByRole('row')).toHaveLength(2)
    expect(within(table).getByText('Weekly sponsor demo')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Close project…' }))
    dialog = screen.getByRole('dialog', { name: 'Close the project' })
    expect(dialog).toHaveTextContent('10 closure steps are not ticked off')
    await user.type(within(dialog).getByLabelText('Closing note'), 'Handed to IT ops')
    await user.click(within(dialog).getByRole('button', { name: 'Close project' }))
    expect(screen.getByRole('region', { name: 'Project close-out' })).toHaveTextContent(/Closed .*Handed to IT ops/)
    expect(screen.getByRole('navigation')).toHaveTextContent('Closed')
    await user.click(screen.getByRole('button', { name: 'Reopen project' }))
    expect(screen.getByRole('region', { name: 'Project close-out' })).toHaveTextContent('Still running')
  })

  it('rolls lessons up in the program view', async () => {
    const user = userEvent.setup()
    const state = seedProgram()
    state.projects[0].lessons = [{ id: 'l1', title: 'Sign-off was slow', kind: 'change', area: 'scope', detail: '', action: '', by: 'Casey', logged: '2026-12-01' }]
    state.projects[1].lessons = [{ id: 'l2', title: 'Late design held the app', kind: 'change', area: 'schedule', detail: '', action: '', by: '', logged: '2026-12-02' },
      { id: 'l3', title: 'Scope crept in beta', kind: 'change', area: 'scope', detail: '', action: '', by: '', logged: '2026-12-03' }]
    render(<App initialState={state} />)
    await user.keyboard('p5')
    expect(screen.getByRole('tab', { name: 'Lessons' })).toHaveAttribute('aria-selected', 'true')
    const themes = screen.getByRole('region', { name: 'Themes across the program' })
    expect(within(themes).getAllByRole('button')[0]).toHaveTextContent(/Scope.*2 projects.*2 to improve/)
    const table = screen.getByRole('table', { name: 'Lessons across the program' })
    expect(within(table).getAllByRole('row')).toHaveLength(4)
    await user.click(within(themes).getAllByRole('button')[0])
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    await user.click(within(screen.getByRole('region', { name: /Close-out by project/ })).getByRole('button', { name: /Mobile app/ }))
    expect(screen.getByRole('tab', { name: 'Close-out' })).toHaveAttribute('aria-selected', 'true')
  })
})
