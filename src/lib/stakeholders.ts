import { finishVariance } from './baseline'
import { calendarOf } from './calendar'
import { toDay } from './dates'
import { childrenOf, outline } from './plan'
import type { Impact, Project, Stakeholder, Task } from './types'

/** How a stakeholder is tied to a task. */
export type StakeRole = 'owns' | 'affected'

/** Where a linked task stands today. */
export type ItemState = 'done' | 'late' | 'active' | 'upcoming'

export interface StakeItem {
  task: Task
  role: StakeRole
  state: ItemState
  /** Working days the finish has moved from the baseline (positive is later), or null with no baseline. */
  variance: number | null
}

/** The classic power/interest grid: how closely to work with someone. */
export type Engagement = 'manage' | 'satisfy' | 'inform' | 'monitor'

export const ENGAGEMENT: Record<Engagement, { label: string; hint: string }> = {
  manage: { label: 'Manage closely', hint: 'High influence and high interest: involve them in decisions.' },
  satisfy: { label: 'Keep satisfied', hint: 'High influence, less interest: keep them happy without too much detail.' },
  inform: { label: 'Keep informed', hint: 'Less influence, high interest: send them regular updates.' },
  monitor: { label: 'Monitor', hint: 'Less influence and interest: check in now and then.' },
}

export function engagement(s: Pick<Stakeholder, 'influence' | 'interest'>): Engagement {
  const strong = (i: Impact) => i === 'high'
  if (strong(s.influence)) return strong(s.interest) ? 'manage' : 'satisfy'
  return strong(s.interest) ? 'inform' : 'monitor'
}

export function itemState(task: Task, todayDay: number): ItemState {
  if (task.progress >= 100) return 'done'
  if (toDay(task.end) < todayDay) return 'late'
  if (toDay(task.start) <= todayDay) return 'active'
  return 'upcoming'
}

/**
 * The tasks a stakeholder owns and is affected by, in plan order, with where
 * each stands and how far it has moved from the baseline. A task that is both
 * owned and affecting is listed once, as owned.
 */
export function stakeholderItems(project: Project, s: Stakeholder, todayDay: number): StakeItem[] {
  const cal = calendarOf(project)
  const owns = new Set(s.owns)
  const affected = new Set(s.affectedBy)
  return outline(project.tasks)
    .map((r) => r.task)
    .filter((t) => owns.has(t.id) || affected.has(t.id))
    .map((task) => ({
      task,
      role: owns.has(task.id) ? 'owns' : 'affected',
      state: itemState(task, todayDay),
      variance: finishVariance(task, project.baseline, cal),
    }))
}

/**
 * Who has a stake in a task: anyone linked to it, to its parent (which covers
 * its subtasks), or to one of its subtasks (whose dates make up a parent's).
 * Owners come first.
 */
export function stakeholdersFor(project: Project, taskId: string): { stakeholder: Stakeholder; role: StakeRole; via?: Task }[] {
  const task = project.tasks.find((t) => t.id === taskId)
  if (!task) return []
  const related = new Map<string, Task | undefined>([[task.id, undefined]])
  const parent = project.tasks.find((t) => t.id === task.parentId)
  if (parent) related.set(parent.id, parent)
  for (const kid of childrenOf(project.tasks, task.id)) related.set(kid.id, kid)
  const found = (project.stakeholders ?? []).flatMap((stakeholder) => {
    const hit = (ids: string[]) => ids.filter((id) => related.has(id)).sort((a, b) => Number(a !== taskId) - Number(b !== taskId))[0]
    const own = hit(stakeholder.owns)
    const aff = hit(stakeholder.affectedBy)
    const id = own ?? aff
    if (id === undefined) return []
    return [{ stakeholder, role: (own !== undefined ? 'owns' : 'affected') as StakeRole, ...(related.get(id) ? { via: related.get(id) } : {}) }]
  })
  return found.sort((a, b) => Number(a.role !== 'owns') - Number(b.role !== 'owns'))
}

/** Trims free-text entries and drops blanks and repeats (ignoring case). */
export function cleanOther(items: string[]): string[] {
  const seen = new Set<string>()
  return items.map((x) => x.trim()).filter((x) => {
    const k = x.toLowerCase()
    if (!x || seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** Turns typed lines into free-text entries; an empty list is left off the stakeholder. */
export function withOther(s: Stakeholder, side: 'ownsOther' | 'affectedOther', items: string[]): Stakeholder {
  const clean = cleanOther(items)
  const { [side]: _old, ...rest } = s
  return clean.length ? { ...rest, [side]: clean } : rest
}

export type StakeSortKey = 'name' | 'influence' | 'interest'
export interface StakeSort { key: StakeSortKey; dir: 1 | -1 }

const LEVEL: Record<Impact, number> = { low: 0, medium: 1, high: 2 }

/**
 * Stakeholders in the chosen order. Influence and interest break ties with
 * each other (so High/High comes before High/Low), then with the order they
 * were added.
 */
export function sortStakeholders(list: Stakeholder[], sort: StakeSort | null): Stakeholder[] {
  if (!sort) return list
  const at = new Map(list.map((s, i) => [s.id, i]))
  const cmp = (a: Stakeholder, b: Stakeholder): number => {
    if (sort.key === 'name') return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    const other = sort.key === 'influence' ? 'interest' : 'influence'
    return LEVEL[a[sort.key]] - LEVEL[b[sort.key]] || LEVEL[a[other]] - LEVEL[b[other]]
  }
  return [...list].sort((a, b) => cmp(a, b) * sort.dir || at.get(a.id)! - at.get(b.id)!)
}

/** Drops links to tasks that no longer exist, and repeats. */
export function keepLinks(s: Stakeholder, taskIds: Set<string>): Stakeholder {
  const clean = (ids: string[]) => [...new Set(ids)].filter((id) => taskIds.has(id))
  const owns = clean(s.owns)
  const affectedBy = clean(s.affectedBy).filter((id) => !owns.includes(id))
  return owns.length === s.owns.length && affectedBy.length === s.affectedBy.length ? s : { ...s, owns, affectedBy }
}

/** One line on what has changed for a stakeholder, for the register's Impact column. */
export function impactSummary(items: StakeItem[]): string[] {
  const lines: string[] = []
  const slipped = items.filter((i) => i.state !== 'done' && (i.variance ?? 0) > 0)
  const late = items.filter((i) => i.state === 'late')
  const doneMilestones = items.filter((i) => i.state === 'done' && i.task.milestone)
  const next = items.filter((i) => i.task.milestone && i.state !== 'done')
    .sort((a, b) => toDay(a.task.end) - toDay(b.task.end))[0]
  if (slipped.length) lines.push(`${slipped.length} slipped from baseline`)
  if (late.length) lines.push(`${late.length} past due`)
  if (doneMilestones.length) lines.push(`${doneMilestones.length} milestone${doneMilestones.length === 1 ? '' : 's'} reached`)
  if (next) lines.push(`Next milestone: ${next.task.name || 'Untitled'}`)
  return lines
}
