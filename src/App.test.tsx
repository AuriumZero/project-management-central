import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from './App'
import { addWorkdays } from './lib/calendar'
import { fromDay, toDay, today } from './lib/dates'
import { loadState, seedState, STORAGE_KEY } from './lib/storage'
import { seedOnPlan } from './test/seed'
import { showColumns } from './test/ui'

const renderApp = () => {
  const user = userEvent.setup()
  render(<App initialState={seedOnPlan()} />)
  return user
}

describe('App', () => {
  it('opens on the sample project with its plan', () => {
    renderApp()
    expect(screen.getByRole('heading', { level: 1, name: 'Website relaunch (example)' })).toBeInTheDocument()
    expect(screen.getByDisplayValue('Wireframes')).toBeInTheDocument()
    // Row 0 is the whole project, rolled up from every task.
    expect(screen.getByLabelText('Project name')).toHaveValue('Website relaunch (example)')
    expect(screen.getByText('6 open tickets')).toBeInTheDocument()
  })

  it('keeps the full header on the dashboard and one line on the working tabs, with undo on every tab', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedState()} />)
    // Dashboard: description and stat tiles.
    expect(screen.getByText('Timeline')).toBeInTheDocument()
    for (const tab of ['Plan & Gantt', 'Tickets', 'RAID log', 'Stakeholders', 'Budget', 'Changes']) {
      await user.click(screen.getByRole('tab', { name: tab }))
      expect(screen.queryByText('Timeline')).not.toBeInTheDocument()
      expect(screen.getByText(/^(On track|At risk|Off track)$/)).toBeInTheDocument()
      expect(screen.getByText(/% complete$/)).toBeInTheDocument()
      // One Undo/Redo pair beside History, one Export, on every working tab.
      expect(screen.getAllByRole('button', { name: 'Undo' })).toHaveLength(1)
      expect(screen.getAllByRole('button', { name: 'Export to Excel' })).toHaveLength(1)
    }
    // Plan settings live in the Options menu, and still work from there.
    await user.click(screen.getByRole('tab', { name: 'Plan & Gantt' }))
    await user.click(screen.getByRole('button', { name: 'Options ▾' }))
    await user.click(screen.getByRole('menuitemradio', { name: '7 days a week' }))
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).projects[0].workWeek).toBe('all')
    await user.click(screen.getByRole('button', { name: 'Options ▾' }))
    expect(screen.getByRole('menuitemradio', { name: '7 days a week' })).toHaveAttribute('aria-checked', 'true')
  })

  it('opens the sample on the dashboard, which links to the work behind it', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedState()} />)
    expect(screen.getByRole('tab', { name: 'Dashboard' })).toHaveAttribute('aria-selected', 'true')
    const status = screen.getByRole('region', { name: 'Overall status' })
    expect(within(status).getByText(/^(On track|At risk|Off track)$/)).toBeInTheDocument()
    const milestones = screen.getByRole('region', { name: 'Next milestones' })
    expect(within(milestones).getByRole('button', { name: /Launch/ })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: /^Overdue tasks/ })).toBeInTheDocument()
    const tickets = screen.getByRole('region', { name: /^Open tickets/ })
    expect(within(tickets).getByRole('img')).toHaveAccessibleName(/to do/)
    // A milestone opens in the task editor.
    await user.click(within(milestones).getByRole('button', { name: /Launch/ }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await user.click(within(tickets).getByRole('button', { name: 'Open board' }))
    expect(screen.getByRole('tab', { name: 'Tickets' })).toHaveAttribute('aria-selected', 'true')
  })

  it('calls out decisions and dependencies still open and opens them in the RAID log', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedState()} />)
    const decisions = screen.getByRole('region', { name: /^Decisions & dependencies/ })
    expect(within(decisions).getByRole('button', { name: /New hosting account from IT.*Dependency/ })).toBeInTheDocument()
    await user.click(within(decisions).getByRole('button', { name: /Big-bang launch/ }))
    expect(screen.getByRole('tab', { name: 'RAID log' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'Decisions & dependencies 2' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByLabelText(/^Item (Dep|[RAID])\d+$/).map((i) => (i as HTMLInputElement).value)).toEqual(['Big-bang launch or staged migration', 'New hosting account from IT'])
  })

  it('gives RAID items a key date with a countdown, sorts by it, and shows what is coming up', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedState()} />)
    const coming = screen.getByRole('region', { name: /^Coming up in the RAID log/ })
    expect(within(coming).getByRole('button', { name: /Product data from the old CMS exports cleanly.*Check by .*1 day overdue/ })).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: /^Decisions & dependencies/ })).getByRole('button', { name: /Big-bang launch.*Decide by .*in 6 days/ })).toBeInTheDocument()
    await user.click(within(coming).getByRole('button', { name: 'Open by date' }))
    const names = () => screen.getAllByLabelText(/^Item (Dep|[RAID])\d+$/).map((i) => (i as HTMLInputElement).value)
    // Soonest first: the overdue assumption, then the decision.
    expect(screen.getByLabelText('Sort by')).toHaveValue('due')
    expect(names().slice(0, 2)).toEqual(['Product data from the old CMS exports cleanly', 'Big-bang launch or staged migration'])
    expect(screen.getByText('1 day overdue')).toBeInTheDocument()
    // The dependency follows the start of the task waiting on it.
    expect(screen.getByLabelText('Task waiting on New hosting account from IT')).toHaveDisplayValue('For QA & fixes')
    expect(screen.getByText(/^Needed by /).closest('td')).toHaveTextContent(/in \d+ days/)
    // Giving the decision a later date moves it, and records the change.
    const decide = screen.getByLabelText('Decide by date for Big-bang launch or staged migration')
    fireEvent.blur(decide, { target: { value: fromDay(today() + 40) } })
    expect(loadState()!.projects[0].risks.find((r) => r.kind === 'decision')!.due).toBe(fromDay(today() + 40))
    expect(names().at(-1)).toBe('Big-bang launch or staged migration')
    // The Key date heading sorts too, undated items last.
    await user.click(screen.getByRole('button', { name: /^Key date/ }))
    expect(names()[0]).toBe('Product data from the old CMS exports cleanly')
  })

  it('shows the Gantt chart alone for presenting, and brings the plan back', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('button', { name: 'Gantt only' }))
    expect(screen.queryByRole('grid', { name: 'Tasks' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Tickets' })).not.toBeInTheDocument()
    expect(document.querySelector('.app')).toHaveClass('presenting')
    expect(screen.getByRole('heading', { level: 1, name: 'Website relaunch (example)' })).toBeInTheDocument()
    // The bars keep their names, so the chart reads on its own.
    expect(screen.getByText(/^Wireframes/, { selector: '.lbl' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Week' }))
    expect(screen.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Show plan' }))
    expect(screen.getByRole('grid', { name: 'Tasks' })).toBeInTheDocument()
    // G and Esc work from the keyboard too.
    await user.keyboard('g')
    expect(screen.queryByRole('grid', { name: 'Tasks' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('grid', { name: 'Tasks' })).toBeInTheDocument()
    expect(document.querySelector('.app')).not.toHaveClass('presenting')
  })

  it('switches between light and dark, and remembers the choice', async () => {
    const user = renderApp()
    const theme = screen.getByRole('group', { name: 'Theme' })
    await user.click(within(theme).getByRole('button', { name: 'Dark' }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(localStorage.getItem('pmc.ui.theme')).toBe('dark')
    await user.keyboard('d')
    expect(document.documentElement.dataset.theme).toBe('light')
    await user.click(within(theme).getByRole('button', { name: 'Auto' }))
    expect(document.documentElement).not.toHaveAttribute('data-theme')
    expect(localStorage.getItem('pmc.ui.theme')).toBeNull()
  })

  it('has keyboard shortcuts, listed with ?', async () => {
    const user = renderApp()
    await user.keyboard('?')
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' })
    expect(within(dialog).getByText('Scroll the chart to today')).toBeInTheDocument()
    // Shortcuts are off while a dialog is open.
    await user.keyboard('3')
    expect(screen.getByRole('tab', { name: 'Plan & Gantt' })).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{Escape}')
    await user.keyboard('3')
    expect(screen.getByRole('tab', { name: 'Tickets' })).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('n')
    expect(screen.getByRole('dialog', { name: /ticket/i })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await user.keyboard('1')
    expect(screen.getByRole('tab', { name: 'Dashboard' })).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('2n')
    // N on the plan adds a row ready to type in, so the next keys go into its name.
    expect(screen.getByDisplayValue('New task')).toHaveFocus()
    await user.keyboard('Tx')
    expect(screen.getByRole('tab', { name: 'Plan & Gantt' })).toHaveAttribute('aria-selected', 'true')
  })

  it('adds a task as a new row with its name ready to type over', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('button', { name: '+ Task' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const name = screen.getByDisplayValue('New task')
    expect(name).toHaveFocus()
    await user.keyboard('Write launch email{Enter}')
    expect(screen.getByDisplayValue('Write launch email')).toBeInTheDocument()
    expect(localStorage.getItem(STORAGE_KEY)).toContain('Write launch email')
  })

  it('fills in a new row column by column', async () => {
    const user = renderApp()
    await showColumns(user)
    await user.click(screen.getByRole('button', { name: '+ Add task' }))
    await user.keyboard('Press kit')
    await user.tab()
    expect(screen.getByLabelText('Start of Press kit')).toHaveFocus()
    const row = screen.getByDisplayValue('Press kit').closest<HTMLElement>('[role=row]')!
    const days = within(row).getByLabelText('Days for Press kit')
    await user.clear(days)
    await user.type(days, '3{Enter}')
    await user.type(within(row).getByLabelText('Assignee of Press kit'), 'Robin{Enter}')
    const saved = loadState()!.projects[0].tasks.find((t) => t.name === 'Press kit')!
    expect(saved.assignee).toBe('Robin')
    expect(toDay(saved.end)).toBe(addWorkdays(toDay(saved.start), 2, 'weekdays'))
  })

  it('types several tasks in a row by pressing Enter', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('button', { name: '+ Task' }))
    await user.keyboard('Brief agency{Enter}Book venue{Enter}Send invites')
    const names = loadState()!.projects[0].tasks.map((t) => t.name)
    expect(names.slice(-3)).toEqual(['Brief agency', 'Book venue', 'New task'])
    expect(screen.getByDisplayValue('Send invites')).toHaveFocus()
  })

  it('moves down and up a column with Enter and Shift+Enter', async () => {
    const user = renderApp()
    await user.click(screen.getByDisplayValue('Wireframes'))
    await user.keyboard('{Enter}')
    expect(screen.getByDisplayValue('Visual design')).toHaveFocus()
    await user.keyboard('{Shift>}{Enter}{/Shift}')
    expect(screen.getByDisplayValue('Wireframes')).toHaveFocus()
  })

  it('adds a sibling subtask when Enter is pressed on the last subtask', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('button', { name: 'Delete Launch' }))
    await user.click(screen.getByRole('button', { name: 'Confirm delete Launch' }))
    await user.click(screen.getByDisplayValue('QA & fixes'))
    await user.keyboard('{Enter}')
    expect(screen.getByDisplayValue('New subtask')).toHaveFocus()
    const saved = loadState()!.projects[0].tasks
    const build = saved.find((t) => t.name === 'Build')!
    expect(saved.find((t) => t.name === 'New subtask')).toMatchObject({ parentId: build.id })
  })

  it('adds a task from any column when Enter is pressed on the last row', async () => {
    const user = renderApp()
    await showColumns(user)
    await user.click(screen.getByLabelText('Assignee of Launch'))
    await user.keyboard('{Enter}')
    expect(screen.getByDisplayValue('New task')).toHaveFocus()
  })

  it('logs risks in their own tab, typed in like tasks', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('tab', { name: 'RAID log' }))
    await user.click(screen.getByRole('button', { name: '+ Item' }))
    expect(screen.getByDisplayValue('New risk')).toHaveFocus()
    await user.keyboard('Venue cancels')
    await user.tab()
    await user.selectOptions(screen.getByLabelText('Impact of Venue cancels'), 'high')
    const likely = screen.getByLabelText('Likelihood of Venue cancels, in percent')
    await user.clear(likely)
    await user.type(likely, '25')
    await user.type(screen.getByLabelText('Notes for Venue cancels'), 'Backup venue on hold{Enter}')
    expect(screen.getByDisplayValue('New risk')).toHaveFocus()
    const risk = loadState()!.projects[0].risks.find((r) => r.name === 'Venue cancels')
    expect(risk).toMatchObject({ impact: 'high', likelihood: 25, notes: 'Backup venue on hold' })
  })

  it('turns a column pasted from Excel into that many tasks, as one undo step', async () => {
    const user = renderApp()
    const before = loadState()?.projects[0].tasks.length ?? seedState().projects[0].tasks.length
    await user.click(screen.getByRole('button', { name: '+ Task' }))
    await user.paste('Book venue\r\nSend invites\r\nOrder catering\r\n')
    const names = loadState()!.projects[0].tasks.map((t) => t.name)
    expect(names.slice(-3)).toEqual(['Book venue', 'Send invites', 'Order catering'])
    expect(names).toHaveLength(before + 3)
    expect(screen.getByRole('status')).toHaveTextContent('Pasted 3 rows, adding 2 tasks.')
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.queryByDisplayValue('Send invites')).not.toBeInTheDocument()
  })

  it('pastes several columns, starting from the column you paste into', async () => {
    const user = renderApp()
    await showColumns(user)
    await user.click(screen.getByRole('button', { name: '+ Task' }))
    await user.paste('Brief\t11/16/2026\t\t3\t\tRobin\t50%\nShoot\t11/23/2026\t\t2\t\tSam\t0')
    const saved = loadState()!.projects[0].tasks
    expect(saved.find((t) => t.name === 'Brief')).toMatchObject({ start: '2026-11-16', end: '2026-11-18', assignee: 'Robin', progress: 50 })
    expect(saved.find((t) => t.name === 'Shoot')).toMatchObject({ start: '2026-11-23', end: '2026-11-24', assignee: 'Sam' })
  })

  it('classifies, sorts and pastes risks', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('tab', { name: 'RAID log' }))
    const names = () => screen.getAllByLabelText(/^Item (Dep|[RAID])\d+$/).map((i) => (i as HTMLInputElement).value)
    expect(screen.getByLabelText('Type of Front-end developer on leave for a week in October')).toHaveValue('issue')
    await user.click(screen.getByRole('button', { name: /Likelihood/ }))
    expect(names()[0]).toBe('Product data from the old CMS exports cleanly')
    expect(names().slice(-2)).toEqual(['Big-bang launch or staged migration', 'New hosting account from IT'])
    await user.click(screen.getByRole('button', { name: /Likelihood/ }))
    expect(names()[0]).toBe('Front-end developer on leave for a week in October')
    expect(names().slice(-2)).toEqual(['Big-bang launch or staged migration', 'New hosting account from IT'])
    await user.click(screen.getByRole('button', { name: /^ID/ }))
    await user.click(screen.getByRole('button', { name: '+ Item' }))
    await user.paste('Supplier goes bust\tRisk\tHigh\t10%\nPrinter broke\tIssue\tlow\t100%\t2026-03-04\tReplaced it')
    const risks = loadState()!.projects[0].risks
    expect(risks.slice(-2)).toMatchObject([
      { name: 'Supplier goes bust', kind: 'risk', impact: 'high', likelihood: 10 },
      { name: 'Printer broke', kind: 'issue', impact: 'low', likelihood: 100, due: '2026-03-04', notes: 'Replaced it' },
    ])
  })

  it('moves rows with the arrow keys on their ID, in the plan and the risk register', async () => {
    const user = renderApp()
    const grip = screen.getByRole('button', { name: /^Move Visual design:/ })
    grip.focus()
    await user.keyboard('{ArrowUp}')
    const design = loadState()!.projects[0].tasks.filter((t) => t.parentId && t.parentId === loadState()!.projects[0].tasks.find((x) => x.name === 'Design')!.id)
    expect(design.map((t) => t.name)).toEqual(['Visual design', 'Wireframes', 'Design review'])
    expect(screen.getByRole('button', { name: /^Move Visual design:/ })).toHaveFocus()

    await user.click(screen.getByRole('tab', { name: 'RAID log' }))
    screen.getByRole('button', { name: /^Move Old blog URLs/ }).focus()
    await user.keyboard('{ArrowDown}')
    expect(loadState()!.projects[0].risks.map((r) => r.name)[2]).toBe('Old blog URLs break on launch')
    await user.click(screen.getByRole('button', { name: /Impact/ }))
    expect(screen.getByRole('button', { name: /^Move Old blog URLs/ })).toBeDisabled()
  })

  it('resizes plan columns by dragging or with the arrow keys, and remembers the width', async () => {
    const user = renderApp()
    const names = screen.getByRole('grid', { name: 'Tasks' })
    const handle = screen.getByRole('separator', { name: 'Resize the Task column' })
    expect(handle).toHaveAttribute('aria-valuenow', '220')
    fireEvent.pointerDown(handle, { button: 0, clientX: 100, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: 250, pointerId: 1 })
    fireEvent.pointerUp(handle, { clientX: 250, pointerId: 1 })
    expect(handle).toHaveAttribute('aria-valuenow', '370')
    expect(names.closest<HTMLElement>('.gantt')!.style.getPropertyValue('--c-name')).toBe('370px')
    handle.focus()
    await user.keyboard('{ArrowLeft}')
    expect(handle).toHaveAttribute('aria-valuenow', '354')
    expect(JSON.parse(localStorage.getItem('pmc.ui.planColumns')!)).toEqual({ name: 354 })

    await showColumns(user)
    screen.getByRole('separator', { name: 'Resize the Assignee column' }).focus()
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}')
    expect(screen.getByRole('separator', { name: 'Resize the Assignee column' })).toHaveAttribute('aria-valuenow', '160')
  })

  it('filters the RAID log by type and adds items of the type shown', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('tab', { name: 'RAID log' }))
    const names = () => screen.getAllByLabelText(/^Item (Dep|[RAID])\d+$/).map((i) => (i as HTMLInputElement).value)
    const types = within(screen.getByRole('group', { name: 'Type' }))
    expect(types.getByRole('button', { name: 'Risks 2' })).toBeInTheDocument()
    expect(types.getByRole('button', { name: 'Assumptions 1' })).toBeInTheDocument()

    await user.click(types.getByRole('button', { name: 'Decisions & dependencies 2' }))
    expect(names()).toEqual(['Big-bang launch or staged migration', 'New hosting account from IT'])
    expect(screen.getByLabelText('Item Dep1')).toBeInTheDocument()
    expect(screen.queryByLabelText(/^Likelihood of (Big-bang|New hosting)/)).not.toBeInTheDocument()
    expect(localStorage.getItem('pmc.ui.riskType')).toBe('decision')

    await user.click(screen.getByRole('button', { name: '+ Item' }))
    expect(screen.getByDisplayValue('New decision')).toHaveFocus()
    expect(loadState()!.projects[0].risks.at(-1)).toMatchObject({ kind: 'decision', name: 'New decision' })
    expect(screen.getByLabelText('Item D2')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '+ Add dependency' }))
    expect(screen.getByDisplayValue('New dependency')).toHaveFocus()
    expect(loadState()!.projects[0].risks.at(-1)).toMatchObject({ kind: 'dependency', name: 'New dependency' })
    expect(screen.getByLabelText('Item Dep2')).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Type of New decision'), 'assumption')
    await user.selectOptions(screen.getByLabelText('Type of New dependency'), 'issue')
    expect(names()).toEqual(['Big-bang launch or staged migration', 'New hosting account from IT'])
    await user.click(types.getByRole('button', { name: 'All types' }))
    expect(names()).toHaveLength(8)
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'impact')
    expect(names().slice(0, 2)).toEqual(['Content owners are slow to sign off copy', 'Big-bang launch or staged migration'])
  })

  it('resizes risk register columns', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('tab', { name: 'RAID log' }))
    const handle = screen.getByRole('separator', { name: 'Resize the Item column' })
    handle.focus()
    await user.keyboard('{ArrowRight}{ArrowRight}')
    expect(handle).toHaveAttribute('aria-valuenow', '392')
    expect(document.querySelector<HTMLElement>('col.r-name')!.style.width).toBe('392px')
    expect(JSON.parse(localStorage.getItem('pmc.ui.riskColumns')!)).toEqual({ 'r-name': 392 })
  })

  it('sets holidays per project: US federal ones and custom days', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('button', { name: 'Options ▾' }))
    await user.click(screen.getByRole('menuitem', { name: /^Holidays/ }))
    const dialog = screen.getByRole('dialog', { name: 'Holidays' })
    await user.click(within(dialog).getByRole('checkbox', { name: /US federal holidays/ }))
    expect(within(dialog).getByText('Thanksgiving Day')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: '+ Add day off' }))
    await user.type(within(dialog).getByLabelText('Holiday name'), 'Christmas Eve')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(dialog).getByText('Pick a date for each day off, or remove it.')).toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText('Date'), { target: { value: '2026-12-24' } })
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Options ▾' }))
    expect(screen.getByRole('menuitem', { name: /^Holidays · US \+ 1…/ })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)!)
    expect(saved.projects[0]).toMatchObject({ usHolidays: true, customHolidays: [{ name: 'Christmas Eve', date: '2026-12-24', yearly: true }] })
  })

  it('flags overdue tasks and baseline slips in the task list and on the chart', async () => {
    const user = userEvent.setup()
    const state = seedOnPlan()
    const p = state.projects[0]
    const late = fromDay(today() - 3)
    p.tasks = p.tasks.map((t) => (t.name === 'Wireframes' ? { ...t, start: fromDay(today() - 6), end: late, progress: 50 } : t))
    render(<App initialState={state} />)
    const row = (name: string) => screen.getByDisplayValue(name).closest<HTMLElement>('[role=row]')!
    expect(within(row('Wireframes')).getByRole('img', { name: /^Overdue: .*3 days ago, and is 50% done/ })).toHaveTextContent('3d over')
    expect(within(row('Design review')).getByRole('img', { name: /^Slipped 2 working days from the baseline/ })).toHaveTextContent('+2d')
    const bar = screen.getAllByTitle(/^Wireframes/).find((el) => el.classList.contains('bar'))!
    expect(bar).toHaveClass('overdue')
    await user.click(screen.getByRole('button', { name: 'Flags' }))
    expect(within(row('Design review')).queryByRole('img')).not.toBeInTheDocument()
    expect(bar).not.toHaveClass('overdue')
    expect(localStorage.getItem('pmc.ui.flags')).toBe('0')
  })

  it('has a Status column that keeps % complete in step', async () => {
    const user = renderApp()
    await showColumns(user)
    const status = screen.getByLabelText('Status of Front end') as HTMLSelectElement
    expect(status).toHaveValue('scheduled')
    // Any status can be picked, whatever the dates say.
    await user.selectOptions(status, 'not-started')
    expect(screen.getByLabelText('Status of Front end')).toHaveValue('not-started')
    await user.selectOptions(screen.getByLabelText('Status of Front end'), 'in-progress')
    expect(screen.getByLabelText('Status of Front end')).toHaveValue('in-progress')
    expect(screen.getByLabelText('Percent complete for Front end')).toHaveValue(0)
    await user.selectOptions(screen.getByLabelText('Status of Front end'), 'on-hold')
    expect(screen.getByLabelText('Status of Front end')).toHaveValue('on-hold')
    await user.selectOptions(screen.getByLabelText('Status of Front end'), 'complete')
    expect(screen.getByLabelText('Percent complete for Front end')).toHaveValue(100)
    await user.selectOptions(screen.getByLabelText('Status of Front end'), 'in-progress')
    expect(screen.getByLabelText('Percent complete for Front end')).toHaveValue(0)
    expect(screen.getByLabelText('Status of Front end')).toHaveValue('in-progress')
    // Typing 100% completes it; the parent's status rolls up.
    const pct = screen.getByLabelText('Percent complete for Stakeholder interviews')
    expect(screen.getByLabelText('Status of Stakeholder interviews')).toHaveValue('complete')
    expect(pct).toHaveValue(100)
    const discovery = screen.getByDisplayValue('Discovery').closest<HTMLElement>('[role=row]')!
    expect(within(discovery).getByText('Complete')).toBeInTheDocument()
    expect(loadState()!.projects[0].tasks.find((t) => t.name === 'Front end')!.status).toBe('in-progress')
  })

  it('closes out a risk, keeping it and its history, and sorts by type, impact and likelihood', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('tab', { name: 'RAID log' }))
    const names = () => screen.getAllByLabelText(/^Item (Dep|[RAID])\d+$/).map((el) => (el as HTMLInputElement).value)
    await user.selectOptions(screen.getByLabelText('Impact of Old blog URLs break on launch'), 'high')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'triage')
    expect(names()).toEqual([
      'Content owners are slow to sign off copy', 'Old blog URLs break on launch', 'Product data from the old CMS exports cleanly',
      'Front-end developer on leave for a week in October', 'Big-bang launch or staged migration', 'New hosting account from IT',
    ])

    await user.click(screen.getByRole('button', { name: 'Close Old blog URLs break on launch' }))
    const dialog = screen.getByRole('dialog', { name: 'Close risk' })
    await user.type(within(dialog).getByLabelText('Resolution'), 'Redirect map tested')
    await user.click(within(dialog).getByRole('button', { name: 'Close it' }))
    expect(names()).not.toContain('Old blog URLs break on launch')
    await user.click(screen.getByRole('button', { name: 'Closed 1' }))
    expect(names()).toEqual(['Old blog URLs break on launch'])
    expect(screen.getByText(/^Closed .*: Redirect map tested$/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'History of Old blog URLs break on launch' }))
    const history = screen.getByRole('dialog', { name: /^History of R2/ })
    expect(within(history).getByText('Impact: Medium → High')).toBeInTheDocument()
    expect(within(history).getByText('Closed: Redirect map tested')).toBeInTheDocument()
    await user.click(within(history).getByRole('button', { name: 'Reopen' }))
    expect(loadState()!.projects[0].risks[1]).not.toHaveProperty('closed')
  })

  it('highlights the critical path', async () => {
    // Which branch drives the finish depends on where weekends fall, so pin the sample to a Monday.
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan(toDay('2026-11-30'))} />)
    const bar = (name: string) => screen.getAllByTitle(new RegExp(`^${name}`)).find((el) => el.classList.contains('bar'))!
    expect(bar('Wireframes')).not.toHaveClass('crit')
    await user.click(screen.getByRole('button', { name: 'Critical path' }))
    expect(screen.getByRole('button', { name: 'Critical path' })).toHaveAttribute('aria-pressed', 'true')
    // Wireframes → Visual design → Design review → Front end → QA → Launch drives the finish.
    for (const name of ['Wireframes', 'Visual design', 'Design review', 'Front end', 'QA & fixes', 'Launch']) expect(bar(name)).toHaveClass('crit')
    expect(bar('Content migration')).not.toHaveClass('crit')
    expect(bar('Content migration')).toHaveAttribute('title', expect.stringMatching(/working days? of slack(\n|$)/))
    expect(localStorage.getItem('pmc.ui.critical')).toBe('1')
  })

  it('shows the sample baseline and how far tasks slipped, and can update it', async () => {
    const user = renderApp()
    expect(screen.getByText(/^Design review .* · 2d late$/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Baseline' }))
    const dialog = screen.getByRole('dialog', { name: 'Baselines' })
    expect(within(dialog).getByText(/Comparing against/)).toHaveTextContent('finishes 2d late')
    await user.click(within(dialog).getByRole('button', { name: 'Update to today’s plan' }))
    expect(screen.queryByText(/2d late/)).not.toBeInTheDocument()
  })

  it('keeps an earlier baseline when saving a new one, and switches back to it', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('button', { name: 'Baseline' }))
    let dialog = screen.getByRole('dialog', { name: 'Baselines' })
    await user.type(within(dialog).getByLabelText(/^Name of the baseline saved/), 'Original plan{Enter}')
    const name = within(dialog).getByLabelText('Name for a new baseline')
    await user.clear(name)
    await user.type(name, 'Re-plan')
    await user.click(within(dialog).getByRole('button', { name: 'Save as new baseline' }))
    expect(screen.queryByText(/2d late/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Baseline: Re-plan' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Baseline: Re-plan' }))
    dialog = screen.getByRole('dialog', { name: 'Baselines' })
    expect(within(dialog).getByRole('radio', { name: 'Compare against Re-plan' })).toBeChecked()
    await user.click(within(dialog).getByRole('radio', { name: 'Compare against Original plan' }))
    expect(within(dialog).getByText(/Comparing against/)).toHaveTextContent('Original plan')
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.getByText(/^Design review .* · 2d late$/)).toBeInTheDocument()
    expect(loadState()!.projects[0].savedBaselines?.map((b) => b.name)).toEqual(['Re-plan'])
  })

  it('offers to close a task\'s open tickets when it is finished', async () => {
    const user = renderApp()
    await showColumns(user)
    const pct = screen.getByLabelText('Percent complete for Wireframes')
    await user.clear(pct)
    await user.type(pct, '100{Enter}')
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Wireframes is done. 2 tickets are still open.')
    await user.click(within(status).getByRole('button', { name: 'Close 2 tickets' }))
    await user.click(screen.getByRole('tab', { name: 'Tickets' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)!)
    const wireframes = saved.projects[0].tasks.find((t: { name: string }) => t.name === 'Wireframes')
    expect(saved.projects[0].tickets.filter((t: { taskId: string }) => t.taskId === wireframes.id).map((t: { status: string }) => t.status)).toEqual(['done', 'done'])
  })

  it('keeps a stakeholder register showing who is affected by each task', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('tab', { name: 'Stakeholders' }))
    const table = screen.getByRole('table', { name: 'Stakeholder register' })
    expect(within(table).getByRole('button', { name: 'Morgan Reyes' })).toBeInTheDocument()
    expect(within(table).getAllByText('Manage closely').length).toBeGreaterThan(0)

    await user.selectOptions(screen.getByLabelText('Impacted by'), screen.getByRole('option', { name: /Content migration/ }))
    expect(screen.getByRole('status')).toHaveTextContent('Casey Okafor (owner)')
    expect(within(table).queryByRole('button', { name: 'Customer support team' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))

    await user.click(screen.getByRole('button', { name: '+ Stakeholder' }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Name'), 'Legal team')
    await user.click(within(within(dialog).getByRole('group', { name: 'Owns' })).getByLabelText(/Launch/))
    await user.click(within(within(dialog).getByRole('group', { name: 'Affected by' })).getByLabelText(/Launch/))
    await user.click(within(dialog).getByRole('button', { name: 'Add stakeholder' }))
    const saved = loadState()!.projects[0].stakeholders!.find((s) => s.name === 'Legal team')!
    // Ticking Affected by moved Launch out of Owns.
    expect(saved.owns).toEqual([])
    expect(saved.affectedBy).toHaveLength(1)
  })

  it('sorts stakeholders by influence and interest, and takes free-text entries', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('tab', { name: 'Stakeholders' }))
    const table = screen.getByRole('table', { name: 'Stakeholder register' })
    const order = () => within(table).getAllByRole('row').slice(1).map((r) => r.querySelector('.sh-name')?.textContent)
    await user.click(within(table).getByRole('button', { name: /^Interest/ }))
    expect(order()).toEqual(['Morgan Reyes', 'Casey Okafor', 'Customer support team', 'IT operations'])
    await user.click(within(table).getByRole('button', { name: /^Influence/ }))
    expect(order()[0]).toBe('Morgan Reyes')
    expect(order().at(-1)).toBe('Customer support team')

    await user.click(within(table).getByRole('button', { name: 'IT operations' }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Owns: other, not plan tasks'), 'Web hosting contract{Enter}DNS records')
    await user.type(within(dialog).getByLabelText('Affected by: other, not plan tasks'), 'Security policy')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(table).getByText('Web hosting contract')).toBeInTheDocument()
    expect(within(table).getByText('Security policy')).toBeInTheDocument()
    const saved = loadState()!.projects[0].stakeholders!.find((s) => s.name === 'IT operations')!
    expect(saved.ownsOther).toEqual(['Web hosting contract', 'DNS records'])
    expect(saved.affectedOther).toEqual(['Security policy'])
  })

  it('links to the offline copy next to the app', () => {
    renderApp()
    expect(screen.getByRole('link', { name: 'Download offline copy' })).toHaveAttribute('href', expect.stringMatching(/\/project-management-central-offline\.html$/))
  })

  it('refuses an edit that ends before it starts', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('button', { name: 'Edit Wireframes' }))
    fireEvent.change(screen.getByLabelText('Start'), { target: { value: '2026-10-10' } })
    fireEvent.change(screen.getByLabelText('Finish'), { target: { value: '2026-10-01' } })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent('The end date is before the start date')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('renames a task right in the grid', async () => {
    const user = renderApp()
    const name = screen.getByDisplayValue('Wireframes')
    await user.clear(name)
    await user.type(name, 'Low-fi wireframes{Enter}')
    expect(screen.getByDisplayValue('Low-fi wireframes')).toBeInTheDocument()
    expect(localStorage.getItem(STORAGE_KEY)).toContain('Low-fi wireframes')
  })

  it('deletes a task from its row after a second click, and undo brings it back', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('button', { name: 'Delete Wireframes' }))
    expect(screen.getByDisplayValue('Wireframes')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirm delete Wireframes' }))
    expect(screen.queryByDisplayValue('Wireframes')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByDisplayValue('Wireframes')).toBeInTheDocument()
  })

  it('adds a subtask row under its parent', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('button', { name: 'Add subtask to Design' }))
    expect(screen.getByDisplayValue('New subtask')).toHaveFocus()
    await user.keyboard('Accessibility audit{Enter}')
    const saved = loadState()!.projects[0].tasks
    const design = saved.find((t) => t.name === 'Design')!
    expect(saved.find((t) => t.name === 'Accessibility audit')).toMatchObject({ parentId: design.id })
  })

  it('folds a parent to hide its subtasks', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('button', { name: 'Hide subtasks of Design' }))
    expect(screen.queryByDisplayValue('Wireframes')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show subtasks of Design' }))
    expect(screen.getByDisplayValue('Wireframes')).toBeInTheDocument()
  })

  it('links tasks by typing predecessors and pushes the successor later', async () => {
    const user = renderApp()
    await showColumns(user)
    const launchRow = screen.getByDisplayValue('Launch').closest('[role=row]') as HTMLElement
    const preds = within(launchRow).getByLabelText('Predecessors of Launch')
    // Launch (row 12) already follows Build (row 8). Add a 2-day lag after it.
    expect(preds).toHaveValue('8')
    const before = within(launchRow).getByLabelText('Start of Launch').getAttribute('value')!
    await user.clear(preds)
    await user.type(preds, '8FS+2d{Enter}')
    const after = within(screen.getByDisplayValue('Launch').closest('[role=row]') as HTMLElement).getByLabelText('Start of Launch')
    // The sample project skips weekends, so the lag is two working days.
    expect(after.getAttribute('value')).toBe(fromDay(addWorkdays(toDay(before), 2, 'weekdays')))
  })

  it('rejects a predecessor that would make a loop', async () => {
    const user = renderApp()
    await showColumns(user)
    const preds = screen.getByLabelText('Predecessors of Stakeholder interviews')
    await user.type(preds, '3{Enter}')
    expect(screen.getByRole('status')).toHaveTextContent('That link would make a loop')
  })

  it('creates a ticket in the column it was started from', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('tab', { name: 'Tickets' }))
    await user.click(screen.getByRole('button', { name: 'New ticket in Done' }))
    await user.type(screen.getByLabelText('Title'), 'Ship it')
    await user.click(screen.getByRole('button', { name: 'Create ticket' }))
    const done = screen.getByRole('region', { name: 'Done' })
    expect(within(done).getByText('Ship it')).toBeInTheDocument()
    expect(within(done).getByText('WEB-8')).toBeInTheDocument()
  })

  it('filters tickets by text', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('tab', { name: 'Tickets' }))
    await user.type(screen.getByLabelText('Filter tickets'), 'wireframe')
    expect(screen.getAllByText(/wireframe$/i)).toHaveLength(2)
    expect(screen.queryByText('Set up analytics events')).not.toBeInTheDocument()
  })

  it('asks twice before deleting a ticket', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('tab', { name: 'Tickets' }))
    await user.click(screen.getByText('Set up analytics events'))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Set up analytics events')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Click again to delete' }))
    expect(screen.queryByText('Set up analytics events')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Ticket deleted')
  })

  it('creates a new project with a prefix taken from its name', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('button', { name: '+ New project' }))
    await user.type(screen.getByLabelText('Name'), 'Kitchen remodel')
    await user.click(screen.getByRole('button', { name: 'Create project' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Kitchen remodel' })).toBeInTheDocument()
    expect(screen.getByText('No tasks in this plan')).toBeInTheDocument()
    expect(loadState()?.projects.map((p) => p.key)).toEqual(['WEB', 'KR'])
  })

  it('restores a backup file after confirming', async () => {
    const user = renderApp()
    const backup = { v: 1, current: 'x', projects: [{ id: 'x', name: 'Restored plan', key: 'RP', tasks: [], tickets: [] }] }
    await user.upload(screen.getByTestId('restore-input'), new File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' }))
    expect(await screen.findByText(/It holds 1 project: Restored plan/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Replace and open' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Restored plan' })).toBeInTheDocument()
  })

  it('imports tasks and risks from an Excel file into a new project, as one undo step', async () => {
    const user = renderApp()
    const csv = 'Task,Start,Days,Owner\nBook venue,10/5/2026,3,Ana\nSend invites,10/8/2026,2,Ben\n'
    await user.upload(screen.getByTestId('import-input'), new File([csv], 'Party plan.csv', { type: 'text/csv' }))
    const dialog = await screen.findByRole('dialog', { name: 'Import from Excel' })
    expect(dialog).toHaveTextContent('Found 2 tasks on the “Party plan” sheet')
    expect(within(dialog).getByText(/Task columns used: Task, Start, Days, Owner/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText('New project name')).toHaveValue('Party plan')
    await user.click(within(dialog).getByRole('button', { name: 'Import' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Party plan' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Imported 2 tasks')
    expect(screen.getByDisplayValue('Send invites')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.queryByRole('heading', { level: 1, name: 'Party plan' })).not.toBeInTheDocument()
  })

  it('imports tickets into the open project, linked to its tasks by name', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('tab', { name: 'Tickets' }))
    const csv = 'Title,Status,Priority,Deliverable,Due\nHero banner,In progress,High,Design / Visual design,12/1/2026\nCheck redirects,To do,,Launch,\nMystery,Done,,Catering,\n'
    await user.upload(screen.getByTestId('import-input'), new File([csv], 'tickets.csv', { type: 'text/csv' }))
    const dialog = await screen.findByRole('dialog', { name: 'Import from Excel' })
    expect(dialog).toHaveTextContent('Found 3 tickets on the “tickets” sheet')
    expect(within(dialog).getByRole('radio', { name: /The end of/ })).toBeChecked()
    expect(within(dialog).getByTestId('ticket-links')).toHaveTextContent('2 of 3 tickets will be linked to tasks in “Website relaunch (example)”')
    expect(within(dialog).getByTestId('ticket-links')).toHaveTextContent('Row 4, “Mystery”: Catering')
    await user.click(within(dialog).getByRole('button', { name: 'Import' }))
    expect(screen.getByRole('status')).toHaveTextContent('Imported 3 tickets')
    const card = screen.getByRole('button', { name: /WEB-8.*Hero banner/ })
    expect(card).toHaveTextContent('↳ Visual design')
  })

  it('filters tickets by deliverable and due date', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('tab', { name: 'Tickets' }))
    const titles = () => screen.queryAllByRole('button', { name: /^WEB-\d/ }).map((b) => b.querySelector('.ti')!.textContent)
    expect(titles()).toHaveLength(7)
    // Design includes its subtasks' tickets (wireframes and visual design).
    await user.selectOptions(screen.getByLabelText('Deliverable'), screen.getByRole('option', { name: 'Design' }))
    expect(titles().sort()).toEqual(['Mobile nav wireframe', 'Pick type and colour palette', 'Pricing page wireframe'])
    await user.selectOptions(screen.getByLabelText('Deliverable'), screen.getByRole('option', { name: /Wireframes/ }))
    expect(titles().sort()).toEqual(['Mobile nav wireframe', 'Pricing page wireframe'])
    await user.selectOptions(screen.getByLabelText('Deliverable'), 'All deliverables')
    await user.selectOptions(screen.getByLabelText('Due date'), 'No due date')
    expect(titles().sort()).toEqual(['Interview three customers about checkout', 'Set up analytics events'])
    await user.selectOptions(screen.getByLabelText('Due date'), 'Due between…')
    const day = (n: number) => fromDay(today() + n)
    fireEvent.change(screen.getByLabelText('Due from'), { target: { value: day(1) } })
    fireEvent.change(screen.getByLabelText('Due to'), { target: { value: day(5) } })
    expect(titles().sort()).toEqual(['Mobile nav wireframe', 'Pick type and colour palette', 'Pricing page wireframe'])
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(titles()).toHaveLength(7)
  })

  it('adds imported risks to the open project', async () => {
    const user = renderApp()
    const csv = 'Risk,Impact,Likelihood\nVenue cancels,High,20%\n'
    await user.upload(screen.getByTestId('import-input'), new File([csv], 'risks.csv', { type: 'text/csv' }))
    const dialog = await screen.findByRole('dialog', { name: 'Import from Excel' })
    await user.click(within(dialog).getByRole('radio', { name: /The end of/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Import' }))
    expect(screen.getByRole('tab', { name: 'RAID log' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByDisplayValue('Venue cancels')).toBeInTheDocument()
  })

  it('explains the headings it needs when a file has none it knows', async () => {
    const user = renderApp()
    await user.upload(screen.getByTestId('import-input'), new File(['Foo,Bar\n1,2\n'], 'odd.csv', { type: 'text/csv' }))
    const dialog = await screen.findByRole('dialog', { name: 'Import from Excel' })
    expect(dialog).toHaveTextContent('Nothing to import was found in odd.csv')
    expect(within(dialog).queryByRole('button', { name: 'Import' })).not.toBeInTheDocument()
  })

  it('rejects a file that is not a backup', async () => {
    const user = renderApp()
    await user.upload(screen.getByTestId('restore-input'), new File(['hello'], 'notes.json', { type: 'application/json' }))
    expect(await screen.findByRole('status')).toHaveTextContent('That file is not a valid backup.')
  })
})

describe('Status report', () => {
  it('writes a report for the whole project or one parent task, and copies it', async () => {
    const user = renderApp()
    await user.click(screen.getByRole('button', { name: 'Status report' }))
    const dialog = screen.getByRole('dialog', { name: 'Status report' })
    expect(within(dialog).getByLabelText('Report on')).toHaveDisplayValue('Whole project')
    const text = within(dialog).getByLabelText('Report text') as HTMLTextAreaElement
    expect(text.value).toMatch(/^Website relaunch \(example\)\n/)

    await user.selectOptions(within(dialog).getByLabelText('Report on'), 'Design')
    expect(text.value).toMatch(/^Website relaunch \(example\): Design\n/)
    expect(text.value).toContain('CHANGES FROM BASELINE')
    await user.type(within(dialog).getByLabelText(/^Summary/), 'Sign-off next week')
    expect(text.value).toContain('SUMMARY\nSign-off next week')
    await user.selectOptions(within(dialog).getByLabelText('Report on'), 'Whole project')
    expect(text.value).toMatch(/^Website relaunch \(example\)\n/)
    expect(text.value).toContain('\nRISKS\n')
    expect(text.value).toContain('\nDECISIONS NEEDED\n')
    await user.click(within(dialog).getByLabelText('Risks'))
    expect(text.value).not.toContain('\nRISKS\n')
    expect(text.value).toContain('\nASSUMPTIONS\n')
    await user.click(within(dialog).getByLabelText('Decisions needed'))
    expect(text.value).not.toContain('DECISIONS NEEDED')
    // The sample's dates are relative to today, so the date itself varies.
    expect(text.value).toMatch(/\nDEPENDENCIES\n• New hosting account from IT \(high impact, needed by [A-Z][a-z]{2} \d+(, \d{4})? for QA & fixes, in \d+ days\)/)
    await user.click(within(dialog).getByLabelText('Dependencies'))
    expect(text.value).not.toContain('DEPENDENCIES')

    await user.click(within(dialog).getByRole('button', { name: 'Copy report' }))
    expect(await navigator.clipboard.readText()).toBe(text.value)
    expect(screen.getByRole('status')).toHaveTextContent('Report copied')
  })
})
