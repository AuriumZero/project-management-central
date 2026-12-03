# Project Management Central

A personal project planner with a Gantt chart and a ticket board, built with React and TypeScript. It runs entirely in the browser.

[![CI and deploy](https://github.com/AuriumZero/project-management-central/actions/workflows/ci.yml/badge.svg)](https://github.com/AuriumZero/project-management-central/actions/workflows/ci.yml)

**[Live demo](https://auriumzero.github.io/project-management-central/)**: it opens with a sample project, so you can try it right away.

![Dashboard view](docs/dashboard.png)
![Gantt chart view](docs/gantt.png)
![Ticket board view](docs/board.png)

## Features

- **Dashboard.** The Dashboard tab is a one-screen summary of a project (the sample opens on it): an overall status (on track, at risk or off track, with the reason, judged the same way as the status report), % complete, the finish date against the baseline, the next milestones, overdue tasks, what's due in the next two weeks, open tickets by column with the urgent and past-due ones named, the top risks and issues, and **Decisions needed**: open decisions from the RAID log, high impact first. Every item opens the task, ticket or log behind it (decisions open the RAID log filtered to Decisions; close a decision with what was decided).
- **A plan that works like Microsoft Project.** The plan is an editable table next to the Gantt chart. You type names, start and finish dates, durations, predecessors, assignees and % complete straight into the grid. You can drag the divider to give the chart more room.
- **Quick task entry.** + Task adds a blank row with the cursor in its name, and Tab goes straight on to Start, Days, Predecessors and Assignee, so you can type a plan without opening a dialog. Enter moves down a column like a spreadsheet (Shift+Enter moves up), and Enter on the last row adds another task, so you can type a whole list of tasks in one go.
- **Drag to reorder.** Drag a row by its ID number to move it up or down. A summary task brings its subtasks with it, and a subtask can be dropped into a different summary task. With the ID focused, the up and down arrow keys move the row too.
- **Paste from Excel.** Copy cells in Excel or Google Sheets and paste into the plan: they fill the row you're on and the ones below, column by column from where you paste, and new tasks are added for anything past the end. A column of 20 names becomes 20 tasks. Dates in the usual Excel formats, durations, predecessors, assignees and percentages are understood, and the whole paste is one undo step. The RAID log takes pastes the same way.
- **Import from Excel.** Pick an .xlsx or .csv file and the app finds the task and RAID log sheets by their column headings: Task, Start, Finish, Days, % Complete, Assignee, Predecessors and Notes for the plan, and Item (or Risk), Type (Risk, Assumption, Issue or Decision), Impact, Likelihood and Notes for the RAID log. Common alternatives such as Microsoft Project's Task Name, Duration, Resource Names and Outline Level, or WBS numbers, indented names and a Phase column for subtasks, work too. You choose whether it becomes a new project or is added to the open one, and a file exported from the app imports back as it was. The .xlsx reader is hand-written as well, using the browser's built-in decompression.
- **Task status.** Each task has a Status dropdown next to % complete: Scheduled, Not started, In progress, On hold or Complete, and you can pick any of them. Complete sets 100%, and Scheduled or Not started set 0%. Typing 100% (or closing all of a task's tickets) makes it Complete, and logging work on a Scheduled or Not started task moves it to In progress. Until you pick one, a task shows Scheduled before its start date, Not started after it, and In progress once it has some % done. Parent tasks roll up from their subtasks. The Excel export has a Status column, and an imported Status column is read too.
- **Three levels of task.** Row 0 is the whole project, rolled up from everything below it. Parent tasks are the big deliverables and milestones. Subtasks sit under a parent and have an assignee. A parent's dates and progress come from its subtasks, and you can fold a parent to hide them.
- **Dependencies with link types.** You can use finish-to-start, start-to-start, finish-to-finish and start-to-finish links, with lag or lead in working days. Enter them as `3, 5SS+2d` in the Predecessors column, pick them in the task dialog (predecessors and successors), or drag from the dot at the end of one bar onto another.
- **Critical path.** The Critical path button highlights the unfinished tasks and links that set the finish date, worked out with a backward pass through every link type and lag. Hover a bar to see how many working days of slack it has.
- **Baseline.** Save the plan as a baseline when it's agreed. Each task's original dates show as a thin bar under its bar, and the label says how many working days it's running late or early. The sample project ships with one. After a re-plan, **Save as new baseline** keeps the earlier one too: the Baselines dialog lists them by name and date with how the finish compares to each, and you pick which one the chart, flags, dashboard and status report measure against.
- **Overdue and slip flags.** Tasks past their finish date and not yet done get a red "5d over" tag in the task list and a striped red bar on the chart. Tasks now finishing later than the baseline get an orange "+2d" tag (in working days). Hover either for the details, and the Flags button turns them off.
- **Auto-scheduling, as in Microsoft Project.** A task with predecessors starts as soon as they allow and follows them when they move, earlier or later. Typing a start date or dragging a bar pins it (📌) as "start no earlier than": links can still push it later but won't pull it earlier, and clicking the pin hands it back to the schedule. Links that would create a loop are refused.
- **Row buttons.** Every row has buttons to edit, add a subtask, indent or outdent, and delete (with a confirm click), so you don't have to open the task first.
- **Working days.** Durations and lag skip Saturdays and Sundays by default, like Microsoft Project's standard calendar. The Working days setting in the toolbar switches a project to counting all seven days. The **Holidays** button takes days off out too: the 11 US federal holidays on the days they're observed (a Saturday holiday moves to the Friday before, a Sunday one to the Monday after), computed for any year, and your own named days, either once or every year (Christmas Eve, a company shutdown). Holidays are shaded on the chart and in the Excel export, saved per project and off by default. Changing them keeps each task's length in working days, so finish dates move instead.
- **Drag to reschedule.** Drag a bar to move it, or drag either end to change its length. Undo and redo are available with Ctrl+Z / Ctrl+Shift+Z.
- **Export to Excel.** Downloads an .xlsx file. The Tasks sheet has every column plus predecessors and successors, with the project and parent tasks in bold. The Gantt chart sheet draws the timeline with colored cells, one column per day. A third sheet holds the RAID log, with notes wrapped.
- **Ticket board.** Four columns (Backlog, To do, In progress, Done) with drag and drop, priorities, types, due dates with an overdue flag, and links to plan tasks. A task with tickets takes its % complete from the share of them that are done, and marking a task 100% offers to close the tickets still open on it. Filter the board by text, type, deliverable (a parent task covers its subtasks' tickets) and due date: overdue, this week, the next 14 days, none, or a date range.
- **Ticket import.** Tickets come in from Excel or CSV with the plan import, or from Import on the Tickets tab. Use a Title column plus Status or Priority, and optionally Type, Due, Description and Deliverable. The Deliverable links each ticket to a plan task by its name, `Parent / Task`, or the task's ID number, and the preview lists any that don't match. Export to Excel includes a Tickets sheet in the same layout, so it works as a template.
- **RAID log.** One register for Risks, Assumptions, Issues and Decisions, each with an impact (low, medium, high), a likelihood as a percentage (the chance a risk happens or an assumption proves wrong; issues are 100% and decisions have none), and notes that wrap and grow the row. IDs number each type separately (R1, A1, I1, D1). Filter the list to one type with the buttons above it, which show how many of each there are; + Item then adds that type. Older saved files with risks and issues load unchanged. Click any column heading to sort by it, again to reverse, and a third time to go back to your own order. Drag a row by its ID to reorder it (dragging is off while the list is sorted). It's typed in like the plan: Enter moves down and adds a row at the end.
- **Close out RAID items.** The ✓ on a row closes it with a resolution note. Closed entries stay in the log (shown under Closed, or All) and can be reopened. Each one keeps a history: changes to its type, impact, likelihood or name by day, and when it was closed or reopened. Sort by **Type, then impact** (RAID order, then high impact, then most likely), **Impact, then type**, or **Impact × likelihood**. The status report has a checkbox for each RAID type (Risks, Assumptions, Issues, Decisions needed), each listing open items in its own section, and the Excel export and import carry Status, Closed and Resolution columns.
- **Stakeholder register.** Each stakeholder has a role, contact, influence and interest (which sets the approach: manage closely, keep satisfied, keep informed or monitor), the tasks and milestones they own, and the ones that affect them. Each linked item shows its finish date, whether it's done, in progress or past due, and how far it has moved from the baseline, with a short impact summary per person. Pick a task in Impacted by to see who to update when it changes or finishes (a parent task includes its subtasks). Owns and Affected by also take free-text entries for things outside the plan, such as a budget, a system or a policy. Sort the register by name, influence or interest (highest first; ties break on the other). Stakeholders are saved with the project and get their own sheet in the Excel export.
- **Save to a data file.** In Chrome and Edge, Connect data file links the app to a JSON file you pick or create, for example in a OneDrive, Google Drive or Dropbox folder, and every change saves there automatically (File System Access API). The file's handle is kept in IndexedDB, so after a browser restart it takes one click to reconnect. When the file and the browser hold different data, you choose which to keep. Safari, Firefox and phones get Save to file and Open file instead, and a reminder appears when a week of changes hasn't been saved to a file. The browser's own copy stays as a cache either way. Older files are upgraded automatically.
- **Light and dark themes.** It follows your system setting until you pick Light or Dark in the sidebar (or press D), and the choice is remembered. It works at phone width.
- **Keyboard shortcuts.** Press ? for the list: 1–5 switch tabs, [ and ] switch projects, N adds a task, ticket, RAID item or stakeholder on the tab you're on, R writes a status report, T scrolls the chart to today, and Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) undo and redo.

## How it's built

- **React 19 + TypeScript (strict)**, bundled with Vite. There's no backend: state is one JSON object saved to `localStorage`, and the format is versioned so data from the earlier single-file version still loads.
- **All state changes go through one reducer** (`src/state/reducer.ts`), which is a pure function. That makes every change easy to test without rendering anything.
- **Scheduling is a pure function** (`src/lib/plan.ts`). `schedule()` drops links that can't be satisfied (loops, a parent linked to its own subtask), then starts each linked task as soon as its FS/SS/FF/SF links (and its parent's) allow, keeping any pinned start as a lower bound, and rolls subtasks up into their parents. The loop check runs on the lowest-level tasks, so a cycle that goes through a parent is caught too.
- **The Gantt layout is a pure function too** (`src/lib/schedule.ts`). It takes tasks, a zoom level and today's date, and returns bar positions, scale labels and SVG dependency paths. The component only draws what it's given.
- **Dates are whole UTC day numbers**, so task lengths and drag offsets don't drift across daylight-saving changes. There's a test for exactly that.
- **Drag to reschedule uses Pointer Events**, so it works with a mouse or a finger. Resizing can't make a task end before it starts.
- **The Excel export is written by hand** (`src/lib/xlsx.ts`). An .xlsx file is a zip of XML files, so a small writer for cells, styles, merged cells and frozen panes, plus an uncompressed zip, does the job without a spreadsheet library. It's loaded only when you export.
- **Backups are validated on import.** Bad dates, unknown statuses and links to tasks that no longer exist are repaired or dropped instead of breaking the app.

```
src/
  lib/         types, date math, Gantt layout, storage and backup parsing
  state/       reducer and actions
  components/  GanttChart, TicketBoard, dialogs
  App.tsx      layout and wiring
```

## Tests and CI

Vitest with Testing Library covers the date math, the Gantt layout, backup parsing, the reducer, and the main user flows (adding tasks, creating and filtering tickets, two-step delete, restoring a backup, connecting, autosaving to and reconnecting a data file with an in-memory file handle). GitHub Actions runs lint, typecheck, tests and a production build on every pull request, and deploys `main` to GitHub Pages.

## Run it locally

```sh
npm install
npm run dev        # http://localhost:5173/project-management-central/
npm test           # run the test suite once
npm run build      # production build in dist/
npm run build:offline  # one self-contained HTML file in dist-offline/
```

## Offline copy

CI builds a single HTML file with everything inline and publishes it next to the app, so the live site's **Download offline copy** link always matches the latest version. Each workflow run also keeps it as an `offline-copy` artifact. The offline copy keeps its own data in the browser, separate from the site: use Back up data and Restore to move projects between them.

## Roadmap

- Optional cloud sync so the same data shows up on every device
- Keyboard controls for moving and resizing bars
