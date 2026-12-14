import { calendarOf, isWorkday } from './calendar'
import type { Calendar } from './calendar'
import { formatDay, toDay, weekday } from './dates'
import { childrenOf } from './plan'
import type { AppState, Person, Project, Task } from './types'

// Who is booked on what, and when they are booked for more than they have.
// A person's load on a day is the sum of the allocations of their unfinished
// tasks that are under way that day, as a percentage of a full day. Names are
// matched across every project in the file, so someone on two projects at
// once shows up as busy in both.

/** The share of a full day a task takes when no allocation is set. */
export const FULL_TIME = 100

/** People named in an assignee field: `Priya`, or `Priya, Alex` for a shared task. */
export function peopleIn(assignee: string): string[] {
  const seen = new Set<string>()
  return assignee.split(/[,;&/+]/).map((s) => s.trim().replace(/\s+/g, ' ')).filter((n) => {
    const k = personKey(n)
    if (!n || seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** Names are matched without regard to case or extra spaces. */
export const personKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/** Percent of a full day each assignee spends on the task. */
export const allocationOf = (task: Task) => task.allocation ?? FULL_TIME

/** Percent of a full day the person can work: 100 unless set lower (part-time) or higher. */
export function capacityOf(state: Pick<AppState, 'people'>, name: string): number {
  const k = personKey(name)
  return state.people?.find((p) => personKey(p.name) === k)?.capacity ?? FULL_TIME
}

/** Cleans a capacity typed in: a whole percent from 0 to 500. */
export const clampCapacity = (n: number) => Math.min(500, Math.max(0, Math.round(Number.isFinite(n) ? n : FULL_TIME)))

/** Cleans an allocation typed in: a whole percent from 1 to 100. */
export const clampAllocation = (n: number) => Math.min(100, Math.max(1, Math.round(Number.isFinite(n) ? n : FULL_TIME)))

/** One person's share of one task. */
export interface Assignment {
  project: Project
  task: Task
  /** The name as typed on the task. */
  person: string
  /** Percent of a full day. */
  allocation: number
  start: number
  end: number
  cal: Calendar
}

/**
 * Work that books people's time: unfinished lowest-level tasks with someone
 * assigned. Milestones take no time, and a parent's dates come from its subtasks.
 */
export function assignments(projects: readonly Project[]): Assignment[] {
  const out: Assignment[] = []
  for (const project of projects) {
    const cal = calendarOf(project)
    for (const task of project.tasks) {
      if (task.milestone || task.progress >= 100 || childrenOf(project.tasks, task.id).length) continue
      for (const person of peopleIn(task.assignee)) {
        out.push({ project, task, person, allocation: allocationOf(task), start: toDay(task.start), end: toDay(task.end), cal })
      }
    }
  }
  return out
}

/** Lowest-level unfinished tasks with nobody assigned. */
export function unassigned(projects: readonly Project[]): { project: Project; task: Task }[] {
  return projects.flatMap((project) => project.tasks
    .filter((t) => !t.milestone && t.progress < 100 && !t.assignee.trim() && !childrenOf(project.tasks, t.id).length)
    .map((task) => ({ project, task })))
}

/** Whether an assignment books time on a day: it's under way and it's a working day on its project's calendar. */
export const busyOn = (a: Assignment, day: number) => day >= a.start && day <= a.end && isWorkday(day, a.cal)

export interface Resource {
  key: string
  /** The name as first typed. */
  name: string
  capacity: number
  /** Their work, earliest first. */
  work: Assignment[]
}

/** Everyone with work booked, by name, each with their tasks. Includes people given a capacity but no work yet. */
export function resources(state: Pick<AppState, 'projects' | 'people'>, projects: readonly Project[] = state.projects): Resource[] {
  const byKey = new Map<string, Resource>()
  for (const a of assignments(projects)) {
    const key = personKey(a.person)
    const r = byKey.get(key) ?? { key, name: a.person, capacity: capacityOf(state, a.person), work: [] }
    r.work.push(a)
    byKey.set(key, r)
  }
  for (const r of byKey.values()) r.work.sort((x, y) => x.start - y.start || x.end - y.end)
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** A person's load on one day: total percent booked and the work behind it. */
export function loadOn(work: readonly Assignment[], day: number): { load: number; items: Assignment[] } {
  const items = work.filter((a) => busyOn(a, day))
  return { load: items.reduce((n, a) => n + a.allocation, 0), items }
}

/** A run of working days on which someone is booked for more than their capacity. */
export interface Overload {
  key: string
  person: string
  capacity: number
  from: number
  to: number
  /** Highest load in the run, in percent. */
  peak: number
  /** Working days in the run that are over. */
  days: number
  /** The work booked during the run. */
  work: Assignment[]
}

/**
 * Every run of over-booked days for each person, from `from` on (all of it
 * when left out). Days with nothing booked, such as weekends, don't break a
 * run; a day within capacity does.
 */
export function overloads(state: Pick<AppState, 'projects' | 'people'>, from = -Infinity): Overload[] {
  const out: Overload[] = []
  for (const r of resources(state)) {
    if (r.work.length < 1) continue
    const first = Math.max(from, Math.min(...r.work.map((a) => a.start)))
    const last = Math.max(...r.work.map((a) => a.end))
    let run: Overload | null = null
    const close = () => { if (run) out.push(run); run = null }
    for (let day = first; day <= last; day++) {
      const { load, items } = loadOn(r.work, day)
      if (load === 0) continue
      if (load <= r.capacity) { close(); continue }
      if (!run) run = { key: r.key, person: r.name, capacity: r.capacity, from: day, to: day, peak: load, days: 0, work: [] }
      run.to = day
      run.days++
      run.peak = Math.max(run.peak, load)
      for (const a of items) if (!run.work.includes(a)) run.work.push(a)
    }
    close()
  }
  return out.sort((a, b) => a.from - b.from || a.person.localeCompare(b.person))
}

/** `projectId::taskId` → the over-booked runs the task is part of. */
export function taskOverloads(list: readonly Overload[]): Map<string, Overload[]> {
  const out = new Map<string, Overload[]>()
  for (const o of list) {
    for (const a of o.work) {
      const k = `${a.project.id}::${a.task.id}`
      out.set(k, [...(out.get(k) ?? []), o])
    }
  }
  return out
}

const short = (day: number) => formatDay(day, { month: 'short', day: 'numeric' })
export const dayRange = (from: number, to: number) => (from === to ? short(from) : `${short(from)} – ${short(to)}`)
const taskLabel = (a: Assignment, home?: string) =>
  `${a.task.name.trim() || 'Untitled task'}${home !== undefined && a.project.id !== home ? ` (${a.project.key})` : ''}`

/** e.g. `Jordan is booked 200% (capacity 100%) Dec 17 – Jan 2: Order tracking API, Write help articles (SUP)`. */
export function describeOverload(o: Overload, home?: string): string {
  return `${o.person} is booked ${o.peak}% (capacity ${o.capacity}%) ${dayRange(o.from, o.to)}: ${o.work.map((a) => taskLabel(a, home)).join(', ')}`
}

/** Tooltip text for a task's over-allocation flag. */
export function describeTaskOverloads(list: readonly Overload[], home?: string): string {
  return `Over-allocated: ${list.map((o) => describeOverload(o, home)).join('. ')}`
}

/** Monday on or before `day`. */
export const weekStart = (day: number) => day - ((weekday(day) + 6) % 7)

export interface WeekLoad {
  /** Highest daily load in the week, in percent. */
  peak: number
  /** Working days in the week over capacity. */
  over: number
  /** The work under way that week. */
  items: Assignment[]
}

/** A person's load in each week starting on the given Mondays. */
export function weeklyLoad(work: readonly Assignment[], capacity: number, weeks: readonly number[]): WeekLoad[] {
  return weeks.map((w) => {
    let peak = 0
    let over = 0
    const items: Assignment[] = []
    for (let day = w; day < w + 7; day++) {
      const l = loadOn(work, day)
      peak = Math.max(peak, l.load)
      if (l.load > capacity) over++
      for (const a of l.items) if (!items.includes(a)) items.push(a)
    }
    return { peak, over, items }
  })
}

/** Adds, changes or (at 100%) clears someone's capacity. */
export function withCapacity(people: readonly Person[] = [], name: string, capacity: number): Person[] | undefined {
  const k = personKey(name)
  const rest = people.filter((p) => personKey(p.name) !== k)
  const next = capacity === FULL_TIME ? rest : [...rest, { name: name.trim(), capacity: clampCapacity(capacity) }]
  return next.length ? next.sort((a, b) => a.name.localeCompare(b.name)) : undefined
}
