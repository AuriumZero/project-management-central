import { toDay, weekday } from './dates'

/** A US federal holiday as it falls in a given year. */
export interface Holiday {
  name: string
  /** The holiday's own date. */
  date: number
  /**
   * The day federal offices close for it: the Friday before when it falls on
   * a Saturday, the Monday after when it falls on a Sunday.
   */
  observed: number
}

const pad = (n: number) => String(n).padStart(2, '0')
const dayOf = (year: number, month: number, date: number) => toDay(`${year}-${pad(month)}-${pad(date)}`)

/** The `n`th given weekday (0 = Sunday) of a month; `n = -1` is the last one. */
function nthWeekday(year: number, month: number, wd: number, n: number): number {
  if (n < 0) {
    const last = dayOf(year, month + 1, 1) - 1 // day 0 of next month = last of this one
    return last - ((weekday(last) - wd + 7) % 7)
  }
  const first = dayOf(year, month, 1)
  return first + ((wd - weekday(first) + 7) % 7) + (n - 1) * 7
}

function observedDay(day: number): number {
  const wd = weekday(day)
  return wd === 6 ? day - 1 : wd === 0 ? day + 1 : day
}

const cache = new Map<number, Holiday[]>()

/** The 11 US federal holidays (5 U.S.C. 6103) for a year, in date order. */
export function usHolidays(year: number): Holiday[] {
  const hit = cache.get(year)
  if (hit) return hit
  const list: Array<[string, number]> = [
    ["New Year's Day", dayOf(year, 1, 1)],
    ['Martin Luther King Jr. Day', nthWeekday(year, 1, 1, 3)],
    ["Washington's Birthday", nthWeekday(year, 2, 1, 3)],
    ['Memorial Day', nthWeekday(year, 5, 1, -1)],
    ...(year >= 2021 ? [['Juneteenth', dayOf(year, 6, 19)] as [string, number]] : []),
    ['Independence Day', dayOf(year, 7, 4)],
    ['Labor Day', nthWeekday(year, 9, 1, 1)],
    ['Columbus Day', nthWeekday(year, 10, 1, 2)],
    ['Veterans Day', dayOf(year, 11, 11)],
    ['Thanksgiving Day', nthWeekday(year, 11, 4, 4)],
    ['Christmas Day', dayOf(year, 12, 25)],
  ]
  const result = list.map(([name, date]) => ({ name, date, observed: observedDay(date) }))
  cache.set(year, result)
  return result
}

const yearOf = (day: number) => new Date(day * 86_400_000).getUTCFullYear()

/**
 * The holiday observed on `day`, if any. Checks the next year too, since
 * New Year's Day on a Saturday is observed on December 31.
 */
export function usHolidayOn(day: number): Holiday | undefined {
  const year = yearOf(day)
  return usHolidays(year).find((h) => h.observed === day) ?? usHolidays(year + 1).find((h) => h.observed === day)
}

/** Holidays observed between `start` and `end`, both included. */
export function usHolidaysBetween(start: number, end: number): Holiday[] {
  const out: Holiday[] = []
  for (let y = yearOf(start); y <= yearOf(end) + 1; y++) {
    for (const h of usHolidays(y)) if (h.observed >= start && h.observed <= end) out.push(h)
  }
  return out
}
