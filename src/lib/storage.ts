import { takeBaseline } from './baseline'
import { addWorkdays, calendarOf } from './calendar'
import type { CustomHoliday } from './calendar'
import { fromDay, isValidDate, toDay, today } from './dates'
import { keepManualStarts, schedule } from './plan'
import { CHANGE_KINDS, CHANGE_STATUSES, IMPACTS, LESSON_AREAS, LESSON_KINDS, LINK_TYPES, RISK_KINDS, PRIORITIES, STATUSES, TICKET_TYPES, ZOOMS } from './types'
import { cleanOther, keepLinks } from './stakeholders'
import { keepBudgetLinks } from './budget'
import { keepChangeLinks } from './changes'
import type { AppState, AuditChange, AuditEntry, AuditKind, Baseline, BudgetLine, ChangeEvent, ChangeRequest, CloseCheck, CloseItem, Closeout, CrossLink, Lesson, Dependency, Project, ProgramView, ProjectTemplate, Raci, RaciCode, RaciRole, RaciRow, TemplateTask, Risk, RiskChange, Stakeholder, Task, Ticket } from './types'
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
    line('IO-7731', 'io', 'Internal team time: discovery and content', 25000, 0, 11200, ['discovery', 'content'], 'Charged monthly from timesheets.'),
    line('PO-40218', 'po', 'Northwind Design Studio', 18000, 8500, 8000, ['design'], 'Wireframes and visual design. Final invoice due after the design review.'),
    line('PO-40237', 'po', 'Contoso Cloud hosting (year one)', 6000, 4800, 0, ['qa', 'launch']),
    line('PO-40251', 'po', 'Fabrikam QA contractors', 12000, 10800, 2400, ['qa'], 'Extra week of testing added after the design slip (CR1, approved).'),
  ]
  // Change requests: one approved (it raised the QA PO from $9,000 to
  // $12,000), one rejected, and two waiting for a decision.
  const qaPo = budget[3]
  const changes: ChangeRequest[] = [
    {
      id: makeId(), num: 1, title: 'Extra week of QA after the design slip', kind: 'schedule',
      description: 'Design ran two days long, so QA starts later and needs an extra week of contractor time to cover the full regression pass.',
      requester: 'Sam', raised: D(-9), cost: 3000, days: 2, status: 'approved', decided: D(-6), decidedBy: 'Morgan Reyes',
      decision: 'Approved. Launch quality matters more than two days.', tasks: [id.qa], line: qaPo.id,
      applied: { budget: { line: qaPo.id, ref: qaPo.ref, amount: 3000 } },
      history: [{ on: D(-9), field: 'raised' }, { on: D(-6), field: 'status', from: 'Proposed', to: 'Approved', by: 'Morgan Reyes' }],
    },
    {
      id: makeId(), num: 2, title: 'Redesign the blog templates too', kind: 'scope',
      description: 'Bring the blog onto the new design at launch instead of leaving it on the old templates.',
      requester: 'Casey Okafor', raised: D(-11), cost: 5500, days: 6, status: 'rejected', decided: D(-7), decidedBy: 'Morgan Reyes',
      decision: 'Not for launch. Revisit as a follow-up once the main site is live.', tasks: [id.visual, id.frontend],
      history: [{ on: D(-11), field: 'raised' }, { on: D(-7), field: 'status', from: 'Proposed', to: 'Rejected', by: 'Morgan Reyes' }],
    },
    {
      id: makeId(), num: 3, title: 'Add a store locator page', kind: 'scope',
      description: 'Sales want a store locator with a map at launch. Needs a maps API key and two days of front-end work.',
      requester: 'Morgan Reyes', raised: D(-3), cost: 4500, days: 3, status: 'proposed', tasks: [id.frontend], line: budget[1].id,
      history: [{ on: D(-3), field: 'raised' }],
    },
    {
      id: makeId(), num: 4, title: 'Second hosting region for failover', kind: 'budget',
      description: 'IT recommend a standby region so the site stays up if the main one fails. No schedule impact.',
      requester: 'IT operations', raised: D(-1), cost: 1800, days: 0, status: 'proposed', tasks: [id.launch], line: budget[2].id,
      history: [{ on: D(-1), field: 'raised' }],
    },
  ]
  return {
    v: 3,
    current: 'p1',
    projects: [{
      id: 'p1', name: 'Website relaunch (example)', key: 'WEB',
      description: 'Sample project to show how plans, the Gantt chart and tickets fit together. Edit it or delete it.',
      tasks, tickets, risks, seq: 7, view: 'dashboard', zoom: 'day', workWeek: 'weekdays', baseline, stakeholders, budget, changes,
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
    // Files saved before the RACI matrix existed have none.
    const raci = parseRaci(p.raci, taskIds, new Set(stakeholders.map((x) => x.id)))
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
    // Files saved before change requests existed have none.
    const lineIds = new Set(budget.map((l) => l.id))
    const changeList = (Array.isArray(p.changes) ? p.changes : []).filter(isObj)
    const changes: ChangeRequest[] = changeList.map((c, i) => keepChangeLinks({
      id: str(c.id, makeId()),
      num: Number.isInteger(c.num) && (c.num as number) > 0 ? (c.num as number) : i + 1,
      title: str(c.title),
      kind: oneOf(CHANGE_KINDS.map(([k]) => k), c.kind, 'scope'),
      description: str(c.description),
      requester: str(c.requester),
      raised: isValidDate(c.raised) ? c.raised : fromDay(today()),
      cost: amount(c.cost),
      days: Number.isFinite(Number(c.days)) ? Math.round(Number(c.days)) : 0,
      status: oneOf(CHANGE_STATUSES.map(([k]) => k), c.status, 'proposed'),
      ...(c.status !== 'proposed' && isValidDate(c.decided) ? { decided: c.decided } : {}),
      ...(str(c.decidedBy).trim() ? { decidedBy: str(c.decidedBy).trim() } : {}),
      ...(str(c.decision).trim() ? { decision: str(c.decision).trim() } : {}),
      ...(Array.isArray(c.tasks) && c.tasks.length ? { tasks: ids(c.tasks) } : {}),
      ...(typeof c.line === 'string' && c.line ? { line: c.line } : {}),
      ...(isObj(c.applied) ? { applied: parseApplied(c.applied) } : {}),
      ...(Array.isArray(c.history) && c.history.length ? { history: parseChangeHistory(c.history) } : {}),
    }, taskIds, lineIds))
    // Files saved before close-out existed have no checklist or lessons.
    const closeout = parseCloseout(p.closeout)
    const lessons: Lesson[] = (Array.isArray(p.lessons) ? p.lessons : []).filter(isObj).map((l) => ({
      id: str(l.id, makeId()),
      title: str(l.title),
      kind: oneOf(LESSON_KINDS.map(([k]) => k), l.kind, 'change'),
      area: oneOf(LESSON_AREAS.map(([a]) => a), l.area, 'process'),
      detail: str(l.detail),
      action: str(l.action),
      by: str(l.by),
      logged: isValidDate(l.logged) ? l.logged : fromDay(today()),
    }))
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
      view: p.view === 'dashboard' || p.view === 'board' || p.view === 'risks' || p.view === 'stakeholders' || p.view === 'raci' || p.view === 'budget' || p.view === 'changes' || p.view === 'closeout' || p.view === 'calendar' ? p.view : 'gantt',
      zoom: oneOf(ZOOMS, p.zoom, 'day'),
      workWeek,
      ...(usHolidays ? { usHolidays } : {}),
      ...(customHolidays.length ? { customHolidays } : {}),
      ...(baseline ? { baseline } : {}),
      ...(savedBaselines.length ? { savedBaselines } : {}),
      ...(stakeholders.length ? { stakeholders } : {}),
      ...(raci ? { raci } : {}),
      ...(budget.length ? { budget } : {}),
      ...(changes.length ? { changes } : {}),
      ...(closeout ? { closeout } : {}),
      ...(lessons.length ? { lessons } : {}),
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
  const audit = auditLog(data.audit)
  const templates = (Array.isArray(data.templates) ? data.templates : []).filter(isObj).map(parseTemplate)
  // Files from when the app tracked capacity may still hold task allocations
  // and people's capacities: they aren't read, so they drop on the next save.
  return linkProgram({ v: 3, current, projects, ...(program ? { program } : {}), ...(templates.length ? { templates } : {}), ...(audit.length ? { audit } : {}) })
}

const AUDIT_KINDS: readonly AuditKind[] = ['program', 'project', 'task', 'ticket', 'raid', 'stakeholder', 'raciRow', 'raciRole', 'budget', 'change']

/** The audit trail, keeping well-formed entries only. */
function auditLog(value: unknown): AuditEntry[] {
  const text = (v: unknown) => (typeof v === 'string' && v ? { v } : null)
  const opt = <K extends string>(key: K, v: unknown) => (typeof v === 'string' && v ? { [key]: v } as Record<K, string> : {})
  return (Array.isArray(value) ? value : []).filter(isObj).flatMap((e): AuditEntry[] => {
    const at = text(e.at)
    if (!at || Number.isNaN(Date.parse(at.v)) || !Array.isArray(e.changes)) return []
    const changes = e.changes.filter(isObj).flatMap((c): AuditChange[] => {
      if (!AUDIT_KINDS.includes(c.kind as AuditKind) || !['added', 'deleted', 'edited'].includes(c.op as string)) return []
      const fields = (Array.isArray(c.fields) ? c.fields : []).filter(isObj).filter((f) => typeof f.field === 'string')
        .map((f) => ({ field: f.field as string, ...opt('from', f.from), ...opt('to', f.to) }))
      return [{ kind: c.kind as AuditKind, id: str(c.id), name: str(c.name), op: c.op as AuditChange['op'], ...(fields.length ? { fields } : {}), ...opt('project', c.project) }]
    })
    if (!changes.length) return []
    return [{
      id: str(e.id) || at.v, at: at.v, changes,
      ...opt('by', e.by), ...opt('project', e.project), ...opt('projectName', e.projectName),
      ...(typeof e.more === 'number' && e.more > 0 ? { more: Math.round(e.more) } : {}),
      ...(e.undo === 'undo' || e.undo === 'redo' ? { undo: e.undo } : {}),
      ...(typeof e.steps === 'number' && e.steps > 1 ? { steps: Math.round(e.steps) } : {}),
    }]
  })
}

const PROGRAM_VIEWS: readonly ProgramView[] = ['dashboard', 'timeline', 'dependencies', 'budget', 'lessons']

const CLOSE_CHECKS: readonly CloseCheck[] = ['deliverables', 'tickets', 'raid', 'changes', 'budget', 'lessons']

/** The closure checklist and closing date, or undefined when there's nothing usable. */
function parseCloseout(value: unknown): Closeout | undefined {
  if (!isObj(value) || !Array.isArray(value.checklist)) return undefined
  const checklist: CloseItem[] = value.checklist.filter(isObj).map((i) => ({
    id: str(i.id, makeId()),
    text: str(i.text),
    ...(isValidDate(i.done) ? { done: i.done } : {}),
    ...(CLOSE_CHECKS.includes(i.check as CloseCheck) ? { check: i.check as CloseCheck } : {}),
  }))
  return {
    checklist,
    ...(isValidDate(value.closed) ? { closed: value.closed } : {}),
    ...(str(value.summary).trim() ? { summary: str(value.summary).trim() } : {}),
  }
}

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

const CHANGE_FIELDS = ['raised', 'title', 'kind', 'cost', 'days', 'status'] as const
function parseChangeHistory(items: unknown[]): ChangeEvent[] {
  return items.filter(isObj).filter((c) => isValidDate(c.on) && CHANGE_FIELDS.includes(c.field as ChangeEvent['field'])).map((c) => ({
    on: c.on as string,
    field: c.field as ChangeEvent['field'],
    ...(typeof c.from === 'string' ? { from: c.from } : {}),
    ...(typeof c.to === 'string' ? { to: c.to } : {}),
    ...(typeof c.by === 'string' && c.by ? { by: c.by } : {}),
  }))
}

function parseApplied(a: Record<string, unknown>): NonNullable<ChangeRequest['applied']> {
  const b = a.budget
  return {
    ...(typeof a.baseline === 'string' && a.baseline ? { baseline: a.baseline } : {}),
    ...(isObj(b) && typeof b.line === 'string' && Number.isFinite(Number(b.amount)) ? { budget: { line: b.line, ref: str(b.ref), amount: Number(b.amount) } } : {}),
  }
}

/** Free-text stakeholder entries: trimmed, blanks and repeats dropped, left out when empty. */
function otherItems<K extends 'ownsOther' | 'affectedOther'>(key: K, value: unknown): Partial<Record<K, string[]>> {
  const items = cleanOther(Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [])
  return items.length ? ({ [key]: items } as Partial<Record<K, string[]>>) : {}
}

const RACI_LETTERS = new Set<string>(['R', 'A', 'C', 'I'])

/**
 * A RACI matrix, or undefined when it is empty. Rows and columns whose task
 * or stakeholder is missing become typed ones; letters in unknown columns
 * are dropped. With no `stakeholderIds` (a template), every column is typed.
 */
export function parseRaci(value: unknown, taskIds: ReadonlySet<string>, stakeholderIds?: ReadonlySet<string>): Raci | undefined {
  if (!isObj(value)) return undefined
  const seen = new Set<string>()
  const fresh = (id: unknown) => {
    const v = str(id)
    const out = v && !seen.has(v) ? v : makeId()
    seen.add(out)
    return out
  }
  const roles: RaciRole[] = (Array.isArray(value.roles) ? value.roles : []).filter(isObj).map((r) => {
    const id = fresh(r.id)
    const who = str(r.stakeholder)
    if (who && stakeholderIds?.has(who)) return { id, stakeholder: who }
    return { id, name: str(r.name).trim() || 'Unnamed' }
  })
  const roleIds = new Set(roles.map((r) => r.id))
  const rows: RaciRow[] = (Array.isArray(value.rows) ? value.rows : []).filter(isObj).map((r) => {
    const cells = Object.fromEntries(Object.entries(isObj(r.cells) ? r.cells : {})
      .filter(([k, v]) => roleIds.has(k) && typeof v === 'string' && RACI_LETTERS.has(v))) as Record<string, RaciCode>
    const task = str(r.task)
    const name = str(r.name).trim()
    return {
      id: fresh(r.id),
      ...(task && taskIds.has(task) ? { task } : { name: name || 'Untitled activity' }),
      ...(Object.keys(cells).length ? { cells } : {}),
    }
  })
  return rows.length || roles.length ? { rows, roles } : undefined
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

/** A saved project template. Links to tasks it doesn't have are dropped. */
function parseTemplate(t: Record<string, unknown>): ProjectTemplate {
  const whole = (value: unknown) => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0)
  const rows = (Array.isArray(t.tasks) ? t.tasks : []).filter(isObj)
  const taskIds = new Set(rows.map((r) => str(r.id)).filter(Boolean))
  const ids = (value: unknown) => (Array.isArray(value) ? value : []).filter((x): x is string => typeof x === 'string' && taskIds.has(x))
  const tasks: TemplateTask[] = rows.filter((r) => str(r.id)).map((r) => ({
    id: str(r.id),
    name: str(r.name),
    offset: whole(r.offset),
    days: whole(r.days),
    deps: (Array.isArray(r.deps) ? r.deps : []).map(parseDependency).filter((d): d is Dependency => d !== null && taskIds.has(d.id)),
    parentId: taskIds.has(str(r.parentId)) ? str(r.parentId) : '',
    assignee: str(r.assignee),
    ...(r.milestone ? { milestone: true } : {}),
    ...(str(r.notes).trim() ? { notes: str(r.notes) } : {}),
    ...(r.pinned ? { pinned: true } : {}),
  }))
  const risks = (Array.isArray(t.risks) ? t.risks : []).filter(isObj).map((r) => ({
    name: str(r.name),
    kind: oneOf(RISK_KINDS.map(([k]) => k), r.kind, 'risk'),
    impact: oneOf(IMPACTS.map(([i]) => i), r.impact, 'medium'),
    likelihood: Math.min(100, whole(r.likelihood)),
    notes: str(r.notes),
  }))
  const stakeholders = (Array.isArray(t.stakeholders) ? t.stakeholders : []).filter(isObj).map((s) => ({
    name: str(s.name, 'Unnamed stakeholder'),
    role: str(s.role),
    influence: oneOf(IMPACTS.map(([i]) => i), s.influence, 'medium'),
    interest: oneOf(IMPACTS.map(([i]) => i), s.interest, 'medium'),
    owns: ids(s.owns),
    affectedBy: ids(s.affectedBy),
    notes: str(s.notes),
  }))
  const raci = parseRaci(t.raci, taskIds)
  return {
    id: str(t.id, makeId()),
    name: str(t.name, 'Untitled template'),
    description: str(t.description),
    workWeek: t.workWeek === 'all' ? 'all' : 'weekdays',
    tasks,
    ...(risks.length ? { risks } : {}),
    ...(stakeholders.length ? { stakeholders } : {}),
    ...(raci ? { raci } : {}),
    ...(isValidDate(t.saved) ? { saved: t.saved } : {}),
  }
}
