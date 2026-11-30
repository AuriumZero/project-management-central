import { describe, expect, it } from 'vitest'
import { toDay } from './dates'
import { planWorkbook } from './excel'
import { readPlan } from './importPlan'
import { linkTickets } from './importTickets'
import { seedState } from './storage'
import type { Task } from './types'
import { readCsv, readWorkbook } from './xlsxRead'

const todayDay = toDay('2026-10-01')
const task = (id: string, name: string, parentId = ''): Task =>
  ({ id, name, start: '2026-10-05', end: '2026-10-06', progress: 0, deps: [], parentId, assignee: '' })

describe('importing tickets', () => {
  it('reads a tickets CSV with loose words for status, priority and type', () => {
    const csv = [
      'Summary,State,Priority,Issue Type,Due Date,Deliverable,Notes',
      'Fix login,In Progress,P1,Defect,10/9/2026,Build,Users get logged out',
      'Write copy,Closed,Low,Story,,Design / Wireframes,',
      'Plan party,Open,2,,,Nowhere,',
      'Loose end,Backlog,,Chore,,,',
    ].join('\n')
    const result = readPlan(readCsv(csv, 'tickets'), 'weekdays', todayDay)
    expect(result.tasks).toEqual([])
    expect(result.ticketSheet).toBe('tickets')
    expect(result.tickets.map((r) => [r.ticket.title, r.ticket.status, r.ticket.priority, r.ticket.type, r.ticket.due, r.ref])).toEqual([
      ['Fix login', 'doing', 'urgent', 'bug', '2026-10-09', 'Build'],
      ['Write copy', 'done', 'low', 'feature', '', 'Design / Wireframes'],
      ['Plan party', 'todo', 'high', 'task', '', 'Nowhere'],
      ['Loose end', 'backlog', 'medium', 'chore', '', ''],
    ])
    expect(result.tickets[0].ticket.description).toBe('Users get logged out')

    const plan = [task('b', 'Build'), task('d', 'Design'), task('w', 'Wireframes', 'd'), task('w2', 'Wireframes')]
    const { tickets, unmatched } = linkTickets(result.tickets, [], new Map(), plan)
    expect(tickets.map((t) => t.taskId)).toEqual(['b', 'w', '', ''])
    expect(unmatched).toEqual([{ title: 'Plan party', ref: 'Nowhere', line: 4 }])
  })

  it('matches by task number, by name ignoring case, and by "5 Name"', () => {
    const csv = 'Title,Status,Task\nA,To do,2\nB,To do,  build \nC,To do,1 - Design\n'
    const rows = readPlan(readCsv(csv, 'x'), 'weekdays', todayDay).tickets
    const plan = [task('d', 'Design'), task('b', 'Build')]
    expect(linkTickets(rows, [], new Map(), plan).tickets.map((t) => t.taskId)).toEqual(['b', 'b', 'd'])
  })

  it('links to tasks from the same file before tasks already in the project', () => {
    const rows = readPlan(readCsv('Title,Status,Deliverable\nA,Done,Build\n', 'x'), 'weekdays', todayDay).tickets
    const file = [task('new', 'Build')]
    expect(linkTickets(rows, file, new Map([[1, 'new']]), [task('old', 'Build')]).tickets[0].taskId).toBe('new')
  })

  it('reads back the tickets of a file exported from this app, linked to the same tasks', async () => {
    const project = seedState(todayDay).projects[0]
    const result = readPlan(await readWorkbook(planWorkbook(project, todayDay)), project.workWeek, todayDay)
    expect(result.taskSheet).toBe('Tasks')
    expect(result.ticketSheet).toBe('Tickets')
    const { tickets, unmatched } = linkTickets(result.tickets, result.tasks, result.taskIdByNum, [])
    expect(unmatched).toEqual([])
    const nameOf = (tasks: Task[], id: string) => tasks.find((t) => t.id === id)?.name
    const shape = (list: typeof tickets, tasks: Task[]) =>
      list.map((t) => ({ title: t.title, status: t.status, priority: t.priority, type: t.type, due: t.due, description: t.description, task: nameOf(tasks, t.taskId) }))
    expect(shape(tickets, result.tasks)).toEqual(shape([...project.tickets].sort((a, b) => a.num - b.num), project.tasks))
  })
})
