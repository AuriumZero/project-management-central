import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { today } from '../lib/dates'
import { assignees, HIT_KINDS, MAX_HITS, narrows, NO_SEARCH_FILTERS, search, terms } from '../lib/search'
import type { Hit, HitKind, SearchFilters } from '../lib/search'
import type { AppState } from '../lib/types'
import { Modal } from './Modal'

const KIND_LABEL: Record<HitKind, string> = { task: 'Task', ticket: 'Ticket', raid: 'RAID', stakeholder: 'Stakeholder', raci: 'RACI', change: 'Change' }

// The query and filters stay put between openings in this tab, so searching again picks up where you left off.
const KEY = 'pmc.search'
function recall(): { query: string; filters: SearchFilters } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null')
    if (saved && typeof saved.query === 'string') return { query: saved.query, filters: { ...NO_SEARCH_FILTERS, ...saved.filters } }
  } catch { /* storage blocked or garbled */ }
  return { query: '', filters: NO_SEARCH_FILTERS }
}

/** Wraps each typed word found in `text` in <mark>. */
export function Highlight({ text, words }: { text: string; words: string[] }): ReactNode {
  if (!words.length) return text
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  return text.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : <Fragment key={i}>{part}</Fragment>))
}

interface SearchDialogProps {
  state: AppState
  onOpen: (hit: Hit) => void
  onClose: () => void
}

/**
 * Finds tasks, tickets, RAID items, stakeholders and change requests by
 * name, id, notes or description, in this project or every project, with
 * quick filters for open, overdue and one person's tasks.
 */
export function SearchDialog({ state, onOpen, onClose }: SearchDialogProps) {
  const [{ query: firstQuery, filters: firstFilters }] = useState(recall)
  const [query, setQuery] = useState(firstQuery)
  const [filters, setFilters] = useState(firstFilters)
  const box = useRef<HTMLInputElement>(null)
  const [active, setActive] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const listId = useId()
  useEffect(() => {
    try { sessionStorage.setItem(KEY, JSON.stringify({ query, filters })) } catch { /* not critical */ }
  }, [query, filters])
  // Typing replaces the last search; the arrow keys keep it.
  useEffect(() => { box.current?.select() }, [])

  const multi = state.projects.length > 1
  // With one project there is nothing to choose between.
  const everywhere = filters.everywhere || !multi
  const hits = useMemo(() => search(state, query, { ...filters, everywhere }, today()), [state, query, filters, everywhere])
  const people = useMemo(() => assignees(state, everywhere), [state, everywhere])
  const words = terms(query)
  const searching = words.length > 0 || narrows(filters)
  const shown = searching ? hits : []

  useEffect(() => setActive(0), [query, filters])
  useEffect(() => {
    list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  const set = (patch: Partial<SearchFilters>) => setFilters((f) => ({ ...f, ...patch }))
  const toggleKind = (k: HitKind) => set({ kinds: filters.kinds.includes(k) ? filters.kinds.filter((x) => x !== k) : [...filters.kinds, k] })

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    if (!shown.length) return
    setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length)
  }

  const open = (hit: Hit | undefined) => { if (hit) onOpen(hit) }

  return (
    <Modal
      title="Search"
      onClose={onClose}
      onSubmit={() => open(shown[active])}
      className="wide search"
      footer={
        <>
          <span className="note">↑ ↓ to move, Enter to open</span>
          <div className="r"><button type="button" className="btn" onClick={onClose}>Close</button></div>
        </>
      }
    >
      <input
        ref={box}
        className="input search-box"
        type="search"
        aria-label="Search"
        placeholder="Search names, ids like WEB-3 or R2, notes and descriptions"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKey}
        role="combobox"
        aria-expanded={shown.length > 0}
        aria-controls={listId}
        aria-activedescendant={shown.length ? `${listId}-${active}` : undefined}
        autoComplete="off"
      />
      <div className="search-filters" role="group" aria-label="Quick filters">
        <div className="seg" role="group" aria-label="Kinds">
          {HIT_KINDS.map(([k, label]) => (
            <button type="button" key={k} aria-pressed={filters.kinds.includes(k)} onClick={() => toggleKind(k)}>{label}</button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Which">
          <button type="button" aria-pressed={filters.open} onClick={() => set({ open: !filters.open })} title="Leave out finished tasks, done tickets, closed RAID items and decided change requests">Open only</button>
          <button type="button" aria-pressed={filters.overdue} onClick={() => set({ overdue: !filters.overdue })} title="Tasks past their finish, tickets past their due date and RAID items past their key date">Overdue</button>
        </div>
        <select className="input" aria-label="Assigned to" value={filters.assignee} onChange={(e) => set({ assignee: e.target.value })} title="Only tasks assigned to one person">
          <option value="">Anyone</option>
          {people.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        {multi && (
          <div className="seg" role="group" aria-label="Where">
            <button type="button" aria-pressed={!filters.everywhere} onClick={() => set({ everywhere: false })}>This project</button>
            <button type="button" aria-pressed={filters.everywhere} onClick={() => set({ everywhere: true })}>All projects</button>
          </div>
        )}
        {narrows(filters) && <button type="button" className="btn ghost small" onClick={() => setFilters((f) => ({ ...NO_SEARCH_FILTERS, everywhere: f.everywhere }))}>Clear filters</button>}
      </div>
      {!searching ? (
        <p className="note">Type to search, or pick a quick filter to list everything that matches it.</p>
      ) : !shown.length ? (
        <p className="note" role="status">Nothing matches{words.length ? ` “${query.trim()}”` : ''}{narrows(filters) ? ' with these filters' : ''}.</p>
      ) : (
        <>
          <p className="note search-count" role="status">
            {hits.length >= MAX_HITS ? `The first ${MAX_HITS} results` : `${hits.length} result${hits.length === 1 ? '' : 's'}`}
          </p>
          <ul className="search-hits" id={listId} role="listbox" aria-label="Results" ref={list}>
            {shown.map((h, i) => (
              <li
                key={`${h.project.id}-${h.kind}-${h.item.id}`}
                id={`${listId}-${i}`}
                data-i={i}
                role="option"
                aria-selected={i === active}
                className={i === active ? 'active' : undefined}
                onMouseMove={() => { if (i !== active) setActive(i) }}
                onClick={() => open(h)}
              >
                <span className={`hit-kind k-${h.kind}`}>{KIND_LABEL[h.kind]}</span>
                <span className="hit-main">
                  <span className="hit-title">
                    {h.ref && <span className="hit-ref"><Highlight text={h.ref} words={words} /></span>}
                    <Highlight text={h.title} words={words} />
                  </span>
                  <span className="hit-detail">
                    {multi && everywhere && <span className="hit-project">{h.project.name}</span>}
                    {h.detail}
                  </span>
                  {h.snippet && <span className="hit-snippet"><Highlight text={h.snippet} words={words} /></span>}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  )
}
