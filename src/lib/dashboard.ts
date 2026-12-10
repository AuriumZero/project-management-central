import { finishVariance } from './baseline'
import { calendarOf } from './calendar'
import { toDay } from './dates'
import { byDate, isDueSoon } from './raidDates'
import { isAwaited, orderRisks } from './riskHistory'
import { scheduleHealth, statusOf } from './statusReport'
import type { ScheduleHealth, TaskState } from './statusReport'
import { STATUSES } from './types'
import type { Priority, Project, Risk, Status, Task, Ticket } from './types'

// What the dashboard shows, worked out from the project as of one day. Pure so
// it can be tested against a fixed day; the health verdict is the same one the
// status report gives.

export interface MilestoneItem {
  task: Task
  state: TaskState
  /** Calendar days from `asOf` to the milestone: negative once it has passed. */
  days: number
  /** Working days later (positive) or earlier than the baseline, or null. */
  variance: number | null
}

export interface OverdueItem {
  task: Task
  /** The task's parent, for context. */
  parent: Task | undefined
  /** Calendar days since it was due. */
  daysLate: number
}

export interface DueSoonItem {
  task: Task
  parent: Task | undefined
  /** Calendar days until it is due. */
  days: number
}

export interface TicketSummary {
  open: number
  /** Open tickets in each column, in board order. */
  byStatus: { status: Status; label: string; count: number }[]
  /** Open tickets past their due date. */
  overdue: number
  /** Open tickets worth naming: past due first, then the most urgent. */
  notable: Ticket[]
}

export interface Dashboard {
  health: ScheduleHealth | null
  milestones: MilestoneItem[]
  milestonesDone: number
  milestonesTotal: number
  overdue: OverdueItem[]
  /** Unfinished tasks due within the look-ahead, soonest first. */
  dueSoon: DueSoonItem[]
  tickets: TicketSummary
  /** The biggest risks and issues, by impact times likelihood. */
  risks: Risk[]
  /**
   * Open decisions (still to be made) and dependencies (still to arrive) in
   * the RAID log: soonest date first (overdue first of all), then the undated
   * ones by high impact first, decisions before dependencies, then in log order.
   */
  decisions: Risk[]
  /** How many open decisions and dependencies there are in all. */
  decisionsOpen: number
  /**
   * Open risks, assumptions and issues whose date is past or within the
   * look-ahead (decisions and dependencies have their own card), soonest first.
   */
  raidDue: Risk[]
}

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 }

const IMPACT_WEIGHT = { low: 1, medium: 2, high: 3 } as const
const riskScore = (r: Risk) => IMPACT_WEIGHT[r.impact] * r.likelihood

export function dashboard(project: Project, asOf: number, limits = { milestones: 5, tickets: 6, risks: 3, decisions: 5, raidDue: 5, lookahead: 14 }): Dashboard {
  const cal = calendarOf(project)
  const byId = new Map(project.tasks.map((t) => [t.id, t]))
  const health = scheduleHealth(project, asOf)

  const allMilestones = project.tasks.filter((t) => t.milestone)
  const milestones = allMilestones
    .filter((t) => t.progress < 100)
    .sort((a, b) => toDay(a.end) - toDay(b.end))
    .slice(0, limits.milestones)
    .map((task) => ({
      task,
      state: statusOf(task, asOf),
      days: toDay(task.end) - asOf,
      variance: finishVariance(task, project.baseline, cal),
    }))

  // Late milestones are listed with the milestones, so leave them out here.
  const overdue = (health?.overdue ?? [])
    .filter((t) => !t.milestone)
    .map((task) => ({ task, parent: byId.get(task.parentId), daysLate: asOf - toDay(task.end) }))
    .sort((a, b) => b.daysLate - a.daysLate)

  const isParent = new Set(project.tasks.map((t) => t.parentId))
  const dueSoon = project.tasks
    .filter((t) => !t.milestone && !isParent.has(t.id) && t.progress < 100)
    .map((task) => ({ task, parent: byId.get(task.parentId), days: toDay(task.end) - asOf }))
    .filter((x) => x.days >= 0 && x.days <= limits.lookahead)
    .sort((a, b) => a.days - b.days)

  const open = project.tickets.filter((k) => k.status !== 'done')
  const isLate = (k: Ticket) => !!k.due && toDay(k.due) < asOf
  const notable = open
    .filter((k) => isLate(k) || k.priority === 'urgent' || k.priority === 'high')
    .sort((a, b) => Number(isLate(b)) - Number(isLate(a))
      || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
      || (a.due || '9999').localeCompare(b.due || '9999')
      || a.num - b.num)
    .slice(0, limits.tickets)

  const openDecisions = project.risks.filter(isAwaited)

  return {
    health,
    milestones,
    milestonesDone: allMilestones.length - allMilestones.filter((t) => t.progress < 100).length,
    milestonesTotal: allMilestones.length,
    overdue,
    dueSoon,
    risks: project.risks.filter((r) => !r.closed && (r.kind === 'risk' || r.kind === 'issue')).sort((a, b) => riskScore(b) - riskScore(a)).slice(0, limits.risks),
    decisions: byDate(orderRisks(openDecisions, 'impact'), project.tasks).slice(0, limits.decisions),
    decisionsOpen: openDecisions.length,
    raidDue: byDate(project.risks.filter((r) => !isAwaited(r) && isDueSoon(r, asOf, project.tasks, limits.lookahead)), project.tasks).slice(0, limits.raidDue),
    tickets: {
      open: open.length,
      byStatus: STATUSES.filter(([s]) => s !== 'done').map(([status, label]) => ({ status, label, count: open.filter((k) => k.status === status).length })),
      overdue: open.filter(isLate).length,
      notable,
    },
  }
}

/** `today`, `in 3 days`, `tomorrow`, `2 days ago`. */
export function relativeDays(days: number): string {
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days === -1) return 'yesterday'
  return days > 0 ? `in ${days} days` : `${-days} days ago`
}
