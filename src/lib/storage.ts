import { takeBaseline } from './baseline'
import { addWorkdays, calendarOf } from './calendar'
import type { CustomHoliday } from './calendar'
import { fromDay, isValidDate, toDay, today } from './dates'
import { keepManualStarts, schedule } from './plan'
import { IMPACTS, LINK_TYPES, RISK_KINDS, PRIORITIES, STATUSES, TICKET_TYPES, ZOOMS } from './types'
import { cleanOther, keepLinks } from './stakeholders'
import { keepBudgetLinks } from './budget'
import type { AppState, Baseline, BudgetLine, CrossLink, Dependency, Project, ProgramView, Risk, RiskChange, Stakeholder, Task, Ticket } from './types'
import { linkProgram } from './program'

/** Same key as the original single-file version, so saved data carries over (older shapes are upgraded on load). */
export const STORAGE_KEY = 'pmc.v1'

export function makeId(): string {
  return Math.random().toString(36).slice(2, 10)
}

export function seedState(todayDay = today()): AppState {
  const D = (offset: number) => fromDay(todayDay + offset)
  const id: Record<string, string> = Object.fromEntries(
    ['discovery', 'interviews', 'requirements', 'design', 'wireframes', 'visual', 'review', 'build', 'frontend', 'content', 'qa', 'launch']
      .map((k) => [k, makeId()]))
  const fs = (pred: string, lag = 0): Dependency => ({ id: id[pred], type: 'FS', lag })
  const t = (key: string, name: string, start: number, end: number, progress: number, extra: Partial<Task> = {}): Task =>
    ({ id: id[key], name, start: D(start), end: D(end), progress, deps: [], parentId: '', assignee: '', ...extra })
  const tasks: Task[] = schedule([
    t('discovery', 'Discovery', -12, -4, 0),
    t('interviews', 'Stakeholder interviews', -12, -8, 100, { parentId: id.discovery, assignee: 'Alex' }),
    t('requirements', 'Requirements document', -7, -4, 100, { parentId: id.discovery, assignee: 'Sam', deps: [fs('interviews')] }),
    t('design', 'Design', -3, 9, 0),
    t('wireframes', 'Wireframes', -3, 2, 70, { parentId: id.design, assignee: 'Priya', deps: [fs('requirements')] }),
    t('visual', 'Visual design', 0, 7, 20, { parentId: id.design, assignee: 'Priya', deps: [{ id: id.wireframes, type: 'SS', lag: 3 }] }),
    t('review', 'Design review', 8, 9, 0, { parentId: id.design, assignee: 'Sam', deps: [fs('visual')] }),
    t('build', 'Build', 10, 30, 0),
    t('frontend', 'Front end', 10, 24, 0, { parentId: id.build, assignee: 'Alex', deps: [fs('design')] }),
    t('content', 'Content migration', 12, 22, 10, { parentId: id.build, assignee: 'Jordan', deps: [{ id: id.frontend, type: 'SS', lag: 2 }] }),
    t('qa', 'QA & fixes', 25, 30, 0, { parentId: id.build, assignee: 'Sam', deps: [fs('frontend'), fs('content')] }),
    t('launch', 'Launch', 31, 31, 0, { milestone: true, deps: [fs('build')] }),
  ], 'weekdays')
  // The plan as first agreed: design ran two days long, and everything after slipped with it.
  const slipped = new Set(['visual', 'review', 'design', 'build', 'frontend', 'content', 'qa', 'launch'].map((k) => id[k]))
  const back = (d: string) => fromDay(addWorkdays(toDay(d), -2, 'weekdays'))
  const baseline = takeBaseline(tasks.map((x) => (slipped.has(x.id) ? { ...x, start: back(x.start), end: back(x.end) } : x)), D(-14))
  const ticket = (num: number, title: string, status: Ticket['status'], priority: Ticket['priority'], type: Ticket['type'], taskId: string, due?: number, description = ''): Ticket =>
    ({ id: makeId(), num, title, status, priority, type, taskId, due: due == null ? '' : D(due), description, created: D(-14) })
  const tickets: Ticket[] = [
    ticket(1, 'Interview three customers about checkout', 'done', 'medium', 'task', id.interviews),
    ticket(2, 'Mobile nav wireframe', 'doing', 'high', 'feature', id.wireframes, 1, 'Hamburger vs. bottom bar. Test both with two people.'),
    ticket(3, 'Pricing page wireframe', 'todo', 'medium', 'feature', id.wireframes, 2),
    ticket(4, 'Pick type and colour palette', 'todo', 'medium', 'task', id.visual, 5),
    ticket(5, 'Old blog URLs return 404', 'backlog', 'urgent', 'bug', id.content, 14, 'Need 301 redirects for /blog/YYYY/slug.'),
    ticket(6, 'Export product copy from old CMS', 'doing', 'low', 'chore', id.content, 13),
    ticket(7, 'Set up analytics events', 'backlog', 'low', 'task', id.frontend),
  ]
  const risk = (name: string, impact: Risk['impact'], likelihood: number, notes: string): Risk =>
    ({ id: makeId(), name, kind: likelihood >= 100 ? 'issue' : 'risk', impact, likelihood, notes })
  // Each entry's key date: when a risk could hit, when to check an assumption,
  // resolve an issue or make a decision. The dependency follows the start of
  // the task that waits on it.
  const risks: Risk[] = [
    { ...risk('Content owners are slow to sign off copy', 'high', 60, 'Migration can\'t finish without approved copy. Ask each owner for a named deputy.'), due: D(12) },
    { ...risk('Old blog URLs break on launch', 'medium', 40, 'Redirect map is in ticket WEB-5.'), due: D(31) },
    { ...risk('Front-end developer on leave for a week in October', 'medium', 100, 'Already confirmed, so this is an issue. Alex covers code review.'), due: D(9) },
    { ...risk('Product data from the old CMS exports cleanly', 'medium', 30, 'If it doesn\'t, product pages need a manual clean-up pass.'), kind: 'assumption', due: D(-1) },
    { ...risk('Big-bang launch or staged migration', 'high', 50, 'Morgan to decide before the design review. Staged is safer but means running both sites for a month.'), kind: 'decision', due: D(6) },
    { ...risk('New hosting account from IT', 'high', 50, 'Needed before the build can be deployed anywhere. IT have it in their queue; chase for a date.'), kind: 'dependency', task: id.qa },
  ]
  const person = (name: string, role: string, influence: Stakeholder['influence'], interest: Stakeholder['interest'], owns: string[], affectedBy: string[], notes = ''): Stakeholder =>
    ({ id: makeId(), name, role, contact: '', influence, interest, owns: owns.map((k) => id[k]), affectedBy: affectedBy.map((k) => id[k]), notes })
  const stakeholders: Stakeholder[] = [
    person('Morgan Reyes', 'Marketing director (sponsor)', 'high', 'high', ['launch'], ['design', 'build'], 'Signs off the launch date. Wants a weekly update.'),
    person('Casey Okafor', 'Head of content', 'medium', 'high', ['content'], ['requirements', 'launch'], 'Content owners report to Casey.'),
    person('Customer support team', 'Answers customer questions', 'low', 'high', [], ['qa', 'launch'], 'Needs a week\'s notice of launch to update help articles.'),
    person('IT operations', 'Hosting and DNS', 'high', 'low', ['qa'], ['launch']),
  ]
  // Funded by three POs and an internal order. QA contractors have gone over,
  // and the design studio is close to its limit.
  const line = (ref: string, kind: BudgetLine['kind'], vendor: string, approved: number, committed: number, spent: number, tasks: string[], notes = ''): BudgetLine =>
    ({ id: makeId(), ref, kind, vendor, approved, committed, spent, tasks: tasks.map((k) => id[k]), ...(notes ? { notes } : {}) })
  const budget: BudgetLine[] = [
    line('IO-7731', 'io', 'Internal content team time', 25000, 0, 11200, ['content'], 'Charged monthly from timesheets.'),
    line('PO-40218', 'po', 'Northwind Design Studio', 18000, 7000, 9500, ['design'], 'Wireframes and visual design. Final invoice due after the design review.'),
    line('PO-40237', 'po', 'Contoso Cloud hosting (year one)', 6000, 4800, 0, ['qa', 'launch']),
    line('PO-40251', 'po', 'Fabrikam QA contractors', 12000, 9000, 4200, ['qa'], 'Extra week of testing added after the design slip. Change request raised.'),
  ]
  return {
    v: 3,
    current: 'p1',
    projects: [{
      id: 'p1', name: 'Website relaunch (example)', key: 'WEB',
      description: 'Sample project to show how plans, the Gantt chart and tickets fit together. Edit it or delete it.',
      tasks, tickets, risks, seq: 7, view: 'dashboard', zoom: 'day', workWeek: 'weekdays', baseline, stakeholders, budget,
    }],
  }
}

export function loadState(storage: Pick<Storage, 'getItem'> | undefined = safeLocalStorage()): AppState | null {
  try {
    const raw = storage?.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = parseBackup(raw)
    return typeof parsed === 'string' ? null : parsed
  } catch {
    return null
  }
}

/** Returns false when the browser refuses to save (private mode, full quota). */
export function saveState(state: AppState, storage: Pick<Storage, 'setItem'> | undefined = safeLocalStorage()): boolean {
  try {
    if (!storage) return false
    storage.setItem(STORAGE_KEY, JSON.stringify(state))
    return true
  } catch {
    return false
  }
}

function safeLocalStorage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

const oneOf = <T extends string>(allowed: readonly T[], value: unknown, fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback)
const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/**
 * Parses and cleans up a backup file. Returns the state, or a message
 * explaining why the file can't be used.
 */
export function parseBackup(text: string): AppState | string {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return 'That file is not a valid backup.'
  }
  if (!isObj(data) || !Array.isArray(data.projects)) return 'That file is not a Project Management Central backup.'

  const projects: Project[] = data.projects.filter(isObj).map((p) => {
    // Projects saved before the setting existed get the Microsoft Project default.
    const workWeek = p.workWeek === 'all' ? 'all' : 'weekdays'
    // Off for projects saved before the setting existed, so their dates don't move.
    const usHolidays = p.usHolidays === true
    const customHolidays: CustomHoliday[] = (Array.isArray(p.customHolidays) ? p.customHolidays : []).filter(isObj)
      .filter((h) => isValidDate(h.date))
      .map((h) => ({ id: str(h.id, makeId()), name: str(h.name), date: h.date as string, yearly: Boolean(h.yearly) }))
    const cal = calendarOf({ workWeek, usHolidays, customHolidays })
    const parsedBaseline = parseBaseline(p.baseline)
    const savedBaselines = (Array.isArray(p.savedBaselines) ? p.savedBaselines : [])
      .map(parseBaseline)
      .filter((b): b is Baseline => !!b)
      .map((b) => (b.id ? b : { id: makeId(), ...b }))
    // Switching between baselines goes by id.
    const baseline = parsedBaseline && savedBaselines.length && !parsedBaseline.id ? { id: makeId(), ...parsedBaseline } : parsedBaseline
    const tasks: Task[] = (Array.isArray(p.tasks) ? p.tasks : []).filter(isObj)
      .filter((t) => isValidDate(t.start) && isValidDate(t.end))
      .map((t) => ({
        id: str(t.id, makeId()),
        name: str(t.name, 'Untitled task'),
        start: t.start as string,
        end: t.end as string,
        progress: Math.min(100, Math.max(0, Number(t.progress) || 0)),
        ...((['not-started', 'scheduled', 'in-progress', 'on-hold'] as const).find((v) => v === t.status) && Number(t.progress) < 100
          ? { status: t.status as NonNullable<Task['status']> } : {}),
        deps: (Array.isArray(t.deps) ? t.deps : []).map(parseDependency).filter((d): d is Dependency => d !== null),
        parentId: str(t.parentId),
        assignee: str(t.assignee),
        milestone: Boolean(t.milestone),
        collapsed: Boolean(t.collapsed),
        notes: str(t.notes),
        ...(isValidDate(t.pin) ? { pin: t.pin } : {}),
        ...waits(t.waitsOn),
      }))
    const taskIds = new Set(tasks.map((t) => t.id))
    const tickets: Ticket[] = (Array.isArray(p.tickets) ? p.tickets : []).filter(isObj).map((t, i) => ({
      id: str(t.id, makeId()),
      num: Number.isInteger(t.num) ? (t.num as number) : i + 1,
      title: str(t.title, 'Untitled ticket'),
      status: oneOf(STATUSES.map(([s]) => s), t.status, 'todo'),
      priority: oneOf(PRIORITIES, t.priority, 'medium'),
      type: oneOf(TICKET_TYPES, t.type, 'task'),
      taskId: taskIds.has(str(t.taskId)) ? str(t.taskId) : '',
      due: isValidDate(t.due) ? t.due : '',
      description: str(t.description),
      created: isValidDate(t.created) ? t.created : fromDay(today()),
    }))
    const risks: Risk[] = (Array.isArray(p.risks) ? p.risks : []).filter(isObj).map((r) => ({
      id: str(r.id, makeId()),
      name: str(r.name),
      // Logs saved before the column existed: something certain to happen is an issue.
      kind: oneOf(RISK_KINDS.map(([k]) => k), r.kind, Number(r.likelihood) >= 100 ? 'issue' : 'risk'),
      impact: oneOf(IMPACTS.map(([i]) => i), r.impact, 'medium'),
      likelihood: Math.min(100, Math.max(0, Math.round(Number(r.likelihood) || 0))),
      notes: str(r.notes),
      ...(isValidDate(r.due) ? { due: r.due } : {}),
      ...(r.kind === 'dependency' && taskIds.has(str(r.task)) ? { task: str(r.task) } : {}),
      ...(isValidDate(r.logged) ? { logged: r.logged } : {}),
      ...(isValidDate(r.closed) ? { closed: r.closed, ...(str(r.resolution).trim() ? { resolution: str(r.resolution).trim() } : {}) } : {}),
      ...(Array.isArray(r.history) && r.history.length ? { history: parseRiskHistory(r.history) } : {}),
    }))
    const ids = (value: unknown) => (Array.isArray(value) ? value : []).filter((x): x is string => typeof x === 'string')
    // Files saved before the register existed have none, and links to deleted tasks are dropped.
    const stakeholders: Stakeholder[] = (Array.isArray(p.stakeholders) ? p.stakeholders : []).filter(isObj).map((s) => keepLinks({
      id: str(s.id, makeId()),
      name: str(s.name, 'Unnamed stakeholder'),
      role: str(s.role),
      contact: str(s.contact),
      influence: oneOf(IMPACTS.map(([i]) => i), s.influence, 'medium'),
      interest: oneOf(IMPACTS.map(([i]) => i), s.interest, 'medium'),
      owns: ids(s.owns),
      affectedBy: ids(s.affectedBy),
      // Free-text entries came later; files saved before them have none.
      ...otherItems('ownsOther', s.ownsOther),
      ...otherItems('affectedOther', s.affectedOther),
      notes: str(s.notes),
    }, taskIds))
    const amount = (value: unknown) => (Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) / 100 : 0)
    // Files saved before budgets existed have none.
    const budget: BudgetLine[] = (Array.isArray(p.budget) ? p.budget : []).filter(isObj).map((l) => keepBudgetLinks({
      id: str(l.id, makeId()),
      ref: str(l.ref),
      kind: l.kind === 'io' ? 'io' : 'po',
      vendor: str(l.vendor),
      approved: amount(l.approved),
      committed: amount(l.committed),
      spent: amount(l.spent),
      ...(Array.isArray(l.tasks) && l.tasks.length ? { tasks: ids(l.tasks) } : {}),
      ...(str(l.notes).trim() ? { notes: str(l.notes) } : {}),
    }, taskIds))
    return {
      id: str(p.id, makeId()),
      name: str(p.name, 'Untitled project'),
      key: str(p.key, 'PRJ'),
      description: str(p.description),
      // Repairs the outline, drops links that can't be scheduled and rolls up parents.
      // Older plans only pushed tasks later, so gaps after predecessors were set by hand; keep them.
      tasks: schedule(Number(data.v) >= 3 ? tasks : keepManualStarts(tasks, cal), cal),
      tickets,
      risks,
      seq: Math.max(Number(p.seq) || 0, ...tickets.map((t) => t.num), 0),
      view: p.view === 'dashboard' || p.view === 'board' || p.view === 'risks' || p.view === 'stakeholders' || p.view === 'budget' ? p.view : 'gantt',
      zoom: oneOf(ZOOMS, p.zoom, 'day'),
      workWeek,
      ...(usHolidays ? { usHolidays } : {}),
      ...(customHolidays.length ? { customHolidays } : {}),
      ...(baseline ? { baseline } : {}),
      ...(savedBaselines.length ? { savedBaselines } : {}),
      ...(stakeholders.length ? { stakeholders } : {}),
      ...(budget.length ? { budget } : {}),
    }
  })
  const current = projects.some((p) => p.id === data.current) ? (data.current as string) : projects[0]?.id
  const program = isObj(data.program) ? {
    name: str(data.program.name).trim(),
    ...(data.program.open === true ? { open: true } : {}),
    ...(PROGRAM_VIEWS.includes(data.program.view as ProgramView) ? { view: data.program.view as ProgramView } : {}),
  } : undefined
  // Files saved before programs had no links between projects; links that
  // point at something missing, or would make a loop, are dropped.
  return linkProgram({ v: 3, current, projects, ...(program ? { program } : {}) })
}

const PROGRAM_VIEWS: readonly ProgramView[] = ['dashboard', 'timeline', 'dependencies', 'budget']

/** Links to milestones in other projects, left out when there are none. */
function waits(value: unknown): Pick<Task, 'waitsOn'> {
  const links: CrossLink[] = (Array.isArray(value) ? value : []).filter(isObj)
    .filter((l) => typeof l.project === 'string' && typeof l.task === 'string')
    .map((l) => ({ project: l.project as string, task: l.task as string, lag: Number.isFinite(Number(l.lag)) ? Math.round(Number(l.lag)) : 0 }))
  return links.length ? { waitsOn: links } : {}
}

const RISK_FIELDS = ['name', 'kind', 'impact', 'likelihood', 'due', 'closed', 'reopened'] as const
function parseRiskHistory(items: unknown[]): RiskChange[] {
  return items.filter(isObj).filter((c) => isValidDate(c.on) && RISK_FIELDS.includes(c.field as RiskChange['field'])).map((c) => ({
    on: c.on as string,
    field: c.field as RiskChange['field'],
    ...(typeof c.from === 'string' ? { from: c.from } : {}),
    ...(typeof c.to === 'string' ? { to: c.to } : {}),
  }))
}

/** Free-text stakeholder entries: trimmed, blanks and repeats dropped, left out when empty. */
function otherItems<K extends 'ownsOther' | 'affectedOther'>(key: K, value: unknown): Partial<Record<K, string[]>> {
  const items = cleanOther(Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [])
  return items.length ? ({ [key]: items } as Partial<Record<K, string[]>>) : {}
}

/** Version 1 stored predecessors as bare ids, which meant finish-to-start. */
function parseDependency(value: unknown): Dependency | null {
  if (typeof value === 'string') return { id: value, type: 'FS', lag: 0 }
  if (!isObj(value) || typeof value.id !== 'string') return null
  return {
    id: value.id,
    type: oneOf(LINK_TYPES.map(([t]) => t), value.type, 'FS'),
    lag: Number.isFinite(Number(value.lag)) ? Math.round(Number(value.lag)) : 0,
  }
}

/** A saved baseline, keeping only entries with valid dates. */
function parseBaseline(value: unknown): Baseline | undefined {
  if (!isObj(value) || !isValidDate(value.saved) || !isObj(value.tasks)) return undefined
  const tasks: Baseline['tasks'] = {}
  for (const [id, d] of Object.entries(value.tasks)) {
    if (isObj(d) && isValidDate(d.start) && isValidDate(d.end)) tasks[id] = { start: d.start, end: d.end }
  }
  return {
    ...(typeof value.id === 'string' && value.id ? { id: value.id } : {}),
    ...(typeof value.name === 'string' && value.name.trim() ? { name: value.name.trim() } : {}),
    saved: value.saved,
    tasks,
  }
}
