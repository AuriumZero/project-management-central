import { Fragment } from 'react'
import { Modal } from './Modal'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
const MOD = isMac ? '⌘' : 'Ctrl'

/** Keys shown as separate caps; `+` joins keys pressed together, `/` separates alternatives. */
export const SHORTCUTS: ReadonlyArray<{ group: string; items: ReadonlyArray<readonly [string, string]> }> = [
  {
    group: 'Anywhere',
    items: [
      ['?', 'Show this list'],
      [`/ / ${MOD}+K`, 'Search tasks, tickets, RAID items, stakeholders, RACI rows and change requests'],
      ['1–9', 'Go to a tab: Dashboard, Plan & Gantt, Tickets, RAID log, Stakeholders, RACI, Budget, Changes, Close-out'],
      ['C', 'Open the calendar'],
      ['[ / ]', 'Previous or next project'],
      ['P', 'Switch between the program and the project (with two or more projects)'],
      ['N', 'Add a task, ticket, RAID item, stakeholder, RACI rows, budget line, change request or lesson on the tab you are on'],
      ['R', 'Write a status report'],
      ['D', 'Switch between light and dark'],
      ['H', 'History: undo several steps, and the audit trail of every change'],
      [`${MOD}+Z`, 'Undo'],
      [`${MOD}+Shift+Z / ${MOD}+Y`, 'Redo'],
      ['Esc', 'Close a dialog'],
    ],
  },
  {
    group: 'Program',
    items: [
      ['1–5', 'Go to a tab: Dashboard, Timeline, Dependencies, Budget, Lessons'],
      ['R', 'Write a program status report'],
    ],
  },
  {
    group: 'Plan & Gantt',
    items: [
      ['T', 'Scroll the chart to today'],
      ['G', 'Gantt only: show the chart alone for presenting, or bring the plan back'],
      ['Esc', 'Leave Gantt only'],
      ['Enter / Shift+Enter', 'Next or previous row in a column; Enter on the last row adds a task'],
      ['Tab', 'From a name to its Start, Days, Predecessors and Assignee'],
      ['↑ / ↓', 'On a row’s ID: move the row up or down'],
      [`${MOD}+V`, 'Paste cells from Excel into the rows below'],
    ],
  },
]

function Keys({ text }: { text: string }) {
  return (
    <span className="keys">
      {text.split(' / ').map((alt, i) => (
        <Fragment key={alt}>
          {i > 0 && <span className="or">or</span>}
          {alt.split(/\+(?=.)/).map((k, j) => <Fragment key={k + j}>{j > 0 && '+'}<kbd>{k}</kbd></Fragment>)}
        </Fragment>
      ))}
    </span>
  )
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      title="Keyboard shortcuts"
      onClose={onClose}
      onSubmit={onClose}
      className="wide"
      footer={<div className="r"><button className="btn primary">Close</button></div>}
    >
      <p className="note">Single-key shortcuts work when you are not typing in a field.</p>
      {SHORTCUTS.map(({ group, items }) => (
        <section key={group} className="sc-group">
          <h3>{group}</h3>
          <dl>
            {items.map(([keys, what]) => (
              <div key={keys}>
                <dt><Keys text={keys} /></dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </Modal>
  )
}
