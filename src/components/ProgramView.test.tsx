import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { seedOnPlan, seedProgram } from '../test/seed'

describe('Program view', () => {
  it('only appears once the file has two projects', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    expect(screen.queryByRole('button', { name: /Program/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '+ New project' }))
    await user.type(screen.getByLabelText('Name'), 'Mobile app')
    await user.click(screen.getByRole('button', { name: 'Create project' }))
    await user.click(screen.getByRole('button', { name: 'Program' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Program' })).toBeInTheDocument()
    expect(screen.getByText(/2 projects, not linked to each other yet/)).toBeInTheDocument()
    // Nothing is linked until you link it.
    await user.click(screen.getByRole('tab', { name: 'Dependencies' }))
    expect(screen.getByRole('heading', { name: 'No links between projects yet' })).toBeInTheDocument()
  })

  it('rolls every project up on the program dashboard', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedProgram()} />)
    await user.click(screen.getByRole('button', { name: /Digital launch/ }))
    expect(screen.getByRole('heading', { level: 1, name: 'Digital launch' })).toBeInTheDocument()
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('row')).toHaveLength(4)
    expect(within(table).getByRole('button', { name: /Support readiness/ })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: /^Dependencies to watch/ })).toBeInTheDocument()
    // A project name opens that project.
    await user.click(within(table).getByRole('button', { name: /Mobile app/ }))
    expect(screen.getByRole('heading', { level: 1, name: 'Mobile app' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Dashboard' })).toHaveAttribute('aria-selected', 'true')
  })

  it('lists who waits on whom, and draws them on one timeline', async () => {
    const user = userEvent.setup()
    render(<App initialState={{ ...seedProgram(), program: { name: 'Digital launch', open: true, view: 'dependencies' } }} />)
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
    expect(rows.map((r) => r.textContent?.match(/(WEB|APP)\s.+?→/)?.[0])).toEqual([
      'WEB Design sign-off→', 'APP Beta release→', 'WEB Launch→',
    ].map((x) => expect.stringContaining(x.replace('→', ''))))
    await user.click(screen.getByRole('tab', { name: 'Timeline' }))
    const list = screen.getByRole('list', { name: 'Program timeline' })
    expect(within(list).getByRole('button', { name: /APP Mobile app/ })).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: /Build app screens/ })).toBeInTheDocument()
    expect(screen.getByTestId('pbar-a-build')).toBeInTheDocument()
  })

  it('links a task to another project’s milestone, and the task follows it', async () => {
    const user = userEvent.setup()
    const state = seedProgram()
    // Unlink the support articles to link them again by hand.
    state.projects[2].tasks[0] = { ...state.projects[2].tasks[0], waitsOn: undefined, start: state.projects[2].tasks[0].start }
    render(<App initialState={{ ...state, current: 'p3' }} />)
    await user.click(screen.getByRole('button', { name: 'Edit Write help articles' }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: '+ Add milestone from another project' }))
    await user.selectOptions(within(dialog).getByLabelText('Milestone in another project'), within(dialog).getByRole('option', { name: /APP: Beta release/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('img', { name: /Waits on another project:\nAPP: Beta release/ })).toBeInTheDocument()
    expect(screen.getByTestId(/^ext-s-articles/)).toBeInTheDocument()
    // The app project shows who is waiting on its beta.
    await user.click(screen.getByRole('button', { name: /Mobile app/ }))
    expect(screen.getByRole('img', { name: /Waited on by SUP: Write help articles/ })).toBeInTheDocument()
  })

  it('refuses a link that would loop back through the projects', async () => {
    const user = userEvent.setup()
    render(<App initialState={{ ...seedProgram(), current: 'p1' }} />)
    // The app's build waits on WEB's sign-off, and its beta follows the build.
    await user.click(screen.getByRole('button', { name: 'Edit Wireframes' }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: '+ Add milestone from another project' }))
    await user.selectOptions(within(dialog).getByLabelText('Milestone in another project'), within(dialog).getByRole('option', { name: /APP: Beta release/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/loop between the projects/)
  })

  it('writes one status report for the program', async () => {
    const user = userEvent.setup()
    render(<App initialState={{ ...seedProgram(), program: { name: 'Digital launch', open: true } }} />)
    await user.click(screen.getByRole('button', { name: 'Status report' }))
    const text = (screen.getByLabelText('Report text') as HTMLTextAreaElement).value
    expect(text).toMatch(/^Digital launch\nProgram status report/)
    expect(text).toContain('CROSS-PROJECT DEPENDENCIES')
    expect(text).toContain('APP App store review takes longer than a week'.replace('APP ', 'APP: '))
    await user.click(screen.getByLabelText(/Each project's full report/))
    expect((screen.getByLabelText('Report text') as HTMLTextAreaElement).value).toContain('Support readiness\nStatus report')
  })

  it('switches to the program with P', async () => {
    const user = userEvent.setup()
    render(<App initialState={seedProgram()} />)
    await user.keyboard('p')
    expect(screen.getByRole('heading', { level: 1, name: 'Digital launch' })).toBeInTheDocument()
    await user.keyboard('2')
    expect(screen.getByRole('tab', { name: 'Timeline' })).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('p')
    expect(screen.getByRole('heading', { level: 1, name: 'Website relaunch (example)' })).toBeInTheDocument()
  })
})
