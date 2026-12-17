import { closeRisk, editRisk, reopenRisk } from '../lib/riskHistory'
import { tidyStatus } from '../lib/workStatus'
import { fromDay, toDay } from '../lib/dates'
import { addWorkdays, calendarOf, snapWorkday } from '../lib/calendar'
import type { Calendar, CustomHoliday, WorkWeek } from '../lib/calendar'
import { takeBaseline } from '../lib/baseline'
import { childrenOf, duration, placeAt, schedule, shiftTree, withoutPin } from '../lib/plan'
import { linkProgram } from '../lib/program'
import { keepLinks } from '../lib/stakeholders'
import { detachGone, hasRaci } from '../lib/raci'
import { keepBudgetLinks } from '../lib/budget'
import { decideChange, editChange, keepChangeLinks, raiseChange } from '../lib/changes'
import type { Decision } from '../lib/changes'
import type { AppState, Raci, Baseline, ProjectTemplate, BudgetLine, ChangeRequest, Closeout, Lesson, CrossLink, Dependency, Project, ProgramView, Risk, Stakeholder, Status, Task, Ticket, View, Zoom } from '../lib/types'

export type Action =
  | { type: 'selectProject'; id: string }
  /** Shows the program view (every project in the file) instead of one project. */
  | { type: 'openProgram'; view?: ProgramView }
  | { type: 'renameProgram'; name: string }
  /** Sets how much of a full day someone can work (percent); 100 clears it. */
  | { type: 'setView'; view: View }
  | { type: 'setZoom'; zoom: Zoom }
  | { type: 'createProject'; project: Pick<Project, 'id' | 'name' | 'key' | 'description'> & Partial<Pick<Project, 'workWeek'>> }
  /** Adds a whole project, e.g. one laid out from a template, and opens it. */
  | { type: 'addProject'; project: Project }
  /** Saves a template, or replaces the one with the same id. */
  | { type: 'saveTemplate'; template: ProjectTemplate }
  | { type: 'deleteTemplate'; id: string }
  | { type: 'updateProject'; patch: Pick<Project, 'name' | 'key' | 'description'> }
  | { type: 'deleteProject' }
  | { type: 'saveTask'; task: Task; successors?: Dependency[] }
  /** Inline edits. A new start keeps the task's length; `days` sets the length in working days. */
  | { type: 'updateTask'; id: string; patch: Partial<Omit<Task, 'id'>> & { days?: number } }
  | { type: 'setWorkWeek'; workWeek: WorkWeek }
  | { type: 'setHolidays'; usHolidays?: boolean; customHolidays?: CustomHoliday[] }
  | { type: 'moveTask'; id: string; by: -1 | 1 }
  /**
   * Drag to reorder: puts the task before `before` (or last) among the tasks
   * of `parentId`. A parent moves with its subtasks.
   */
  | { type: 'reorderTask'; id: string; parentId: string; before: string | null }
  | { type: 'indentTask'; id: string }
  | { type: 'outdentTask'; id: string }
  | { type: 'toggleCollapse'; id: string }
  | { type: 'addLink'; from: string; to: string; link?: Omit<Dependency, 'id'> }
  | { type: 'shiftTask'; id: string; start: number; end: number }
  | { type: 'deleteTask'; id: string }
  /** Drops a start set by hand so the task follows its predecessors again. */
  | { type: 'unpinTask'; id: string }
  | { type: 'addRisk'; risk: Risk }
  /** `on` (today) records the edit in the risk's history; pastes and imports leave it out. */
  | { type: 'updateRisk'; id: string; patch: Partial<Omit<Risk, 'id'>>; on?: string }
  | { type: 'closeRisk'; id: string; on: string; resolution: string }
  | { type: 'reopenRisk'; id: string; on: string }
  | { type: 'deleteRisk'; id: string }
  | { type: 'reorderRisk'; id: string; before: string | null }
  /** Adds a stakeholder, or replaces the one with the same id. */
  | { type: 'saveStakeholder'; stakeholder: Stakeholder }
  | { type: 'deleteStakeholder'; id: string }
  /** Replaces the RACI matrix; an empty one is removed. See `lib/raci` for the edits. */
  | { type: 'setRaci'; raci: Raci }
  /** Adds a budget line, or replaces the one with the same id. */
  | { type: 'saveBudgetLine'; line: BudgetLine }
  | { type: 'deleteBudgetLine'; id: string }
  /** Raises a change request, or saves edits to one (recorded in its history on `on`, today). */
  | { type: 'saveChange'; change: ChangeRequest; on: string }
  | { type: 'deleteChange'; id: string }
  /** Approves, rejects or reopens a change request, optionally raising its budget line and saving a new baseline. */
  | ({ type: 'decideChange' } & Decision)
  /** Saves the closure checklist, and closes or reopens the project. */
  | { type: 'saveCloseout'; closeout: Closeout }
  /** Adds a lesson learned, or replaces the one with the same id. */
  | { type: 'saveLesson'; lesson: Lesson }
  | { type: 'deleteLesson'; id: string }
  | { type: 'saveTicket'; ticket: Ticket }
  | { type: 'setTicketStatus'; id: string; status: Status }
  | { type: 'deleteTicket'; id: string }
  /** Marks every open ticket on a task (and its subtasks) done. */
  | { type: 'closeTaskTickets'; taskId: string }
  /** Updates the baseline in use to today's plan, keeping its name. */
  | { type: 'setBaseline'; saved: string }
  /** Removes the baseline in use. */
  | { type: 'clearBaseline' }
  /** Saves a new baseline and compares against it, keeping the old one. `archiveId` names the old one if it has no id yet. */
  | { type: 'saveBaseline'; saved: string; id: string; name: string; archiveId: string }
  /** Compares against a kept baseline instead, keeping the one in use. */
  | { type: 'useBaseline'; id: string }
  | { type: 'renameBaseline'; id: string; name: string }
  | { type: 'deleteSavedBaseline'; id: string }
  | { type: 'replaceAll'; state: AppState }
  /** Adds tasks and risks read from a spreadsheet to the end of the current project. */
  | { type: 'importItems'; tasks: Task[]; risks: Risk[]; tickets?: Omit<Ticket, 'num'>[]; budget?: BudgetLine[] }
  /** Several changes as one step, so a paste is undone in one go. */
  | { type: 'batch'; actions: Action[] }

export function currentProject(state: AppState): Project | undefined {
  return state.projects.find((p) => p.id === state.current) ?? state.projects[0]
}

/** Applies `fn` to the current project, leaving every other project untouched. */
function withCurrent(state: AppState, fn: (p: Project) => Project): AppState {
  const project = currentProject(state)
  if (!project) return state
  const next = fn(project)
  return next === project ? state : { ...state, projects: state.projects.map((p) => (p === project ? next : p)) }
}

/** Applies a change to the current project's tasks, then re-schedules the plan. */
function withTasks(state: AppState, fn: (tasks: Task[], week: Calendar) => Task[]): AppState {
  return withCurrent(state, (p) => {
    const cal = calendarOf(p)
    const tasks = fn(p.tasks, cal)
    return tasks === p.tasks ? p : { ...p, tasks: schedule(tasks, cal) }
  })
}

/**
 * Tickets drive the progress of the lowest-level task they belong to: the
 * share of its tickets that are done. Parents roll up from their subtasks.
 */
function syncProgress(p: Project, taskIds: (string | undefined)[]): Project {
  let tasks = p.tasks
  for (const id of new Set(taskIds)) {
    if (!id || childrenOf(tasks, id).length) continue
    const linked = p.tickets.filter((t) => t.taskId === id)
    const task = tasks.find((t) => t.id === id)
    if (!linked.length || !task) continue
    const progress = Math.round((linked.filter((t) => t.status === 'done').length * 100) / linked.length)
    if (progress !== task.progress) tasks = tasks.map((t) => (t.id === id ? tidyStatus({ ...t, progress }) : t))
  }
  return tasks === p.tasks ? p : { ...p, tasks: schedule(tasks, calendarOf(p)) }
}

/** Re-schedules a project's tasks on its (changed) calendar. */
function rescheduled(p: Project): Project {
  return { ...p, tasks: schedule(p.tasks, calendarOf(p)) }
}

/**
 * Moves a project onto a new calendar keeping each task's length in working
 * days, so a 5-day task over a holiday still takes 5 working days.
 */
function keepDurations(before: Project, after: Project): Project {
  const from = calendarOf(before)
  const to = calendarOf(after)
  const parents = new Set(before.tasks.map((t) => t.parentId).filter(Boolean))
  const tasks = before.tasks.map((t) => (parents.has(t.id) ? t : placeAt(t, toDay(t.start), to, 1, duration(t, from))))
  return { ...after, tasks: schedule(tasks, to) }
}

/** Rewrites which tasks wait on `id`. Each entry names a successor and how it is linked. */
function setSuccessors(tasks: Task[], id: string, successors: Dependency[]): Task[] {
  return tasks.map((t) => {
    if (t.id === id) return t
    const link = successors.find((s) => s.id === t.id)
    const kept = t.deps.filter((d) => d.id !== id)
    const deps = link ? [...kept, { id, type: link.type, lag: link.lag }] : kept
    const old = t.deps.find((d) => d.id === id)
    const same = link ? old?.type === link.type && old.lag === link.lag : !old
    return same ? t : withoutPin({ ...t, deps })
  })
}

const isParent = (tasks: Task[], id: string) => tasks.some((t) => t.parentId === id)

const sameLinks = (a: Dependency[], b: Dependency[]) =>
  a.length === b.length && a.every((d, i) => d.id === b[i].id && d.type === b[i].type && d.lag === b[i].lag)

const sameWaits = (a: CrossLink[] = [], b: CrossLink[] = []) =>
  a.length === b.length && a.every((l, i) => l.project === b[i].project && l.task === b[i].task && l.lag === b[i].lag)

/**
 * A start set by hand becomes a "start no earlier than" date on the task, or
 * on each subtask when it's a parent. `schedule()` drops it on tasks with no links.
 */
function pinStarts(tasks: Task[], id: string): Task[] {
  const group = isParent(tasks, id)
  return tasks.map((t) => ((group ? t.parentId === id : t.id === id) ? { ...t, pin: t.start } : t))
}

/** New or changed predecessors put a task (and a parent's subtasks) back on automatic. */
function unpinLinked(tasks: Task[], id: string): Task[] {
  return tasks.map((t) => (t.id === id || t.parentId === id ? withoutPin(t) : t))
}

/** Swaps two tasks' places in the array, which is what orders siblings in the outline. */
function swap(tasks: Task[], a: Task, b: Task): Task[] {
  return tasks.map((t) => (t === a ? b : t === b ? a : t))
}

/** Changes that can't move any dates, so the program needn't be re-scheduled. */
const VIEW_ONLY = new Set<Action['type']>(['selectProject', 'openProgram', 'renameProgram', 'setView', 'setZoom', 'toggleCollapse', 'saveCloseout', 'saveLesson', 'deleteLesson', 'saveTemplate', 'deleteTemplate', 'setRaci'])

/**
 * Applies one change, then re-schedules across projects: a task waiting on a
 * milestone in another project moves when that milestone does.
 */
export function reducer(state: AppState, action: Action): AppState {
  const next = apply(state, action)
  return next === state || VIEW_ONLY.has(action.type) || action.type === 'batch' ? next : linkProgram(next)
}

function apply(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'selectProject': {
      if (!state.projects.some((p) => p.id === action.id)) return state
      const program = state.program?.open ? { ...state.program, open: false } : state.program
      return state.current === action.id && program === state.program ? state : { ...state, current: action.id, ...(program ? { program } : {}) }
    }

    case 'openProgram': {
      const program = { name: '', ...state.program, open: true, ...(action.view ? { view: action.view } : {}) }
      return state.program?.open && (!action.view || action.view === state.program.view) ? state : { ...state, program }
    }

    case 'renameProgram': {
      const name = action.name.trim()
      return name === (state.program?.name ?? '') ? state : { ...state, program: { ...state.program, name } }
    }

    case 'setView':
      return withCurrent(state, (p) => ({ ...p, view: action.view }))

    case 'setZoom':
      return withCurrent(state, (p) => ({ ...p, zoom: action.zoom }))

    case 'createProject':
      return {
        ...state,
        ...(state.program?.open ? { program: { ...state.program, open: false } } : {}),
        current: action.project.id,
        projects: [...state.projects, { workWeek: 'weekdays', ...action.project, tasks: [], tickets: [], risks: [], seq: 0, view: 'gantt', zoom: 'day' }],
      }

    case 'addProject':
      return {
        ...state,
        ...(state.program?.open ? { program: { ...state.program, open: false } } : {}),
        current: action.project.id,
        projects: [...state.projects, action.project],
      }

    case 'saveTemplate': {
      const list = state.templates ?? []
      const t = action.template
      return { ...state, templates: list.some((x) => x.id === t.id) ? list.map((x) => (x.id === t.id ? t : x)) : [...list, t] }
    }

    case 'deleteTemplate': {
      if (!state.templates?.some((t) => t.id === action.id)) return state
      const templates = state.templates.filter((t) => t.id !== action.id)
      const { templates: _old, ...rest } = state
      return templates.length ? { ...state, templates } : rest
    }

    case 'updateProject':
      return withCurrent(state, (p) => ({ ...p, ...action.patch }))

    case 'deleteProject': {
      const project = currentProject(state)
      const projects = state.projects.filter((p) => p !== project)
      return { ...state, projects, current: projects[0]?.id }
    }

    case 'saveTask':
      return withTasks(state, (tasks, week) => {
        const task: Task = tidyStatus({ ...action.task, end: action.task.milestone ? action.task.start : action.task.end })
        const old = tasks.find((t) => t.id === task.id)
        if (action.successors) tasks = setSuccessors(tasks, task.id, action.successors)
        // A new subtask opens its parent so you can see it.
        if (!old) return [...tasks.map((t) => (t.id === task.parentId && t.collapsed ? { ...t, collapsed: false } : t)), task]
        const moved = task.start !== old.start
        // A parent's dates come from its subtasks: moving its start moves the whole group.
        if (isParent(tasks, task.id)) {
          tasks = shiftTree(tasks, task.id, toDay(task.start) - toDay(old.start), week)
          tasks = tasks.map((t) => (t.id === task.id ? { ...task, start: t.start, end: t.end, progress: t.progress } : t))
        } else {
          tasks = tasks.map((t) => (t.id === task.id ? task : t))
        }
        // A start typed in wins over the links; new links without a new start put the task back on automatic.
        if (moved) return pinStarts(tasks, task.id)
        return sameLinks(task.deps, old.deps) && sameWaits(task.waitsOn, old.waitsOn) ? tasks : unpinLinked(tasks, task.id)
      })

    case 'updateTask':
      return withTasks(state, (tasks, week) => {
        const old = tasks.find((t) => t.id === action.id)
        if (!old) return tasks
        const { start, end, days, ...rest } = action.patch
        const relinked = rest.deps && !sameLinks(rest.deps, old.deps)
        if (isParent(tasks, old.id)) {
          let moved = start ? pinStarts(shiftTree(tasks, old.id, toDay(start) - toDay(old.start), week), old.id) : tasks
          if (relinked) moved = unpinLinked(moved, old.id)
          return moved.map((t) => (t.id === old.id ? { ...t, ...rest } : t))
        }
        let next: Task = { ...old, ...rest }
        // A new start keeps the length, as in Microsoft Project.
        if (relinked) next = withoutPin(next)
        if (start) next = { ...placeAt(next, toDay(start), week), pin: start }
        if (end) next = { ...next, end: fromDay(Math.max(toDay(next.start), snapWorkday(toDay(end), -1, week))) }
        if (days) next = { ...next, end: fromDay(addWorkdays(toDay(next.start), Math.max(1, days) - 1, week)) }
        if (next.milestone) next = { ...next, end: next.start }
        if (next.pin && start) next = { ...next, pin: next.start }
        next = tidyStatus(next)
        return tasks.map((t) => (t.id === old.id ? next : t))
      })

    case 'setWorkWeek':
      return withCurrent(state, (p) =>
        p.workWeek === action.workWeek ? p : rescheduled({ ...p, workWeek: action.workWeek }))

    case 'setHolidays':
      return withCurrent(state, (p) => {
        const next = { ...p }
        if (action.usHolidays !== undefined) next.usHolidays = action.usHolidays
        if (action.customHolidays !== undefined) next.customHolidays = action.customHolidays
        const same = !!next.usHolidays === !!p.usHolidays && JSON.stringify(next.customHolidays ?? []) === JSON.stringify(p.customHolidays ?? [])
        return same ? p : keepDurations(p, next)
      })

    case 'moveTask':
      return withTasks(state, (tasks) => {
        const task = tasks.find((t) => t.id === action.id)
        if (!task) return tasks
        const siblings = tasks.filter((t) => t.parentId === task.parentId)
        const other = siblings[siblings.indexOf(task) + action.by]
        return other ? swap(tasks, task, other) : tasks
      })

    case 'reorderTask':
      return withTasks(state, (tasks) => {
        const task = tasks.find((t) => t.id === action.id)
        if (!task || action.before === task.id) return tasks
        // Parents stay top level, and subtasks only move into a parent's group.
        const parent = tasks.find((t) => t.id === action.parentId)
        if (isParent(tasks, task.id) ? action.parentId : action.parentId && (!parent || parent.parentId)) return tasks
        const rest = tasks.filter((t) => t !== task)
        const moved: Task = { ...task, parentId: action.parentId }
        const at = action.before ? rest.findIndex((t) => t.id === action.before) : -1
        const next = at < 0 ? [...rest, moved] : [...rest.slice(0, at), moved, ...rest.slice(at)]
        // A task that gains its first subtask this way becomes a parent.
        return next.map((t) => (t.id === action.parentId && (t.milestone || t.collapsed) ? { ...t, milestone: false, collapsed: false } : t))
      })

    case 'indentTask':
      return withTasks(state, (tasks) => {
        const task = tasks.find((t) => t.id === action.id)
        if (!task || task.parentId || isParent(tasks, task.id)) return tasks
        const tops = tasks.filter((t) => !t.parentId)
        const parent = tops[tops.indexOf(task) - 1]
        if (!parent) return tasks
        // Becomes the parent's last subtask, which keeps it in the same place on screen.
        const kids = childrenOf(tasks, parent.id)
        const firstSubtask = !kids.length
        const moved: Task = { ...task, parentId: parent.id }
        const rest = tasks.filter((t) => t !== task).map((t) =>
          t === parent && firstSubtask ? { ...t, milestone: false, collapsed: false } : t)
        return [...rest, moved]
      })

    case 'outdentTask':
      return withTasks(state, (tasks) => {
        const task = tasks.find((t) => t.id === action.id)
        if (!task?.parentId) return tasks
        // Lands right after its old parent's group.
        const rest = tasks.filter((t) => t !== task)
        const at = rest.findIndex((t) => t.id === task.parentId) + 1
        return [...rest.slice(0, at), { ...task, parentId: '' }, ...rest.slice(at)]
      })

    case 'toggleCollapse':
      return withCurrent(state, (p) => ({
        ...p,
        tasks: p.tasks.map((t) => (t.id === action.id ? { ...t, collapsed: !t.collapsed } : t)),
      }))

    case 'addLink':
      return withTasks(state, (tasks) => {
        const to = tasks.find((t) => t.id === action.to)
        if (!to || action.from === action.to || to.deps.some((d) => d.id === action.from)) return tasks
        const linked = tasks.map((t) => (t === to ? { ...t, deps: [...t.deps, { id: action.from, ...(action.link ?? { type: 'FS' as const, lag: 0 }) }] } : t))
        return unpinLinked(linked, action.to)
      })

    case 'shiftTask':
      return withTasks(state, (tasks, week) => {
        const task = tasks.find((t) => t.id === action.id)
        if (!task) return tasks
        // Dragging a bar sets its start by hand.
        if (isParent(tasks, task.id) || action.start === action.end) return pinStarts(shiftTree(tasks, task.id, action.start, week), task.id)
        // Resizing one end: snap it onto a working day in the direction it was dragged.
        return tasks.map((t) => {
          if (t.id !== action.id) return t
          const start = action.start ? snapWorkday(toDay(t.start) + action.start, action.start, week) : toDay(t.start)
          const end = action.end ? snapWorkday(toDay(t.end) + action.end, action.end, week) : toDay(t.end)
          // Never let a resize make the task end before it starts.
          if (!action.start) return { ...t, end: fromDay(Math.max(start, end)) }
          const s = fromDay(Math.min(start, end))
          return { ...t, start: s, pin: s }
        })
      })

    case 'deleteTask':
      return withCurrent(state, (p) => {
        const gone = new Set([action.id, ...childrenOf(p.tasks, action.id).map((t) => t.id)])
        return {
          ...p,
          tasks: schedule(p.tasks.filter((t) => !gone.has(t.id)).map((t) => ({ ...t, deps: t.deps.filter((d) => !gone.has(d.id)) })), calendarOf(p)),
          tickets: p.tickets.map((t) => (gone.has(t.taskId) ? { ...t, taskId: '' } : t)),
          ...(p.stakeholders ? { stakeholders: p.stakeholders.map((s) => keepLinks(s, new Set(p.tasks.map((t) => t.id).filter((id) => !gone.has(id))))) } : {}),
          ...(p.budget ? { budget: p.budget.map((l) => keepBudgetLinks(l, new Set(p.tasks.map((t) => t.id).filter((id) => !gone.has(id))))) } : {}),
          // RACI rows for deleted tasks stay, as typed activities, so their letters aren't lost.
          ...(p.raci ? { raci: detachGone(p.raci, p.tasks.filter((t) => !gone.has(t.id)), p.stakeholders ?? [], { tasks: p.tasks }) } : {}),
          ...(p.changes ? { changes: p.changes.map((c) => keepChangeLinks(c, new Set(p.tasks.map((t) => t.id).filter((id) => !gone.has(id))), new Set((p.budget ?? []).map((l) => l.id)))) } : {}),
        }
      })

    case 'saveStakeholder':
      return withCurrent(state, (p) => {
        const s = keepLinks(action.stakeholder, new Set(p.tasks.map((t) => t.id)))
        const list = p.stakeholders ?? []
        const stakeholders = list.some((x) => x.id === s.id) ? list.map((x) => (x.id === s.id ? s : x)) : [...list, s]
        return { ...p, stakeholders }
      })

    case 'deleteStakeholder':
      return withCurrent(state, (p) => {
        if (!p.stakeholders?.some((s) => s.id === action.id)) return p
        const stakeholders = p.stakeholders.filter((s) => s.id !== action.id)
        // Their RACI column stays, under their name, so the letters aren't lost.
        return { ...p, stakeholders, ...(p.raci ? { raci: detachGone(p.raci, p.tasks, stakeholders, { stakeholders: p.stakeholders }) } : {}) }
      })

    case 'setRaci':
      return withCurrent(state, (p) => {
        if (!p.raci && !hasRaci(action.raci)) return p
        const { raci: _old, ...rest } = p
        return hasRaci(action.raci) ? { ...p, raci: action.raci } : rest
      })

    case 'saveBudgetLine':
      return withCurrent(state, (p) => {
        const line = keepBudgetLinks(action.line, new Set(p.tasks.map((t) => t.id)))
        const list = p.budget ?? []
        const budget = list.some((x) => x.id === line.id) ? list.map((x) => (x.id === line.id ? line : x)) : [...list, line]
        // A renumbered line keeps the change requests that raised it pointing at its new number.
        const ref = line.ref.trim()
        const renamed = p.changes?.some((c) => c.applied?.budget?.line === line.id && c.applied.budget.ref !== ref)
        const changes = renamed
          ? p.changes!.map((c) => (c.applied?.budget?.line === line.id ? { ...c, applied: { ...c.applied, budget: { ...c.applied.budget, ref } } } : c))
          : p.changes
        return { ...p, budget, ...(renamed ? { changes } : {}) }
      })

    case 'deleteBudgetLine':
      return withCurrent(state, (p) => {
        if (!p.budget?.some((l) => l.id === action.id)) return p
        const budget = p.budget.filter((l) => l.id !== action.id)
        const lineIds = new Set(budget.map((l) => l.id))
        const taskIds = new Set(p.tasks.map((t) => t.id))
        return { ...p, budget, ...(p.changes ? { changes: p.changes.map((c) => keepChangeLinks(c, taskIds, lineIds)) } : {}) }
      })

    case 'saveChange':
      return withCurrent(state, (p) => {
        const c = keepChangeLinks(action.change, new Set(p.tasks.map((t) => t.id)), new Set((p.budget ?? []).map((l) => l.id)))
        const list = p.changes ?? []
        const old = list.find((x) => x.id === c.id)
        const changes = old ? list.map((x) => (x === old ? editChange(old, c, action.on) : x)) : [...list, raiseChange(c)]
        return { ...p, changes }
      })

    case 'deleteChange':
      return withCurrent(state, (p) => {
        if (!p.changes?.some((c) => c.id === action.id)) return p
        return { ...p, changes: p.changes.filter((c) => c.id !== action.id) }
      })

    case 'decideChange': {
      const { type: _type, ...decision } = action
      return withCurrent(state, (p) => decideChange(p, decision))
    }

    case 'saveCloseout':
      return withCurrent(state, (p) => ({ ...p, closeout: action.closeout }))

    case 'saveLesson':
      return withCurrent(state, (p) => {
        const list = p.lessons ?? []
        const lessons = list.some((l) => l.id === action.lesson.id) ? list.map((l) => (l.id === action.lesson.id ? action.lesson : l)) : [...list, action.lesson]
        return { ...p, lessons }
      })

    case 'deleteLesson':
      return withCurrent(state, (p) => {
        if (!p.lessons?.some((l) => l.id === action.id)) return p
        return { ...p, lessons: p.lessons.filter((l) => l.id !== action.id) }
      })

    case 'unpinTask':
      return withTasks(state, (tasks) => unpinLinked(tasks, action.id))

    case 'addRisk':
      return withCurrent(state, (p) => ({ ...p, risks: [...p.risks, action.risk] }))

    case 'updateRisk':
      return withCurrent(state, (p) => ({ ...p, risks: p.risks.map((r) => (r.id === action.id ? editRisk(r, action.patch, action.on) : r)) }))

    case 'closeRisk':
      return withCurrent(state, (p) => ({ ...p, risks: p.risks.map((r) => (r.id === action.id ? closeRisk(r, action.on, action.resolution) : r)) }))

    case 'reopenRisk':
      return withCurrent(state, (p) => ({ ...p, risks: p.risks.map((r) => (r.id === action.id ? reopenRisk(r, action.on) : r)) }))

    case 'reorderRisk':
      return withCurrent(state, (p) => {
        const risk = p.risks.find((r) => r.id === action.id)
        if (!risk || action.before === risk.id) return p
        const rest = p.risks.filter((r) => r !== risk)
        const at = action.before ? rest.findIndex((r) => r.id === action.before) : -1
        return { ...p, risks: at < 0 ? [...rest, risk] : [...rest.slice(0, at), risk, ...rest.slice(at)] }
      })

    case 'deleteRisk':
      return withCurrent(state, (p) => ({ ...p, risks: p.risks.filter((r) => r.id !== action.id) }))

    case 'saveTicket':
      return withCurrent(state, (p) => {
        const old = p.tickets.find((t) => t.id === action.ticket.id)
        if (old) {
          const tickets = p.tickets.map((t) => (t.id === action.ticket.id ? action.ticket : t))
          return syncProgress({ ...p, tickets }, [old.taskId, action.ticket.taskId])
        }
        const seq = p.seq + 1
        return syncProgress({ ...p, seq, tickets: [...p.tickets, { ...action.ticket, num: seq }] }, [action.ticket.taskId])
      })

    case 'setTicketStatus':
      return withCurrent(state, (p) => syncProgress({
        ...p,
        tickets: p.tickets.map((t) => (t.id === action.id ? { ...t, status: action.status } : t)),
      }, [p.tickets.find((t) => t.id === action.id)?.taskId]))

    case 'deleteTicket':
      return withCurrent(state, (p) => syncProgress(
        { ...p, tickets: p.tickets.filter((t) => t.id !== action.id) },
        [p.tickets.find((t) => t.id === action.id)?.taskId],
      ))

    case 'closeTaskTickets':
      return withCurrent(state, (p) => {
        const ids = new Set([action.taskId, ...childrenOf(p.tasks, action.taskId).map((t) => t.id)])
        if (!p.tickets.some((t) => ids.has(t.taskId) && t.status !== 'done')) return p
        const tickets = p.tickets.map((t) => (ids.has(t.taskId) && t.status !== 'done' ? { ...t, status: 'done' as const } : t))
        return syncProgress({ ...p, tickets }, [...ids])
      })

    case 'setBaseline':
      return withCurrent(state, (p) => {
        const { id, name } = p.baseline ?? {}
        return { ...p, baseline: { ...(id ? { id } : {}), ...(name ? { name } : {}), ...takeBaseline(p.tasks, action.saved) } }
      })

    case 'clearBaseline':
      return withCurrent(state, (p) => {
        if (!p.baseline) return p
        const { baseline: _baseline, ...rest } = p
        return rest
      })

    case 'saveBaseline':
      return withCurrent(state, (p) => {
        const baseline = { id: action.id, ...(action.name.trim() ? { name: action.name.trim() } : {}), ...takeBaseline(p.tasks, action.saved) }
        if (!p.baseline) return { ...p, baseline }
        const kept = { id: action.archiveId, ...p.baseline }
        return { ...p, baseline, savedBaselines: [kept, ...(p.savedBaselines ?? [])] }
      })

    case 'useBaseline':
      return withCurrent(state, (p) => {
        const next = p.savedBaselines?.find((b) => b.id === action.id)
        if (!next) return p
        const rest = p.savedBaselines!.filter((b) => b !== next)
        return { ...p, baseline: next, savedBaselines: p.baseline ? [p.baseline, ...rest] : rest }
      })

    case 'renameBaseline':
      return withCurrent(state, (p) => {
        // A lone baseline saved before baselines had ids is '' here.
        const rename = (b: Baseline) => {
          if ((b.id ?? '') !== action.id) return b
          const { name: _name, ...rest } = b
          return action.name.trim() ? { ...rest, name: action.name.trim() } : rest
        }
        return { ...p, ...(p.baseline ? { baseline: rename(p.baseline) } : {}), ...(p.savedBaselines ? { savedBaselines: p.savedBaselines.map(rename) } : {}) }
      })

    case 'deleteSavedBaseline':
      return withCurrent(state, (p) => {
        if (!p.savedBaselines?.some((b) => b.id === action.id)) return p
        const savedBaselines = p.savedBaselines.filter((b) => b.id !== action.id)
        if (savedBaselines.length) return { ...p, savedBaselines }
        const { savedBaselines: _gone, ...rest } = p
        return rest
      })

    case 'replaceAll':
      return action.state

    case 'importItems':
      return withCurrent(state, (p) => ({
        ...p,
        tasks: action.tasks.length ? schedule([...p.tasks, ...action.tasks], calendarOf(p)) : p.tasks,
        risks: [...p.risks, ...action.risks],
        // Imported tickets are numbered after the project's own. Task progress
        // is kept as in the file; tickets drive it from their next change.
        tickets: [...p.tickets, ...(action.tickets ?? []).map((t, i) => ({ ...t, num: p.seq + i + 1 }))],
        seq: p.seq + (action.tickets?.length ?? 0),
        ...(action.budget?.length ? { budget: [...(p.budget ?? []), ...action.budget] } : {}),
      }))

    case 'batch':
      return action.actions.reduce(reducer, state)
  }
}
