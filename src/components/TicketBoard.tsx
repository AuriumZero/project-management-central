import { useState } from 'react'
import type { Dispatch } from 'react'
import { formatDay, toDay, today, weekday } from '../lib/dates'
import { PRIORITIES, STATUSES } from '../lib/types'
import type { Project, Status, Ticket, TicketType } from '../lib/types'
import type { Action } from '../state/reducer'

export type DueFilter = '' | 'overdue' | 'week' | 'next14' | 'none' | 'range'

export interface TicketFilters {
  query: string
  type: TicketType | ''
  /** A task id (a parent includes its subtasks' tickets), `none` for unlinked tickets, or `''` for all. */
  deliverable?: string
  due?: DueFilter
  /** Inclusive `YYYY-MM-DD` bounds for `due: 'range'`; either can be empty. */
  dueFrom?: string
  dueTo?: string
}

export const NO_FILTERS: TicketFilters = { query: '', type: '', deliverable: '', due: '', dueFrom: '', dueTo: '' }

export const isFiltered = (f: TicketFilters) => Boolean(f.query.trim() || f.type || f.deliverable || f.due)

/** Whether a due date passes the filter. Overdue leaves out tickets that are done. */
function dueMatches(t: Ticket, f: TicketFilters, todayDay: number): boolean {
  if (!f.due) return true
  if (f.due === 'none') return !t.due
  if (!t.due) return false
  const d = toDay(t.due)
  switch (f.due) {
    case 'overdue': return d < todayDay && t.status !== 'done'
    // Through Sunday of this week.
    case 'week': return d >= todayDay && d <= todayDay + ((7 - weekday(todayDay)) % 7)
    case 'next14': return d >= todayDay && d <= todayDay + 13
    case 'range': return (!f.dueFrom || d >= toDay(f.dueFrom)) && (!f.dueTo || d <= toDay(f.dueTo))
  }
}

export function filterTickets(project: Project, f: TicketFilters, todayDay = today()): Ticket[] {
  const q = f.query.trim().toLowerCase()
  const under = f.deliverable && f.deliverable !== 'none'
    ? new Set([f.deliverable, ...project.tasks.filter((t) => t.parentId === f.deliverable).map((t) => t.id)])
    : null
  return project.tickets.filter((t) =>
    (!f.type || t.type === f.type) &&
    (f.deliverable !== 'none' || !t.taskId) &&
    (!under || under.has(t.taskId)) &&
    dueMatches(t, f, todayDay) &&
    (!q || `${project.key}-${t.num} ${t.title} ${t.description}`.toLowerCase().includes(q)))
}

/** Highest priority first, then oldest ticket first. */
export function sortTickets(tickets: Ticket[]): Ticket[] {
  const rank = (t: Ticket) => PRIORITIES.indexOf(t.priority)
  return [...tickets].sort((a, b) => rank(b) - rank(a) || a.num - b.num)
}

interface TicketBoardProps {
  project: Project
  filters: TicketFilters
  dispatch: Dispatch<Action>
  onOpen: (ticket: Ticket) => void
  onNew: (status: Status) => void
}

export function TicketBoard({ project, filters, dispatch, onOpen, onNew }: TicketBoardProps) {
  const [dragId, setDragId] = useState<string | null>(null)
  const [over, setOver] = useState<Status | null>(null)
  const visible = filterTickets(project, filters)
  const filtered = isFiltered(filters)
  const todayDay = today()

  const drop = (status: Status, id: string) => {
    setOver(null)
    const ticket = project.tickets.find((t) => t.id === id)
    if (ticket && ticket.status !== status) dispatch({ type: 'setTicketStatus', id, status })
  }

  return (
    <div className="board">
      {STATUSES.map(([status, label]) => {
        const cards = sortTickets(visible.filter((t) => t.status === status))
        return (
          <section
            key={status}
            className={`col${over === status ? ' over' : ''}`}
            aria-label={label}
            onDragOver={(e) => { e.preventDefault(); setOver(status) }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null) }}
            onDrop={(e) => { e.preventDefault(); drop(status, e.dataTransfer.getData('text/plain')) }}
          >
            <div className="col-h">
              <h3>{label}<span className="n">{cards.length}</span></h3>
              <button className="btn ghost small" onClick={() => onNew(status)} aria-label={`New ticket in ${label}`}>+</button>
            </div>
            {cards.map((t) => {
              const task = project.tasks.find((x) => x.id === t.taskId)
              const late = Boolean(t.due) && t.status !== 'done' && toDay(t.due) < todayDay
              return (
                <button
                  key={t.id}
                  className={`card${dragId === t.id ? ' dragging' : ''}`}
                  draggable
                  onDragStart={(e) => { e.dataTransfer.setData('text/plain', t.id); e.dataTransfer.effectAllowed = 'move'; setDragId(t.id) }}
                  onDragEnd={() => setDragId(null)}
                  onClick={() => onOpen(t)}
                >
                  <span className="top">
                    <span className="k">{project.key}-{t.num}</span>
                    <span className={`pill ${t.priority}`}>{t.priority}</span>
                  </span>
                  <span className="ti">{t.title}</span>
                  <span className="meta">
                    <span className={`tag ${t.type}`}>{t.type}</span>
                    {t.due && <span className={`due mono${late ? ' late' : ''}`}>{late ? 'Overdue · ' : 'Due '}{formatDay(toDay(t.due))}</span>}
                    {task && <span>↳ {task.name}</span>}
                  </span>
                </button>
              )
            })}
            {cards.length === 0 && <div className="empty">{filtered ? 'No matching tickets' : 'Drop tickets here'}</div>}
          </section>
        )
      })}
    </div>
  )
}
