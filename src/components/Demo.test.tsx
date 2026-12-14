import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { DEMO_KEY } from '../lib/demo'
import { saveState, seedState, STORAGE_KEY } from '../lib/storage'

describe('Demo mode', () => {
  it('opens the demo program on its dashboard, apart from the user’s own data', async () => {
    const user = userEvent.setup()
    const own = { ...seedState(), projects: [{ ...seedState().projects[0], name: 'My real project' }] }
    saveState(own)
    const before = localStorage.getItem(STORAGE_KEY)
    render(<App demo />)

    const banner = screen.getByRole('region', { name: 'Demo' })
    expect(banner).toHaveTextContent('never touches your own projects')
    expect(screen.getByRole('heading', { level: 1, name: 'Digital launch' })).toBeInTheDocument()
    const projects = screen.getByRole('navigation', { name: 'Projects' })
    expect(within(projects).getByText('Website relaunch')).toBeInTheDocument()
    expect(within(projects).getByText('Mobile app')).toBeInTheDocument()
    expect(within(projects).queryByText('My real project')).toBeNull()
    // No data file controls in the demo.
    expect(screen.queryByRole('button', { name: 'Connect data file' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Save (a copy|to file)/ })).toBeNull()

    // Editing the demo saves to the tab's demo copy only.
    await user.click(within(projects).getByText('Mobile app'))
    expect(screen.getByRole('heading', { level: 1, name: 'Mobile app' })).toBeInTheDocument()
    expect(localStorage.getItem(STORAGE_KEY)).toBe(before)
    expect(JSON.parse(sessionStorage.getItem(DEMO_KEY)!).current).toBe('demo-app')
  })

  it('jumps to the places worth a look, and resets', async () => {
    const user = userEvent.setup()
    render(<App demo />)
    const stops = screen.getByRole('navigation', { name: 'Things to try' })

    await user.click(within(stops).getByRole('button', { name: 'RAID log' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Website relaunch' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'RAID log' })).toHaveAttribute('aria-selected', 'true')

    await user.click(within(stops).getByRole('button', { name: 'Gantt & critical path' }))
    expect(screen.getByRole('tab', { name: 'Plan & Gantt' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'Critical path' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(within(stops).getByRole('button', { name: 'Earned value' }))
    expect(screen.getByRole('button', { name: 'Earned value' , pressed: true })).toBeInTheDocument()

    await user.click(within(stops).getByRole('button', { name: 'Status report' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Website relaunch')
    await user.keyboard('{Escape}')

    await user.click(within(stops).getByRole('button', { name: 'Program timeline' }))
    expect(screen.getByRole('tab', { name: 'Timeline' })).toHaveAttribute('aria-selected', 'true')

    await user.click(screen.getByRole('button', { name: 'Reset demo' }))
    expect(screen.getByRole('status')).toHaveTextContent('back to how it started')
    expect(screen.getByRole('tab', { name: 'Dashboard' })).toHaveAttribute('aria-selected', 'true')
  })

  it('offers the demo from the user’s own projects', () => {
    render(<App initialState={seedState()} />)
    expect(screen.getByRole('link', { name: 'Explore the demo' })).toHaveAttribute('href', expect.stringMatching(/\?demo$/))
    expect(screen.queryByRole('region', { name: 'Demo' })).toBeNull()
  })
})
