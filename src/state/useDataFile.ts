import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CHANGED_KEY, downloadData, fileAccessSupported, handleStore, hasPermission, pickExistingFile, pickNewFile,
  readDataFile, readTime, reminderDays, SAVED_KEY, sameData, serialize, SINCE_KEY, SNOOZE_KEY, snoozeUntil,
  writeDataFile, writeTime,
} from '../lib/dataFile'
import type { DataFileHandle } from '../lib/dataFile'
import type { AppState } from '../lib/types'

export type FileStatus =
  | { kind: 'none' }
  /** A file was connected before, but the browser needs a click to allow saving again. */
  | { kind: 'reconnect'; handle: DataFileHandle }
  | { kind: 'checking'; handle: DataFileHandle }
  /** The file and this browser hold different data: the user picks one. */
  | { kind: 'choose'; handle: DataFileHandle; file: AppState; modified: number }
  | { kind: 'connected'; handle: DataFileHandle; saving: boolean; savedAt: number }
  | { kind: 'error'; handle: DataFileHandle; message: string }

interface Options {
  state: AppState
  replaceAll: (state: AppState) => void
  toast: (message: string) => void
  /** Injected in tests. */
  supported?: boolean
  /** The demo: no data file, no backup reminder, and nothing written for the user's own data. */
  off?: boolean
}

/** Autosave delay after the last change. */
export const SAVE_DELAY = 400

export function useDataFile({ state, replaceAll, toast, supported = fileAccessSupported(), off = false }: Options) {
  const [status, setStatus] = useState<FileStatus>({ kind: 'none' })
  const [savedAt, setSavedAt] = useState(() => readTime(SAVED_KEY))
  const [snoozed, setSnoozed] = useState(() => readTime(SNOOZE_KEY))
  const lastWritten = useRef('')
  const writing = useRef<Promise<void>>(Promise.resolve())
  const stateRef = useRef(state)
  stateRef.current = state

  const markSaved = useCallback((time = Date.now()) => {
    writeTime(SAVED_KEY, time)
    setSavedAt(time)
    return time
  }, [])

  /** Writes the data, one write at a time. Returns false when it failed and the status says why. */
  const write = useCallback(async (handle: DataFileHandle, data: AppState): Promise<boolean> => {
    const text = serialize(data)
    let ok = true
    const run = writing.current.then(async () => {
      if (text === lastWritten.current) return
      try {
        await writeDataFile(handle, text)
        lastWritten.current = text
      } catch (e) {
        ok = false
        setStatus(e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
          ? { kind: 'reconnect', handle }
          : { kind: 'error', handle, message: `Couldn’t save to ${handle.name}. It may have been moved, renamed or deleted.` })
      }
    })
    writing.current = run
    await run
    return ok
  }, [])

  /** Checks the file and lines it up with this browser's data. `ask` shows the browser's permission prompt. */
  const attach = useCallback(async (handle: DataFileHandle, ask: boolean, isNew = false) => {
    setStatus({ kind: 'checking', handle })
    if (!(await hasPermission(handle, ask))) {
      setStatus({ kind: 'reconnect', handle })
      return
    }
    let contents
    try {
      contents = await readDataFile(handle)
    } catch {
      setStatus({ kind: 'error', handle, message: `Couldn’t open ${handle.name}. It may have been moved, renamed or deleted.` })
      return
    }
    if (contents.kind === 'invalid') {
      toast(contents.message)
      if (isNew) {
        setStatus({ kind: 'none' })
        void handleStore.clear()
      } else {
        setStatus({ kind: 'error', handle, message: contents.message })
      }
      return
    }
    void handleStore.save(handle)
    const current = stateRef.current
    if (contents.kind === 'data' && !sameData(contents.state, current)) {
      setStatus({ kind: 'choose', handle, file: contents.state, modified: contents.modified })
      return
    }
    // Same data already in the file: nothing to write yet.
    lastWritten.current = contents.kind === 'data' ? serialize(current) : ''
    if (!(await write(handle, current))) return
    setStatus({ kind: 'connected', handle, saving: false, savedAt: markSaved() })
    if (isNew) toast(`Connected to ${handle.name}. Changes now save there automatically.`)
  }, [markSaved, toast, write])

  // Picks up the file connected on an earlier visit.
  const started = useRef(false)
  useEffect(() => {
    if (off) return
    if (readTime(SINCE_KEY) === undefined) writeTime(SINCE_KEY, Date.now())
    if (!supported || started.current) return
    started.current = true
    void handleStore.load().then((handle) => { if (handle) void attach(handle, false) })
  }, [attach, supported, off])

  // Notes when this browser's data changed, for the backup reminder.
  const first = useRef(state)
  useEffect(() => {
    if (!off && state !== first.current) writeTime(CHANGED_KEY, Date.now())
  }, [state, off])

  // Autosave.
  const connectedHandle = status.kind === 'connected' ? status.handle : null
  useEffect(() => {
    if (!connectedHandle || serialize(state) === lastWritten.current) return
    const id = setTimeout(() => {
      setStatus((s) => (s.kind === 'connected' && s.handle === connectedHandle ? { ...s, saving: true } : s))
      void write(connectedHandle, state).then((ok) => {
        if (!ok) return
        const time = markSaved()
        setStatus((s) => (s.kind === 'connected' && s.handle === connectedHandle ? { ...s, saving: false, savedAt: time } : s))
      })
    }, SAVE_DELAY)
    return () => clearTimeout(id)
  }, [connectedHandle, state, write, markSaved])

  const connect = useCallback(async (existing: boolean) => {
    try {
      const handle = existing ? await pickExistingFile() : await pickNewFile()
      if (handle) await attach(handle, true, true)
    } catch {
      toast('The file couldn’t be opened. Try again, or pick a different folder.')
    }
  }, [attach, toast])

  const reconnect = useCallback(() => {
    if (status.kind === 'reconnect' || status.kind === 'error') void attach(status.handle, true)
  }, [attach, status])

  const disconnect = useCallback(() => {
    setStatus({ kind: 'none' })
    lastWritten.current = ''
    void handleStore.clear()
  }, [])

  /** Resolves a 'choose' status by keeping the file's data or this browser's. */
  const keep = useCallback(async (which: 'file' | 'browser') => {
    if (status.kind !== 'choose') return
    const { handle, file } = status
    if (which === 'file') {
      lastWritten.current = serialize(file)
      replaceAll(file)
    } else {
      lastWritten.current = ''
      if (!(await write(handle, stateRef.current))) return
    }
    setStatus({ kind: 'connected', handle, saving: false, savedAt: markSaved() })
    toast(`Connected to ${handle.name}. Changes now save there automatically.`)
  }, [markSaved, replaceAll, status, toast, write])

  const download = useCallback(() => {
    downloadData(stateRef.current)
    markSaved()
  }, [markSaved])

  const now = Date.now()
  const reminder = off || status.kind === 'connected' || status.kind === 'checking' || status.kind === 'choose'
    ? null
    : reminderDays({ now, saved: savedAt, changed: readTime(CHANGED_KEY), since: readTime(SINCE_KEY), snoozedUntil: snoozed })


  const snooze = useCallback(() => {
    const until = snoozeUntil(Date.now())
    writeTime(SNOOZE_KEY, until)
    setSnoozed(until)
  }, [])

  const changedAt = readTime(CHANGED_KEY)
  return { supported, status, savedAt, changedAt, current: state, connect, reconnect, disconnect, keep, download, reminder, snooze }
}

export type DataFile = ReturnType<typeof useDataFile>
