import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { CHANGED_KEY, handleStore, SAVED_KEY, serialize, SNOOZE_KEY } from '../lib/dataFile'
import { seedState } from '../lib/storage'
import type { AppState } from '../lib/types'
import { fakeHandle } from '../test/fakeFile'
import { seedOnPlan } from '../test/seed'

type Fake = ReturnType<typeof fakeHandle>
const w = window as unknown as { showSaveFilePicker?: () => Promise<Fake>; showOpenFilePicker?: () => Promise<Fake[]> }

// Each call to seedState() makes new ids, so tests that need matching data share this one.
let initial = seedOnPlan()

function setup({ saveTo, openFrom, remembered }: { saveTo?: Fake; openFrom?: Fake; remembered?: Fake } = {}) {
  w.showSaveFilePicker = vi.fn(async () => saveTo ?? fakeHandle())
  w.showOpenFilePicker = vi.fn(async () => [openFrom ?? fakeHandle()])
  vi.spyOn(handleStore, 'load').mockResolvedValue(remembered ?? null)
  const save = vi.spyOn(handleStore, 'save').mockResolvedValue()
  const clear = vi.spyOn(handleStore, 'clear').mockResolvedValue()
  const user = userEvent.setup()
  render(<App initialState={initial} fileAccess />)
  return { user, save, clear }
}

const other = (): AppState => ({
  v: 3, current: 'f1',
  projects: [{ ...seedState().projects[0], id: 'f1', name: 'Plan from the file', tickets: [] }],
})

afterEach(() => {
  initial = seedOnPlan()
  delete w.showSaveFilePicker
  delete w.showOpenFilePicker
  vi.restoreAllMocks()
})

describe('data file (Chrome and Edge)', () => {
  it('creates a data file and autosaves every change to it', async () => {
    const file = fakeHandle('', 'granted', 'pmc-data.json')
    const { user, save } = setup({ saveTo: file })
    expect(screen.getByText('Saved in this browser only')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Connect data file' }))
    await user.click(screen.getByRole('button', { name: 'Create a new file' }))
    expect(await screen.findByText(/^Saved to file · /)).toBeInTheDocument()
    expect(screen.getByText('pmc-data.json')).toBeInTheDocument()
    expect(save).toHaveBeenCalledWith(file)
    expect(JSON.parse(file.text).projects[0].name).toBe('Website relaunch (example)')

    await user.click(screen.getByRole('button', { name: '+ Task' }))
    await user.keyboard('Autosaved task{Enter}')
    await waitFor(() => expect(file.text).toContain('Autosaved task'))
    expect(localStorage.getItem(SAVED_KEY)).not.toBeNull()
  })

  it('asks which data to keep when the file holds something else, and can use the file', async () => {
    const { user } = setup({ openFrom: fakeHandle(serialize(other())) })
    await user.click(screen.getByRole('button', { name: 'Connect data file' }))
    await user.click(screen.getByRole('button', { name: 'Choose an existing file' }))
    const dialog = await screen.findByRole('dialog', { name: 'Which data do you want to keep?' })
    expect(dialog).toHaveTextContent('In the file1 project')
    await user.click(screen.getByRole('button', { name: "Use the file's data" }))
    expect(screen.getByRole('heading', { level: 1, name: 'Plan from the file' })).toBeInTheDocument()
    expect(await screen.findByText(/^Saved to file · /)).toBeInTheDocument()
  })

  it("can keep this browser's data instead, replacing the file's", async () => {
    const file = fakeHandle(serialize(other()))
    const { user } = setup({ openFrom: file })
    await user.click(screen.getByRole('button', { name: 'Connect data file' }))
    await user.click(screen.getByRole('button', { name: 'Choose an existing file' }))
    await user.click(await screen.findByRole('button', { name: "Keep this browser's data" }))
    expect(screen.getByRole('heading', { level: 1, name: 'Website relaunch (example)' })).toBeInTheDocument()
    await waitFor(() => expect(file.text).toContain('Website relaunch (example)'))
  })

  it('connects quietly when the file already matches', async () => {
    const file = fakeHandle(serialize(initial))
    const { user } = setup({ openFrom: file })
    await user.click(screen.getByRole('button', { name: 'Connect data file' }))
    await user.click(screen.getByRole('button', { name: 'Choose an existing file' }))
    expect(await screen.findByText(/^Saved to file · /)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(file.writes).toBe(0)
  })

  it('refuses a file that is not app data and stays unconnected', async () => {
    const file = fakeHandle('{"notes":"shopping list"}')
    const { user } = setup({ openFrom: file })
    await user.click(screen.getByRole('button', { name: 'Connect data file' }))
    await user.click(screen.getByRole('button', { name: 'Choose an existing file' }))
    expect(await screen.findByRole('status')).toHaveTextContent('isn’t Project Management Central data')
    expect(screen.getByRole('button', { name: 'Connect data file' })).toBeInTheDocument()
    expect(file.text).toBe('{"notes":"shopping list"}')
  })

  it('offers a one-click reconnect after a browser restart', async () => {
    const file = fakeHandle(serialize(initial), 'prompt', 'pmc-data.json')
    const { user } = setup({ remembered: file })
    const button = await screen.findByRole('button', { name: 'Reconnect pmc-data.json' })
    expect(screen.getByText('Not saving to file yet')).toBeInTheDocument()
    await user.click(button)
    expect(await screen.findByText(/^Saved to file · /)).toBeInTheDocument()
  })

  it('reconnects by itself when the browser kept the permission', async () => {
    setup({ remembered: fakeHandle(serialize(initial)) })
    expect(await screen.findByText(/^Saved to file · /)).toBeInTheDocument()
  })

  it('says so when a save fails', async () => {
    const file = fakeHandle(serialize(initial))
    const { user } = setup({ openFrom: file })
    await user.click(screen.getByRole('button', { name: 'Connect data file' }))
    await user.click(screen.getByRole('button', { name: 'Choose an existing file' }))
    await screen.findByText(/^Saved to file · /)
    file.failWith = 'NotFoundError'
    await user.click(screen.getByRole('button', { name: '+ Task' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save to data.json')
    expect(screen.getByRole('button', { name: 'Choose file' })).toBeInTheDocument()
  })

  it('stops saving on Disconnect', async () => {
    const file = fakeHandle(serialize(initial))
    const { user, clear } = setup({ openFrom: file })
    await user.click(screen.getByRole('button', { name: 'Connect data file' }))
    await user.click(screen.getByRole('button', { name: 'Choose an existing file' }))
    await screen.findByText(/^Saved to file · /)
    await user.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(clear).toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '+ Task' }))
    await act(() => new Promise((r) => setTimeout(r, 600)))
    expect(file.writes).toBe(0)
  })
})

describe('manual save (Safari, Firefox, phones)', () => {
  it('downloads the data and records the save', async () => {
    const createObjectURL = vi.fn(() => 'blob:x')
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    expect(screen.queryByRole('button', { name: 'Connect data file' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save to file' }))
    expect(click).toHaveBeenCalled()
    expect(screen.getByText(/^Saved to file /)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open file' })).toBeInTheDocument()
  })
})

describe('backup reminder', () => {
  it('appears after a week of unsaved changes and can be put off', async () => {
    localStorage.setItem(SAVED_KEY, String(Date.now() - 9 * 86_400_000))
    localStorage.setItem(CHANGED_KEY, String(Date.now() - 3_600_000))
    const user = userEvent.setup()
    render(<App initialState={seedOnPlan()} />)
    expect(screen.getByRole('note')).toHaveTextContent("It's been 9 days since your projects were saved to a file")
    await user.click(screen.getByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
    expect(Number(localStorage.getItem(SNOOZE_KEY))).toBeGreaterThan(Date.now())
  })

  it('stays away when everything is saved', () => {
    localStorage.setItem(SAVED_KEY, String(Date.now() - 9 * 86_400_000))
    localStorage.setItem(CHANGED_KEY, String(Date.now() - 10 * 86_400_000))
    render(<App initialState={seedOnPlan()} />)
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })
})
