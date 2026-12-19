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
- **Body** — the lines indented under a task are its body. Editing them updates the note, and editing the note's body updates the lines. Fold the task to collapse its body.
- **Sidebar** — click a task's title to open it: the status icon (click, shift-click, right-click or long-press) and title, then a property list like the project page: "Scheduled" (moves the task to that day's daily note), "Can't start before" and "Complete by" with a reason each, and project (the pencil opens a picker with each project's icon and status, plus "No project"); then blocked by, blocks and the body.
- **Sorted by status** — when a task's status changes, the run of tasks around it re-sorts: done, cancelled, in PR, in progress, important, open, unsure, reschedule, deprioritized, someday, suggested. Subtasks move with their parent and sort among themselves. A blank line ends a run, so anything below one stays where you put it. The order is a setting.
- **Projects** — notes in `Projects/` (or with `type: project`) are projects with `status`, `icon`, `parent` and `completeBy`. A project note opens as a project page: its icon and title, then an Overview tab (properties above the note's text) and a Tasks tab (every task in the project, grouped by status). Click the icon to pick an emoji. Tasks written inside a project note belong to it.
- **Subtasks** — a task can have one parent task (`parent: "[[Task]]"`). Set it with "Parent task" in the sidebar, or add subtasks from the parent's sidebar. Opening a task note shows a task page: status and title, then an Overview tab (its properties above the note's text) and a Subtasks tab (its subtasks grouped by status, with a box to add a new one to today's note; new subtasks take the parent's project).
- **Projects dashboard** — "Open projects dashboard" (also in the ribbon) shows every project as a tree under its parent, each with status, progress (closed of total tasks, counting subprojects), tasks in progress, late tasks and the next deadline, and a "New project" button. Finished projects are hidden until you ask. A project page's Subprojects tab shows the same tree for just that project, with a "New subproject" button.
- **Converting** — "Convert this note to a task" and "Convert this note to a project" turn the open note into the other kind and move it to the tasks or projects folder. A project's tasks become the new task's subtasks, and a task's subtasks become the new project's tasks. Status carries over (done stays done, dropped stays cancelled).
- **Graph view** — a project with an icon shows it inside its node in the graph and local graph, sized to fit the circle and growing with it.
- **Project links** — `[[Project]]` links show the project's emoji and a soft highlight, in Live Preview and Reading view.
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
