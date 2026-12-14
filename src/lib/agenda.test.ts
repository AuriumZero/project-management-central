import { describe, expect, it } from 'vitest'
import { addMonths, collectEvents, DEFAULT_KINDS, EVENT_KINDS, fold, icsText, monthStart, monthWeeks, toIcs } from './agenda'
import { fromDay, toDay, weekday } from './dates'
import { seedState } from './storage'
import { seedProgram } from '../test/seed'

const asOf = toDay('2026-12-14')
const state = seedState(asOf)
const all = EVENT_KINDS.map(([k]) => k)
const opts = { kinds: DEFAULT_KINDS, everywhere: false, hideDone: false }

describe('calendar events', () => {
  it('collects milestones, deliverables, ticket due dates and open RAID key dates in date order', () => {
    const events = collectEvents(state, opts, asOf)
    expect(events.map((e) => e.day)).toEqual(events.map((e) => e.day).sort((a, b) => a - b))
    const launch = events.find((e) => e.title === 'Launch')!
    expect(launch).toMatchObject({ kind: 'milestone', what: 'Milestone' })
    expect(events.find((e) => e.ref === 'WEB-5')).toMatchObject({ kind: 'ticket', day: asOf + 14 })
    // Tickets with no due date have nothing to show.
    expect(events.some((e) => e.ref === 'WEB-7')).toBe(false)
    expect(events.filter((e) => e.kind === 'deliverable').map((e) => e.title)).toEqual(['Discovery', 'Design', 'Build'])
    expect(events.some((e) => e.kind === 'subtask')).toBe(false)
    // The dependency has no date of its own: it is needed by the start of the task waiting on it.
    const dep = events.find((e) => e.title === 'New hosting account from IT')!
    const qa = state.projects[0].tasks.find((t) => t.name === 'QA & fixes')!
    expect(dep).toMatchObject({ kind: 'raid', what: 'Needed by', day: toDay(qa.start) })
  })

  it('flags late items, but never a risk, whose date is when to start watching', () => {
    const events = collectEvents(state, { ...opts, kinds: all }, asOf)
    const assumption = events.find((e) => e.title.startsWith('Product data'))!
    expect(assumption).toMatchObject({ late: true, what: 'Check by' })
    const interviews = events.find((e) => e.title === 'Stakeholder interviews')!
    expect(interviews).toMatchObject({ kind: 'subtask', done: true, late: false })
    expect(collectEvents(state, { ...opts, kinds: all, hideDone: true }, asOf).some((e) => e.done)).toBe(false)
  })

  it('leaves out closed RAID items', () => {
    const closed = structuredClone(state)
    closed.projects[0].risks = closed.projects[0].risks.map((r) => ({ ...r, closed: fromDay(asOf) }))
    expect(collectEvents(closed, { ...opts, kinds: ['raid'] }, asOf)).toEqual([])
  })

  it('shows this project or every project', () => {
    const program = seedProgram(asOf)
    const here = collectEvents(program, opts, asOf)
    expect(new Set(here.map((e) => e.project.id)).size).toBe(1)
    const everywhere = collectEvents(program, { ...opts, everywhere: true }, asOf)
    expect(new Set(everywhere.map((e) => e.project.id))).toEqual(new Set(['p1', 'p2', 'p3']))
  })
})

describe('month grid', () => {
  it('lays out whole weeks from Monday', () => {
    const start = monthStart(toDay('2026-12-14'))
    expect(fromDay(start)).toBe('2026-12-01')
    const weeks = monthWeeks(start)
    expect(fromDay(weeks[0][0])).toBe('2026-11-30')
    expect(weeks.every((w) => weekday(w[0]) === 1 && w.length === 7)).toBe(true)
    expect(fromDay(weeks[weeks.length - 1][6])).toBe('2027-01-03')
    expect(fromDay(addMonths(start, 1))).toBe('2027-01-01')
    expect(fromDay(addMonths(start, -12))).toBe('2025-12-01')
  })
})

describe('.ics export', () => {
  it('writes all-day events with stable ids', () => {
    const events = collectEvents(state, opts, asOf)
    const ics = toIcs(events, 'Website relaunch', new Date('2026-12-14T15:04:05.123Z'))
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true)
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(events.length)
    const launch = state.projects[0].tasks.find((t) => t.name === 'Launch')!
    const d = launch.end.replaceAll('-', '')
    expect(ics).toContain(`UID:task-p1-${launch.id}@project-management-central\r\nDTSTAMP:20261214T150405Z\r\nDTSTART;VALUE=DATE:${d}\r\n`)
    expect(ics).toContain('SUMMARY:◆ Launch\r\n')
    expect(ics).toContain('SUMMARY:WEB-5 due: Old blog URLs return 404\r\n')
    expect(ics).toContain('SUMMARY:D1 decide by: Big-bang launch or staged migration\r\n')
    expect(ics.split('\r\n').every((line) => new TextEncoder().encode(line).length <= 75)).toBe(true)
  })

  it('escapes text and folds long lines without splitting characters', () => {
    expect(icsText('a, b; c\\d\ne')).toBe('a\\, b\\; c\\\\d\\ne')
    const long = 'SUMMARY:' + 'é'.repeat(60)
    const folded = fold(long)
    expect(folded.split('\r\n ').join('')).toBe(long)
    expect(folded.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true)
  })
})
