import type { CustomHoliday, WorkWeek } from './calendar'

/** A calendar date stored as `YYYY-MM-DD`. */
export type ISODate = string

export type View = 'dashboard' | 'gantt' | 'board' | 'risks' | 'stakeholders' | 'raci' | 'budget' | 'changes' | 'closeout' | 'calendar'
export type Zoom = 'day' | 'week' | 'month'
export type Status = 'backlog' | 'todo' | 'doing' | 'done'
export type Priority = 'low' | 'medium' | 'high' | 'urgent'
export type TicketType = 'task' | 'feature' | 'bug' | 'chore'

/**
 * How a successor is tied to its predecessor, as in Microsoft Project:
 * FS finish-to-start, SS start-to-start, FF finish-to-finish, SF start-to-finish.
 */
export type LinkType = 'FS' | 'SS' | 'FF' | 'SF'

export interface Dependency {
  /** Id of the predecessor task. */
  id: string
  type: LinkType
  /** Days of lag (positive) or lead (negative). */
  lag: number
}

/**
 * Tasks form a two-level outline. A task with no `parentId` is a parent task
 * (a deliverable or milestone); a task with a `parentId` is a subtask. When a
 * parent has subtasks, its dates and progress are rolled up from them.
 */
export interface Task {
  id: string
  name: string
  start: ISODate
  end: ISODate
  /** 0 to 100. */
  progress: number
  /** Predecessors this task waits on. */
  deps: Dependency[]
  /** Id of the parent task, or `''` for a top-level task. */
  parentId: string
  /** Person responsible, mainly for subtasks. Several people are separated by commas. */
  assignee: string
  milestone?: boolean
  /** Subtasks hidden in the outline. */
  collapsed?: boolean
  notes?: string
  /**
   * A start set by hand on a task that has predecessors. It works like
   * Microsoft Project's "start no earlier than": links can push the task
   * later, but don't pull it earlier than this.
   */
  pin?: ISODate
  /**
   * The status picked in the Status column. Complete isn't stored: it is
   * 100% complete. Without one, the status follows the dates and % complete
   * (see `workStatus`).
   */
  status?: 'not-started' | 'scheduled' | 'in-progress' | 'on-hold'
  /**
   * Milestones in other projects of the program that this task waits on. The
   * task can't start until the day after each one (plus `lag` working days).
   * On a parent task the link holds back every subtask.
   */
  waitsOn?: CrossLink[]
}

/** A link from a milestone in another project of the same program (finish to start). */
export interface CrossLink {
  /** Id of the other project. */
  project: string
  /** Id of the milestone (or task) in that project. */
  task: string
  /** Working days of lag (positive) or lead (negative), on the waiting task's calendar. */
  lag: number
}

export interface Ticket {
  id: string
  /** Sequential number within the project, shown as `KEY-num`. */
  num: number
  title: string
  status: Status
  priority: Priority
  type: TicketType
  /** Id of the plan task this ticket belongs to, or `''`. */
  taskId: string
  /** Due date, or `''`. */
  due: ISODate
  description: string
  created: ISODate
}

export type Impact = 'low' | 'medium' | 'high'
/**
 * The four kinds of entry in the RAID log. A risk might happen; an issue
 * already has; an assumption is taken as true for planning and might prove
 * wrong; a decision records a choice that was made.
 */
export type RiskKind = 'risk' | 'assumption' | 'issue' | 'decision' | 'dependency'

/** An entry in the RAID log (risks, assumptions, issues, decisions and dependencies). Named Risk for older saves. */
export interface Risk {
  id: string
  name: string
  kind: RiskKind
  impact: Impact
  /**
   * Chance it happens, 0 to 100. An issue that has already happened is 100. For
   * an assumption, the chance it proves wrong. Decisions don't use it.
   */
  likelihood: number
  notes: string
  /**
   * The one date that matters for its type: decide by (decision), needed by
   * (dependency), resolve by (issue), watch from (risk) or check by
   * (assumption). See `raidDates`.
   */
  due?: ISODate
  /**
   * For a dependency, the plan task that waits on it. With no `due` of its
   * own, the dependency is needed by that task's start.
   */
  task?: string
  /** The day it was logged, for entries made since the log kept history. */
  logged?: ISODate
  /** The day it was closed out. Closed entries stay in the log, hidden by default. */
  closed?: ISODate
  /** How it was resolved or why it no longer applies. */
  resolution?: string
  /** Changes to type, impact, likelihood, date and name, and closing or reopening, oldest first. */
  history?: RiskChange[]
}

/** One change in a risk's history. `from`/`to` are display text, e.g. `Medium` → `High`. */
export interface RiskChange {
  on: ISODate
  field: 'name' | 'kind' | 'impact' | 'likelihood' | 'due' | 'closed' | 'reopened'
  from?: string
  to?: string
}

/**
 * Someone with a stake in the project: who they are, how much they matter,
 * what they own, and which tasks and milestones affect them. Links point at
 * plan tasks; a link to a parent task covers its subtasks.
 */
export interface Stakeholder {
  id: string
  name: string
  /** Job title or part they play, e.g. `Product owner`. */
  role: string
  /** Email, phone or team channel. */
  contact: string
  /** How much they can change the project's course. */
  influence: Impact
  /** How much the outcome matters to them. */
  interest: Impact
  /** Tasks and milestones they are accountable for. */
  owns: string[]
  /** Tasks and milestones whose changes or completion they need to hear about. */
  affectedBy: string[]
  /** Things they own that aren't plan tasks, such as a budget or a system. Typed in, one per entry. */
  ownsOther?: string[]
  /** Things outside the plan that affect them, such as a policy change or a vendor contract. */
  affectedOther?: string[]
  notes: string
}

/** A letter in the RACI matrix: Responsible, Accountable, Consulted or Informed. */
export type RaciCode = 'R' | 'A' | 'C' | 'I'

/**
 * A row of the RACI matrix: a task or deliverable from the plan (`task`), or
 * an activity typed in (`name`), such as `Approve budget`.
 */
export interface RaciRow {
  id: string
  /** Id of the plan task. Its name shows, and follows renames. */
  task?: string
  /** The typed activity, for a row that isn't a plan task. */
  name?: string
  /** Letters by column (role) id. Blank cells are left out. */
  cells?: Record<string, RaciCode>
}

/**
 * A column of the RACI matrix: someone from the stakeholder register
 * (`stakeholder`), or a name or role typed in (`name`), such as `Legal`.
 */
export interface RaciRole {
  id: string
  /** Id of the stakeholder. Their name shows, and follows renames. */
  stakeholder?: string
  /** The typed name or role, for a column that isn't in the register. */
  name?: string
}

/** Who is Responsible, Accountable, Consulted and Informed for each activity. Filled in by hand. */
export interface Raci {
  rows: RaciRow[]
  roles: RaciRole[]
}

/**
 * One line of a project's budget, tracked against an IO (internal order) or
 * PO (purchase order) number. When one number funds several projects, each
 * project has its own line for its share, and the program view adds them up.
 */
export interface BudgetLine {
  id: string
  /** The IO or PO number, e.g. `PO-40218`. Lines are matched across projects by it. */
  ref: string
  kind: 'io' | 'po'
  /** Vendor, supplier or what the money is for. */
  vendor: string
  /** The amount approved for this project on this number. */
  approved: number
  /** Raised but not yet invoiced or paid: open PO value, accruals. */
  committed: number
  /** Actuals: invoiced or paid. */
  spent: number
  /** Plan tasks the money pays for. A parent task covers its subtasks. */
  tasks?: string[]
  notes?: string
}

export type ChangeKind = 'scope' | 'schedule' | 'budget'
export type ChangeStatus = 'proposed' | 'approved' | 'rejected'

/**
 * A change request: a proposed change to scope, schedule or budget, with
 * what it would cost and how far it would move the finish, and the decision
 * on it. Approved changes explain why the baseline or the budget moved.
 */
export interface ChangeRequest {
  id: string
  /** Shown as `CR<num>`. Handed out in order and never reused. */
  num: number
  title: string
  kind: ChangeKind
  description: string
  /** Who asked for it. */
  requester: string
  /** The day it was raised. */
  raised: ISODate
  /** Extra cost if approved, in dollars. Negative for a saving. */
  cost: number
  /** Working days the finish moves if approved. Negative brings it in. */
  days: number
  status: ChangeStatus
  /** The day it was approved or rejected. */
  decided?: ISODate
  /** Who approved or rejected it. */
  decidedBy?: string
  /** Why it was approved or rejected, or any conditions. */
  decision?: string
  /** Plan tasks it affects. */
  tasks?: string[]
  /** The budget line (by id) the cost would go to. */
  line?: string
  /** What approving it changed, kept as a record. */
  applied?: { baseline?: string; budget?: { line: string; ref: string; amount: number } }
  /** Raised, edits to the impact, and each decision, oldest first. */
  history?: ChangeEvent[]
}

/** One entry in a change request's history. `from`/`to` are display text. */
export interface ChangeEvent {
  on: ISODate
  field: 'raised' | 'title' | 'kind' | 'cost' | 'days' | 'status'
  from?: string
  to?: string
  /** Who decided, for a change of status. */
  by?: string
}

/** One step on the project closure checklist. */
export interface CloseItem {
  id: string
  text: string
  /** The day it was ticked off. */
  done?: ISODate
  /** A standard step whose state the app can see, e.g. open tickets. See `closeout`. */
  check?: CloseCheck
}

/** Standard closure steps the app can check against the project's own data. */
export type CloseCheck = 'deliverables' | 'tickets' | 'raid' | 'changes' | 'budget' | 'lessons'

/** Closing the project: the closure checklist, and when and how it closed. */
export interface Closeout {
  checklist: CloseItem[]
  /** The day the project was closed. Absent while it is still running. */
  closed?: ISODate
  /** A closing note: the outcome, what was handed over and to whom. */
  summary?: string
}

export type LessonKind = 'keep' | 'change'
export type LessonArea = 'schedule' | 'budget' | 'scope' | 'quality' | 'people' | 'communication' | 'vendors' | 'process' | 'tools'

/**
 * A lesson learned: something to repeat (`keep`) or do differently next time
 * (`change`). Logged during the project or at close-out, and rolled up across
 * the program.
 */
export interface Lesson {
  id: string
  /** What happened, in a line. */
  title: string
  kind: LessonKind
  area: LessonArea
  /** The detail: what happened and why. */
  detail: string
  /** What to do next time. */
  action: string
  /** Who raised it. */
  by: string
  logged: ISODate
}

/** The plan as it was when you saved a baseline, to measure slippage against. */
export interface Baseline {
  /** Set once a project keeps more than one baseline. */
  id?: string
  /** e.g. `Original plan`. Unnamed baselines show as `Baseline`. */
  name?: string
  /** The day it was saved. */
  saved: ISODate
  /** Each task's dates at the time, by task id. Tasks added since have none. */
  tasks: Record<string, { start: ISODate; end: ISODate }>
}

export interface Project {
  id: string
  name: string
  /** Ticket prefix, e.g. `WEB`. */
  key: string
  description: string
  tasks: Task[]
  tickets: Ticket[]
  risks: Risk[]
  /** Last ticket number handed out. */
  seq: number
  view: View
  zoom: Zoom
  /** Whether durations skip weekends (the default) or count every day. */
  workWeek: WorkWeek
  /** Whether US federal holidays (on their observed dates) are non-working days. Off when absent. */
  usHolidays?: boolean
  /** The user's own days off, counted whether or not US holidays are on. */
  customHolidays?: CustomHoliday[]
  /** The baseline the plan is compared against. */
  baseline?: Baseline
  /** Other baselines kept to switch to, e.g. the original plan after a re-plan. */
  savedBaselines?: Baseline[]
  /** The stakeholder register. Absent until the first one is added. */
  stakeholders?: Stakeholder[]
  /** The RACI matrix. Absent until the first row or column is added. */
  raci?: Raci
  /** Budget lines by IO/PO number. Absent until the first one is added. */
  budget?: BudgetLine[]
  /** The change request log. Absent until the first one is raised. */
  changes?: ChangeRequest[]
  /** The closure checklist and closing date. Absent until the checklist is first changed. */
  closeout?: Closeout
  /** The lessons learned log. Absent until the first lesson is logged. */
  lessons?: Lesson[]
}

export type ProgramView = 'dashboard' | 'timeline' | 'dependencies' | 'budget' | 'lessons'

/**
 * The file as a whole is the program: every project in it belongs. The
 * program view only appears once there are two or more projects.
 */
export interface Program {
  /** Shown in the sidebar and on reports. `Program` when blank. */
  name: string
  /** Whether the program view is showing instead of a project. */
  open?: boolean
  view?: ProgramView
}

/** A task in a template: where it sits and how long it takes, in working days from the project start. */
export interface TemplateTask {
  id: string
  name: string
  /** Working days from the project's start to this task's start. */
  offset: number
  /** Length in working days; 0 for a milestone. */
  days: number
  deps: Dependency[]
  parentId: string
  /** A person or a role, e.g. `Project manager`. */
  assignee: string
  milestone?: boolean
  notes?: string
  /** Started later than its links allow, so keep that gap in new projects. */
  pinned?: boolean
}

/** A saved plan structure to start new projects from, e.g. a standard rollout. */
export interface ProjectTemplate {
  id: string
  name: string
  description: string
  /** The working week new projects get. */
  workWeek: WorkWeek
  tasks: TemplateTask[]
  /** Standard RAID items, open and undated. */
  risks?: Pick<Risk, 'name' | 'kind' | 'impact' | 'likelihood' | 'notes'>[]
  /** Standard stakeholders or roles, linked to template tasks by id. */
  stakeholders?: Omit<Stakeholder, 'id' | 'contact'>[]
  /**
   * The RACI matrix's rows and letters. Rows point at template tasks by id;
   * columns are roles (typed names), never people from the register.
   */
  raci?: Raci
  /** The day it was saved. Absent on the built-in templates. */
  saved?: ISODate
}

export interface AppState {
  v: 3
  current: string | undefined
  projects: Project[]
  /** Absent until the program is named or opened. */
  program?: Program
  /** Templates saved from projects. Kept with the data, so they travel with the file. */
  templates?: ProjectTemplate[]
  /** What changed, when and by whom, oldest first. Undo doesn't remove entries: it adds one. */
  audit?: AuditEntry[]
}

/** The kinds of thing the audit trail records changes to. */
export type AuditKind = 'program' | 'project' | 'task' | 'ticket' | 'raid' | 'stakeholder' | 'raciRow' | 'raciRole' | 'budget' | 'change'

/** One field that changed, as display text. A missing `from` or `to` means it was blank. */
export interface AuditField {
  field: string
  from?: string
  to?: string
}

/** One thing added, deleted or edited. */
export interface AuditChange {
  kind: AuditKind
  id: string
  /** Its name at the time, e.g. `Design review` or `WEB-5 Old blog URLs return 404`. */
  name: string
  op: 'added' | 'deleted' | 'edited'
  fields?: AuditField[]
  /** The project it is in, when that isn't the entry's project (a knock-on in another project). */
  project?: string
}

/** One step in the audit trail: everything one action changed. */
export interface AuditEntry {
  id: string
  /** When, as an ISO timestamp. */
  at: string
  /** The name set in History, if any. */
  by?: string
  /** Id and name (at the time) of the project the change was made in. */
  project?: string
  projectName?: string
  changes: AuditChange[]
  /** Changes left out of `changes` to keep the entry short. */
  more?: number
  /** Set when the step undid or redid earlier changes. */
  undo?: 'undo' | 'redo'
  /** How many steps were undone or redone at once. */
  steps?: number
}

export const STATUSES: ReadonlyArray<readonly [Status, string]> = [
  ['backlog', 'Backlog'],
  ['todo', 'To do'],
  ['doing', 'In progress'],
  ['done', 'Done'],
]
export const PRIORITIES: readonly Priority[] = ['low', 'medium', 'high', 'urgent']
export const TICKET_TYPES: readonly TicketType[] = ['task', 'feature', 'bug', 'chore']
export const LINK_TYPES: ReadonlyArray<readonly [LinkType, string]> = [
  ['FS', 'Finish to start'],
  ['SS', 'Start to start'],
  ['FF', 'Finish to finish'],
  ['SF', 'Start to finish'],
]
export const IMPACTS: ReadonlyArray<readonly [Impact, string]> = [
  ['low', 'Low'],
  ['medium', 'Med'],
  ['high', 'High'],
]
/** RAID order: the order the types are listed and sorted in. */
export const RISK_KINDS: ReadonlyArray<readonly [RiskKind, string]> = [
  ['risk', 'Risk'],
  ['assumption', 'Assumption'],
  ['issue', 'Issue'],
  ['decision', 'Decision'],
  ['dependency', 'Dependency'],
]
export const BUDGET_KINDS: ReadonlyArray<readonly [BudgetLine['kind'], string]> = [
  ['po', 'PO'],
  ['io', 'IO'],
]
export const CHANGE_KINDS: ReadonlyArray<readonly [ChangeKind, string]> = [
  ['scope', 'Scope'],
  ['schedule', 'Schedule'],
  ['budget', 'Budget'],
]
export const CHANGE_STATUSES: ReadonlyArray<readonly [ChangeStatus, string]> = [
  ['proposed', 'Proposed'],
  ['approved', 'Approved'],
  ['rejected', 'Rejected'],
]
export const ZOOMS: readonly Zoom[] = ['day', 'week', 'month']
export const LESSON_KINDS: ReadonlyArray<readonly [LessonKind, string]> = [
  ['keep', 'Went well'],
  ['change', 'To improve'],
]
export const LESSON_AREAS: ReadonlyArray<readonly [LessonArea, string]> = [
  ['schedule', 'Schedule'],
  ['budget', 'Budget'],
  ['scope', 'Scope'],
  ['quality', 'Quality'],
  ['people', 'People and resourcing'],
  ['communication', 'Communication'],
  ['vendors', 'Vendors'],
  ['process', 'Process'],
  ['tools', 'Tools'],
]
