/** Places worth a look in the demo, shown as shortcuts on the banner. */
export type DemoStop = 'program' | 'timeline' | 'critical' | 'raid' | 'earned' | 'changes' | 'report'

const STOPS: ReadonlyArray<readonly [DemoStop, string, string]> = [
  ['program', 'Program dashboard', 'Status, milestones and RAID items across all three projects'],
  ['timeline', 'Program timeline', 'Every project on one timeline, with the milestones they wait on from each other'],
  ['critical', 'Gantt & critical path', 'The website plan with its critical path and slip against the baseline'],
  ['raid', 'RAID log', 'Risks, assumptions, issues, decisions and dependencies, with key dates'],
  ['earned', 'Earned value', 'Cost and schedule performance from the budget, baseline and progress'],
  ['changes', 'Change requests', 'Approve or reject a change and see the budget and baseline follow'],
  ['report', 'Status report', 'A ready-to-send status update written from the plan'],
]

interface Props {
  onGo: (stop: DemoStop) => void
  onReset: () => void
  onLeave: () => void
}

/** Says the demo is showing, with shortcuts to try and the ways out. */
export function DemoBanner({ onGo, onReset, onLeave }: Props) {
  return (
    <section className="demo-banner" aria-label="Demo">
      <div className="demo-top">
        <p>
          <b>Demo program.</b> Three linked projects with sample data. Change anything you like: it stays in this tab and never touches your own projects.
        </p>
        <span className="r">
          <button className="btn small" onClick={onReset} title="Put the sample data back the way it started">Reset demo</button>
          <button className="btn small primary" onClick={onLeave} title="Go to your own projects. The demo's changes are dropped.">Leave demo</button>
        </span>
      </div>
      <nav className="demo-stops" aria-label="Things to try">
        <span className="note">Try:</span>
        {STOPS.map(([stop, label, title]) => (
          <button key={stop} className="btn ghost small" onClick={() => onGo(stop)} title={title}>{label}</button>
        ))}
      </nav>
    </section>
  )
}

/** The sidebar block that takes the place of the data file controls in the demo. */
export function DemoPanel({ onLeave }: { onLeave: () => void }) {
  return (
    <div className="datafile" aria-label="Data file">
      <div className="df-status"><span className="dot" aria-hidden="true" />Demo data, kept in this tab only</div>
      <button className="btn ghost small" onClick={onLeave}>Go to my projects</button>
    </div>
  )
}
