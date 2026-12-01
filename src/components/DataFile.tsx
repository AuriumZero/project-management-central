import { useState } from 'react'
import { formatSaved, summarize } from '../lib/dataFile'
import type { AppState } from '../lib/types'
import type { DataFile } from '../state/useDataFile'
import { Modal } from './Modal'

interface PanelProps {
  file: DataFile
  /** Opens the file picker for a manual Open. */
  onOpen: () => void
}

/** The sidebar block that says where the data is saved, with the buttons to change it. */
export function DataFilePanel({ file, onOpen }: PanelProps) {
  const [connecting, setConnecting] = useState(false)
  const { status } = file
  const openButton = <button className="btn ghost small" onClick={onOpen} title="Load data from a JSON file. It replaces what's open now.">Open file</button>

  if (!file.supported) {
    return (
      <div className="datafile" aria-label="Data file">
        <div className="df-status">
          <span className="dot" aria-hidden="true" />
          {file.savedAt ? `Saved to file ${formatSaved(file.savedAt)}` : 'Saved in this browser only'}
        </div>
        <div className="df-actions">
          <button className="btn ghost small" onClick={file.download} title="Download all your projects as a JSON file. Open it later, or in another browser, with Open file.">Save to file</button>
          {openButton}
        </div>
      </div>
    )
  }

  return (
    <div className="datafile" aria-label="Data file">
      {status.kind === 'none' && (
        <>
          <div className="df-status"><span className="dot" aria-hidden="true" />Saved in this browser only</div>
          <button className="btn primary small" onClick={() => setConnecting(true)}>Connect data file</button>
        </>
      )}
      {status.kind === 'checking' && <div className="df-status" role="status"><span className="dot busy" aria-hidden="true" />Opening {status.handle.name}…</div>}
      {status.kind === 'choose' && <div className="df-status"><span className="dot busy" aria-hidden="true" />Waiting for your choice…</div>}
      {status.kind === 'connected' && (
        <div className="df-status ok" title={`Changes save automatically to ${status.handle.name}`}>
          <span className="dot" aria-hidden="true" />
          <span>
            <span role="status">{status.saving ? 'Saving…' : `Saved to file · ${formatSaved(status.savedAt)}`}</span>
            <span className="df-name mono">{status.handle.name}</span>
          </span>
        </div>
      )}
      {status.kind === 'reconnect' && (
        <>
          <div className="df-status warn"><span className="dot" aria-hidden="true" />Not saving to file yet</div>
          <button className="btn primary small" onClick={file.reconnect} title="Your browser asks again after a restart. Click to allow saving to the file.">Reconnect {status.handle.name}</button>
        </>
      )}
      {status.kind === 'error' && (
        <>
          <div className="df-status warn" role="alert"><span className="dot" aria-hidden="true" />{status.message}</div>
          <div className="df-actions">
            <button className="btn small" onClick={file.reconnect}>Try again</button>
            <button className="btn small" onClick={() => setConnecting(true)}>Choose file</button>
          </div>
        </>
      )}
      <div className="df-actions">
        <button className="btn ghost small" onClick={file.download} title="Download a copy of all your projects as a JSON file">Save a copy</button>
        {openButton}
        {status.kind !== 'none' && status.kind !== 'checking' && (
          <button className="btn ghost small" onClick={file.disconnect} title="Stop saving to this file. Your data stays in this browser.">Disconnect</button>
        )}
      </div>
      {connecting && <ConnectDialog onClose={() => setConnecting(false)} connect={(existing) => { setConnecting(false); void file.connect(existing) }} />}
    </div>
  )
}

function ConnectDialog({ onClose, connect }: { onClose: () => void; connect: (existing: boolean) => void }) {
  return (
    <Modal
      title="Connect a data file"
      onClose={onClose}
      onSubmit={() => connect(false)}
      footer={<div className="r">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn" onClick={() => connect(true)}>Choose an existing file</button>
        <button className="btn primary">Create a new file</button>
      </div>}
    >
      <p>Every change will save to this file automatically. Put it in a folder that syncs, such as OneDrive, Google Drive, Dropbox or iCloud Drive, and it's backed up and ready on your other computers.</p>
      <p className="note">Use the same file from the offline copy to keep both in step. After a browser restart you'll be asked to reconnect with one click.</p>
    </Modal>
  )
}

/** Asks which data to keep when the file and this browser disagree. */
export function ChooseDataDialog({ file }: { file: DataFile }) {
  const { status } = file
  if (status.kind !== 'choose') return null
  return <Choose name={status.handle.name} fileData={status.file} modified={status.modified} file={file} />
}

function Choose({ name, fileData, modified, file }: { name: string; fileData: AppState; modified: number; file: DataFile }) {
  const browser = file.current
  const newer = file.changedAt === undefined ? '' : modified > file.changedAt ? 'file' : 'browser'
  return (
    <Modal
      title="Which data do you want to keep?"
      onClose={file.disconnect}
      onSubmit={() => void file.keep('file')}
      footer={<div className="r">
        <button type="button" className="btn" onClick={file.disconnect}>Cancel</button>
        <button type="button" className="btn" onClick={() => void file.keep('browser')}>Keep this browser's data</button>
        <button className="btn primary">Use the file's data</button>
      </div>}
    >
      <p>{name} already holds data that's different from what's in this browser.</p>
      <dl className="choose">
        <dt>In the file</dt>
        <dd>{summarize(fileData)}<span className="note"> · saved {formatSaved(modified)}</span>{newer === 'file' && <b className="newer"> newer</b>}</dd>
        <dt>In this browser</dt>
        <dd>{summarize(browser)}{file.changedAt && <span className="note"> · changed {formatSaved(file.changedAt)}</span>}{newer === 'browser' && <b className="newer"> newer</b>}</dd>
      </dl>
      <p className="note">The one you don't keep is replaced. Using the file's data can be undone with Undo.</p>
    </Modal>
  )
}

/** A gentle nudge when the data has gone a week without a save to file. */
export function ReminderBanner({ file }: { file: DataFile }) {
  const days = file.reminder
  if (days === null) return null
  const { status } = file
  return (
    <div className="reminder" role="note">
      <span>It's been {days} days since your projects were saved to a file. Your browser's copy is the only one.</span>
      <span className="r">
        {status.kind === 'reconnect' || status.kind === 'error'
          ? <button className="btn small primary" onClick={file.reconnect}>Reconnect {status.handle.name}</button>
          : <button className="btn small primary" onClick={file.download}>Save to file</button>}
        <button className="btn small ghost" onClick={file.snooze}>Not now</button>
      </span>
    </div>
  )
}
