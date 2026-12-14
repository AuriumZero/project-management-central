import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ClipboardEvent, CSSProperties, Dispatch, InputHTMLAttributes, KeyboardEvent, PointerEvent as ReactPointerEvent, Ref } from 'react'
import { formatDay, fromDay, spanDays, toDay, today } from '../lib/dates'
import { finishVariance, formatVariance } from '../lib/baseline'
import { calendarOf, holidaysBetween, workdaysBetween } from '../lib/calendar'
import { criticalTasks, slack } from '../lib/critical'
import { statusPatch, WORK_STATUS_NAME, WORK_STATUSES, workStatus } from '../lib/workStatus'
import type { WorkStatus } from '../lib/workStatus'
import { describeFlags, hasFlags, NO_FLAGS, taskFlags } from '../lib/flags'
import type { TaskFlags } from '../lib/flags'
import type { Calendar } from '../lib/calendar'
import { dropsLinks, duration, formatPredecessors, outline, parsePredecessors, projectSummary } from '../lib/plan'
import type { OutlineRow } from '../lib/plan'
import { parseClipboard, parseDateText, parsePercent } from '../lib/paste'
import { dragOffsets, ganttLayout, ROW_HEIGHT } from '../lib/schedule'
import type { ChartRow, DragMode } from '../lib/schedule'
import type { AppState, Baseline, Project, Task } from '../lib/types'
import { feederOf } from '../lib/program'
import { describeTaskOverloads, overloads, taskOverloads } from '../lib/resources'
import type { Overload } from '../lib/resources'
import type { Action } from '../state/reducer'
import { AssigneeList, newTask } from './Dialogs'
import { clampColumn, ColumnResizer, fitColumn, MIN_COLUMN, useColumnWidths } from './ColumnResizer'

export interface GanttHandle {
  scrollToToday: () => void
  /** Adds a row to the plan (a subtask when `parentId` is given) and puts the cursor in its name. */
  addTask: (parentId?: string) => void
}

interface GanttChartProps {
  project: Project
  dispatch: Dispatch<Action>
  onEditTask: (task: Task) => void
  toast: (message: string) => void
  /** Show the Start, Finish, Days, Predecessors, Assignee and % columns. */
  details: boolean
  /** Highlight the critical path. */
  critical?: boolean
  /** Draw the saved baseline under each bar, with each task's slip. */
  showBaseline?: boolean
  /** Mark overdue tasks, ones finishing later than the baseline, and ones whose assignee is over-allocated. */
  flags?: boolean
  /** The whole file, to show milestones in other projects that tasks wait on. */
  program?: AppState
  ref?: Ref<GanttHandle>
}

/** A milestone in another project that a task waits on. */
interface OutsideFeeder { key: string; name: string; day: number; lag: number }

const short = (day: number) => formatDay(day, { month: 'short', day: 'numeric' })

/** Tooltip for the "waits on" badge: one line per milestone. */
function waitsText(feeders: OutsideFeeder[]): string {
  return `Waits on another project:\n${feeders.map((f) => `${f.key}: ${f.name} (${short(f.day)}${f.lag ? `, ${f.lag > 0 ? '+' : ''}${f.lag}d lag` : ''})`).join('\n')}`
}

/** Where a dragged row would land, and the line drawn there (`y` from the top of the names pane). */
interface DropSlot {
  parentId: string
  before: string | null
  y: number
}

/** The project summary row's id; it isn't a stored task. */
export const PROJECT_ROW = '__project'

interface Drag {
  id: string
  start: number
  end: number
  /** Pointer position for the floating date tip. */
  x: number
  y: number
}

interface LinkDrag {
  from: string
  x1: number
  y1: number
  x2: number
  y2: number
}

function useNarrow() {
  const query = () => typeof window !== 'undefined' && window.innerWidth < 760
  const [narrow, setNarrow] = useState(query)
  useEffect(() => {
    const onResize = () => setNarrow(query())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return narrow
}

/** Column widths in pixels; the grid is as wide as the visible columns. */
function columns(details: boolean, narrow: boolean, sized: Record<string, number> = {}) {
  const show = details && !narrow
  const w = (key: ResizableColumn, fallback: number) => show || key === 'name' ? sized[key] ?? fallback : 0
  return {
    show,
    id: 32,
    name: w('name', narrow ? 140 : 220),
    actions: narrow ? 58 : 112,
    start: w('start', 112),
    finish: w('finish', 112),
    days: w('days', 46),
    preds: w('preds', 84),
    assignee: w('assignee', 96),
    pct: w('pct', 46),
    status: w('status', 128),
  }
}

/** Columns whose headings have a drag handle, with the heading the handle names. */
const RESIZABLE = { name: 'Task', start: 'Start', finish: 'Finish', days: 'Days', preds: 'Predecessors', assignee: 'Assignee', pct: '%', status: 'Status' } as const
type ResizableColumn = keyof typeof RESIZABLE
const COLUMNS_KEY = 'pmc.ui.planColumns'

const GRID_KEY = 'pmc.ui.gridWidth'
function savedGridWidth(): number | null {
  try {
    const n = Number(localStorage.getItem(GRID_KEY))
    return n > 0 ? n : null
  } catch {
    return null
  }
}

export function GanttChart({ project, dispatch, onEditTask, toast, details, critical = false, showBaseline = false, flags = false, program, ref }: GanttChartProps) {
  const { tasks, zoom } = project
  const todayDay = today()
  const narrow = useNarrow()
  const [sized, setSized] = useColumnWidths(COLUMNS_KEY)
  const col = columns(details, narrow, sized)
  const full = col.id + col.name + col.assignee + col.start + col.finish + col.days + col.preds + col.pct + col.status + col.actions
  // The table pane can be dragged narrower than its columns, like Microsoft Project's split view.
  const [gridWidth, setGridWidth] = useState<number | null>(savedGridWidth)
  const [paneWidth, setPaneWidth] = useState(1200)
  const fallback = Math.max(360, Math.round(paneWidth * 0.5))
  const left = narrow ? full : Math.min(full, Math.max(200, gridWidth ?? fallback))

  const rows = useMemo(() => outline(tasks), [tasks])
  const visible = rows.filter((r) => !r.hidden)
  const summary = useMemo(() => projectSummary(tasks), [tasks])
  const numById = useMemo(() => new Map(rows.map((r) => [r.task.id, r.num])), [rows])
  const idByNum = useMemo(() => new Map(rows.map((r) => [r.num, r.task.id])), [rows])

  const chartRows: ChartRow[] = useMemo(() => [
    ...(summary ? [{ id: PROJECT_ROW, start: fromDay(summary.start), end: fromDay(summary.end), milestone: false, summary: true, deps: [] }] : []),
    ...visible.map((r) => ({ id: r.task.id, start: r.task.start, end: r.task.end, milestone: !!r.task.milestone, summary: r.hasChildren, deps: r.task.deps })),
  ], [summary, visible])
  const cal = calendarOf(project)
  const base = showBaseline ? project.baseline : undefined
  // Links with other projects: the milestones each task waits on, and who waits on each task.
  const outside = useMemo(() => {
    const feeders = new Map<string, OutsideFeeder[]>()
    const waiting = new Map<string, string[]>()
    if (!program || program.projects.length < 2) return { feeders, waiting }
    for (const t of tasks) {
      const list = (t.waitsOn ?? []).flatMap((l) => {
        const f = feederOf(program, l)
        return f ? [{ key: f.project.key, name: f.task.name.trim() || 'Untitled', day: toDay(f.task.end), lag: l.lag }] : []
      })
      if (list.length) feeders.set(t.id, list)
    }
    for (const p of program.projects) {
      if (p.id === project.id) continue
      for (const t of p.tasks) {
        for (const l of t.waitsOn ?? []) {
          if (l.project !== project.id) continue
          waiting.set(l.task, [...(waiting.get(l.task) ?? []), `${p.key}: ${t.name.trim() || 'Untitled'} (starts ${short(toDay(t.start))})`])
        }
      }
    }
    return { feeders, waiting }
  }, [program, project.id, tasks])
  const outsideDays = useMemo(() => [...outside.feeders.values()].flat().map((f) => f.day), [outside])
  const baseDays = useMemo(() => [...(base ? Object.values(base.tasks).flatMap((d) => [toDay(d.start), toDay(d.end)]) : []), ...outsideDays], [base, outsideDays])
  const layout = useMemo(() => ganttLayout(chartRows, zoom, todayDay, undefined, baseDays), [chartRows, zoom, todayDay, baseDays])
  const slackById = useMemo(
    () => (critical ? slack(tasks, cal, project.name) : null),
    [critical, tasks, project.workWeek, project.usHolidays, project.customHolidays])
  const criticalIds = useMemo(() => (slackById ? criticalTasks(tasks, cal, slackById, project.name) : null), [slackById, tasks, project.name])
  const isCritical = (id: string) => !!criticalIds?.has(id)
  // Slips are measured against the baseline whether or not its bars are drawn.
  const flagsById = useMemo(
    () => (flags ? new Map(tasks.map((t) => [t.id, taskFlags(t, todayDay, project.baseline, cal)])) : null),
    [flags, tasks, todayDay, project.baseline, project.workWeek, project.usHolidays, project.customHolidays])
  // People booked for more than they have, from today on, counting their work in every project.
  const overloadById = useMemo(() => {
    if (!flags) return null
    const prefix = `${project.id}::`
    const all = taskOverloads(overloads(program ?? { projects: [project] }, todayDay))
    return new Map([...all].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), v]))
  }, [flags, program, project, todayDay])
  /** Thin bars at each row's baseline dates; the project row spans the whole baseline. */
  const baseBars = useMemo(() => {
    if (!base) return []
    const all = Object.values(base.tasks)
    return chartRows.flatMap((r, i) => {
      const d = r.id === PROJECT_ROW
        ? all.length ? { start: Math.min(...all.map((x) => toDay(x.start))), end: Math.max(...all.map((x) => toDay(x.end))) } : null
        : base.tasks[r.id] ? { start: toDay(base.tasks[r.id].start), end: toDay(base.tasks[r.id].end) } : null
      if (!d) return []
      const x = (d.start - layout.min) * layout.dayWidth + (r.milestone ? layout.dayWidth / 2 - 4 : 0)
      return [{ id: r.id, x, y: i * ROW_HEIGHT + ROW_HEIGHT / 2 + 13, width: r.milestone ? 8 : (d.end - d.start + 1) * layout.dayWidth, milestone: r.milestone }]
    })
  }, [base, chartRows, layout.min, layout.dayWidth])
  /** Holidays in view (US and custom), shaded as days off. */
  const holidays = useMemo(
    () => holidaysBetween(layout.min, layout.max, cal).map((h) => ({ x: (h.day - layout.min) * layout.dayWidth, name: h.name })),
    [project.workWeek, project.usHolidays, project.customHolidays, layout.min, layout.max, layout.dayWidth])
  const holidayAt = useMemo(() => new Map(holidays.map((h) => [h.x, h.name])), [holidays])

  const scroller = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const headClip = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const measure = () => setPaneWidth(el.clientWidth)
    measure()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(el)
    return () => ro?.disconnect()
  }, [tasks.length > 0])

  const startSplit = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const handle = e.currentTarget
    const x0 = e.clientX
    const w0 = left
    let latest = w0
    handle.setPointerCapture(e.pointerId)
    const onMove = (ev: PointerEvent) => {
      latest = Math.min(full, Math.max(200, w0 + ev.clientX - x0))
      setGridWidth(latest)
    }
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      try { localStorage.setItem(GRID_KEY, String(latest)) } catch { /* not critical */ }
    }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
  }
  const splitter = !narrow && (
    <div className="g-split" role="separator" aria-orientation="vertical" aria-label="Resize the task table" title="Drag to resize the table" onPointerDown={startSplit} />
  )
  // Widening a column widens the table pane by the same amount, so the other columns stay in view.
  const colDrag = useRef<{ key: ResizableColumn; w0: number; left0: number } | null>(null)
  const resizeColumn = (key: ResizableColumn, width: number, base = colDrag.current ?? { key, w0: col[key], left0: left }, save = true) => {
    const w = clampColumn(width, key === 'name' ? 80 : MIN_COLUMN)
    setSized(key, w)
    if (narrow) return
    const pane = Math.max(200, base.left0 + w - base.w0)
    setGridWidth(pane)
    if (save) try { localStorage.setItem(GRID_KEY, String(pane)) } catch { /* not critical */ }
  }
  const resizer = (key: ResizableColumn) => (
    <ColumnResizer
      label={RESIZABLE[key]}
      width={col[key]}
      onStart={() => { colDrag.current = { key, w0: col[key], left0: left } }}
      onResize={(dx, done) => {
        const base = colDrag.current
        if (!base) return
        resizeColumn(key, base.w0 + dx, base, done)
        if (done) colDrag.current = null
      }}
      onFit={() => {
        const w = fitColumn(names.current, `c-${key}`, key === 'name' ? 80 : MIN_COLUMN)
        if (w) resizeColumn(key, w)
      }}
    />
  )
  const [drag, setDrag] = useState<Drag | null>(null)
  const [link, setLink] = useState<LinkDrag | null>(null)

  const scrollToToday = (behavior: ScrollBehavior = 'smooth') => {
    const el = scroller.current
    if (!el || layout.todayX == null) return
    el.scrollTo({ left: Math.max(0, layout.todayX - (el.clientWidth - left) / 4), behavior })
  }
  // New tasks go straight into the grid, like typing into a blank row in Microsoft Project.
  const [focusId, setFocusId] = useState<string | null>(null)
  const addTask = (parentId = '') => {
    const task = { ...newTask(project, parentId), name: parentId ? 'New subtask' : 'New task' }
    dispatch({ type: 'saveTask', task })
    setFocusId(task.id)
  }
  useEffect(() => {
    if (!focusId) return
    const input = scroller.current?.querySelector<HTMLInputElement>(`[data-id="${focusId}"] input.name`)
    if (!input) return
    input.focus()
    input.select()
    setFocusId(null)
  }, [focusId, tasks])

  useImperativeHandle(ref, () => ({ scrollToToday, addTask }))

  // Drag a row by its ID to reorder it. A parent moves with its subtasks among
  // the top-level tasks; a subtask moves within or between parents' groups.
  const names = useRef<HTMLDivElement>(null)
  const [rowDrag, setRowDrag] = useState<{ id: string; slot: DropSlot | null } | null>(null)
  const [focusGrip, setFocusGrip] = useState<string | null>(null)

  const dropSlots = (task: Task): DropSlot[] => {
    const pane = names.current
    if (!pane) return []
    const base = pane.getBoundingClientRect().top
    const edge = (id: string, side: 'top' | 'bottom') => (pane.querySelector(`[data-id="${id}"]`)?.getBoundingClientRect()[side] ?? base) - base
    if (!task.parentId) {
      const tops = visible.filter((r) => !r.depth)
      return [
        ...tops.map((r) => ({ parentId: '', before: r.task.id, y: edge(r.task.id, 'top') })),
        { parentId: '', before: null, y: edge(visible.at(-1)!.task.id, 'bottom') },
      ]
    }
    return visible.filter((r) => r.hasChildren && !r.task.collapsed).flatMap((p) => {
      const kids = visible.filter((r) => r.task.parentId === p.task.id)
      return [
        ...kids.map((k) => ({ parentId: p.task.id, before: k.task.id, y: edge(k.task.id, 'top') })),
        { parentId: p.task.id, before: null, y: edge(kids.at(-1)!.task.id, 'bottom') },
      ]
    })
  }

  const startRowDrag = (e: ReactPointerEvent<HTMLButtonElement>, task: Task) => {
    if (e.button !== 0) return
    e.preventDefault()
    const grip = e.currentTarget
    grip.setPointerCapture(e.pointerId)
    let y = e.clientY
    let slot: DropSlot | null = null
    let frame = 0
    const place = () => {
      const pane = names.current
      if (!pane) return
      const at = y - pane.getBoundingClientRect().top
      slot = dropSlots(task).reduce<DropSlot | null>((best, s) => (!best || Math.abs(s.y - at) < Math.abs(best.y - at) ? s : best), null)
      setRowDrag({ id: task.id, slot })
    }
    // Scrolls the plan while the pointer is held near its top or bottom edge.
    const tick = () => {
      const el = scroller.current
      if (el) {
        const r = el.getBoundingClientRect()
        const step = y < r.top + 70 ? -12 : y > r.bottom - 30 ? 12 : 0
        if (step) { el.scrollTop += step; place() }
      }
      frame = requestAnimationFrame(tick)
    }
    const onMove = (ev: PointerEvent) => { y = ev.clientY; place() }
    const onUp = () => {
      cancelAnimationFrame(frame)
      grip.removeEventListener('pointermove', onMove)
      grip.removeEventListener('pointerup', onUp)
      grip.removeEventListener('pointercancel', onCancel)
      setRowDrag(null)
      if (slot) dispatch({ type: 'reorderTask', id: task.id, parentId: slot.parentId, before: slot.before })
    }
    const onCancel = () => { slot = null; onUp() }
    grip.addEventListener('pointermove', onMove)
    grip.addEventListener('pointerup', onUp)
    grip.addEventListener('pointercancel', onCancel)
    frame = requestAnimationFrame(tick)
    place()
  }

  // Arrow keys on a row's ID move it up or down among its siblings.
  const moveRow = (e: KeyboardEvent<HTMLButtonElement>, task: Task) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    dispatch({ type: 'moveTask', id: task.id, by: e.key === 'ArrowUp' ? -1 : 1 })
    setFocusGrip(task.id)
  }
  useEffect(() => {
    if (!focusGrip) return
    names.current?.querySelector<HTMLButtonElement>(`[data-id="${focusGrip}"] .grip`)?.focus()
    setFocusGrip(null)
  }, [focusGrip, tasks])

  // Pasting cells copied from Excel fills this row and the ones below, column by
  // column from where you pasted, and adds tasks when it runs past the end, so a
  // column of names becomes that many tasks. It's one step to undo.
  const pasteRows = (e: ClipboardEvent<HTMLDivElement>) => {
    const field = e.target as HTMLElement
    const grid = parseClipboard(e.clipboardData.getData('text/plain'))
    const column = field.closest('[role=gridcell]')?.className.split(' ')[0] ?? ''
    const id = field.closest<HTMLElement>('[role=row]')?.dataset.id
    const columns = PASTE_COLUMNS.filter((c) => c === 'c-name' || col.show)
    if (!grid || !id || !columns.includes(column)) return
    e.preventDefault()
    field.blur()
    const start = visible.findIndex((r) => r.task.id === id)
    const first = columns.indexOf(column)
    const parentId = visible.at(-1)!.task.parentId
    const actions: Action[] = []
    const created: Task[] = []
    let skipped = 0
    grid.forEach((cells, i) => {
      let target = visible[start + i]?.task
      if (!target) {
        target = { ...newTask({ ...project, tasks: [...tasks, ...created] }, parentId), name: 'New task' }
        created.push(target)
        actions.push({ type: 'saveTask', task: target })
      }
      const patch: Partial<Task> & { days?: number } = {}
      cells.slice(0, columns.length - first).forEach((text, j) => {
        const value = pastedTaskValue(columns[first + j], text, target.id, idByNum)
        if (value) Object.assign(patch, value)
        else if (text.trim()) skipped++
      })
      if (patch.end && toDay(patch.end) < toDay(patch.start ?? target.start)) { delete patch.end; skipped++ }
      actions.push({ type: 'updateTask', id: target.id, patch })
    })
    dispatch({ type: 'batch', actions })
    toast(`Pasted ${grid.length} row${grid.length === 1 ? '' : 's'}${created.length ? `, adding ${created.length} task${created.length === 1 ? '' : 's'}` : ''}.`
      + (skipped ? ` ${skipped} value${skipped === 1 ? " wasn't" : "s weren't"} understood and ${skipped === 1 ? 'was' : 'were'} skipped.` : ''))
  }

  // Enter saves a cell and moves to the same column one row down (Shift+Enter: up), like a
  // spreadsheet. Enter on the last task, in any column, adds a new task below it at the same
  // level and puts the cursor in its name.
  const enterToNextRow = (e: KeyboardEvent<HTMLDivElement>) => {
    const input = e.target as HTMLElement
    if (e.key !== 'Enter' || !input.matches('input.cell')) return
    const column = input.closest('[role=gridcell]')?.className.split(' ')[0]
    const row = input.closest<HTMLElement>('[role=row]')
    if (!column || !row) return
    for (let next = row[e.shiftKey ? 'previousElementSibling' : 'nextElementSibling']; next; next = next[e.shiftKey ? 'previousElementSibling' : 'nextElementSibling']) {
      const target = next.matches('[role=row]') && next.querySelector<HTMLInputElement>(`.${column} input:not(:disabled)`)
      if (target) {
        target.focus()
        target.select()
        return
      }
    }
    if (!e.shiftKey && row.dataset.id) addTask(row.dataset.parent ?? '')
  }

  // Start each project and zoom level with today in view.
  useLayoutEffect(() => { scrollToToday('instant') }, [project.id, zoom])

  if (!tasks.length) {
    return (
      <div className="blank">
        <h2>No tasks in this plan</h2>
        <p>Add parent tasks for the big deliverables, then break each one into subtasks with an owner. The Gantt chart builds itself as you go.</p>
        <button className="btn primary" onClick={() => addTask()}>Add the first task</button>
      </div>
    )
  }

  const byId = (id: string) => tasks.find((t) => t.id === id)
  const hasKids = (id: string) => tasks.some((t) => t.parentId === id)

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>, task: Task) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (target.dataset.link) return startLink(e, task)
    e.preventDefault()
    const bar = e.currentTarget
    const group = hasKids(task.id)
    const handle = target.dataset.handle as DragMode | undefined
    const mode: DragMode = task.milestone || group ? 'move' : handle ?? 'move'
    const length = spanDays(task.start, task.end)
    const x0 = e.clientX
    let moved = false
    let offsets = { start: 0, end: 0 }
    bar.setPointerCapture(e.pointerId)

    const onMove = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - x0) > 3) moved = true
      if (!moved) return
      offsets = dragOffsets(mode, Math.round((ev.clientX - x0) / layout.dayWidth), length)
      setDrag({ id: task.id, ...offsets, x: ev.clientX, y: ev.clientY })
    }
    const onUp = () => {
      bar.removeEventListener('pointermove', onMove)
      bar.removeEventListener('pointerup', onUp)
      bar.removeEventListener('pointercancel', onUp)
      setDrag(null)
      if (!moved) return onEditTask(task)
      if (offsets.start || offsets.end) dispatch({ type: 'shiftTask', id: task.id, ...offsets })
    }
    bar.addEventListener('pointermove', onMove)
    bar.addEventListener('pointerup', onUp)
    bar.addEventListener('pointercancel', onUp)
  }

  /** Drag from the dot at the end of a bar onto another bar to link them finish-to-start. */
  const startLink = (e: ReactPointerEvent<HTMLDivElement>, task: Task) => {
    e.preventDefault()
    e.stopPropagation()
    const dot = e.target as HTMLElement
    const origin = body.current!.getBoundingClientRect()
    const r = dot.getBoundingClientRect()
    const x1 = r.left + r.width / 2 - origin.left
    const y1 = r.top + r.height / 2 - origin.top
    dot.setPointerCapture(e.pointerId)
    setLink({ from: task.id, x1, y1, x2: x1, y2: y1 })

    const onMove = (ev: PointerEvent) => {
      const o = body.current!.getBoundingClientRect()
      setLink({ from: task.id, x1, y1, x2: ev.clientX - o.left, y2: ev.clientY - o.top })
    }
    const onUp = (ev: PointerEvent) => {
      dot.removeEventListener('pointermove', onMove)
      dot.removeEventListener('pointerup', onUp)
      dot.removeEventListener('pointercancel', onUp)
      setLink(null)
      const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-tid]')
      const to = hit?.dataset.tid
      if (!to || to === task.id || to === PROJECT_ROW) return
      const succ = byId(to)
      if (!succ) return
      if (succ.deps.some((d) => d.id === task.id)) return toast('Those tasks are already linked.')
      const proposed = tasks.map((t) => (t.id === to ? { ...t, deps: [...t.deps, { id: task.id, type: 'FS' as const, lag: 0 }] } : t))
      if (dropsLinks(proposed)) return toast("That link would make a loop, or tie a task to its own parent.")
      dispatch({ type: 'addLink', from: task.id, to })
      toast(`Linked: ${succ.name} now starts after ${task.name}.`)
    }
    dot.addEventListener('pointermove', onMove)
    dot.addEventListener('pointerup', onUp)
    dot.addEventListener('pointercancel', onUp)
  }

  const dragged = drag && byId(drag.id)
  const tip = dragged && drag && (() => {
    const s = toDay(dragged.start) + drag.start
    const e = dragged.milestone ? s : toDay(dragged.end) + (hasKids(dragged.id) ? drag.start : drag.end)
    return dragged.milestone ? formatDay(s) : `${formatDay(s)} – ${formatDay(e)} · ${workdaysBetween(s, e, cal)}d`
  })()

  const gridStyle = {
    '--rh': `${ROW_HEIGHT}px`,
    '--c-id': `${col.id}px`, '--c-name': `${col.name}px`, '--c-assignee': `${col.assignee}px`, '--c-start': `${col.start}px`,
    '--c-finish': `${col.finish}px`, '--c-days': `${col.days}px`, '--c-preds': `${col.preds}px`, '--c-pct': `${col.pct}px`, '--c-status': `${col.status}px`,
    '--c-actions': `${col.actions}px`,
  } as CSSProperties

  return (
    <div className={`gantt${col.show ? ' details' : ''}`} ref={scroller} style={gridStyle}>
      <AssigneeList project={project} />
      <div className="g-inner" style={{ width: left + layout.width }}>
        <div className="g-head">
          <div className="g-corner" style={{ width: left }}>
            <div className="g-clip" ref={headClip}>
              <div className="grid-row" style={{ width: full }} role="row">
                <span className="c-id label" role="columnheader">ID</span>
                <span className="c-name label" role="columnheader">Task{resizer('name')}</span>
                <span className="c-actions label" role="columnheader"><span className="sr-only">Actions</span></span>
                {col.show && <>
                  <span className="c-start label" role="columnheader">Start{resizer('start')}</span>
                  <span className="c-finish label" role="columnheader">Finish{resizer('finish')}</span>
                  <span className="c-days label" role="columnheader">Days{resizer('days')}</span>
                  <span className="c-preds label" role="columnheader" title="Predecessors: row numbers, e.g. 3 or 5SS+2d">Pred.{resizer('preds')}</span>
                  <span className="c-assignee label" role="columnheader">Assignee{resizer('assignee')}</span>
                  <span className="c-pct label" role="columnheader">%{resizer('pct')}</span>
                  <span className="c-status label" role="columnheader">Status{resizer('status')}</span>
                </>}
              </div>
            </div>
            {splitter}
          </div>
          <div className="g-scale" style={{ width: layout.width }}>
            {layout.months.map((m) => <div key={m.x} className="g-mon" style={{ left: m.x }}>{m.label}</div>)}
            {layout.days.map((d) => (
              <div
                key={d.x}
                className={`g-day${d.weekStart ? ' wk' : ''}${d.isToday ? ' now' : ''}${holidayAt.has(d.x) ? ' hol' : ''}`}
                style={{ left: d.x, width: d.width }}
                title={holidayAt.get(d.x)}
              >{d.label}</div>
            ))}
            {zoom !== 'day' && layout.todayX != null && <div className="g-today-tag" style={{ left: layout.todayX }}>TODAY</div>}
          </div>
        </div>
        <div className="g-rows">
          <div className="g-names" style={{ width: left }} ref={names}>
           {rowDrag?.slot && <div className="drop-line" style={{ top: rowDrag.slot.y - 1, left: rowDrag.slot.parentId ? col.id + 18 : 0 }} aria-hidden="true" />}
           <div
             className="g-clip"
             role="grid"
             aria-label="Tasks"
             style={{ '--full': `${full}px` } as CSSProperties}
             onScroll={(e) => { if (headClip.current) headClip.current.scrollLeft = e.currentTarget.scrollLeft }}
             onKeyDown={enterToNextRow}
             onPaste={pasteRows}
           >
            {summary && (
              <ProjectRow project={project} summary={summary} show={col.show} dispatch={dispatch} />
            )}
            {visible.map((row) => (
              <TaskRow
                week={cal}
                key={row.task.id}
                row={row}
                show={col.show}
                narrow={narrow}
                canIndent={!row.task.parentId && !row.hasChildren && tasks.filter((t) => !t.parentId).indexOf(row.task) > 0}
                numById={numById}
                idByNum={idByNum}
                tasks={tasks}
                dispatch={dispatch}
                toast={toast}
                onEdit={() => onEditTask(row.task)}
                onAddSubtask={() => addTask(row.task.id)}
                dragging={rowDrag?.id === row.task.id}
                onGrab={(e) => startRowDrag(e, row.task)}
                onGripKey={(e) => moveRow(e, row.task)}
                flags={flagsById?.get(row.task.id)}
                overload={overloadById?.get(row.task.id)}
                home={project.id}
                baseline={project.baseline}
                feeders={outside.feeders.get(row.task.id)}
                waiting={outside.waiting.get(row.task.id)}
              />
            ))}
            <div className="g-add">
              <button className="btn ghost small" onClick={() => addTask()}>+ Add task</button>
            </div>
           </div>
           {splitter}
          </div>
          <div className="g-body" ref={body} style={{ width: layout.width, height: layout.height }}>
            {layout.gridLines.map((x) => <div key={`l${x}`} className="g-line" style={{ left: x }} />)}
            {project.workWeek === 'weekdays' && layout.weekends.map((w) => <div key={`w${w.x}`} className="g-wkend" style={{ left: w.x, width: w.width }} />)}
            {holidays.map((h) => <div key={`h${h.x}`} className="g-holiday" title={h.name} data-testid="holiday" style={{ left: h.x, width: Math.max(layout.dayWidth, 2) }} />)}
            {chartRows.map((r, i) => <div key={`r${r.id}`} className="g-rowline" style={{ top: (i + 1) * ROW_HEIGHT - 1 }} />)}
            {layout.todayX != null && <div className="g-today" style={{ left: layout.todayX - 1 }} />}
            <svg className="g-svg" width={layout.width} height={layout.height} aria-hidden="true">
              <defs>
                <marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M0 0 L8 4 L0 8 z" />
                </marker>
                <marker id="ahc" className="crit" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M0 0 L8 4 L0 8 z" />
                </marker>
              </defs>
              {layout.arrows.map((a) => {
                const hot = isCritical(a.from) && isCritical(a.to)
                return <path key={`${a.from}-${a.to}`} d={a.path} className={hot ? 'crit' : undefined} markerEnd={hot ? 'url(#ahc)' : 'url(#ah)'} />
              })}
              {link && <line className="link-preview" x1={link.x1} y1={link.y1} x2={link.x2} y2={link.y2} />}
            </svg>
            {baseBars.map((b) => (
              <div key={`b${b.id}`} className={`g-base${b.milestone ? ' ms' : ''}`} data-testid={`base-${b.id}`} style={{ left: b.x, top: b.y, width: b.width }} />
            ))}
            {chartRows.flatMap((r, i) => (outside.feeders.get(r.id) ?? []).map((f) => {
              const x = (f.day - layout.min) * layout.dayWidth + layout.dayWidth / 2
              const barX = layout.bars[i].x
              const y = i * ROW_HEIGHT + ROW_HEIGHT / 2
              return (
                <div key={`x${r.id}-${f.key}-${f.day}-${f.name}`}>
                  {barX > x + 6 && <div className="g-ext-line" style={{ left: x + 6, top: y, width: barX - x - 6 }} />}
                  <div
                    className="g-ext"
                    data-testid={`ext-${r.id}`}
                    style={{ left: x - 6, top: y - 6 }}
                    title={`Waits on ${f.key}: ${f.name}, ${short(f.day)}${f.lag ? ` (${f.lag > 0 ? '+' : ''}${f.lag}d lag)` : ''}`}
                  />
                </div>
              )
            }))}
            {layout.bars.map((bar) => {
              if (bar.id === PROJECT_ROW) {
                return (
                  <div key={bar.id} className="bar summary project" style={{ left: bar.x, top: bar.y, width: bar.width }} title={`${project.name}: whole project`}>
                    <span className="lbl">{project.name} · {summary?.progress ?? 0}%</span>
                  </div>
                )
              }
              const t = byId(bar.id)!
              const off = drag?.id === t.id ? drag : null
              const group = bar.kind === 'summary'
              const x = bar.x + (off ? off.start * layout.dayWidth : 0)
              const width = bar.width + (off && bar.kind === 'task' ? (off.end - off.start) * layout.dayWidth : 0)
              const done = t.progress >= 100
              const variance = base ? finishVariance(t, base, cal) : null
              const flag = flagsById?.get(t.id) ?? NO_FLAGS
              const overdue = flag.overdue !== null
              const label = `${t.name}${!t.milestone && t.progress ? ` · ${t.progress}%` : ''}${t.assignee ? ` · ${t.assignee}` : ''}${variance ? ` · ${formatVariance(variance)}` : ''}${overdue ? ` · ${flag.overdue}d overdue` : ''}`
              const crit = isCritical(t.id)
              const free = slackById?.get(t.id)
              const booked = overloadById?.get(t.id)
              const flagText = [hasFlags(flag) ? describeFlags(t, flag, project.baseline) : '', booked ? describeTaskOverloads(booked, project.id) : ''].filter(Boolean).join('\n')
              const title = (!slackById || free === undefined ? t.name
                : done ? `${t.name}: finished`
                : `${t.name}: ${crit ? 'critical, no slack' : `${free} working day${free === 1 ? '' : 's'} of slack`}`)
                + (flagText ? `\n${flagText}` : '')
              return (
                <div
                  key={t.id}
                  className={`bar ${bar.kind === 'milestone' ? 'ms' : group ? 'summary' : ''}${done ? ' done' : ''}${off ? ' dragging' : ''}${crit ? ' crit' : ''}${overdue ? ' overdue' : ''}${booked ? ' overbooked' : ''}`}
                  style={{ left: x, top: bar.y, width }}
                  title={title}
                  data-tid={t.id}
                  data-testid={`bar-${t.id}`}
                  onPointerDown={(e) => startDrag(e, t)}
                >
                  {bar.kind === 'task' && <>
                    <div className="fill" style={{ width: `${t.progress}%` }} />
                    <div className="h l" data-handle="start" />
                    <div className="h r" data-handle="end" />
                  </>}
                  {group && <div className="fill" style={{ width: `${t.progress}%` }} />}
                  <div className="link-dot" data-link="1" title="Drag onto another task to link them" />
                  <span className={`lbl${(variance && variance > 0) || overdue ? ' late' : ''}`}>{label}</span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
      {tip && drag && <div className="drag-tip" style={{ left: drag.x + 12, top: drag.y + 14 }}>{tip}</div>}
    </div>
  )
}

/** Grid columns a paste fills, left to right. */
const PASTE_COLUMNS = ['c-name', 'c-start', 'c-finish', 'c-days', 'c-preds', 'c-assignee', 'c-pct']

/** Turns one pasted cell into a change to a task, or null when it can't be read. */
function pastedTaskValue(column: string, text: string, id: string, idByNum: Map<number, string>): (Partial<Task> & { days?: number }) | null {
  const t = text.trim()
  switch (column) {
    case 'c-name': return t ? { name: t } : null
    case 'c-start': { const d = parseDateText(t); return d ? { start: d } : null }
    case 'c-finish': { const d = parseDateText(t); return d ? { end: d } : null }
    case 'c-days': {
      const n = Math.round(Number(t.replace(/\s*(d|days?)$/i, '')))
      return t && Number.isFinite(n) && n >= 1 ? { days: n } : null
    }
    case 'c-preds': {
      const deps = parsePredecessors(t, idByNum, id)
      return typeof deps === 'string' ? null : { deps }
    }
    case 'c-assignee': return { assignee: t }
    case 'c-pct': { const n = parsePercent(t); return n === null ? null : { progress: n } }
    default: return null
  }
}

/** A text input that saves when you leave it or press Enter, and reverts on Escape. */
function Cell({ value, onCommit, label, className = '', onKeyDown: extraKeyDown, ...rest }: {
  value: string
  onCommit: (value: string) => void
  label: string
  className?: string
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'className'>) {
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur()
    if (e.key === 'Escape') { e.currentTarget.value = value; e.currentTarget.blur() }
    extraKeyDown?.(e)
  }
  return (
    <input
      key={value}
      className={`cell ${className}`}
      defaultValue={value}
      aria-label={label}
      onKeyDown={onKeyDown}
      onBlur={(e) => { if (e.currentTarget.value !== value) onCommit(e.currentTarget.value) }}
      {...rest}
    />
  )
}

interface TaskRowProps {
  week: Calendar
  row: OutlineRow
  show: boolean
  narrow: boolean
  canIndent: boolean
  numById: Map<string, number>
  idByNum: Map<number, string>
  tasks: Task[]
  dispatch: Dispatch<Action>
  toast: (message: string) => void
  onEdit: () => void
  onAddSubtask: () => void
  dragging: boolean
  onGrab: (e: ReactPointerEvent<HTMLButtonElement>) => void
  onGripKey: (e: KeyboardEvent<HTMLButtonElement>) => void
  flags?: TaskFlags
  /** Over-booked runs of the people assigned, from today on. */
  overload?: Overload[]
  /** This project's id, to name tasks in other projects by their key. */
  home: string
  baseline?: Baseline
  /** Milestones in other projects this task waits on. */
  feeders?: OutsideFeeder[]
  /** Tasks in other projects waiting on this one, as text. */
  waiting?: string[]
}

function TaskRow({ week, row, show, narrow, canIndent, numById, idByNum, tasks, dispatch, toast, onEdit, onAddSubtask, dragging, onGrab, onGripKey, flags, overload, home, baseline, feeders, waiting }: TaskRowProps) {
  const { task, depth, hasChildren, num } = row
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const id = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(id)
  }, [armed])

  const update = (patch: Partial<Task> & { days?: number }) => dispatch({ type: 'updateTask', id: task.id, patch })
  const name = task.name || 'Untitled'
  const days = duration(task, week)
  const kids = tasks.filter((t) => t.parentId === task.id).length
  const asOf = today()
  const status = workStatus(task, asOf, tasks)

  // Tab from the name goes straight to Start, past the row buttons, so a row can be typed in one pass.
  const tabToStart = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Tab' || e.shiftKey || !show) return
    const next = e.currentTarget.closest('[role=row]')?.querySelector<HTMLInputElement>('.c-start input')
    if (!next) return
    e.preventDefault()
    next.focus()
  }

  const commitStart = (v: string) => {
    if (!v) return
    // Moving the start keeps the length, as in Microsoft Project.
    update({ start: v })
  }
  const commitFinish = (v: string) => {
    if (!v) return
    if (toDay(v) < toDay(task.start)) return toast('The finish date is before the start date.')
    update({ end: v })
  }
  const commitDays = (v: string) => {
    const n = Math.round(Number(v))
    if (!Number.isFinite(n) || n < 1) return toast('Days must be 1 or more.')
    update({ days: n })
  }
  const commitPreds = (v: string) => {
    const deps = parsePredecessors(v, idByNum, task.id)
    if (typeof deps === 'string') return toast(deps)
    const proposed = tasks.map((t) => (t.id === task.id ? { ...t, deps } : t))
    if (dropsLinks(proposed)) return toast("That link would make a loop, or tie a task to its own parent.")
    update({ deps })
  }
  const commitPct = (v: string) => {
    const n = Math.round(Number(v))
    if (!Number.isFinite(n) || n < 0 || n > 100) return toast('Progress is a number from 0 to 100.')
    update({ progress: n })
  }

  return (
    <div className={`g-name grid-row${depth ? ' sub' : ''}${hasChildren ? ' parent' : ''}${dragging ? ' row-dragging' : ''}`} role="row" data-row={num} data-id={task.id} data-parent={task.parentId}>
      <span className="c-id mono" role="gridcell">
        <button
          className="grip"
          onPointerDown={onGrab}
          onKeyDown={onGripKey}
          aria-label={`Move ${name}: drag, or press the up and down arrow keys`}
          title="Drag to move this row"
        >{num}</button>
      </span>
      <span className="c-name" role="gridcell" style={{ paddingLeft: depth * 18 }}>
        {hasChildren ? (
          <button
            className="twisty"
            aria-label={`${task.collapsed ? 'Show' : 'Hide'} subtasks of ${name}`}
            aria-expanded={!task.collapsed}
            onClick={() => dispatch({ type: 'toggleCollapse', id: task.id })}
          >{task.collapsed ? '▸' : '▾'}</button>
        ) : <span className="twisty-gap">{task.milestone ? '◆' : ''}</span>}
        <Cell value={task.name} label={`Name of row ${num}`} className="name" onKeyDown={tabToStart} onCommit={(v) => v.trim() ? update({ name: v.trim() }) : toast('A task needs a name.')} />
        {flags && hasFlags(flags) && (
          <span className="flags" role="img" aria-label={describeFlags(task, flags, baseline)} title={describeFlags(task, flags, baseline)}>
            {flags.overdue !== null && <span className="flag overdue">{flags.overdue}d over</span>}
            {flags.slip !== null && <span className="flag slip">+{flags.slip}d</span>}
          </span>
        )}
        {overload && (
          <span className="flags" role="img" aria-label={describeTaskOverloads(overload, home)} title={describeTaskOverloads(overload, home)}>
            <span className="flag overbooked">{Math.max(...overload.map((o) => o.peak))}%</span>
          </span>
        )}
        {feeders && (
          <span className="xlink in" role="img" aria-label={waitsText(feeders)} title={waitsText(feeders)}>⇠ {[...new Set(feeders.map((f) => f.key))].join(', ')}</span>
        )}
        {waiting && (
          <span className="xlink out" role="img" aria-label={`Waited on by ${waiting.join(', ')}`} title={`Other projects waiting on this:\n${waiting.join('\n')}`}>⇢ {waiting.length}</span>
        )}
        {task.pin && (
          <button
            className="pin-btn"
            onClick={() => dispatch({ type: 'unpinTask', id: task.id })}
            aria-label={`Let ${name} follow its predecessors again`}
            title={`Start set by hand: no earlier than ${formatDay(toDay(task.pin), { month: 'short', day: 'numeric' })}. Click to follow the predecessors again.`}
          >📌</button>
        )}
      </span>
      <span className="c-actions" role="gridcell">
        {armed ? (
          <button className="row-btn confirm" onClick={() => dispatch({ type: 'deleteTask', id: task.id })} aria-label={`Confirm delete ${name}`}>
            {kids ? `Delete ${kids + 1}?` : 'Delete?'}
          </button>
        ) : <>
          <button className="row-btn" onClick={onEdit} aria-label={`Edit ${name}`} title="Edit">✎</button>
          {!narrow && <>
            {!depth
              ? <button className="row-btn" onClick={onAddSubtask} aria-label={`Add subtask to ${name}`} title="Add subtask">＋</button>
              : <span className="row-btn-gap" />}
            {depth
              ? <button className="row-btn" onClick={() => dispatch({ type: 'outdentTask', id: task.id })} aria-label={`Make ${name} a parent task`} title="Outdent: make it a parent task">⇤</button>
              : <button className="row-btn" disabled={!canIndent} onClick={() => dispatch({ type: 'indentTask', id: task.id })} aria-label={`Make ${name} a subtask`} title="Indent: make it a subtask of the task above">⇥</button>}
          </>}
          <button className="row-btn danger" onClick={() => setArmed(true)} aria-label={`Delete ${name}`} title={kids ? 'Delete with its subtasks' : 'Delete'}>🗑</button>
        </>}
      </span>
      {show && <>
        <span className="c-start" role="gridcell">
          <Cell type="date" value={task.start} label={`Start of ${name}`} onCommit={commitStart} />
        </span>
        <span className="c-finish" role="gridcell">
          <Cell type="date" value={task.end} label={`Finish of ${name}`} onCommit={commitFinish} disabled={hasChildren || !!task.milestone} />
        </span>
        <span className="c-days" role="gridcell">
          <Cell type="number" min={1} value={String(days)} label={`Days for ${name}`} className="mono" onCommit={commitDays} disabled={hasChildren || !!task.milestone} />
        </span>
        <span className="c-preds" role="gridcell">
          <Cell value={formatPredecessors(task, numById)} label={`Predecessors of ${name}`} className="mono" placeholder="—" onCommit={commitPreds} />
        </span>
        <span className="c-assignee" role="gridcell">
          {hasChildren
            ? <span className="muted">—</span>
            : <Cell value={task.assignee} label={`Assignee of ${name}`} list="assignees" placeholder={depth ? 'Assign' : ''} onCommit={(v) => update({ assignee: v.trim() })} />}
        </span>
        <span className="c-pct" role="gridcell">
          <Cell type="number" min={0} max={100} value={String(task.progress)} label={`Percent complete for ${name}`} className="mono" onCommit={commitPct} disabled={hasChildren} />
        </span>
        <span className="c-status" role="gridcell">
          {hasChildren ? (
            <span className={`wstatus ro ${status}`} title="Rolled up from the subtasks">{WORK_STATUS_NAME[status]}</span>
          ) : (
            <select
              className={`cell wstatus ${status}`}
              aria-label={`Status of ${name}`}
              value={status}
              onChange={(e) => update(statusPatch(task, e.target.value as WorkStatus))}
            >
              {WORK_STATUSES.map(([s, label]) => <option key={s} value={s}>{label}</option>)}
            </select>
          )}
        </span>
      </>}
    </div>
  )
}

function ProjectRow({ project, summary, show, dispatch }: {
  project: Project
  summary: { start: number; end: number; progress: number }
  show: boolean
  dispatch: Dispatch<Action>
}) {
  return (
    <div className="g-name grid-row project" role="row" data-tid={PROJECT_ROW}>
      <span className="c-id mono" role="gridcell">0</span>
      <span className="c-name" role="gridcell">
        <span className="twisty-gap">▣</span>
        <Cell
          value={project.name}
          label="Project name"
          className="name"
          onCommit={(v) => v.trim() && dispatch({ type: 'updateProject', patch: { name: v.trim(), key: project.key, description: project.description } })}
        />
      </span>
      <span className="c-actions" role="gridcell" />
      {show && <>
        <span className="c-start mono ro" role="gridcell">{formatDay(summary.start, { month: 'short', day: 'numeric', year: '2-digit' })}</span>
        <span className="c-finish mono ro" role="gridcell">{formatDay(summary.end, { month: 'short', day: 'numeric', year: '2-digit' })}</span>
        <span className="c-days mono ro" role="gridcell">{workdaysBetween(summary.start, summary.end, calendarOf(project))}</span>
        <span className="c-preds" role="gridcell" />
        <span className="c-assignee ro muted" role="gridcell">Whole project</span>
        <span className="c-pct mono ro" role="gridcell">{summary.progress}</span>
        <span className="c-status" role="gridcell" />
      </>}
    </div>
  )
}
