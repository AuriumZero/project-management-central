import { describe, expect, it } from 'vitest'
import { toDay } from '../lib/dates'
import { seedState } from '../lib/storage'
import type { Ticket } from '../lib/types'
import { filterTickets, NO_FILTERS } from './TicketBoard'

// 2026-10-07 is a Wednesday.
const todayDay = toDay('2026-10-07')
const project = seedState(todayDay).projects[0]
const ticket = (title: string, due: string, status: Ticket['status'] = 'todo'): Ticket =>
  ({ id: title, num: 1, title, status, priority: 'medium', type: 'task', taskId: '', due, description: '', created: '2026-10-01' })
const withTickets = { ...project, tickets: [
  ticket('late', '2026-10-06'), ticket('late but done', '2026-10-01', 'done'), ticket('today', '2026-10-07'),
  ticket('sunday', '2026-10-11'), ticket('next monday', '2026-10-12'), ticket('in two weeks', '2026-10-21'), ticket('someday', ''),
] }
const titles = (f: Partial<typeof NO_FILTERS>) => filterTickets(withTickets, { ...NO_FILTERS, ...f }, todayDay).map((t) => t.title)

describe('ticket filters', () => {
  it('filters by due date', () => {
    expect(titles({ due: 'overdue' })).toEqual(['late'])
    expect(titles({ due: 'week' })).toEqual(['today', 'sunday'])
    expect(titles({ due: 'next14' })).toEqual(['today', 'sunday', 'next monday'])
    expect(titles({ due: 'none' })).toEqual(['someday'])
    expect(titles({ due: 'range', dueFrom: '2026-10-11', dueTo: '' })).toEqual(['sunday', 'next monday', 'in two weeks'])
    expect(titles({ due: 'range', dueFrom: '', dueTo: '2026-10-06' })).toEqual(['late', 'late but done'])
  })

  it('filters by deliverable, with a parent covering its subtasks', () => {
    const design = project.tasks.find((t) => t.name === 'Design')!
    const names = (deliverable: string) => filterTickets(project, { ...NO_FILTERS, deliverable }, todayDay).map((t) => t.title).sort()
    expect(names(design.id)).toEqual(['Mobile nav wireframe', 'Pick type and colour palette', 'Pricing page wireframe'])
    expect(names('none')).toEqual([])
    expect(names('')).toHaveLength(7)
  })
})
