import { fromDay, today } from './dates'
import { parseBackup } from './storage'
import type { AppState } from './types'

/**
 * Saving to a data file the user picks, with the File System Access API
 * (Chrome and Edge, including the offline copy opened from disk). Other
 * browsers fall back to downloading and opening the same JSON file by hand.
 */

/** The parts of a FileSystemFileHandle the app uses. */
export interface DataFileHandle {
  readonly name: string
  getFile(): Promise<{ text(): Promise<string>; lastModified: number }>
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>
  queryPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>
}

interface PickerOptions {
  suggestedName?: string
  types?: { description: string; accept: Record<string, string[]> }[]
  id?: string
}
interface PickerWindow {
  showSaveFilePicker?(options?: PickerOptions): Promise<DataFileHandle>
  showOpenFilePicker?(options?: PickerOptions): Promise<DataFileHandle[]>
}

const picker = () => globalThis as unknown as PickerWindow

export function fileAccessSupported(): boolean {
  const w = picker()
  return typeof w.showSaveFilePicker === 'function' && typeof w.showOpenFilePicker === 'function'
}

export const DATA_FILE_NAME = 'project-management-central-data.json'
const TYPES = [{ description: 'Project data', accept: { 'application/json': ['.json'] } }]

/** Asks where to create a new data file. Null when the user cancels. */
export async function pickNewFile(): Promise<DataFileHandle | null> {
  try {
    return (await picker().showSaveFilePicker?.({ suggestedName: DATA_FILE_NAME, types: TYPES, id: 'pmc-data' })) ?? null
  } catch (e) {
    if (isAbort(e)) return null
    throw e
  }
}

/** Asks for an existing data file. Null when the user cancels. */
export async function pickExistingFile(): Promise<DataFileHandle | null> {
  try {
    const [handle] = (await picker().showOpenFilePicker?.({ types: TYPES, id: 'pmc-data' })) ?? []
    return handle ?? null
  } catch (e) {
    if (isAbort(e)) return null
    throw e
  }
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

/**
 * Whether the app may write to the file. With `ask`, shows the browser's
 * prompt, which needs a click to have just happened.
 */
export async function hasPermission(handle: DataFileHandle, ask: boolean): Promise<boolean> {
  const mode = { mode: 'readwrite' } as const
  try {
    if (!handle.queryPermission) return true
    if ((await handle.queryPermission(mode)) === 'granted') return true
    return ask && handle.requestPermission ? (await handle.requestPermission(mode)) === 'granted' : false
  } catch {
    return false
  }
}

export function serialize(state: AppState): string {
  return JSON.stringify(state, null, 2)
}

export async function writeDataFile(handle: DataFileHandle, text: string): Promise<void> {
  const stream = await handle.createWritable()
  await stream.write(text)
  await stream.close()
}

export type FileContents =
  | { kind: 'empty' }
  | { kind: 'data'; state: AppState; modified: number }
  | { kind: 'invalid'; message: string }

export async function readDataFile(handle: DataFileHandle): Promise<FileContents> {
  const file = await handle.getFile()
  const text = await file.text()
  if (!text.trim()) return { kind: 'empty' }
  const parsed = parseBackup(text)
  if (typeof parsed === 'string') return { kind: 'invalid', message: 'That file isn’t Project Management Central data. Choose another file, or create a new one.' }
  return { kind: 'data', state: parsed, modified: file.lastModified }
}

/** True when two states hold the same data once both are cleaned up the same way. */
export function sameData(a: AppState, b: AppState): boolean {
  const norm = (s: AppState) => {
    const parsed = parseBackup(JSON.stringify(s))
    return typeof parsed === 'string' ? '' : JSON.stringify({ ...parsed, current: '' })
  }
  return norm(a) === norm(b)
}

export function summarize(state: AppState): string {
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  const tasks = state.projects.reduce((n, p) => n + p.tasks.length, 0)
  const tickets = state.projects.reduce((n, p) => n + p.tickets.length, 0)
  return `${count(state.projects.length, 'project')}, ${count(tasks, 'task')}, ${count(tickets, 'ticket')}`
}

/** Downloads the data as a JSON file: the manual Save for browsers without file access. */
export function downloadData(state: AppState): void {
  const url = URL.createObjectURL(new Blob([serialize(state)], { type: 'application/json' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: `project-management-central-${fromDay(today())}.json` })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

// ---- Remembering the file between visits -------------------------------
// A file handle can't go in localStorage, but IndexedDB can hold one.

const DB = 'pmc'
const STORE = 'handles'
const KEY = 'dataFile'

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const req = run(db.transaction(STORE, mode).objectStore(STORE))
      req.onsuccess = () => { resolve(req.result ?? null); db.close() }
      req.onerror = () => { resolve(null); db.close() }
    } catch {
      resolve(null)
      db.close()
    }
  })
}

/** Where the connected file's handle is kept. Replaceable in tests. */
export const handleStore = {
  load: (): Promise<DataFileHandle | null> => withStore('readonly', (s) => s.get(KEY) as IDBRequest<DataFileHandle>),
  save: async (handle: DataFileHandle): Promise<void> => { await withStore('readwrite', (s) => s.put(handle, KEY)) },
  clear: async (): Promise<void> => { await withStore('readwrite', (s) => s.delete(KEY)) },
}

// ---- Backup reminder ---------------------------------------------------

export const SAVED_KEY = 'pmc.file.saved'
export const CHANGED_KEY = 'pmc.file.changed'
export const SINCE_KEY = 'pmc.file.since'
export const SNOOZE_KEY = 'pmc.file.snooze'
export const REMINDER_DAYS = 7
const DAY = 86_400_000

export interface ReminderInput {
  now: number
  /** Last save to the data file or download, if any. */
  saved?: number
  /** Last change to the data in this browser. */
  changed?: number
  /** When this browser first ran the app with this feature. */
  since?: number
  snoozedUntil?: number
}

/**
 * Days since the data was last saved to a file, when that's long enough to
 * deserve a reminder and there are changes that only this browser has.
 */
export function reminderDays({ now, saved, changed, since, snoozedUntil }: ReminderInput): number | null {
  const base = saved ?? since
  if (base === undefined || changed === undefined || changed <= base) return null
  if (snoozedUntil !== undefined && snoozedUntil > now) return null
  const days = Math.floor((now - base) / DAY)
  return days >= REMINDER_DAYS ? days : null
}

export const SNOOZE_DAYS = 3
export const snoozeUntil = (now: number) => now + SNOOZE_DAYS * DAY

export function readTime(key: string): number | undefined {
  try {
    const n = Number(localStorage.getItem(key))
    return n > 0 ? n : undefined
  } catch {
    return undefined
  }
}

export function writeTime(key: string, time: number): void {
  try { localStorage.setItem(key, String(time)) } catch { /* not critical */ }
}

/** "2:41 PM" today, "Nov 30, 2:41 PM" on another day. */
export function formatSaved(time: number, now = Date.now()): string {
  const d = new Date(time)
  const sameDay = d.toDateString() === new Date(now).toDateString()
  return d.toLocaleString(undefined, sameDay
    ? { hour: 'numeric', minute: '2-digit' }
    : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}
