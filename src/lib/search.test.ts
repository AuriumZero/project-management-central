import { describe, expect, it } from 'vitest'
import { today } from './dates'
import { around, assignees, NO_SEARCH_FILTERS, search, terms } from './search'
import { seedProgram } from '../test/seed'
import { seedState } from './storage'

const asOf = today()
const state = seedState(asOf)
const find = (q: string, f = {}) => search(state, q, { ...NO_SEARCH_FILTERS, ...f }, asOf)
const titles = (q: string, f = {}) => find(q, f).map((h) => h.title)

describe('search', () => {
  it('splits words and keeps quoted phrases together', () => {
    expect(terms('  Mobile "nav wire"  x ')).toEqual(['mobile', 'nav wire', 'x'])
  })

  it('finds every kind of item by name, best match first', () => {
    const hits = find('wireframe')
    expect(hits[0].title).toBe('Wireframes')
    expect(hits.map((h) => h.kind)).toEqual(expect.arrayContaining(['task', 'ticket']))
    expect(titles('Morgan')).toContain('Morgan Reyes')
    expect(find('hosting').map((h) => h.kind)).toEqual(expect.arrayContaining(['raid', 'change']))
  })

  it('needs every word, in any field', () => {
    expect(titles('mobile nav')).toEqual(['Mobile nav wireframe'])
    expect(titles('mobile zebra')).toEqual([])
  })

  it('puts an exact id first: ticket keys, RAID ids and change request numbers', () => {
    expect(find('web-5')[0]).toMatchObject({ kind: 'ticket', ref: 'WEB-5', title: 'Old blog URLs return 404' })
    expect(find('cr2')[0]).toMatchObject({ kind: 'change', ref: 'CR2' })
    expect(find('D1')[0]).toMatchObject({ kind: 'raid', title: 'Big-bang launch or staged migration' })
  })

  it('matches notes and descriptions, with a snippet around the match', () => {
    const [hit] = find('301 redirects')
    expect(hit.title).toBe('Old blog URLs return 404')
    expect(hit.snippet).toContain('301 redirects')
    expect(around('a '.repeat(80) + 'needle ' + 'b '.repeat(80), 'needle', 30)).toMatch(/^….*needle.*…$/)
  })

  it('narrows by kind, open only, overdue and assignee', () => {
    expect(new Set(find('', { kinds: ['ticket'] }).map((h) => h.kind))).toEqual(new Set(['ticket']))
    expect(find('', { kinds: ['ticket'], open: true }).some((h) => h.kind === 'ticket' && h.item.status === 'done')).toBe(false)
    const changes = find('', { kinds: ['change'], open: true })
    expect(changes.every((h) => h.kind === 'change' && h.item.status === 'proposed')).toBe(true)
    expect(changes.length).toBe(2)
    const overdue = find('', { overdue: true })
    expect(overdue.map((h) => h.title)).toContain('Product data from the old CMS exports cleanly')
    expect(overdue.every((h) => h.kind !== 'stakeholder' && h.kind !== 'change')).toBe(true)
    const priya = find('', { assignee: 'priya' })
    expect(priya.map((h) => h.title)).toEqual(['Wireframes', 'Visual design'])
  })

  it('searches this project or every project in the file', () => {
    const program = seedProgram(asOf)
    const all = search(program, 'launch', NO_SEARCH_FILTERS, asOf)
    expect(new Set(all.map((h) => h.project.id))).toEqual(new Set(['p1', 'p2']))
    const here = search(program, 'launch', { ...NO_SEARCH_FILTERS, everywhere: false }, asOf)
    expect(new Set(here.map((h) => h.project.id))).toEqual(new Set([program.current]))
    expect(assignees(program, true)).toEqual(expect.arrayContaining(['Alex', 'Casey', 'Jordan', 'Priya', 'Sam']))
  })
})
