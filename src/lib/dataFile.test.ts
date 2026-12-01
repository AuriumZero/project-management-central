import { describe, expect, it } from 'vitest'
import { hasPermission, readDataFile, reminderDays, REMINDER_DAYS, sameData, serialize, summarize } from './dataFile'
import { fakeHandle } from '../test/fakeFile'
import { seedState } from './storage'

const DAY = 86_400_000

describe('reminderDays', () => {
  const now = Date.UTC(2026, 11, 1)
  it('waits a week after the last save', () => {
    expect(reminderDays({ now, saved: now - 6 * DAY, changed: now - DAY })).toBeNull()
    expect(reminderDays({ now, saved: now - REMINDER_DAYS * DAY, changed: now - DAY })).toBe(7)
  })
  it('stays quiet when nothing changed since the save', () => {
    expect(reminderDays({ now, saved: now - 30 * DAY, changed: now - 31 * DAY })).toBeNull()
    expect(reminderDays({ now, saved: now - 30 * DAY })).toBeNull()
  })
  it('counts from first use when there has never been a save', () => {
    expect(reminderDays({ now, since: now - 9 * DAY, changed: now - DAY })).toBe(9)
    expect(reminderDays({ now, since: now - 2 * DAY, changed: now - DAY })).toBeNull()
  })
  it('respects Not now', () => {
    expect(reminderDays({ now, saved: now - 10 * DAY, changed: now - DAY, snoozedUntil: now + DAY })).toBeNull()
    expect(reminderDays({ now, saved: now - 10 * DAY, changed: now - DAY, snoozedUntil: now - DAY })).toBe(10)
  })
})

describe('data file contents', () => {
  it('treats an empty file as new', async () => {
    expect(await readDataFile(fakeHandle(' \n'))).toEqual({ kind: 'empty' })
  })
  it('refuses a file that is not app data', async () => {
    expect((await readDataFile(fakeHandle('{"hello":1}'))).kind).toBe('invalid')
    expect((await readDataFile(fakeHandle('not json'))).kind).toBe('invalid')
  })
  it('reads saved data back as the same data', async () => {
    const state = seedState()
    const contents = await readDataFile(fakeHandle(serialize(state)))
    expect(contents.kind).toBe('data')
    if (contents.kind === 'data') expect(sameData(contents.state, state)).toBe(true)
  })
  it('tells different data apart, but not which project is open', () => {
    const a = seedState()
    expect(sameData(a, { ...a, current: 'other' })).toBe(true)
    expect(sameData(a, { ...a, projects: [] })).toBe(false)
  })
  it('summarizes what a file holds', () => {
    expect(summarize({ v: 3, current: undefined, projects: [] })).toBe('0 projects, 0 tasks, 0 tickets')
    expect(summarize(seedState())).toMatch(/^1 project, \d+ tasks, \d+ tickets$/)
  })
})

describe('hasPermission', () => {
  it('only shows the prompt when asked to', async () => {
    const h = fakeHandle('', 'prompt')
    expect(await hasPermission(h, false)).toBe(false)
    expect(h.permission).toBe('prompt')
    expect(await hasPermission(h, true)).toBe(true)
  })
})
