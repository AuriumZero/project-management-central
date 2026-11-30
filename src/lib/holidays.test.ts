import { describe, expect, it } from 'vitest'
import { fromDay, toDay } from './dates'
import { usHolidayOn, usHolidays, usHolidaysBetween } from './holidays'

const observed = (year: number) => Object.fromEntries(usHolidays(year).map((h) => [h.name, fromDay(h.observed)]))

describe('US federal holidays', () => {
  it('lists the 2026 dates, moving Independence Day to the Friday before', () => {
    expect(observed(2026)).toEqual({
      "New Year's Day": '2026-01-01',
      'Martin Luther King Jr. Day': '2026-01-19',
      "Washington's Birthday": '2026-02-16',
      'Memorial Day': '2026-05-25',
      Juneteenth: '2026-06-19',
      'Independence Day': '2026-07-03', // July 4 is a Saturday
      'Labor Day': '2026-09-07',
      'Columbus Day': '2026-10-12',
      'Veterans Day': '2026-11-11',
      'Thanksgiving Day': '2026-11-26',
      'Christmas Day': '2026-12-25',
    })
    expect(fromDay(usHolidays(2026)[5].date)).toBe('2026-07-04')
  })

  it('moves Sunday holidays to the Monday after', () => {
    // 2027: Juneteenth is a Saturday, Independence Day and Christmas fall on weekends.
    const y = observed(2027)
    expect(y.Juneteenth).toBe('2027-06-18')
    expect(y['Independence Day']).toBe('2027-07-05')
    expect(y['Christmas Day']).toBe('2027-12-24')
    expect(observed(2028)['Christmas Day']).toBe('2028-12-25')
    expect(observed(2033)['Christmas Day']).toBe('2033-12-26')
  })

  it('observes a Saturday New Year on December 31 of the year before', () => {
    // 2028-01-01 is a Saturday.
    expect(usHolidayOn(toDay('2027-12-31'))?.name).toBe("New Year's Day")
    expect(usHolidayOn(toDay('2028-01-01'))).toBeUndefined()
  })

  it('only counts Juneteenth from 2021 on', () => {
    expect(usHolidays(2020)).toHaveLength(10)
    expect(usHolidays(2021)).toHaveLength(11)
  })

  it('finds the last Monday of May in a five-Monday month', () => {
    expect(observed(2027)['Memorial Day']).toBe('2027-05-31')
  })

  it('lists holidays in a date range', () => {
    const names = usHolidaysBetween(toDay('2026-11-01'), toDay('2027-01-31')).map((h) => `${h.name} ${fromDay(h.observed)}`)
    expect(names).toEqual([
      'Veterans Day 2026-11-11', 'Thanksgiving Day 2026-11-26', 'Christmas Day 2026-12-25',
      "New Year's Day 2027-01-01", 'Martin Luther King Jr. Day 2027-01-18',
    ])
  })
})
