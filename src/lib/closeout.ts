import { calendarOf, workdayOffset, workdaysBetween } from './calendar'
import { money, projectBudget } from './budget'
import type { BudgetTotals } from './budget'
import { changeTotals } from './changes'
import { projectWideTasks } from './critical'
import { toDay } from './dates'
import { LESSON_AREAS, LESSON_KINDS } from './types'
import type { AppState, Baseline, CloseCheck, CloseItem, Closeout, ISODate, Lesson, LessonArea, LessonKind, Project, Task } from './types'

// Closing a project: the closure checklist, the final variance against a
// baseline, and the lessons learned log, rolled up across the program. Pure.

/**
 * The standard closure checklist every project starts with. Steps with a
 * `check` show what the project's own data says, e.g. how many tickets are
 * still open; the rest are ticked off by hand.
 */
export const STANDARD_CHECKLIST: readonly CloseItem[] = [
  { id: 'deliverables', text: 'Every deliverable is complete and accepted by the sponsor', check: 'deliverables' },
  { id: 'tickets', text: 'Open tickets are closed or moved to a follow-up project', check: 'tickets' },
  { id: 'raid', text: 'RAID log is closed out, or open items are handed to an owner', check: 'raid' },
  { id: 'changes', text: 'No change requests are waiting for a decision', check: 'changes' },
  { id: 'budget', text: 'Final costs are reconciled and purchase orders closed', check: 'budget' },
  { id: 'handover', text: 'Handed over to operations and support, with documentation' },
  { id: 'archive', text: 'Project documents are archived where the team can find them' },
  { id: 'lessons', text: 'Lessons learned session held and logged', check: 'lessons' },
  { id: 'stakeholders', text: 'Stakeholders are told the project is closed' },
  { id: 'team', text: 'Team released and thanked' },
]

/** The project's checklist: its own once it has changed one, otherwise the standard one. */
export function checklistOf(project: Project): CloseItem[] {
  return project.closeout?.checklist ?? STANDARD_CHECKLIST.map((i) => ({ ...i }))
}

/** The close-out with a changed checklist, keeping the closing date and note. */
export function withChecklist(project: Project, checklist: CloseItem[]): Closeout {
  return { ...project.closeout, checklist }
}

/** Ticks a step off on `on`, or clears it. */
export function tickItem(project: Project, id: string, on: ISODate | null): Closeout {
  return withChecklist(project, checklistOf(project).map((i) => {
    if (i.id !== id) return i
    const { done: _done, ...rest } = i
    return on ? { ...rest, done: on } : rest
  }))
}

export interface CheckState {
  /** Whether the data says the step is met. */
  ok: boolean
  /** What the data says, e.g. `3 tickets still open`. */
  text: string
  /** The tab that fixes it. */
  view: Project['view']
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`

/** Leaf tasks, leaving out the whole-project summary row. */
function workTasks(project: Project): Task[] {
  const whole = projectWideTasks(project.tasks, project.name)
  return project.tasks.filter((t) => !whole.has(t.id) && !project.tasks.some((c) => c.parentId === t.id))
}

/** What the project's own data says about a standard step. */
export function checkState(project: Project, check: CloseCheck): CheckState {
  switch (check) {
    case 'deliverables': {
      const left = workTasks(project).filter((t) => t.progress < 100).length
      return { ok: left === 0, text: left ? `${plural(left, 'task')} not complete` : 'Every task is complete', view: 'gantt' }
    }
    case 'tickets': {
      const open = project.tickets.filter((t) => t.status !== 'done').length
      return { ok: open === 0, text: open ? `${plural(open, 'ticket')} still open` : 'No open tickets', view: 'board' }
    }
    case 'raid': {
      const open = project.risks.filter((r) => !r.closed).length
      return { ok: open === 0, text: open ? `${plural(open, 'RAID item')} still open` : 'Every RAID item is closed', view: 'risks' }
    }
    case 'changes': {
      const waiting = changeTotals(project.changes).proposed.count
      return { ok: waiting === 0, text: waiting ? `${plural(waiting, 'change request')} waiting` : 'Nothing waiting for a decision', view: 'changes' }
    }
    case 'budget': {
      const t = projectBudget(project).totals
      if (!project.budget?.length) return { ok: true, text: 'No budget lines', view: 'budget' }
      if (t.committed > 0) return { ok: false, text: `${money(t.committed)} committed but not yet spent`, view: 'budget' }
      return { ok: t.state !== 'over', text: t.state === 'over' ? `Spent ${money(-t.remaining)} over budget` : 'Everything committed is spent', view: 'budget' }
    }
    case 'lessons': {
      const n = project.lessons?.length ?? 0
      return { ok: n > 0, text: n ? `${plural(n, 'lesson')} logged` : 'No lessons logged yet', view: 'closeout' }
    }
  }
}


export interface ChecklistProgress {
  done: number
  total: number
}

export function checklistProgress(project: Project): ChecklistProgress {
  const list = checklistOf(project)
  return { done: list.filter((i) => i.done).length, total: list.length }
}

/** Closes the project on `on`, with a closing note. The checklist needn't be finished. */
export function closeProject(project: Project, on: ISODate, summary: string): Closeout {
  const note = summary.trim()
  const { summary: _old, ...rest } = withChecklist(project, checklistOf(project))
  return { ...rest, closed: on, ...(note ? { summary: note } : {}) }
}

/** Reopens a closed project, keeping the checklist and closing note. */
export function reopenProject(project: Project): Closeout {
  const { closed: _closed, ...rest } = withChecklist(project, checklistOf(project))
  return rest
}

export const isClosed = (project: Project) => !!project.closeout?.closed

// ---------------------------------------------------------------------------
// Final variance

/** Every baseline the project keeps: the one in use first, then the others. */
export function baselinesOf(project: Project): Baseline[] {
  return [...(project.baseline ? [project.baseline] : []), ...(project.savedBaselines ?? [])]
}

export interface TaskVariance {
  task: Task
  /** Working days the finish moved: positive is later. */
  finish: number
  was: { start: ISODate; end: ISODate }
}

export interface FinalVariance {
  /** First start and last finish now, by day number. */
  start: number
  end: number
  /** The same tasks' first start and last finish in the baseline. */
  planned: [number, number] | null
  /** Working days the start and finish moved from the baseline: positive is later. */
  startSlip: number | null
  finishSlip: number | null
  /** Working days from start to finish, now and in the baseline. */
  duration: number
  plannedDuration: number | null
  /** Lowest-level tasks compared with the baseline: late, on time, early, and not in the baseline. */
  late: number
  onTime: number
  early: number
  added: number
  /** Tasks finishing latest against the baseline, worst first. */
  slips: TaskVariance[]
  /** Every milestone in the baseline, by date. */
  milestones: TaskVariance[]
  /** Lowest-level tasks not yet 100% complete. */
  unfinished: number
  budget: BudgetTotals | null
  /** Approved change requests: how many, and what they added. */
  approvedChanges: { count: number; cost: number; days: number }
}

/**
 * How the project finished against a baseline: start and finish dates,
 * duration, which tasks and milestones moved, the budget and the approved
 * changes that explain some of it. Null when the plan has no dated tasks.
 */
export function finalVariance(project: Project, baseline: Baseline | undefined, slipLimit = 5): FinalVariance | null {
  const leaves = workTasks(project)
  if (!leaves.length) return null
  const cal = calendarOf(project)
  const start = Math.min(...leaves.map((t) => toDay(t.start)))
  const end = Math.max(...leaves.map((t) => toDay(t.end)))
  const compared: TaskVariance[] = []
  let added = 0
  for (const task of leaves) {
    const was = baseline?.tasks[task.id]
    if (!was) { added++; continue }
    compared.push({ task, was, finish: workdayOffset(toDay(was.end), toDay(task.end), cal) })
  }
  const planned: [number, number] | null = compared.length
    ? [Math.min(...compared.map((c) => toDay(c.was.start))), Math.max(...compared.map((c) => toDay(c.was.end)))]
    : null
  const milestones = project.tasks
    .filter((t) => t.milestone && baseline?.tasks[t.id])
    .map((task) => {
      const was = baseline!.tasks[task.id]
      return { task, was, finish: workdayOffset(toDay(was.end), toDay(task.end), cal) }
    })
    .sort((a, b) => toDay(a.task.end) - toDay(b.task.end))
  const approved = changeTotals(project.changes).approved
  return {
    start,
    end,
    planned,
    startSlip: planned ? workdayOffset(planned[0], start, cal) : null,
    finishSlip: planned ? workdayOffset(planned[1], end, cal) : null,
    duration: workdaysBetween(start, end, cal),
    plannedDuration: planned ? workdaysBetween(planned[0], planned[1], cal) : null,
    late: compared.filter((c) => c.finish > 0).length,
    onTime: compared.filter((c) => c.finish === 0).length,
    early: compared.filter((c) => c.finish < 0).length,
    added,
    slips: compared.filter((c) => c.finish > 0).sort((a, b) => b.finish - a.finish).slice(0, slipLimit),
    milestones,
    unfinished: leaves.filter((t) => t.progress < 100).length,
    budget: project.budget?.length ? projectBudget(project).totals : null,
    approvedChanges: { count: approved.count, cost: approved.cost, days: approved.days },
  }
}

/** `12 working days`, `1 working day`. */
export const workdaysText = (n: number) => plural(n, 'working day')

// ---------------------------------------------------------------------------
// Lessons learned

export const lessonKindName = (kind: LessonKind) => LESSON_KINDS.find(([k]) => k === kind)?.[1] ?? 'To improve'
export const areaName = (area: LessonArea) => LESSON_AREAS.find(([a]) => a === area)?.[1] ?? 'Process'

/** Newest first, then by area. */
export function orderLessons(lessons: Lesson[] = []): Lesson[] {
  const rank = (a: LessonArea) => LESSON_AREAS.findIndex(([x]) => x === a)
  return [...lessons].sort((a, b) => toDay(b.logged) - toDay(a.logged) || rank(a.area) - rank(b.area))
}

export interface LessonTally {
  area: LessonArea
  keep: number
  change: number
}

/** How many lessons fall in each area, most first. Areas with none are left out. */
export function tallyLessons(lessons: Lesson[]): LessonTally[] {
  return LESSON_AREAS
    .map(([area]) => ({
      area,
      keep: lessons.filter((l) => l.area === area && l.kind === 'keep').length,
      change: lessons.filter((l) => l.area === area && l.kind === 'change').length,
    }))
    .filter((t) => t.keep + t.change > 0)
    .sort((a, b) => b.keep + b.change - (a.keep + a.change) || b.change - a.change)
}

export interface ProgramLesson {
  project: Project
  lesson: Lesson
}

export interface ProgramCloseout {
  project: Project
  closed?: ISODate
  checklist: ChecklistProgress
  /** Finish against the baseline in use, in working days, or null without one. */
  finishSlip: number | null
  lessons: number
}

export interface ProgramLessons {
  lessons: ProgramLesson[]
  /** Areas across every project, with how many projects raised each. */
  areas: (LessonTally & { projects: number })[]
  projects: ProgramCloseout[]
}

/** Every project's lessons together, the areas they cluster in, and where each project is with closing. */
export function programLessons(state: AppState): ProgramLessons {
  const lessons = state.projects
    .flatMap((project) => orderLessons(project.lessons).map((lesson) => ({ project, lesson })))
    .sort((a, b) => toDay(b.lesson.logged) - toDay(a.lesson.logged))
  const areas = tallyLessons(lessons.map((l) => l.lesson)).map((t) => ({
    ...t,
    projects: new Set(lessons.filter((l) => l.lesson.area === t.area).map((l) => l.project.id)).size,
  }))
  const projects = state.projects.map((project) => ({
    project,
    ...(project.closeout?.closed ? { closed: project.closeout.closed } : {}),
    checklist: checklistProgress(project),
    finishSlip: finalVariance(project, project.baseline)?.finishSlip ?? null,
    lessons: project.lessons?.length ?? 0,
  }))
  return { lessons, areas, projects }
}
