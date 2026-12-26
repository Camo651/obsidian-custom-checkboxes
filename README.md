# Custom Checkboxes

An Obsidian plugin for configuring custom checkbox variants and rendering each one with a custom SVG icon.

Obsidian recognizes any single character between `[ ]` as a task marker — e.g. `- [x]`, `- [/]`, `- [?]`. This plugin lets you assign a name, an SVG icon, a color, and a "completed" flag to each character, then renders those icons in both Reading view and Live Preview.

## Features

- **Custom icons per variant** — paste any SVG source and it'll be sanitized and rendered in place of the bracket character.
- **Quick toggle** — short-click an empty checkbox to mark it with your default character; short-click a checked one to clear it.
- **Variant menu** — long-press, shift-click, or right-click a checkbox to open a popup of all configured variants.
  - **Drag-to-select** — keep the pointer down after a long-press and release over the variant you want.
  - **Keyboard** — `↑`/`↓`/`Home`/`End` to navigate, `Enter` to pick, `1`–`9` to jump straight to a row, `Esc` to dismiss.
- **Editor command** — "Open custom checkbox menu at cursor" (bind it to a hotkey to open the menu without the mouse).
- **Completed-state styling** — variants flagged as "completed" apply a strikethrough / muted style to the whole task line.
- **Works in Reading view *and* Live Preview** — both can be toggled independently in settings.

## Usage

1. Install and enable the plugin.
2. Open *Settings → Custom Checkboxes*.
3. Add or edit variants. Each variant has:
   - **Character** — the single character that appears between the brackets (e.g. `x`, `/`, `?`).
   - **Name** — shown in the variant menu.
   - **SVG source** — the icon to render. Anything that parses as `<svg>…</svg>` works; `currentColor` will be honored so the **Color** field can theme it.
   - **Color** — optional CSS color (`#hex`, `rgb(…)`, or an Obsidian variable like `var(--text-accent)`).
   - **Mark as completed** — when on, task lines with this character get strikethrough styling.
4. Use the variants from any task list:

   ```markdown
   - [ ] Pending task
   - [x] Done
   - [/] In progress
   - [?] Question
   - [!] Important
   ```

## Task notes

Every checkbox task can have its own note, in the style of TaskNotes, while the task line stays plain text and looks exactly the same.

- **Plain until you ask** — `- [ ]` lines stay ordinary checkboxes, so a shopping list under a task stays a list. To make a line a task note: click the faint note button at the end of the line (shown on hover), run "Make this line a task note" (works on any line: plain text and bullets become a task, an empty line becomes a checkbox that turns into a task note when you leave it), or hold Shift and click the checkbox (it underlines like a link while Shift is held). The note opens in the sidebar. Enter at the end of a task-note line starts a new line that becomes a task note too. The line then becomes a plain link to the note: `- [[Buy plywood]]`, with no display name. The setting "Make every checkbox a task note" brings back automatic conversion.
- **Looks the same** — a line that is just a link to a task note renders with a checkbox showing the note's status, followed by the note's `title`, in one soft pill, lined up with ordinary checkbox tasks. The raw link never shows, even with the cursor on the line, and the name can't be edited inline; rename the task from the sidebar or the note. The checkbox works as usual (click, shift-click, right-click, long-press) and changes the status in the note, so every place that links to the task updates. Click the title once for the sidebar, twice to open the note. Moving the cursor onto the line doesn't open anything. Enter at the end of a task line starts a new `- [ ] ` line.
- **Task links** — links to a task anywhere else render as a soft pill with the task's status icon and title.
- **The note owns the status** — renaming the task (from the sidebar or the note) updates the note's filename and every link to it. Deleting the line leaves the note as it is. A task can be linked from any number of notes. Rich titles (with links or formatting) are kept in the note's `title`; lines show it as plain text.
- **Body** — the task note's text stays in the note and never shows under the task line. When you make a task note from a line, the lines indented under it become the note's starting text; after that, lines indented under a task line are ordinary text in that note and don't change the task note.
- **Sidebar** — click a task's title to open it: the status icon (click, shift-click, right-click or long-press) and title, then a property list like the project page: "Scheduled" (moves the task to that day's daily note), "Can't start before" and "Complete by" with a reason each, and project (the pencil opens a picker with each project's icon and status, plus "No project"); then blocked by, blocks and the note body. Each property shows its value across the full width with a small, dim label and icon above it, and its edit button at the end of the row. Click the body to edit it right there (saved as you type, Escape or clicking away to finish). The "Delete task" button at the bottom asks first, then moves the note to the trash (following your "Deleted files" setting); lines that showed the task become plain `- [ ]` checkboxes with its title, other links to it become its title as plain text, and other tasks drop it as parent or blocker.
- **Sorted by status** — when a task's status changes, the run of tasks around it re-sorts: done, cancelled, in PR, in progress, important, open, unsure, reschedule, deprioritized, someday, suggested. Subtasks move with their parent and sort among themselves. A blank line ends a run, so anything below one stays where you put it. The order is a setting.
- **Projects** — notes in `Projects/` (or with `type: project`) are projects with `status`, `icon`, `parent` and `completeBy`. A project note opens as a project page: its icon and title, then an Overview tab (properties above the note's text) and a Tasks tab (every task in the project, grouped by status). Click the icon to pick an emoji. Tasks written inside a project note belong to it.
- **New task window** — "New task" on a project's Tasks tab (and "New subtask" on a task's Subtasks tab, or the "New task" command) opens a Linear-style window: a big title, a body written in Obsidian's own live-preview editor, and chips for status, project (filled in), parent task, scheduled, can't start before and complete by. Cmd/Ctrl+Enter creates it; "Create more" keeps the window open for the next one. A new task only lands on a daily note when you give it a scheduled date. On phones it opens as a tall bottom drawer with its title at the top, and it moves up above the keyboard when the keyboard opens.
- **Tasks dashboard** — the ribbon's checklist icon (or "Open tasks dashboard") shows every task in the vault, grouped by project with a "No project" group, in compact rows. Search from the toolbar; the Filter button opens a tucked-away panel (closed by default, with a badge counting active filters) for filters, sort and grouping. Filter values fit the field: fields with known values (status, state, project, parent, context, yes/no fields) pick from a list, one value for is / is not and several for contains / does not contain; dates pick today, tomorrow, note date and so on, or a calendar date; numbers take a number; titles and paths take free text. The view remembers its settings. The projects dashboard uses the same toolbar, with an extra "Hierarchy" grouping (the default) that shows the project tree; matches keep their parents visible, dimmed. It opens hiding dropped, done and idea projects (one filter you can change or remove); subproject lists on project pages still show every status.
- **Homepage** — new tabs open the homepage instead of Obsidian's empty tab (turn it off with "Homepage in new tabs"; also the ribbon's home icon or "Open homepage"). It shows today's date, quick buttons (New task, Tasks, Projects, Weekly review, Today's note, Go to file), then: **Suggestions to review** (tasks with the Suggested `[+]` status: the pencil opens it in the sidebar to edit, the check saves it as a to-do, the cross discards it, which cancels it and records `suggestionDiscarded: <date>` so it isn't suggested again), **In progress**, **Today** (scheduled today, or due today or earlier), **Waiting in review**, and **Next best tasks**, a ranked backlog with the reasons for each. "How it ranks" lists the rules: overdue and near deadlines first, then today's plan, recent slips, in-progress and important work, tasks that unblock others, and active projects; blocked, someday, suggested and not-yet-startable tasks are left out.
- **Weekly review** — "Open weekly review" (or the homepage button) shows a week at a time (arrows step back): what you finished (with a per-project tally), what slipped (scheduled or due that week, still open), what stalled (in progress or in review, last scheduled a week or more ago), active projects that didn't move, and tasks gone stale (open 30+ days with nothing planned in the last two weeks), each with buttons to park it in Someday or drop it.
- **Time estimate** — each task can carry an `estimate` in hours (`estimate: 0.5` is half an hour). Set it from the sidebar, the New task window or the hold menu: pick 15m to 8h or type a custom value like `20m`, `1.5h` or `1h 30m`. It is always saved in hours; anything under an hour shows in minutes (`20m`), longer ones as `1.5h` or `2h 15m`. Lists show it next to the dates, and lists and query blocks can filter, sort and group by `estimate`.
- **Note timeline** — a ` ```history ` block at the end of a note keeps one line for every change to the note's title and properties, and draws them as a readable history. New tasks get one when they're made, an older task gets one the next time you change it in Obsidian, and any other note gets one from "Add a timeline to this note". The log holds raw facts only (the old and new value, who changed it and when, to the millisecond); what a change meant is worked out when it's drawn: **Postponed** (its day had come or passed and you moved it later), **Moved up** (you moved it earlier) and **Missed** (the day ended with it still open). The note's text isn't recorded. The timeline is folded to one line; click it for the full list, oldest first (or newest first, in settings), with the date beside the first change of each day. Comments sit in the same sequence as lighter blocks. A comment can be resolved, which collapses it, and reopened. The sidebar's Notes box edits only the note's own text and never the timeline; if the block looks damaged, it doesn't save and says so. Changes the plugin makes by itself (a repeating task's next date, links updated by a rename) are marked `auto`. On a phone, only changes made on that phone are recorded; a computer also records changes that arrived from elsewhere without a line. Settings: record, show, and which properties are recorded but hidden.

  ```yaml
  version: 1
  events:
    - {at: 2026-12-23T14:02:11.482Z, id: h8f2c1a7qk, by: user, do: set, field: scheduled, from: 2026-12-23, to: 2026-12-26, seal: s1kq8x2z}
    - {at: 2026-12-23T14:05:40.120Z, id: h41d07bx2m, by: user, do: comment, text: "Waiting on a part", seal: s9f3m0ap}
  ```

  Each event and comment shows its author in tiny text: **You**, **Agent** or **Auto**. Lines recovered from git history (`by: git`) show **Git**. The plugin decides this, not the writer. It adds a `seal`, a check value over the whole line, to every line it writes, and `by` only counts when the seal matches. A line written any other way, or edited afterwards, shows as Agent whatever its `by` says. Scripts and agents should leave `seal` out. The seal catches mistakes, not deliberate forgery: the code that makes it is public.

  Every line has an ID, and a line that appears twice is drawn once, so after a sync conflict it's safe to keep both sides.
- **Day timeline** — run "Open day timeline" to open it in the right sidebar; nothing is added to your notes. It follows the daily note you have open (or today), with arrows to step through days. The day's open tasks flow into the free time between your day's start and end (Settings › Timeline day, 9am to 6pm by default) in the order of the day's list, using their estimates. A task without an estimate is not placed on the timeline (it could take anything); it waits under "Needs an estimate" at the top, with 15m to 4h buttons to set one in a tap. A task that hits a calendar event splits around it ("1 of 2"), gaps under 15 minutes are left free, and whatever doesn't fit by the end of the day is listed under "Doesn't fit this day". On today the plan starts from now, with a red line for the current time, and reflows every 30 seconds and whenever a task changes. Calendar events come from connected calendars (not available yet), so for now the whole day counts as free. Click a block to open the task in the sidebar; click its box to change its status.
- **Started and finished times** — marking a task In Progress saves when you started in the task's `worked` list (one entry per day, so recurring tasks get one per day too), and the timeline pins it there, showing only its estimated end. A task you haven't started keeps sliding with the current time. When a started task's estimate runs out, the timeline asks "Still going?" (Done, +15m, +30m, +1h, Paused); until you answer, the rest of the day plans as if it's finished, and it stays In Progress. Marking it Done or pausing it closes the entry at the real time if that's within the grace period after its estimate (Settings › Grace after an estimate, 30 minutes by default) on the same day; later than that, the end is saved as the estimated end and marked as a guess (`~`), so a forgotten Done never turns 15 minutes into a month. Entries look like `2026-12-23 09:00-09:40` (real), `2026-12-23 09:00-09:15~` (guessed) or `2026-12-23 09:00-?` (no estimate, unknown end). Past work for the day shows on the timeline as grey blocks, dashed when the end is a guess. Only status changes made in Obsidian are timed, not edits to the frontmatter by hand.
- **Focus** — each task has a focus level (`focus` in its note; Full when missing): Full (nothing else alongside, like cleaning the shop or reviewing a PR), Partial (several can run side by side, like coding with agents) or Background (runs by itself, like a print). Set it in the sidebar or the hold menu. The timeline treats your focus as 100%: calendar events and Full tasks take all of it, Partial tasks take 20% and Background tasks 0% by default (Settings › Focus per task), and tasks only overlap while they add up to 100% or less. Tasks still start in list order. Background tasks show as thin bars along the left of the timeline and are listed under "In the background".
- **Task rows** — rows in task lists keep the status box centred however the title wraps. A subtask shows its parent's name in tiny faint text above its title. Hold a row (or right-click on desktop) for the task menu, in task lists, query blocks, a project's Tasks tab and a task's Subtasks tab: Status, Reschedule, Project, Parent task, Estimate, Focus, Complete by and Can't start before (Status lists the statuses in the same order as the status box menu; Reschedule starts with Today, Tomorrow and Next week). On a phone or other touch screen, keep holding and slide onto a field, flick right to go into its choices (flick left to come back). The menu follows your finger: a flick in puts the field's title under it, and a flick back puts the field you left under it again, ready to flick back in (setting "Menu follows your finger"), then slide onto a choice and let go; letting go on a field, or tapping it, opens it for tapping, with a Back row at the top. Once the menu is open, press and hold on it for a moment to start sliding and flicking again from where you are. On the calendar a flick left only goes back when it is much harder, so sliding across the days doesn't leave it. With a mouse it is a standard cascading menu: hovering a field opens its choices beside it. "Pick a date…" shows a small calendar inside the menu, so nothing opens a separate drawer; while you slide over it, the day under your finger is spelled out at the right of the "Pick a date…" row. Estimate offers the presets only. Project lists the five projects busiest around today first (tasks scheduled, finished or worked on today count most, fading over the days either side), then Search projects… for the rest. On phones that support it, there is a light tick each time a new item or day comes under your finger and a stronger one when a flick goes in or out; the finger springing back just after a flick is not read as a flick the other way. Letting go away from the items leaves the menu open; tapping or clicking outside only closes it, without opening or ticking whatever is underneath. Opening the note, the sidebar and Delete live in the sidebar (tap the row).
- **Task list blocks** — a ` ```tasks ` code block shows a live task list in any note. Its body is YAML with a fixed schema:

  ```yaml
  title: This week
  filters:
    - field: scheduled
      op: on
      value: note date
    - field: status
      op: does not contain
      value: [Done, Cancelled]
    - field: project
      op: is
      value: Workshop
  sort:
    - field: status
    - field: scheduled
      dir: desc
  group: project
  search: plywood
  limit: 20
  toolbar: true
  ```

  Every key is optional. In a daily note, a task scheduled for that note's day doesn't repeat the date. Fields (by key): title, status, state, project, scheduled, notBefore, completeBy, created, completed, parent, blocked, repeats, context, folder. Operators follow the field type: text fields take `is`, `is not`, `contains`, `does not contain`, `is empty`, `is not empty`; dates take `on`, `before`, `after`, `on or before`, `on or after` and the empty checks; numbers take `is`, `is not`, `before`, `after`. `is` and `is not` take one value, `contains` and `does not contain` take one value or a list, and the empty checks take none. Fields with a fixed set of values (status, state, project, blocked, repeats) only accept those values. Dates take `YYYY-MM-DD`, `today`, `tomorrow`, `yesterday` or `note date` (the daily note's own day), optionally with `+ 7d` or `- 7d`. Anything the schema doesn't allow (an unknown key, field, operator or value, or broken YAML) shows a red error in the block naming the problem, and the list isn't drawn until it's fixed. Blocks in the older plain-text format still work and show a hint; "Convert query blocks in this note to YAML" rewrites them. The block shows every task that matches, whether or not the task is also linked elsewhere in the same note. (`show: linked`, from older versions, is still accepted and does nothing.) The block has a "New task" button, prefilled with the note's day and project; `toolbar: true` adds the full toolbar. A ` ```projects ` block works the same for projects (fields: name, status, parent, completeBy, tasks, open, progress, overdue; `group: hierarchy` shows the tree). New tasks created with a scheduled day don't add a line to a daily note whose Todo uses a `tasks` block.
- **Subtasks** — a task can have one parent task (`parent: "[[Task]]"`). Set it with "Parent task" in the sidebar, or add subtasks from the parent's page. Opening a task note shows a task page: status and title, then an Overview tab (its properties above the note's text) and a Subtasks tab (its subtasks grouped by status, with a "New subtask" button; new subtasks take the parent's project).
- **Projects dashboard** — "Open projects dashboard" (also in the ribbon) shows every project as a tree under its parent, each with status, progress (closed of total tasks, counting subprojects), tasks in progress, late tasks and the next deadline, and a "New project" button. Every project shows, sorted by status with active ones first. Clicking a project opens it in the same tab, so the back arrow returns to the dashboard (Cmd/Ctrl-click opens a new tab). A project page's Subprojects tab shows the same tree for just that project, with a "New subproject" button.
- **Converting** — "Convert this note to a task" and "Convert this note to a project" turn the open note into the other kind and move it to the tasks or projects folder. A project's tasks become the new task's subtasks, and a task's subtasks become the new project's tasks. Status carries over (done stays done, dropped stays cancelled).
- **Graph view** — a project with an icon shows it inside its node in the graph and local graph, sized to fit the circle and growing with it.
- **Project links** — `[[Project]]` links show the project's emoji and a soft highlight, in Live Preview and Reading view.
- **Recurring tasks** — "Repeats" in the sidebar makes a task repeat: daily, weekly on chosen days, monthly (by date, last day, or "second Tuesday"), yearly, every N of any of those, from a start date to forever, an end date, or a number of times. The task stays one note and the line stays `- [[Water plants]]`; each daily note's line is its own instance with its own checkbox, read from the date of the note it sits in. Future instances are worked out from the rule, never stored: when a daily note without a matching `tasks` block is created (by you, a template or a sync), every task due that day is added to its Todo. "If missed" picks how a missed one behaves: **Fixed** leaves it unchecked on its day and adds the next one on schedule, so missed ones pile up; **Carry until done** keeps one open instance and moves it to today's note each day until it's checked, absorbing missed days; **Rolling from completion** carries too, and counts the next one from the day it was done (watered Thursday on a weekly rule means next Thursday). In a task list (a ` ```tasks ` block, the dashboards, a project's Tasks tab) a repeating task is always one row. A list filtered to a single day (`scheduled` `on` a date, like the daily note's block) shows that day's instance with its own checkbox, done or not; every other list shows only the next instance. A Carry task also appears on later days its rule lands on, greyed out and not tickable until the one before it is done, and a Rolling one appears only on its next date, since the date after that depends on when it's done. A daily note whose `tasks` block already shows the task doesn't get a line for it. The sidebar shows the next date and a history with a streak. "Paused dates" in the same dialog skips a span of days, first and last included, and the task comes back by itself: nothing is due on those days and none of them count as missed or break the streak. A Fixed or Carry task picks up at its next date after the pause; a Rolling task that comes due during the pause, and anything still undone from before it, comes back the day after it ends. A task can have several paused spans. "Pause" stops it with no end date, and "Stop repeating" turns it back into a normal task.
- **Commands** — "Open task panel", "Open projects dashboard", "New project", "Convert this note to a task", "Convert this note to a project", "Set this project's icon", "Turn every task in this note into a task note".

Task note frontmatter:

```yaml
taskId: t-abc123
title: "Review [the PR](https://example.com)"
status: open
scheduled: 2026-12-18
notBefore: 2026-12-19
notBeforeReason: Waiting on the wood delivery
completeBy: 2026-12-31
completeByReason: Guests arrive Jan 1
project: "[[Bookshelves]]"
parent: "[[Build the bookshelf]]"
blockedBy:
  - "[[Buy plywood]]"
dateCreated: 2026-12-18T15:10:00-05:00
context:
  - "[[2026-12-18]]"
tags:
  - task
```

A recurring task adds the rule (an iCalendar RRULE without DTSTART), its mode (`fixed`, `carry` or `rolling`), its span (an empty end means forever) and the instances that aren't plain "open on their day", newest first, each as occurrence, status character and the day it was set. `recurrencePauses` is optional and lists the paused spans, each as `<first day> to <last day>`. Its `status` belongs to the series (`active`, `paused` or `ended`), and `scheduled` is the next due day, kept up to date by the plugin.

```yaml
status: active
recurrence: "FREQ=WEEKLY;BYDAY=MO"
recurrenceMode: rolling
recurrenceStart: 2026-12-07
recurrenceEnd:
recurrencePauses:
  - "2027-02-01 to 2027-02-07"
scheduled: 2026-12-31
instances:
  - "2026-12-21 x 2026-12-24"
tags:
  - task
  - recurring
```

`status` is the variant's name in lowercase with dashes (`[/]` In Progress is `in-progress`, `[ ]` is `open`).

## Settings reference

| Setting | What it does |
| --- | --- |
| **Icon size** | CSS length (e.g. `1.15em`, `18px`) for the rendered checkbox. |
| **Default 'checked' character** | What an empty box becomes when short-clicked. Default `x`. |
| **Enable in Reading view** | Toggle the reading-view post-processor. Restart Obsidian after changing. |
| **Enable in Live Preview / Source** | Toggle the live-preview integration. Restart Obsidian after changing. |
| **Sort tasks by status** | Re-sort a run of tasks when one changes status. |
| **Status order** | The characters in sort order. A space means open. Default `x-p/! ?>vs+`. |
