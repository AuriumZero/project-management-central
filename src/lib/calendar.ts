import { weekday } from './dates'
import { usHolidayOn } from './holidays'

/**
 * Which days count as working days. `weekdays` skips Saturday and Sunday,
 * as Microsoft Project's standard calendar does; `all` counts every day.
 */
export type WorkWeek = 'weekdays' | 'all'

/**
 * A working calendar: a working week, optionally with US federal holidays
 * (on their observed dates) taken out. A bare `WorkWeek` means no holidays.
 */
export type Calendar = WorkWeek | { week: WorkWeek; usHolidays: boolean }

const weekOf = (cal: Calendar): WorkWeek => (typeof cal === 'string' ? cal : cal.week)
const hasHolidays = (cal: Calendar): boolean => typeof cal !== 'string' && cal.usHolidays

/** The calendar a project's dates are counted on. */
export function calendarOf(project: { workWeek: WorkWeek; usHolidays?: boolean }): Calendar {
  return project.usHolidays ? { week: project.workWeek, usHolidays: true } : project.workWeek
}

export function isWorkday(day: number, week: Calendar): boolean {
  if (weekOf(week) === 'weekdays') {
    const wd = weekday(day)
    if (wd === 0 || wd === 6) return false
  }
  return !(hasHolidays(week) && usHolidayOn(day))
}

/** The day itself if it's a working day, otherwise the next one. */
export function nextWorkday(day: number, week: Calendar): number {
  let d = day
  while (!isWorkday(d, week)) d++
  return d
}

/** The day itself if it's a working day, otherwise the previous one. */
export function prevWorkday(day: number, week: Calendar): number {
  let d = day
  while (!isWorkday(d, week)) d--
  return d
}

/** Snaps a day to a working day in the direction it was moved (forward when not moving). */
export function snapWorkday(day: number, direction: number, week: Calendar): number {
  return direction < 0 ? prevWorkday(day, week) : nextWorkday(day, week)
}

/**
 * Moves `n` working days from `day` (backwards when negative). A non-working
 * start day is first snapped onto the calendar in the direction of travel.
 */
export function addWorkdays(day: number, n: number, week: Calendar): number {
  if (week === 'all') return day + n
  let d = n < 0 ? prevWorkday(day, week) : nextWorkday(day, week)
  const step = n < 0 ? -1 : 1
  for (let left = Math.abs(n); left > 0; left--) {
    d += step
    while (!isWorkday(d, week)) d += step
  }
  return d
}

/** Working days from `start` to `end`, both included. */
export function workdaysBetween(start: number, end: number, week: Calendar): number {
  if (end < start) return 0
  if (week === 'all') return end - start + 1
  if (week === 'weekdays') {
    const full = Math.floor((end - start + 1) / 7)
    let count = full * 5
    for (let d = start + full * 7; d <= end; d++) if (isWorkday(d, week)) count++
    return count
  }
  let count = 0
  for (let d = start; d <= end; d++) if (isWorkday(d, week)) count++
  return count
}

/** Signed number of working days to move from working day `from` to working day `to`. */
export function workdayOffset(from: number, to: number, week: Calendar): number {
  return to >= from ? workdaysBetween(from, to, week) - 1 : -(workdaysBetween(to, from, week) - 1)
}
