import { describe, expect, it } from 'vitest'
import { diffStates } from './audit'
import { programBudget, totals } from './budget'
import { toDay } from './dates'
import { DEMO_IDS, demoState, demoUrl, isDemoUrl, loadDemo, saveDemo } from './demo'
import { earnedValue } from './earnedValue'
import { parseBackup } from './storage'
import { reducer } from '../state/reducer'

const asOf = toDay('2026-12-14')

describe('demoState', () => {
  const state = demoState(asOf)
  const [web, app, support] = state.projects

  it('is a program of three projects that opens on the program dashboard', () => {
    expect(state.projects.map((p) => p.id)).toEqual([DEMO_IDS.web, DEMO_IDS.app, DEMO_IDS.support])
    expect(state.program).toEqual({ name: 'Digital launch', open: true, view: 'dashboard' })
  })

  it('fills in every part of every project', () => {
    for (const p of state.projects) {
      expect(p.tasks.length, p.name).toBeGreaterThan(2)
      expect(p.tickets.length, p.name).toBeGreaterThan(0)
      expect(p.risks.length, p.name).toBeGreaterThan(0)
      expect(p.stakeholders?.length, p.name).toBeGreaterThan(0)
      expect(p.budget?.length, p.name).toBeGreaterThan(0)
      expect(p.baseline, p.name).toBeDefined()
    }
    expect(web.savedBaselines).toHaveLength(1)
    expect(web.changes?.length).toBeGreaterThan(1)
    expect(app.changes).toHaveLength(1)
    // Every RAID type shows up somewhere.
    const kinds = new Set(state.projects.flatMap((p) => p.risks.map((r) => r.kind)))
    expect([...kinds].sort()).toEqual(['assumption', 'decision', 'dependency', 'issue', 'risk'])
  })

  it('keeps its links between projects', () => {
    const waits = state.projects.flatMap((p) => p.tasks.flatMap((t) => (t.waitsOn ?? []).map((l) => `${p.key}:${t.name} → ${l.project}`)))
    expect(waits).toEqual([
      'APP:Build app screens → demo-web',
      'APP:App store launch → demo-web',
      'SUP:Write help articles → demo-app',
    ])
    // The app can't launch before the website does.
    const launch = web.tasks.find((t) => t.name === 'Launch')!
    const store = app.tasks.find((t) => t.name === 'App store launch')!
    expect(store.start > launch.end).toBe(true)
    expect(support.tasks[0].start > app.tasks.find((t) => t.name === 'Beta release')!.end).toBe(true)
  })

  it('shares an IO between projects, so the program budget rolls it up', () => {
    const roll = programBudget(state)
    expect(roll.byRef.find((r) => r.ref === 'IO-7731')?.parts).toHaveLength(3)
    expect(totals(app.budget!).approved).toBeGreaterThan(0)
  })

  it('has earned value to show', () => {
    expect(earnedValue(web, asOf)).not.toBeNull()
  })

  it('round-trips through storage', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } as unknown as Storage
    expect(loadDemo(parseBackup, storage)).toBeNull()
    saveDemo(state, storage)
    expect(loadDemo(parseBackup, storage)?.projects.map((p) => p.name)).toEqual(['Website relaunch', 'Mobile app', 'Support readiness'])
  })
})

describe('demo address', () => {
  it('reads ?demo', () => {
    expect(isDemoUrl('?demo')).toBe(true)
    expect(isDemoUrl('?x=1&demo=1')).toBe(true)
    expect(isDemoUrl('')).toBe(false)
  })

  it('adds and removes ?demo, keeping the rest', () => {
    expect(demoUrl(true, 'https://x.io/app/')).toBe('https://x.io/app/?demo')
    expect(demoUrl(true, 'https://x.io/app/?a=1#top')).toBe('https://x.io/app/?a=1&demo#top')
    expect(demoUrl(false, 'https://x.io/app/?demo')).toBe('https://x.io/app/')
    expect(demoUrl(false, 'https://x.io/app/?a=1&demo')).toBe('https://x.io/app/?a=1')
  })
})

describe('demo plan', () => {
  it('is already scheduled, so a first edit changes only what was edited', () => {
    const state = demoState()
    const task = state.projects[0].tasks.find((t) => t.name === 'Wireframes')!
    const after = reducer(state, { type: 'updateTask', id: task.id, patch: { name: 'Wireframes v2' } })
    expect(diffStates(state, after).flatMap((d) => d.changes.map((c) => c.name))).toEqual(['Wireframes v2'])
  })

  it('comes with a few days of audit trail', () => {
    const { audit = [] } = demoState()
    expect(audit.length).toBeGreaterThan(3)
    expect(new Set(audit.map((e) => e.by))).toEqual(new Set(['Morgan', 'Sam', 'Priya']))
  })
})
