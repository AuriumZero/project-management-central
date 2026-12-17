import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { BaselineDialog, baselineName, HolidaysDialog, ImportDialog, ProjectDialog, RestoreDialog, TaskDialog, TicketDialog } from './components/Dialogs'
import { BudgetLineDialog, BudgetView } from './components/Budget'
import { CalendarView } from './components/CalendarView'
import { ChangeDialog, ChangeLog } from './components/Changes'
import { CloseoutView } from './components/Closeout'
import type { CloseoutHandle } from './components/Closeout'
import { Dashboard } from './components/Dashboard'
import { DemoBanner, DemoPanel } from './components/Demo'
import type { DemoStop } from './components/Demo'
import { EarnedValuePanel } from './components/EarnedValue'
import { ChooseDataDialog, DataFilePanel, ReminderBanner } from './components/DataFile'
import { GanttChart } from './components/GanttChart'
import { HistoryDialog } from './components/History'
import { ProgramDialog, ProgramReportDialog, ProgramView } from './components/ProgramView'
import type { GanttHandle } from './components/GanttChart'
import { RiskLog, showRaidItem } from './components/RiskLog'
import { SearchDialog } from './components/Search'
import { ShortcutsDialog } from './components/Shortcuts'
import { StatusReportDialog } from './components/StatusReport'
import { StakeholderDialog, StakeholderRegister } from './components/StakeholderRegister'
import { RaciMatrix, RaciRolesDialog, RaciRowsDialog, showRaciItem } from './components/Raci'
import { rowsNeedingAttention } from './lib/raci'
import type { RiskLogHandle } from './components/RiskLog'
import { TicketBoard } from './components/TicketBoard'
import { isFiltered, NO_FILTERS } from './components/TicketBoard'
import type { DueFilter, TicketFilters } from './components/TicketBoard'
import { formatDay, today } from './lib/dates'
import { HEALTH_NAMES, scheduleHealth } from './lib/statusReport'
import { clearDemo, DEMO_IDS, demoState, demoUrl, isDemoUrl, loadDemo, saveDemo } from './lib/demo'
import { projectStats } from './lib/schedule'
import { hasProgram, programName, programOpen } from './lib/program'
import { applyTheme, loadTheme, saveTheme, shownTheme, THEMES } from './lib/theme'
import type { Theme } from './lib/theme'
import { loadState, parseBackup, saveState, seedState } from './lib/storage'
import { outline } from './lib/plan'
import { TICKET_TYPES, ZOOMS } from './lib/types'
import type { AppState, BudgetLine, ChangeRequest, Project, ProgramView as ProgramTab, Stakeholder, Status, Task, Ticket, TicketType, View } from './lib/types'
import type { Target } from './lib/search'
import type { SheetData } from './lib/xlsxRead'
import { historyReducer, initHistory } from './state/history'
import { useWhatIf } from './state/useWhatIf'
import { WhatIfPanel } from './components/WhatIf'
import { ExportMenu } from './components/ExportMenu'
import { PlanOptions } from './components/PlanOptions'
import { NewProjectMenu } from './components/NewProjectMenu'
import { useDataFile } from './state/useDataFile'
import { currentProject } from './state/reducer'

type Dialog =
  | { kind: 'project'; isNew: boolean; template?: boolean }
  | { kind: 'task'; task?: Task }
  | { kind: 'ticket'; ticket?: Ticket; status?: Status }
  | { kind: 'stakeholder'; stakeholder?: Stakeholder }
  | { kind: 'budget'; line?: BudgetLine }
  | { kind: 'change'; change?: ChangeRequest; preset?: Partial<ChangeRequest> }
  | { kind: 'raciRows' }
  | { kind: 'raciRoles' }
  | { kind: 'holidays' }
  | { kind: 'baseline' }
  | { kind: 'report' }
  | { kind: 'program' }
  | { kind: 'programReport' }
  | { kind: 'shortcuts' }
  | { kind: 'history' }
  | { kind: 'search' }
  | { kind: 'restore'; data: AppState }
  | { kind: 'import'; fileName: string; sheets: SheetData[] }

/** Tab order, for the 1–9 shortcuts. */
const VIEWS: readonly View[] = ['dashboard', 'gantt', 'board', 'risks', 'stakeholders', 'raci', 'budget', 'changes', 'closeout']
/** Program tab order, for 1–6 while the program shows. */
const PROGRAM_TABS: readonly ProgramTab[] = ['dashboard', 'timeline', 'dependencies', 'budget', 'lessons']

/** Whether a key press belongs to a field or dialog rather than to the app. */
const typingIn = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || !!target.closest('input, textarea, select, [role=dialog]'))

/** True in the downloaded single-file copy, which is opened from disk. */
const isOfflineCopy = typeof location !== 'undefined' && location.protocol === 'file:'

const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1)

/** Whether the project has anything to export. */
const hasContent = (p: Project) => p.tasks.length > 0 || p.risks.length > 0 || !!p.stakeholders?.length || !!p.raci?.rows.length || !!p.budget?.length || !!p.changes?.length

/** The workbook holds every part of the project, whichever tab you export from. */
const EXPORT_TITLE = 'Download the plan, Gantt chart, tickets, RAID log, stakeholders, RACI, budget and change requests as an Excel file'

/** e.g. ` · US + 2` on the toolbar button, empty when no holidays are on. */
function holidayLabel(p: Project): string {
  const n = p.customHolidays?.length ?? 0
  const parts = [p.usHolidays && 'US', n && String(n)].filter(Boolean)
  return parts.length ? ` · ${parts.join(' + ')}` : ''
}

const DETAILS_KEY = 'pmc.ui.details'
function initialDetails(): boolean {
  try {
    const saved = localStorage.getItem(DETAILS_KEY)
    if (saved) return saved === '1'
  } catch { /* storage blocked: fall through */ }
  return typeof window === 'undefined' || window.innerWidth >= 1200
}

/** An on/off view preference kept in this browser. */
function usePref(key: string, fallback: boolean): [boolean, (update: (v: boolean) => boolean) => void] {
  const [value, setValue] = useState(() => {
    try {
      const saved = localStorage.getItem(key)
      if (saved) return saved === '1'
    } catch { /* storage blocked */ }
    return fallback
  })
  useEffect(() => {
    try { localStorage.setItem(key, value ? '1' : '0') } catch { /* not critical */ }
  }, [key, value])
  return [value, setValue]
}

interface ToastState { message: string; action?: { label: string; run: () => void } }

/** Tasks that just reached 100% while some of their tickets (or their subtasks' tickets) are still open. */
function newlyFinished(before: Project | undefined, after: Project | undefined): { task: Task; open: number }[] {
  if (!before || !after || before.id !== after.id || before.tasks === after.tasks) return []
  const was = new Map(before.tasks.map((t) => [t.id, t.progress]))
  return after.tasks
    .filter((t) => t.progress >= 100 && (was.get(t.id) ?? 100) < 100)
    .map((task) => {
      const ids = new Set([task.id, ...after.tasks.filter((c) => c.parentId === task.id).map((c) => c.id)])
      return { task, open: after.tickets.filter((k) => ids.has(k.taskId) && k.status !== 'done').length }
    })
    .filter((x) => x.open > 0)
}

interface AppProps {
  initialState?: AppState
  fileAccess?: boolean
  /** The demo program, kept apart from the user's own data. On when the address has `?demo`. */
  demo?: boolean
}

export default function App({ initialState, fileAccess, demo = isDemoUrl() }: AppProps) {
  const [history, dispatch] = useReducer(historyReducer, initialState, (init) =>
    initHistory(init ?? (demo ? loadDemo(parseBackup) ?? demoState() : loadState() ?? seedState())))
  const state = history.present
  const whatIf = useWhatIf(state, dispatch)
  const [details, setDetails] = useState(initialDetails)
  // Gantt only: the chart without the task table, sidebar or header, for presenting.
  const [ganttOnly, setGanttOnly] = useState(false)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [filters, setFilters] = useState<TicketFilters>(NO_FILTERS)
  const [toastMsg, setToastMsg] = useState<ToastState | null>(null)
  const [critical, setCritical] = usePref('pmc.ui.critical', false)
  const [showBaseline, setShowBaseline] = usePref('pmc.ui.baseline', true)
  const [flags, setFlags] = usePref('pmc.ui.flags', true)
  // Which part of the Budget tab shows: the IO/PO lines or earned value.
  const [earned, setEarned] = usePref('pmc.ui.earnedValue', false)
  // RACI: only the rows missing an A or an R, or with more than one A.
  const [raciProblems, setRaciProblems] = useState(false)
  const [theme, setTheme] = useState<Theme>(loadTheme)
  const gantt = useRef<GanttHandle>(null)
  const risks = useRef<RiskLogHandle>(null)
  const closeout = useRef<CloseoutHandle>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const importInput = useRef<HTMLInputElement>(null)
  const warnedStorage = useRef(false)
  const project = currentProject(state)
  const showProgram = programOpen(state)
  const onGantt = !showProgram && project?.view === 'gantt'
  const presenting = ganttOnly && onGantt
  // Leaving the plan ends Gantt only, so coming back shows the table again.
  useEffect(() => { if (!onGantt) setGanttOnly(false) }, [onGantt])
  const replaceAll = useCallback((data: AppState) => dispatch({ type: 'replaceAll', state: data }), [])

  const toast = useCallback((message: string, action?: ToastState['action']) => setToastMsg({ message, action }), [])
  const closeDialog = useCallback(() => setDialog(null), [])
  const dataFile = useDataFile({ state, replaceAll, toast, supported: fileAccess, off: demo })

  useEffect(() => {
    if (!toastMsg) return
    const id = setTimeout(() => setToastMsg(null), toastMsg.action ? 8000 : 3200)
    return () => clearTimeout(id)
  }, [toastMsg])

  useEffect(() => {
    // The demo never writes over the user's own projects.
    if (demo) return saveDemo(state)
    if (!saveState(state) && !warnedStorage.current) {
      warnedStorage.current = true
      toast('This browser is not saving changes. Back up your data before closing.')
    }
  }, [state, toast, demo])

  // A deliverable belongs to one project: drop it when switching.
  const projectId = project?.id
  useEffect(() => { setFilters((f) => (f.deliverable ? { ...f, deliverable: '' } : f)) }, [projectId])

  // Finishing a task offers to close the tickets still open on it.
  const previous = useRef(project)
  useEffect(() => {
    const done = newlyFinished(previous.current, project)
    previous.current = project
    if (done.length !== 1) return
    const [{ task, open }] = done
    toast(`${task.name || 'Task'} is done. ${open} ticket${open === 1 ? ' is' : 's are'} still open.`, {
      label: open === 1 ? 'Close it' : `Close ${open} tickets`,
      run: () => { dispatch({ type: 'closeTaskTickets', taskId: task.id }); setToastMsg(null) },
    })
  }, [project, toast])

  useEffect(() => {
    try { localStorage.setItem(DETAILS_KEY, details ? '1' : '0') } catch { /* not critical */ }
  }, [details])

  useEffect(() => {
    applyTheme(theme)
    saveTheme(theme)
  }, [theme])

  // Keyboard shortcuts, listed in the Keyboard shortcuts dialog. None of them
  // fire while typing in a field or with a dialog open.
  const onShortcut = useRef<(e: KeyboardEvent) => void>(() => {})
  onShortcut.current = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase()
    // Search opens from anywhere, even a field, unless a dialog is up.
    if ((e.ctrlKey || e.metaKey) && key === 'k' && !e.altKey && !dialog) {
      e.preventDefault()
      return setDialog({ kind: 'search' })
    }
    if (typingIn(e.target) || dialog) return
    if (e.key === 'Escape' && presenting) return setGanttOnly(false)
    if (e.ctrlKey || e.metaKey) {
      if (e.altKey || (key !== 'z' && key !== 'y')) return
      e.preventDefault()
      whatIf.dispatch({ type: key === 'y' || e.shiftKey ? 'redo' : 'undo' })
      return
    }
    if (e.altKey) return
    const act = (run: () => void) => { e.preventDefault(); run() }
    if (e.key === '?') return act(() => setDialog({ kind: 'shortcuts' }))
    if (e.key === '/') return act(() => setDialog({ kind: 'search' }))
    if (key === 'h') return act(() => setDialog({ kind: 'history' }))
    if (key === 'd') return act(() => setTheme((t) => (shownTheme(t) === 'dark' ? 'light' : 'dark')))
    if (key === 'p' && hasProgram(state)) {
      return act(() => (showProgram && project ? selectProject(project.id) : dispatch({ type: 'openProgram' })))
    }
    if (showProgram) {
      const tab = /^[1-5]$/.test(e.key) ? PROGRAM_TABS[Number(e.key) - 1] : undefined
      if (tab) return act(() => dispatch({ type: 'openProgram', view: tab }))
      if (key === 'r') return act(() => setDialog({ kind: 'programReport' }))
      if (e.key === ']' && state.projects[0]) return act(() => selectProject(state.projects[0].id))
      return
    }
    if (e.key === '[' || e.key === ']') {
      const i = state.projects.findIndex((p) => p === project)
      const next = state.projects[i + (e.key === ']' ? 1 : -1)]
      if (next) act(() => selectProject(next.id))
      return
    }
    if (!project) return
    const view = /^[1-9]$/.test(e.key) ? VIEWS[Number(e.key) - 1] : undefined
    if (view) return act(() => dispatch({ type: 'setView', view }))
    if (key === 'r') return act(() => setDialog({ kind: 'report' }))
    if (key === 'c') return act(() => dispatch({ type: 'setView', view: 'calendar' }))
    if (key === 't' && project.view === 'gantt') return act(() => gantt.current?.scrollToToday())
    if (key === 'g' && project.view === 'gantt') return act(() => setGanttOnly((v) => !v))
    if (key === 'n') {
      if (project.view === 'gantt') act(() => gantt.current?.addTask())
      else if (project.view === 'board') act(() => setDialog({ kind: 'ticket' }))
      else if (project.view === 'risks') act(() => risks.current?.addRisk())
      else if (project.view === 'stakeholders') act(() => setDialog({ kind: 'stakeholder' }))
      else if (project.view === 'raci') act(() => setDialog({ kind: 'raciRows' }))
      else if (project.view === 'budget') act(() => setDialog({ kind: 'budget' }))
      else if (project.view === 'changes') act(() => setDialog({ kind: 'change' }))
      else if (project.view === 'closeout') act(() => closeout.current?.addLesson())
    }
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => onShortcut.current(e)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const selectProject = (id: string) => {
    dispatch({ type: 'selectProject', id })
    setFilters({ query: '', type: '' })
  }

  /** Opens a search result or calendar event where it lives. */
  const openItem = (hit: Target) => {
    setDialog(null)
    selectProject(hit.project.id)
    if (hit.kind === 'task') return setDialog({ kind: 'task', task: hit.item })
    if (hit.kind === 'raid') showRaidItem(hit.item)
    if (hit.kind === 'raci') { showRaciItem(hit.item.id); setRaciProblems(false) }
    const view = ({ ticket: 'board', raid: 'risks', stakeholder: 'stakeholders', raci: 'raci', change: 'changes' } as const)[hit.kind]
    dispatch({ type: 'setView', view })
    if (hit.kind === 'ticket') setDialog({ kind: 'ticket', ticket: hit.item })
    if (hit.kind === 'stakeholder') setDialog({ kind: 'stakeholder', stakeholder: hit.item })
    if (hit.kind === 'change') setDialog({ kind: 'change', change: hit.item })
  }

  const onRestoreFile = async (file: File | undefined) => {
    if (!file) return
    const parsed = parseBackup(await file.text())
    if (typeof parsed === 'string') toast(parsed)
    else setDialog({ kind: 'restore', data: parsed })
  }

  const exportExcel = async () => {
    if (!project) return
    try {
      // Loaded on first use so the spreadsheet code isn't part of the first page load.
      const { downloadPlan } = await import('./lib/excel')
      downloadPlan(project, state)
    } catch {
      toast("The Excel file couldn't be created. Try again.")
    }
  }

  const exportSmartsheet = async () => {
    if (!project) return
    try {
      const { downloadSmartsheet } = await import('./lib/smartsheet')
      downloadSmartsheet(project, state)
      toast('Saved a Smartsheet-ready file. In Smartsheet, use Import, then Microsoft Excel. Its second tab has the steps.')
    } catch {
      toast("The Smartsheet file couldn't be created. Try again.")
    }
  }

  const onImportFile = async (file: File | undefined) => {
    if (!file) return
    try {
      // Loaded on first use, like the export.
      const { readCsv, readWorkbook } = await import('./lib/xlsxRead')
      const sheets = /\.(csv|tsv|txt)$/i.test(file.name)
        ? readCsv(await file.text(), file.name.replace(/\.[^.]+$/, ''))
        : /\.xls$/i.test(file.name)
          ? null
          : await readWorkbook(new Uint8Array(await file.arrayBuffer()))
      if (!sheets) return toast('That is an old-style .xls file. Open it in Excel, save it as .xlsx, and import that.')
      setDialog({ kind: 'import', fileName: file.name, sheets })
    } catch (e) {
      toast(e instanceof Error && e.message ? e.message : "That file couldn't be read.")
    }
  }

  const importButton = (
    <button className="btn" onClick={() => importInput.current?.click()} title="Add tasks, RAID log items and tickets from an .xlsx or .csv file, to a new project or this one">Import from Excel</button>
  )

  const dialogProps = { dispatch, onClose: closeDialog, toast }

  const leaveDemo = () => {
    clearDemo()
    location.assign(demoUrl(false))
  }
  const resetDemo = () => {
    clearDemo()
    setDialog(null)
    replaceAll(demoState())
    toast('The demo is back to how it started.')
  }
  /** Opens one of the places the demo banner points to. */
  const goDemo = (stop: DemoStop) => {
    setDialog(null)
    if (stop === 'program' || stop === 'timeline') return dispatch({ type: 'openProgram', view: stop === 'program' ? 'dashboard' : 'timeline' })
    const web = state.projects.find((p) => p.id === DEMO_IDS.web) ?? state.projects[0]
    if (!web) return
    selectProject(web.id)
    if (stop === 'critical') {
      setCritical(() => true)
      setShowBaseline(() => true)
      dispatch({ type: 'setView', view: 'gantt' })
    } else if (stop === 'raid') {
      dispatch({ type: 'setView', view: 'risks' })
    } else if (stop === 'earned') {
      setEarned(() => true)
      dispatch({ type: 'setView', view: 'budget' })
    } else if (stop === 'changes') {
      dispatch({ type: 'setView', view: 'changes' })
    } else {
      dispatch({ type: 'setView', view: 'dashboard' })
      setDialog({ kind: 'report' })
    }
  }

  return (
    <div className={`app${presenting ? ' presenting' : ''}`}>
      <aside className="rail">
        <div className="brand">Project Management Central<small>Plans · Gantt · Tickets</small></div>
        <div className="seg theme-switch" role="group" aria-label="Theme">
          {THEMES.map(([t, label]) => (
            <button key={t} aria-pressed={theme === t} onClick={() => setTheme(t)} title={t === 'system' ? 'Follow your system setting' : `${label} theme (D switches)`}>{label}</button>
          ))}
        </div>
        <button className="btn search-open" onClick={() => setDialog({ kind: 'search' })} title="Find tasks, tickets, RAID items, stakeholders, RACI rows and change requests (/ or Ctrl+K)" aria-keyshortcuts="/ Control+K">
          <span>Search</span><kbd aria-hidden="true">/</kbd>
        </button>
        {/* Where your work is saved, near the top: losing it is the biggest risk with browser storage. */}
        {demo
          ? <DemoPanel onLeave={leaveDemo} />
          : <DataFilePanel file={dataFile} onOpen={() => fileInput.current?.click()} />}
        <div>
          <div className="label" id="projects-label">Projects</div>
          <nav className="plist" aria-labelledby="projects-label">
            {hasProgram(state) && (
              <button
                className="pitem program"
                aria-current={showProgram}
                onClick={() => dispatch({ type: 'openProgram' })}
                title="Every project in this file together: status, timeline and the milestones they wait on from each other (P)"
              >
                <span className="key" aria-hidden="true">◇</span>
                <span className="nm">{programName(state)}</span>
              </button>
            )}
            {state.projects.map((p) => (
              <button key={p.id} className={`pitem${hasProgram(state) ? ' in-program' : ''}`} aria-current={!showProgram && p === project} onClick={() => selectProject(p.id)}>
                <span className="key">{p.key}</span>
                <span className="nm">{p.name}</span>
                {p.closeout?.closed && <span className="closed-tag">Closed</span>}
              </button>
            ))}
            {state.projects.length === 0 && <div className="note">No projects yet.</div>}
          </nav>
        </div>
        <NewProjectMenu
          onNew={() => setDialog({ kind: 'project', isNew: true })}
          onTemplate={() => setDialog({ kind: 'project', isNew: true, template: true })}
          onImport={() => importInput.current?.click()}
        />
        {!demo && (
          <a
            className="btn demo-link"
            href={demoUrl(true)}
            title="A sample program of three linked projects to explore. It opens separately: your own projects aren't changed."
          >Explore the demo</a>
        )}
        <div className="rail-foot">
          <button className="btn ghost small" onClick={() => setDialog({ kind: 'shortcuts' })} title="Keyboard shortcuts (?)" aria-keyshortcuts="?">Shortcuts <kbd>?</kbd></button>
          {!isOfflineCopy && !demo && (
            <a
              className="btn ghost small"
              href={`${import.meta.env.BASE_URL}project-management-central-offline.html`}
              download
              title="One HTML file you can open with no internet. It keeps its own browser data, separate from this site: connect it to the same data file, or use Save and Open, to share projects between them."
            >Download offline copy</a>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            data-testid="restore-input"
            onChange={(e) => { void onRestoreFile(e.target.files?.[0]); e.target.value = '' }}
          />
          <input
            ref={importInput}
            type="file"
            accept=".xlsx,.xlsm,.xls,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            hidden
            data-testid="import-input"
            onChange={(e) => { void onImportFile(e.target.files?.[0]); e.target.value = '' }}
          />
        </div>
      </aside>

      <main className="main">
        {demo && !presenting && <DemoBanner onGo={goDemo} onReset={resetDemo} onLeave={leaveDemo} />}
        {!presenting && <ReminderBanner file={dataFile} />}
        {showProgram ? (
          <ProgramView
            state={state}
            dispatch={dispatch}
            onOpenProject={(id, view) => { selectProject(id); if (view) dispatch({ type: 'setView', view }) }}
            onOpenTask={(id, task) => { selectProject(id); setDialog({ kind: 'task', task }) }}
            onRename={() => setDialog({ kind: 'program' })}
            onReport={() => setDialog({ kind: 'programReport' })}
          />
        ) : !project ? (
          <div className="blank">
            <h2>Start your first project</h2>
            <p>A project holds a plan of dated tasks, shown as a Gantt chart, and a board of tickets.</p>
            <div className="blank-actions">
              <button className="btn primary" onClick={() => setDialog({ kind: 'project', isNew: true })}>Create a project</button>
              {importButton}
            </div>
          </div>
        ) : presenting ? (
          <>
            <div className="present-bar">
              <h1>{project.name}</h1>
              <div className="tools">
                <div className="seg" role="group" aria-label="Zoom">
                  {ZOOMS.map((z) => (
                    <button key={z} aria-pressed={project.zoom === z} onClick={() => dispatch({ type: 'setZoom', zoom: z })}>{capitalize(z)}</button>
                  ))}
                </div>
                <div className="seg" role="group" aria-label="Show on the chart">
                  <button aria-pressed={critical} onClick={() => setCritical((v) => !v)} title="Highlight the tasks that set the finish date">Critical path</button>
                  {project.baseline && <button aria-pressed={showBaseline} onClick={() => setShowBaseline((v) => !v)} title="Show the saved baseline under each bar">Baseline</button>}
                  <button aria-pressed={flags} onClick={() => setFlags((v) => !v)} title="Flag overdue tasks and tasks finishing later than the baseline">Flags</button>
                </div>
                <button className="btn" onClick={() => gantt.current?.scrollToToday()} aria-keyshortcuts="T">Today</button>
                <button className="btn primary" onClick={() => setGanttOnly(false)} title="Show the task table, sidebar and toolbar again (Esc or G)" aria-keyshortcuts="Escape G">Show plan</button>
              </div>
            </div>
            {whatIf.active && <WhatIfPanel state={state} project={project} whatIf={whatIf} onRaiseChange={(preset) => setDialog({ kind: 'change', preset })} />}
            <GanttChart
              ref={gantt}
              project={whatIf.chartProject(project)}
              dispatch={whatIf.dispatch}
              onEditTask={(task) => setDialog({ kind: 'task', task })}
              toast={toast}
              details={details}
              critical={critical || whatIf.active}
              showBaseline={showBaseline || whatIf.active}
              flags={flags}
              program={whatIf.preview}
              chartOnly
            />
          </>
        ) : (
          <>
            <ProjectHeader
              project={project}
              compact={project.view !== 'dashboard'}
              onEdit={() => setDialog({ kind: 'project', isNew: false })}
              onReport={() => setDialog({ kind: 'report' })}
              onHistory={() => setDialog({ kind: 'history' })}
            >
              <div className="seg" role="group" aria-label="Undo and redo">
                <button disabled={whatIf.active ? !whatIf.changes.length : !history.past.length} onClick={() => whatIf.dispatch({ type: 'undo' })} title="Undo (Ctrl+Z)" aria-keyshortcuts="Control+Z">Undo</button>
                <button disabled={whatIf.active || !history.future.length} onClick={() => dispatch({ type: 'redo' })} title="Redo (Ctrl+Shift+Z)" aria-keyshortcuts="Control+Shift+Z">Redo</button>
              </div>
            </ProjectHeader>
            <div className="toolbar">
              <div className="tabs" role="tablist" aria-label="View">
                <button role="tab" aria-selected={project.view === 'dashboard'} onClick={() => dispatch({ type: 'setView', view: 'dashboard' })}>Dashboard</button>
                <button role="tab" aria-selected={project.view === 'gantt'} onClick={() => dispatch({ type: 'setView', view: 'gantt' })}>Plan &amp; Gantt</button>
                <button role="tab" aria-selected={project.view === 'board'} onClick={() => dispatch({ type: 'setView', view: 'board' })}>Tickets</button>
                <button role="tab" aria-selected={project.view === 'risks'} onClick={() => dispatch({ type: 'setView', view: 'risks' })}>RAID log</button>
                <button role="tab" aria-selected={project.view === 'stakeholders'} onClick={() => dispatch({ type: 'setView', view: 'stakeholders' })}>Stakeholders</button>
                <button role="tab" aria-selected={project.view === 'raci'} onClick={() => dispatch({ type: 'setView', view: 'raci' })} title="Who is Responsible, Accountable, Consulted and Informed for each activity">RACI</button>
                <button role="tab" aria-selected={project.view === 'budget'} onClick={() => dispatch({ type: 'setView', view: 'budget' })}>Budget</button>
                <button role="tab" aria-selected={project.view === 'changes'} onClick={() => dispatch({ type: 'setView', view: 'changes' })}>Changes</button>
                <button role="tab" aria-selected={project.view === 'closeout'} onClick={() => dispatch({ type: 'setView', view: 'closeout' })}>Close-out</button>
                <button role="tab" aria-selected={project.view === 'calendar'} onClick={() => dispatch({ type: 'setView', view: 'calendar' })} title="Milestones, due dates and RAID key dates by month (C)" aria-keyshortcuts="C">Calendar</button>
              </div>
            </div>
            {project.view === 'dashboard' || project.view === 'closeout' || project.view === 'calendar' ? null : (
              // Every working tab lays out the same way: what you see on the left, what you do on the right.
              <div className="viewbar">
                <div className="tools view-tools">
                  {project.view === 'board' ? (
                    <div className="filters" role="search" aria-label="Ticket filters">
                      <input
                        className="input filter"
                        type="search"
                        placeholder="Filter tickets"
                        aria-label="Filter tickets"
                        value={filters.query}
                        onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
                      />
                      <select
                        className="input"
                        aria-label="Ticket type"
                        value={filters.type}
                        onChange={(e) => setFilters((f) => ({ ...f, type: e.target.value as TicketType | '' }))}
                      >
                        <option value="">All types</option>
                        {TICKET_TYPES.map((t) => <option key={t} value={t}>{capitalize(t)}</option>)}
                      </select>
                      <select
                        className="input deliverable"
                        aria-label="Deliverable"
                        title="Show tickets for one plan task. A parent task includes its subtasks' tickets."
                        value={filters.deliverable ?? ''}
                        onChange={(e) => setFilters((f) => ({ ...f, deliverable: e.target.value }))}
                      >
                        <option value="">All deliverables</option>
                        <option value="none">Not linked to a task</option>
                        {outline(project.tasks).map(({ task, depth }) => (
                          <option key={task.id} value={task.id}>{depth ? '\u00a0\u00a0\u00a0' : ''}{task.name || 'Untitled'}</option>
                        ))}
                      </select>
                      <select
                        className="input"
                        aria-label="Due date"
                        value={filters.due ?? ''}
                        onChange={(e) => setFilters((f) => ({ ...f, due: e.target.value as DueFilter }))}
                      >
                        <option value="">Any due date</option>
                        <option value="overdue">Overdue</option>
                        <option value="week">Due this week</option>
                        <option value="next14">Due in the next 14 days</option>
                        <option value="none">No due date</option>
                        <option value="range">Due between…</option>
                      </select>
                      {filters.due === 'range' && (
                        <span className="due-range">
                          <input className="input" type="date" aria-label="Due from" value={filters.dueFrom ?? ''} onChange={(e) => setFilters((f) => ({ ...f, dueFrom: e.target.value }))} />
                          <span aria-hidden="true">–</span>
                          <input className="input" type="date" aria-label="Due to" value={filters.dueTo ?? ''} onChange={(e) => setFilters((f) => ({ ...f, dueTo: e.target.value }))} />
                        </span>
                      )}
                      {isFiltered(filters) && <button className="btn ghost small" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>}
                    </div>
                  ) : project.view === 'raci' ? (
                    <div className="seg" role="group" aria-label="RACI rows">
                      <button aria-pressed={!raciProblems} onClick={() => setRaciProblems(false)}>All rows</button>
                      <button aria-pressed={raciProblems} onClick={() => setRaciProblems(true)} title="Rows with no A, more than one A, or no R">
                        Needs attention<span className="seg-n">{project.raci ? rowsNeedingAttention(project.raci).length : 0}</span>
                      </button>
                    </div>
                  ) : project.view === 'budget' ? (
                    <div className="seg" role="group" aria-label="Budget view">
                      <button aria-pressed={!earned} onClick={() => setEarned(() => false)} title="IO and PO lines with approved, committed and spent amounts">Lines</button>
                      <button aria-pressed={earned} onClick={() => setEarned(() => true)} title="Cost and schedule performance from the budget, the baseline and % complete">Earned value</button>
                    </div>
                  ) : project.view === 'gantt' ? (
                    <>
                      <div className="seg" role="group" aria-label="Zoom">
                        {ZOOMS.map((z) => (
                          <button key={z} aria-pressed={project.zoom === z} onClick={() => dispatch({ type: 'setZoom', zoom: z })}>{capitalize(z)}</button>
                        ))}
                        <button onClick={() => gantt.current?.scrollToToday()} aria-keyshortcuts="T" title="Scroll the chart to today (T)">Today</button>
                      </div>
                      <div className="seg" role="group" aria-label="Schedule insights">
                        <button
                          aria-pressed={critical}
                          onClick={() => setCritical((v) => !v)}
                          title="Highlight the tasks that set the finish date: if any of them slips, the project finishes later"
                        >Critical path</button>
                        <button
                          aria-pressed={!!project.baseline && showBaseline}
                          aria-haspopup="dialog"
                          onClick={() => setDialog({ kind: 'baseline' })}
                          title="Save the plan as it is now, then see how far tasks slip from it"
                        >Baseline{project.savedBaselines?.length && project.baseline ? `: ${baselineName(project.baseline)}` : ''}</button>
                        <button
                          aria-pressed={flags}
                          onClick={() => setFlags((v) => !v)}
                          title="Flag tasks that are past their finish date and tasks finishing later than the baseline"
                        >Flags</button>
                        <button
                          aria-pressed={whatIf.active}
                          onClick={whatIf.active ? whatIf.discard : whatIf.start}
                          title="Try slipping a task and see how the finish and critical path move, before you change the plan"
                        >What-if</button>
                      </div>
                      <PlanOptions
                        details={details}
                        onDetails={() => setDetails((d) => !d)}
                        workWeek={project.workWeek}
                        onWorkWeek={(workWeek) => dispatch({ type: 'setWorkWeek', workWeek })}
                        holidays={holidayLabel(project)}
                        onHolidays={() => setDialog({ kind: 'holidays' })}
                      />
                    </>
                  ) : null}
                </div>
                <div className="tools action-tools">
                  {project.view === 'gantt' && (
                    <button
                      className="btn"
                      onClick={() => setGanttOnly(true)}
                      title="Hide the task table, sidebar and toolbar to show the chart alone, for presenting (G)"
                      aria-keyshortcuts="G"
                    >Gantt only</button>
                  )}
                  {(project.view === 'board' || project.view === 'budget') && (
                    <button
                      className="btn"
                      onClick={() => importInput.current?.click()}
                      title={project.view === 'board'
                        ? 'Add tickets from an .xlsx or .csv file. A Deliverable column links each one to a plan task.'
                        : 'Add budget lines from an .xlsx or .csv file with an IO/PO number column and Approved, Committed or Spent amounts'}
                    >Import</button>
                  )}
                  <ExportMenu title={EXPORT_TITLE} disabled={!hasContent(project)} onExcel={() => void exportExcel()} onSmartsheet={() => void exportSmartsheet()} />
                  {project.view === 'gantt' ? <button className="btn primary" onClick={() => gantt.current?.addTask()}>+ Task</button>
                    : project.view === 'board' ? <button className="btn primary" onClick={() => setDialog({ kind: 'ticket' })}>+ Ticket</button>
                    : project.view === 'risks' ? <button className="btn primary" onClick={() => risks.current?.addRisk()} title="Add a risk, or an item of the type you're showing">+ Item</button>
                    : project.view === 'stakeholders' ? <button className="btn primary" onClick={() => setDialog({ kind: 'stakeholder' })}>+ Stakeholder</button>
                    : project.view === 'raci' ? <>
                      <button className="btn" onClick={() => setDialog({ kind: 'raciRoles' })} title="Add people from the stakeholder register, or type a name or role">+ Person or role</button>
                      <button className="btn primary" onClick={() => setDialog({ kind: 'raciRows' })} title="Add tasks from the plan, or type your own activities">+ Rows</button>
                    </>
                    : project.view === 'budget' ? <button className="btn primary" onClick={() => setDialog({ kind: 'budget' })}>+ Budget line</button>
                    : <button className="btn primary" onClick={() => setDialog({ kind: 'change' })}>+ Change request</button>}
                </div>
              </div>
            )}
            {project.view === 'dashboard' ? (
              <Dashboard
                project={project}
                onOpenTask={(task) => setDialog({ kind: 'task', task })}
                onOpenTicket={(ticket) => setDialog({ kind: 'ticket', ticket })}
                onView={(view) => { if (view === 'budget') setEarned(() => false); dispatch({ type: 'setView', view }) }}
                onOverdueTickets={() => { setFilters({ ...NO_FILTERS, due: 'overdue' }); dispatch({ type: 'setView', view: 'board' }) }}
                onOpenChange={(change) => setDialog({ kind: 'change', change })}
                onEarnedValue={() => { setEarned(() => true); dispatch({ type: 'setView', view: 'budget' }) }}
              />
            ) : project.view === 'board' ? (
              <>
              <TicketBoard
                project={project}
                filters={filters}
                dispatch={dispatch}
                onOpen={(ticket) => setDialog({ kind: 'ticket', ticket })}
                onNew={(status) => setDialog({ kind: 'ticket', status })}
              />
              </>
            ) : project.view === 'budget' ? (
              earned
                ? <EarnedValuePanel project={project} asOf={today()} onLines={() => setEarned(() => false)} />
                : <BudgetView project={project} program={state} dispatch={dispatch} toast={toast} onEdit={(line) => setDialog({ kind: 'budget', line })} />
            ) : project.view === 'closeout' ? (
              <CloseoutView ref={closeout} project={project} dispatch={dispatch} toast={toast} onView={(view) => { if (view === 'budget') setEarned(() => false); dispatch({ type: 'setView', view }) }} />
            ) : project.view === 'calendar' ? (
              <CalendarView state={state} project={project} onOpen={openItem} toast={toast} />
            ) : project.view === 'changes' ? (
              <ChangeLog project={project} onEdit={(change) => setDialog({ kind: 'change', change })} />
            ) : project.view === 'raci' ? (
              <RaciMatrix
                project={project}
                dispatch={dispatch}
                toast={toast}
                onlyProblems={raciProblems}
                onShowAll={() => setRaciProblems(false)}
                onAddRows={() => setDialog({ kind: 'raciRows' })}
                onAddRoles={() => setDialog({ kind: 'raciRoles' })}
              />
            ) : project.view === 'stakeholders' ? (
              <StakeholderRegister project={project} onEdit={(stakeholder) => setDialog({ kind: 'stakeholder', stakeholder })} />
            ) : project.view === 'risks' ? (
              <RiskLog ref={risks} project={project} dispatch={dispatch} toast={toast} />
            ) : (
              <>
              {whatIf.active && <WhatIfPanel state={state} project={project} whatIf={whatIf} onRaiseChange={(preset) => setDialog({ kind: 'change', preset })} />}
              <GanttChart
                ref={gantt}
                project={whatIf.chartProject(project)}
                dispatch={whatIf.dispatch}
                onEditTask={(task) => setDialog({ kind: 'task', task })}
                toast={toast}
                details={details}
                critical={critical || whatIf.active}
                showBaseline={showBaseline || whatIf.active}
                flags={flags}
                program={whatIf.preview}
              />
              </>
            )}
          </>
        )}
      </main>

      {dialog?.kind === 'project' && <ProjectDialog {...dialogProps} project={dialog.isNew ? undefined : project} templates={state.templates} fromTemplate={dialog.template} />}
      {dialog?.kind === 'task' && project && <TaskDialog {...dialogProps} dispatch={whatIf.dispatch} project={currentProject(whatIf.preview) ?? project} task={dialog.task} program={whatIf.preview} />}
      {dialog?.kind === 'program' && <ProgramDialog state={state} dispatch={dispatch} onClose={closeDialog} />}
      {dialog?.kind === 'programReport' && <ProgramReportDialog state={state} onClose={closeDialog} toast={toast} />}
      {dialog?.kind === 'ticket' && project && <TicketDialog {...dialogProps} project={project} ticket={dialog.ticket} status={dialog.status} />}
      {dialog?.kind === 'baseline' && project && <BaselineDialog {...dialogProps} project={project} shown={showBaseline} onShow={(v) => setShowBaseline(() => v)} />}
      {dialog?.kind === 'shortcuts' && <ShortcutsDialog onClose={closeDialog} />}
      {dialog?.kind === 'history' && <HistoryDialog history={history} dispatch={dispatch} onClose={closeDialog} />}
      {dialog?.kind === 'search' && <SearchDialog state={state} onOpen={openItem} onClose={closeDialog} />}
      {dialog?.kind === 'report' && project && <StatusReportDialog project={project} onClose={closeDialog} toast={toast} />}
      {dialog?.kind === 'stakeholder' && project && <StakeholderDialog {...dialogProps} project={project} stakeholder={dialog.stakeholder} />}
      {dialog?.kind === 'budget' && project && <BudgetLineDialog {...dialogProps} project={project} program={state} line={dialog.line} />}
      {dialog?.kind === 'change' && project && <ChangeDialog {...dialogProps} project={project} change={dialog.change} preset={dialog.preset} />}
      {dialog?.kind === 'raciRows' && project && <RaciRowsDialog dispatch={dispatch} onClose={closeDialog} project={project} />}
      {dialog?.kind === 'raciRoles' && project && <RaciRolesDialog dispatch={dispatch} onClose={closeDialog} project={project} />}
      {dialog?.kind === 'holidays' && project && <HolidaysDialog {...dialogProps} project={project} />}
      <ChooseDataDialog file={dataFile} />
      {dialog?.kind === 'import' && <ImportDialog {...dialogProps} fileName={dialog.fileName} sheets={dialog.sheets} project={project} />}
      {dialog?.kind === 'restore' && <RestoreDialog {...dialogProps} data={dialog.data} />}
      {toastMsg && (
        <div className="toast" role="status">
          {toastMsg.message}
          {toastMsg.action && <button className="toast-act" onClick={toastMsg.action.run}>{toastMsg.action.label}</button>}
        </div>
      )}
    </div>
  )
}

function ProjectHeader({ project, compact, onEdit, onReport, onHistory, children }: {
  project: NonNullable<ReturnType<typeof currentProject>>
  /** One line on the working tabs, so the plan, board and logs get the room; the Dashboard keeps the full header. */
  compact: boolean
  onEdit: () => void
  onReport: () => void
  onHistory: () => void
  /** Undo and redo, which work on every tab. */
  children?: ReactNode
}) {
  const { percent, openTickets, span } = projectStats(project)
  const health = compact ? scheduleHealth(project, today()) : null
  const actions = (
    <>
      <button className="btn ghost small" onClick={onEdit}>Edit</button>
      <button
        className="btn small"
        aria-haspopup="dialog"
        onClick={onReport}
        title="Write a status update for the project or one parent task, ready to copy into an email or chat"
      >Status report</button>
      <button
        className="btn ghost small"
        aria-haspopup="dialog"
        onClick={onHistory}
        title="Undo several steps at once, and see the audit trail of every change: what, when and who (H)"
        aria-keyshortcuts="H"
      >History</button>
      {children}
    </>
  )
  if (compact) {
    return (
      <div className="phead compact">
        <div className="title-row">
          <h1 title={project.description || undefined}>{project.name}</h1>
          {health && <span className={`health-pill ${health.health}`} title={health.why[0].toUpperCase() + health.why.slice(1)}>{HEALTH_NAMES[health.health]}</span>}
          <span className="head-meta">
            <span>{percent}% complete</span>
            {span && <span>{formatDay(span[0])} – {formatDay(span[1], { month: 'short', day: 'numeric', year: 'numeric' })}</span>}
            <span>{openTickets} open {openTickets === 1 ? 'ticket' : 'tickets'}</span>
          </span>
        </div>
        <div className="head-actions">{actions}</div>
      </div>
    )
  }
  return (
    <div className="phead">
      <div>
        <div className="title-row">
          <h1>{project.name}</h1>
          {actions}
        </div>
        {project.description && <p className="desc">{project.description}</p>}
      </div>
      <div className="stats">
        <div className="stat">
          <b>{percent}%</b><span>Complete</span>
          <div className="meter" aria-hidden="true"><i style={{ width: `${percent}%` }} /></div>
        </div>
        <div className="stat"><b>{project.tasks.length}</b><span>Tasks</span></div>
        <div className="stat"><b>{openTickets}</b><span>Open tickets</span></div>
        <div className="stat">
          <b className="span">{span ? `${formatDay(span[0])} – ${formatDay(span[1], { month: 'short', day: 'numeric', year: 'numeric' })}` : 'No dates yet'}</b>
          <span>Timeline</span>
        </div>
      </div>
    </div>
  )
}
