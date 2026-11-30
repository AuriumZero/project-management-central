import { describe, expect, it } from 'vitest'
import { addWorkdays, calendarOf, holidayName, holidaysBetween, isWorkday, nextWorkday, prevWorkday, snapWorkday, workdayOffset, workdaysBetween } from './calendar'
import { toDay } from './dates'

// 2026-10-02 is a Friday; 10-03/04 are the weekend; 10-05 is a Monday.
const fri = toDay('2026-10-02')
const sat = fri + 1
const mon = fri + 3

describe('calendar', () => {
  it('knows weekends from working days', () => {
    expect(isWorkday(fri, 'weekdays')).toBe(true)
    expect(isWorkday(sat, 'weekdays')).toBe(false)
    expect(isWorkday(sat, 'all')).toBe(true)
  })

  it('snaps to the nearest working day in the direction of travel', () => {
    expect(nextWorkday(sat, 'weekdays')).toBe(mon)
    expect(prevWorkday(sat, 'weekdays')).toBe(fri)
    expect(snapWorkday(sat, -1, 'weekdays')).toBe(fri)
    expect(snapWorkday(sat, 0, 'weekdays')).toBe(mon)
  })

  it('adds working days across weekends, both ways', () => {
    expect(addWorkdays(fri, 1, 'weekdays')).toBe(mon)
    expect(addWorkdays(fri, 6, 'weekdays')).toBe(mon + 7)
    expect(addWorkdays(mon, -1, 'weekdays')).toBe(fri)
    expect(addWorkdays(sat, 0, 'weekdays')).toBe(mon)
    expect(addWorkdays(fri, 1, 'all')).toBe(sat)
  })

  it('counts working days in a range', () => {
    expect(workdaysBetween(fri, mon, 'weekdays')).toBe(2)
    expect(workdaysBetween(mon, mon + 13, 'weekdays')).toBe(10)
    expect(workdaysBetween(sat, sat + 1, 'weekdays')).toBe(0)
    expect(workdaysBetween(fri, mon, 'all')).toBe(4)
    expect(workdaysBetween(mon, fri, 'weekdays')).toBe(0)
  })

  it('measures signed offsets between working days', () => {
    expect(workdayOffset(fri, mon, 'weekdays')).toBe(1)
    expect(workdayOffset(mon, fri, 'weekdays')).toBe(-1)
  })
})

describe('calendar with US holidays', () => {
  const cal = { week: 'weekdays', usHolidays: true } as const
  // Thanksgiving 2026 is Thursday, November 26.
  const wed = toDay('2026-11-25')

  it('treats an observed holiday as a day off', () => {
    expect(isWorkday(wed + 1, cal)).toBe(false)
    expect(isWorkday(wed + 1, 'weekdays')).toBe(true)
    expect(isWorkday(toDay('2026-07-03'), cal)).toBe(false) // Independence Day observed
    expect(isWorkday(toDay('2026-07-04'), { week: 'all', usHolidays: true })).toBe(true)
  })

  it('skips holidays when counting and adding working days', () => {
    expect(addWorkdays(wed, 1, cal)).toBe(wed + 2)
    expect(addWorkdays(wed + 2, -1, cal)).toBe(wed)
    expect(workdaysBetween(wed, wed + 5, cal)).toBe(3) // Wed, Fri, Mon
    expect(workdaysBetween(wed, wed + 5, 'weekdays')).toBe(4)
    expect(workdayOffset(wed, wed + 2, cal)).toBe(1)
    expect(nextWorkday(wed + 1, cal)).toBe(wed + 2)
  })

  it('leaves dates alone when holidays are off', () => {
    const off = { week: 'weekdays', usHolidays: false } as const
    expect(addWorkdays(wed, 1, off)).toBe(wed + 1)
  })
})

describe('custom holidays', () => {
  const custom = [
    { id: '1', name: 'Christmas Eve', date: '2026-12-24', yearly: true },
    { id: '2', name: 'Offsite', date: '2026-10-07', yearly: false },
    { id: '3', name: '', date: '2026-08-14', yearly: false },
  ]
  const cal = calendarOf({ workWeek: 'weekdays', customHolidays: custom })

  it('builds a calendar only when something is off', () => {
    expect(calendarOf({ workWeek: 'weekdays' })).toBe('weekdays')
    expect(calendarOf({ workWeek: 'all', usHolidays: false, customHolidays: [] })).toBe('all')
    expect(cal).toMatchObject({ week: 'weekdays', usHolidays: false })
  })

  it('repeats yearly days and keeps one-off days to their year', () => {
    expect(isWorkday(toDay('2026-12-24'), cal)).toBe(false)
    expect(isWorkday(toDay('2027-12-24'), cal)).toBe(false)
    expect(isWorkday(toDay('2026-10-07'), cal)).toBe(false)
    expect(isWorkday(toDay('2027-10-07'), cal)).toBe(true)
    expect(isWorkday(toDay('2026-12-25'), cal)).toBe(true) // federal holidays are off here
  })

  it('names the days, falling back to "Day off"', () => {
    expect(holidayName(toDay('2026-12-24'), cal)).toBe('Christmas Eve')
    expect(holidayName(toDay('2026-08-14'), cal)).toBe('Day off')
    const both = calendarOf({ workWeek: 'weekdays', usHolidays: true, customHolidays: custom })
    expect(holidaysBetween(toDay('2026-12-20'), toDay('2026-12-31'), both).map((h) => h.name)).toEqual(['Christmas Eve', 'Christmas Day'])
  })
})
