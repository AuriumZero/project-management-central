import { takeBaseline } from './baseline'
import { addWorkdays, calendarOf } from './calendar'
import { formatDay, fromDay, toDay, today } from './dates'
import { schedule } from './plan'
import { linkProgram } from './program'
import { seedState } from './storage'
import { templateFromProject } from './templates'
import type { AppState, AuditEntry, Baseline, Raci, RaciCode, BudgetLine, ChangeRequest, Lesson, Project, Risk, Stakeholder, Task, Ticket } from './types'

/**
 * Demo mode: a ready-made program of three linked projects that anyone can
 * open with `?demo` and explore without setting anything up. It lives in its
 * own storage (this tab only), never in the user's projects or data file.
 */

/** Where the demo's changes are kept, so a reload doesn't lose them. Cleared when the tab closes. */
export const DEMO_KEY = 'pmc.demo'

/** Whether this page was opened as the demo (`?demo` in the address). */
export function isDemoUrl(search = typeof location === 'undefined' ? '' : location.search): boolean {
  return new URLSearchParams(search).has('demo')
}

/** The app's address with or without `?demo`, keeping any other query and the hash. */
export function demoUrl(on: boolean, href = location.href): string {
  const url = new URL(href)
  if (on) url.searchParams.set('demo', '')
  else url.searchParams.delete('demo')
  // `?demo=` reads worse than `?demo` in the address bar.
  return url.toString().replace(/([?&]demo)=(?=&|#|$)/, '$1')
}

function demoStorage(): Storage | undefined {
  try {
    return globalThis.sessionStorage
  } catch {
    return undefined
  }
}

export function loadDemo(parse: (text: string) => AppState | string, storage = demoStorage()): AppState | null {
  try {
    const raw = storage?.getItem(DEMO_KEY)
    if (!raw) return null
    const parsed = parse(raw)
    return typeof parsed === 'string' ? null : parsed
  } catch {
    return null
  }
}

export function saveDemo(state: AppState, storage = demoStorage()): void {
  try { storage?.setItem(DEMO_KEY, JSON.stringify(state)) } catch { /* the demo still works, it just won't survive a reload */ }
}

export function clearDemo(storage = demoStorage()): void {
  try { storage?.removeItem(DEMO_KEY) } catch { /* nothing to clear */ }
}

/** Project ids in the demo, kept apart from the ids a new user's own projects get. */
export const DEMO_IDS = { web: 'demo-web', app: 'demo-app', support: 'demo-support' } as const

/**
 * The demo program, with dates relative to `asOf` so it always looks current:
 *
 * - **Website relaunch**: the sample project (plan, tickets, RAID log,
 *   stakeholders, budget, change requests), with an earlier saved baseline.
 * - **Mobile app**: waits on the website's design sign-off and launch, shares
 *   the internal-time IO with it, and is running a little late.
 * - **Support readiness**: waits on the app's beta.
 */
export function demoState(asOf = today()): AppState {
  const D = (n: number) => fromDay(asOf + n)
  const base = seedState(asOf)
  const web0 = base.projects[0]
  const named = (name: string) => web0.tasks.find((t) => t.name === name)!
  const review = named('Design review')
  const launch = named('Launch')

  // Website: add a sign-off milestone the app can wait on, and keep the
  // kick-off plan as a second baseline to switch to.
  const signoff: Task = { id: 'w-signoff', name: 'Design sign-off', start: review.end, end: review.end, progress: 0, deps: [{ id: review.id, type: 'FS', lag: 0 }], parentId: '', assignee: 'Morgan', milestone: true }
  const unscheduled = [...web0.tasks]
  unscheduled.splice(unscheduled.findIndex((t) => t.name === 'Build'), 0, signoff)
  // Placed by its link, as the app would, so the first edit doesn't move it (and everything waiting on it).
  const webTasks = schedule(unscheduled, calendarOf(web0))
  const placed = webTasks.find((t) => t.id === signoff.id)!
  const agreed: Baseline = { ...web0.baseline!, id: 'web-agreed', name: 'Agreed plan', tasks: { ...web0.baseline!.tasks, [signoff.id]: shifted(placed, -2) } }
  const kickoff: Baseline = {
    id: 'web-kickoff', name: 'Kick-off plan', saved: D(-21),
    tasks: Object.fromEntries(Object.entries(agreed.tasks).map(([id, d]) => [id, { start: back(d.start, 1), end: back(d.end, 1) }])),
  }
  const web: Project = {
    ...web0,
    id: DEMO_IDS.web,
    name: 'Website relaunch',
    description: 'New marketing site on a new CMS and hosting. Design is two days behind the agreed plan.',
    tasks: webTasks,
    baseline: agreed,
    savedBaselines: [kickoff],
    lessons: [
      lesson('wl1', 'Content sign-off took twice as long as planned', 'change', 'scope', 'Each page had several owners and nobody could give final approval.', 'Name one approver per section at kick-off, with a deputy.', 'Casey Okafor', D(-4)),
      lesson('wl2', 'Weekly demo kept the sponsor close to the design', 'keep', 'communication', 'Fifteen minutes every Friday caught two wrong turns early.', 'Book a short weekly demo with the sponsor from week one.', 'Sam', D(-6)),
      lesson('wl3', 'Design studio quote left out responsive layouts', 'change', 'vendors', 'Mobile layouts came back as an extra, which became CR1.', 'Ask vendors to price every breakpoint in the first quote.', 'Morgan Reyes', D(-8)),
    ],
  }

  web.raci = webRaci(web)

  const app = mobileApp(D, launch.id)
  const support = supportReadiness(D)
  const linked = linkProgram({
    v: 3,
    current: web.id,
    projects: [web, app, support],
    program: { name: 'Digital launch', open: true, view: 'dashboard' },
  })
  // Baselines for the app and support plans, taken once the cross-project
  // links have set their dates. The app's build was agreed three days earlier.
  const projects = linked.projects.map((p) => {
    if (p.id === DEMO_IDS.app) {
      const slipped = new Set(['a-build', 'a-beta', 'a-store'])
      return { ...p, baseline: { id: 'app-agreed', name: 'Agreed plan', ...takeBaseline(p.tasks.map((t) => (slipped.has(t.id) ? { ...t, ...shifted(t, -3) } : t)), D(-12)) } }
    }
    if (p.id === DEMO_IDS.support) return { ...p, baseline: { id: 'sup-agreed', name: 'Agreed plan', ...takeBaseline(p.tasks, D(-5)) } }
    return p
  })
  // A template saved from the support plan, so + New project shows one of your own next to the built-in ones.
  const sup = projects.find((p) => p.id === DEMO_IDS.support)!
  const templates = [templateFromProject(sup, 'Support readiness', { assignees: false, risks: true, stakeholders: true }, 'demo-tpl-support', D(-3),
    'Help articles and training so support is ready before a launch.')]
  return { ...linked, projects, templates, audit: demoAudit(asOf) }
}

/**
 * The website's RACI matrix: plan tasks and two typed activities down the
 * side, stakeholders and typed roles across. The redirect map has no A yet,
 * so the check has something to flag.
 */
function webRaci(web: Project): Raci {
  const task = (name: string) => web.tasks.find((t) => t.name === name)!.id
  const who = (name: string) => web.stakeholders!.find((s) => s.name === name)!.id
  const roles: Raci['roles'] = [
    { id: 'wr-morgan', stakeholder: who('Morgan Reyes') },
    { id: 'wr-pm', name: 'Project manager' },
    { id: 'wr-casey', stakeholder: who('Casey Okafor') },
    { id: 'wr-studio', name: 'Design studio' },
    { id: 'wr-it', stakeholder: who('IT operations') },
    { id: 'wr-support', stakeholder: who('Customer support team') },
    { id: 'wr-legal', name: 'Legal' },
  ]
  const row = (id: string, at: { task?: string; name?: string }, letters: string): Raci['rows'][number] => {
    // Letters in column order, `-` for blank: e.g. `A R C - - I -`.
    const cells = Object.fromEntries(letters.split(' ').map((c, i) => [roles[i].id, c]).filter(([, c]) => c !== '-')) as Record<string, RaciCode>
    return { id, ...at, cells }
  }
  return {
    roles,
    rows: [
      row('wx-req', { task: task('Requirements document') }, 'A R C - C I -'),
      row('wx-review', { task: task('Design review') }, 'A R C R - - -'),
      row('wx-signoff', { task: task('Design sign-off') }, 'A R I C - - -'),
      row('wx-content', { task: task('Content migration') }, 'I R A - - - C'),
      row('wx-qa', { task: task('QA & fixes') }, '- A - - R C -'),
      row('wx-launch', { task: task('Launch') }, 'A R C - R I -'),
      row('wx-date', { name: 'Approve launch date' }, 'A R C - C I -'),
      row('wx-redirects', { name: 'Redirect map for old URLs' }, '- C R - R - C'),
    ],
  }
}

/**
 * A few days of changes by the team, so the audit trail in History has
 * something to show. Times are local, on recent days.
 */
function demoAudit(asOf: number): AuditEntry[] {
  const at = (days: number, hour: number, minute: number) => {
    const d = new Date(toDay(fromDay(asOf + days)) * 86_400_000)
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, minute).toISOString()
  }
  const day = (n: number) => formatDay(asOf + n)
  const web = { project: DEMO_IDS.web, projectName: 'Website relaunch' }
  const app = { project: DEMO_IDS.app, projectName: 'Mobile app' }
  const entries: AuditEntry[] = [
    { id: 'demo-a1', at: at(-5, 9, 40), by: 'Morgan', ...app, changes: [{ kind: 'project', id: DEMO_IDS.app, name: 'Mobile app', op: 'edited', fields: [{ field: 'Baseline', from: `Kickoff plan (${day(-20)})`, to: `Agreed plan (${day(-12)})` }] }] },
    { id: 'demo-a2', at: at(-3, 11, 15), by: 'Sam', ...web, changes: [{ kind: 'raid', id: 'big-bang', name: 'D1 Big-bang launch or staged migration', op: 'edited', fields: [{ field: 'Key date', to: day(6) }] }] },
    { id: 'demo-a3', at: at(-2, 14, 2), by: 'Morgan', ...app, changes: [{ kind: 'change', id: 'ac1', name: 'CR1 Add Apple Pay and Google Pay', op: 'added' }] },
    { id: 'demo-a4', at: at(-1, 16, 5), by: 'Priya', ...web, changes: [{ kind: 'task', id: 'wireframes', name: 'Wireframes', op: 'edited', fields: [{ field: '% complete', from: '50%', to: '70%' }] }, { kind: 'task', id: 'design', name: 'Design', op: 'edited', fields: [{ field: '% complete', from: '30%', to: '36%' }] }] },
    { id: 'demo-a5', at: at(-1, 16, 8), by: 'Priya', ...web, changes: [{ kind: 'ticket', id: 'web-2', name: 'WEB-2 Mobile nav wireframe', op: 'edited', fields: [{ field: 'Status', from: 'To do', to: 'In progress' }, { field: 'Due', to: day(1) }] }] },
  ]
  return entries
}

/** Dates moved by a number of working days. */
const back = (date: string, days: number) => fromDay(addWorkdays(toDay(date), -days, 'weekdays'))
const shifted = (t: Pick<Task, 'start' | 'end'>, days: number) => ({ start: back(t.start, -days), end: back(t.end, -days) })

type Day = (n: number) => string

function project(id: string, name: string, key: string, description: string, tasks: Task[]): Project {
  return { id, name, key, description, tasks: schedule(tasks, 'weekdays'), tickets: [], risks: [], seq: 0, view: 'dashboard', zoom: 'day', workWeek: 'weekdays' }
}

function lesson(id: string, title: string, kind: Lesson['kind'], area: Lesson['area'], detail: string, action: string, by: string, logged: string): Lesson {
  return { id, title, kind, area, detail, action, by, logged }
}

function maker(D: Day) {
  const task = (id: string, name: string, start: number, end: number, extra: Partial<Task> = {}): Task =>
    ({ id, name, start: D(start), end: D(end), progress: 0, deps: [], parentId: '', assignee: '', ...extra })
  const ticket = (id: string, num: number, title: string, status: Ticket['status'], priority: Ticket['priority'], type: Ticket['type'], taskId: string, due?: number, description = ''): Ticket =>
    ({ id, num, title, status, priority, type, taskId, due: due == null ? '' : D(due), description, created: D(-10) })
  const item = (id: string, kind: Risk['kind'], name: string, impact: Risk['impact'], likelihood: number, notes: string, extra: Partial<Risk> = {}): Risk =>
    ({ id, kind, name, impact, likelihood, notes, logged: D(-10), ...extra })
  const person = (id: string, name: string, role: string, influence: Stakeholder['influence'], interest: Stakeholder['interest'], owns: string[], affectedBy: string[], notes = ''): Stakeholder =>
    ({ id, name, role, contact: '', influence, interest, owns, affectedBy, notes })
  const line = (id: string, ref: string, kind: BudgetLine['kind'], vendor: string, approved: number, committed: number, spent: number, tasks: string[], notes = ''): BudgetLine =>
    ({ id, ref, kind, vendor, approved, committed, spent, tasks, ...(notes ? { notes } : {}) })
  return { task, ticket, item, person, line }
}

function mobileApp(D: Day, webLaunch: string): Project {
  const { task, ticket, item, person, line } = maker(D)
  const fs = (id: string, lag = 0) => ({ id, type: 'FS' as const, lag })
  const p = project(DEMO_IDS.app, 'Mobile app', 'APP', 'iOS and Android app for ordering and order tracking, launching after the new website.', [
    task('a-research', 'User research', -8, 1, { progress: 80, assignee: 'Priya', status: 'in-progress' }),
    task('a-design', 'App design', -3, 6, { progress: 30, assignee: 'Priya', deps: [{ id: 'a-research', type: 'SS', lag: 4 }] }),
    task('a-build', 'Build app screens', 7, 24, { assignee: 'Alex', deps: [fs('a-design')], waitsOn: [{ project: DEMO_IDS.web, task: 'w-signoff', lag: 0 }] }),
    task('a-api', 'Order tracking API', 3, 18, { progress: 10, assignee: 'Jordan', status: 'in-progress' }),
    task('a-beta', 'Beta release', 25, 25, { milestone: true, deps: [fs('a-build'), fs('a-api')] }),
    task('a-store', 'App store launch', 32, 32, { milestone: true, deps: [fs('a-beta', 5)], waitsOn: [{ project: DEMO_IDS.web, task: webLaunch, lag: 2 }] }),
  ])
  p.tickets = [
    ticket('at1', 1, 'Recruit eight beta testers', 'done', 'medium', 'task', 'a-research'),
    ticket('at2', 2, 'Summarise research findings', 'doing', 'high', 'task', 'a-research', 1),
    ticket('at3', 3, 'Order history screen design', 'todo', 'medium', 'feature', 'a-design', 5),
    ticket('at4', 4, 'Push notification permission flow', 'backlog', 'medium', 'feature', 'a-build', 20),
    ticket('at5', 5, 'Tracking API times out on slow networks', 'doing', 'high', 'bug', 'a-api', -1, 'Seen in the prototype on 3G. Needs a retry with backoff.'),
    ticket('at6', 6, 'Set up TestFlight and Play internal testing', 'todo', 'low', 'chore', 'a-beta', 22),
  ]
  p.seq = 6
  p.risks = [
    item('ar1', 'risk', 'App store review takes longer than a week', 'high', 40, 'Submit a test build early so the first review isn\'t on the critical path.', { due: D(26) }),
    item('ar2', 'issue', 'Tracking API is slower than the app needs', 'medium', 100, 'Prototype calls take 3–4 seconds. Jordan is adding caching.', { due: D(4) }),
    item('ar3', 'assumption', 'Customers will allow push notifications', 'medium', 40, 'Order updates rely on them. Check opt-in rate in the beta.', { due: D(28) }),
    item('ar4', 'decision', 'Native or cross-platform build', 'high', 50, 'Cross-platform is cheaper; native feels better. Needed before the build starts.', { due: D(5) }),
    item('ar5', 'dependency', 'Design sign-off from the website team', 'high', 50, 'App screens reuse the new website\'s design system.', { task: 'a-build' }),
  ]
  p.stakeholders = [
    person('as1', 'Morgan Reyes', 'Marketing director (sponsor)', 'high', 'high', ['a-store'], ['a-beta'], 'Same sponsor as the website.'),
    person('as2', 'Beta testers', 'Eight customers from the loyalty scheme', 'low', 'high', [], ['a-beta'], 'Promised early access and a voucher.'),
    person('as3', 'Taylor Brooks', 'Head of engineering', 'high', 'medium', ['a-api'], ['a-build']),
  ]
  // Shares the internal-time IO with the website, so the program budget shows one line with both shares.
  p.budget = [
    line('ab1', 'IO-7731', 'io', 'Internal team time: app research and API', 14000, 0, 4600, ['a-research', 'a-api']),
    line('ab2', 'PO-40290', 'po', 'Litware mobile studio', 32000, 28000, 4000, ['a-design', 'a-build'], 'Fixed price, paid in three milestones. The first is paid; the rest is committed.'),
    line('ab3', 'PO-40302', 'po', 'Apple and Google developer accounts', 500, 0, 125, ['a-store']),
  ]
  const changes: ChangeRequest[] = [
    {
      id: 'ac1', num: 1, title: 'Add Apple Pay and Google Pay', kind: 'scope', description: 'Faster checkout in the app. The studio quotes $6,000 and four extra days of build.',
      requester: 'Morgan Reyes', raised: D(-2), cost: 6000, days: 4, status: 'proposed', tasks: ['a-build'], line: 'ab2', history: [{ on: D(-2), field: 'raised' }],
    },
  ]
  p.changes = changes
  p.lessons = [
    lesson('al1', 'Research with real customers changed the order screens', 'keep', 'quality', 'Eight short interviews showed people check order status far more than they reorder.', 'Budget a week of user research before any app design.', 'Priya', D(-3)),
    lesson('al2', 'Waiting on the website design held up app screens', 'change', 'schedule', 'The app reuses the web design system, so its build could not start until sign-off.', 'Link shared design work as a program dependency from day one.', 'Alex', D(-1)),
  ]
  return p
}

function supportReadiness(D: Day): Project {
  const { task, ticket, item, person, line } = maker(D)
  const p = project(DEMO_IDS.support, 'Support readiness', 'SUP', 'Help articles and training so the support team is ready for the app beta.', [
    task('s-articles', 'Write help articles', 10, 18, { assignee: 'Jordan', waitsOn: [{ project: DEMO_IDS.app, task: 'a-beta', lag: 0 }] }),
    task('s-train', 'Train support team', 19, 22, { assignee: 'Casey', deps: [{ id: 's-articles', type: 'FS', lag: 0 }] }),
    task('s-ready', 'Support ready', 23, 23, { milestone: true, deps: [{ id: 's-train', type: 'FS', lag: 0 }] }),
  ])
  p.tickets = [
    ticket('st1', 1, 'List the top 20 questions from the old site', 'todo', 'medium', 'task', 's-articles', 12),
    ticket('st2', 2, 'Book training room for two sessions', 'backlog', 'low', 'chore', 's-train', 17),
  ]
  p.seq = 2
  p.risks = [
    item('sr1', 'risk', 'Support team busy with holiday peak during training', 'medium', 50, 'Split training into two shorter sessions.', { due: D(19) }),
  ]
  p.stakeholders = [person('ss1', 'Customer support team', 'Answers customer questions', 'low', 'high', [], ['s-train', 's-ready'])]
  p.lessons = [
    lesson('sl1', 'Support heard about the beta date late', 'change', 'communication', 'The date moved twice before anyone told the support team.', 'Add support as a stakeholder affected by every launch milestone.', 'Casey', D(-2)),
  ]
  p.budget = [line('sb1', 'IO-7731', 'io', 'Internal team time: support training', 3000, 0, 0, ['s-train'])]
  return p
}
