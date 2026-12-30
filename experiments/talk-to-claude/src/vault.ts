import type { App, TFile } from "obsidian";
import { insertBeforeHistory } from "../../../src/history/log";
import { charForStatus, isCompletedChar, normalizeBody, plainTitle, statusForChar } from "../../../src/tasks/taskLine";
import type { TaskNoteService, TaskSnapshot } from "../../../src/tasks/TaskNoteService";
import { WORKLOG_KEY } from "../../../src/tasks/worklog";

export const FIELDS = ["status", "title", "scheduled", "complete_by", "not_before", "project", "estimate"] as const;
export type Field = (typeof FIELDS)[number];

export interface NewTask {
	title: string;
	scheduled: string;
	complete_by: string;
	project: string;
	estimate: string;
	body: string;
}
export interface Edit {
	task: string;
	field: Field;
	value: string;
}
export interface Append {
	note: string;
	heading: string;
	text: string;
}

/** One change that was made, with what it takes to put it back. */
export type Done =
	| { do: "create"; id: string; title: string; note: string; body: string }
	| { do: "update"; id: string; title: string; note: string; edits: { field: Field; from: string; to: string }[]; occurrence: string | null; extra: Record<string, unknown> }
	| { do: "append"; path: string; title: string; note: string; lines: string[] };

/** Edits to one task, checked and ready to make. */
export interface Planned {
	id: string;
	title: string;
	summary: string;
	edits: { field: Field; value: string }[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEYS: Record<Field, string> = {
	status: "status",
	title: "title",
	scheduled: "scheduled",
	complete_by: "completeBy",
	not_before: "notBefore",
	project: "project",
	estimate: "estimate",
};

export const isDate = (s: string): boolean => DATE.test(s) && !Number.isNaN(Date.parse(s)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

export function dayName(iso: string): string {
	return new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/** Everything Claude can see and do in the vault. Writes go through the task plugin's own code. */
export class VaultTools {
	constructor(
		private app: App,
		private tasks: TaskNoteService,
	) {}

	// Looking

	private title(id: string): string {
		return plainTitle(this.tasks.titleForId(id));
	}

	statuses(): string[] {
		return [...new Set(this.tasks.variants().map((v) => statusForChar(v.character, this.tasks.variants())))];
	}

	private rows(done: boolean): TaskSnapshot[] {
		return this.tasks.tasksForList(null).filter((t) => {
			if (this.tasks.recurrence.isRecurring(t.id) && !t.instance) return done;
			return done || !isCompletedChar(this.tasks.charOfTask(t), this.tasks.variants());
		});
	}

	private line(t: TaskSnapshot): string {
		const f = t.frontmatter;
		const project = this.tasks.resolveProject(f.project, t.file.path)?.basename;
		return [
			t.id,
			statusForChar(this.tasks.charOfTask(t), this.tasks.variants()),
			f.scheduled ? `on ${f.scheduled}` : "",
			f.completeBy ? `due ${f.completeBy}` : "",
			f.notBefore ? `not before ${f.notBefore}` : "",
			project ? `project ${project}` : "",
			this.tasks.recurrence.isRecurring(t.id) ? "repeats" : "",
			this.title(t.id),
		]
			.filter(Boolean)
			.join(" | ");
	}

	openTasks(): string[] {
		return this.rows(false).map((t) => this.line(t));
	}

	projects(): string[] {
		return this.tasks.listProjects().map((p) => `${p.basename} (${String(this.tasks.projectFields(p).status ?? "no status")})`);
	}

	findTasks(words: string, done: boolean): string[] {
		const want = words.toLowerCase().split(/\s+/).filter(Boolean);
		return this.rows(done)
			.map((t) => this.line(t))
			.filter((l) => want.every((w) => l.toLowerCase().includes(w)))
			.slice(0, 60);
	}

	async findNotes(words: string): Promise<string[]> {
		const want = words.toLowerCase().split(/\s+/).filter(Boolean);
		const has = (text: string) => want.every((w) => text.toLowerCase().includes(w));
		const files = this.app.vault
			.getMarkdownFiles()
			.filter((f) => !this.tasks.isTaskNotePath(f.path))
			.sort((a, b) => b.stat.mtime - a.stat.mtime);
		const out = files.filter((f) => has(f.path)).slice(0, 20);
		// Only the recent ones by content, so a phone isn't left reading the whole vault.
		for (const f of files.slice(0, 400)) {
			if (out.length >= 20) break;
			if (!out.includes(f) && has(await this.app.vault.cachedRead(f))) out.push(f);
		}
		return out.map((f) => f.path);
	}

	private async note(name: string): Promise<TFile | null> {
		if (/^today$/i.test(name.trim())) return this.tasks.dailyNote(today());
		const byId = this.tasks.getFile(name.trim());
		if (byId) return byId;
		return this.app.metadataCache.getFirstLinkpathDest(name.trim().replace(/^\[\[|\]\]$/g, "").replace(/\.md$/, ""), "");
	}

	async readNote(name: string): Promise<string> {
		// Obsidian doesn't index folders that start with a dot, so Cambot's notes are read as plain files.
		if (/^\.bot\/[^.][^\\]*\.md$/.test(name) && !name.includes("..")) return (await this.plain(name)) ?? `No note called ${name}.`;
		const file = await this.note(name);
		if (!file) return `No note called ${name}.`;
		const text = await this.app.vault.cachedRead(file);
		return `${file.path}\n\n${text.length > 20_000 ? `${text.slice(0, 20_000)}\n\n(cut short here)` : text}`;
	}

	async plain(path: string): Promise<string | null> {
		try {
			return await this.app.vault.adapter.read(path);
		} catch {
			return null;
		}
	}

	// Checking what Claude asked for, before anything is written

	private value(id: string, field: Field): string {
		const t = this.tasks.getTask(id);
		if (!t) return "";
		const row = this.tasks.recurrence.listRow(t, null) ?? t;
		if (field === "status") return statusForChar(this.tasks.charOfTask(row), this.tasks.variants());
		if (field === "project") return this.tasks.resolveProject(t.frontmatter.project, t.file.path)?.basename ?? "";
		return String(row.frontmatter[KEYS[field]] ?? "");
	}

	/** The state of one day of a repeating task, which is over once it's checked off. */
	private instance(id: string, occurrence: string): string {
		const entries = this.tasks.getTask(id)?.frontmatter.instances;
		const entry = (Array.isArray(entries) ? entries : []).map(String).find((e) => e.startsWith(`${occurrence} `));
		return statusForChar(entry?.split(/\s+/)[1] ?? "", this.tasks.variants());
	}

	private project(name: string): TFile | undefined {
		const want = name.replace(/^\[\[|\]\]$/g, "").trim().toLowerCase();
		return this.tasks.listProjects().find((p) => p.basename.toLowerCase() === want);
	}

	private wrong(field: Field, value: string): string | null {
		if (field === "status") return this.statuses().includes(value) ? null : `there is no status "${value}"`;
		if (field === "title") return value.trim() ? null : "a title can't be empty";
		if (!value) return null;
		if (field === "project") return this.project(value) ? null : `there is no project "${value}"`;
		if (field === "estimate") return Number(value) > 0 ? null : "an estimate is a number of hours";
		return isDate(value) ? null : `"${value}" isn't a date like 2026-12-31`;
	}

	plan(edits: Edit[]): { planned: Planned[]; problems: string[] } {
		const byTask = new Map<string, Planned>();
		const problems: string[] = [];
		for (const e of edits) {
			if (!this.tasks.getTask(e.task)) {
				problems.push(`${e.task}: there is no such task`);
				continue;
			}
			const title = this.title(e.task);
			const bad =
				this.wrong(e.field, e.value) ??
				(e.field === "scheduled" && this.tasks.recurrence.isRecurring(e.task) ? "a repeating task's day comes from its schedule, which only the user can change" : null);
			if (bad) {
				problems.push(`${title}: ${bad}`);
				continue;
			}
			if (this.value(e.task, e.field) === e.value) continue;
			const p = byTask.get(e.task) ?? { id: e.task, title, summary: "", edits: [] };
			p.edits = [...p.edits.filter((x) => x.field !== e.field), { field: e.field, value: e.value }];
			p.summary = p.edits.map((x) => describe(x.field, x.value)).join(", ");
			byTask.set(e.task, p);
		}
		return { planned: [...byTask.values()], problems };
	}

	// Writing

	/** Mark what happens inside as Claude's in each task's history. */
	private async asClaude<T>(work: () => Promise<T>): Promise<T> {
		const history = this.tasks.history;
		const queue = history.queue;
		history.queue = (file, before, after, at, meta) => queue.call(history, file, before, after, at, { ...meta, by: meta.by ?? "claude" });
		try {
			return await work();
		} finally {
			history.queue = queue;
		}
	}

	async create(t: NewTask): Promise<Done> {
		const title = t.title.trim();
		if (!title) throw new Error("a new task needs a title");
		for (const [field, value] of [["scheduled", t.scheduled], ["complete_by", t.complete_by], ["project", t.project], ["estimate", t.estimate]] as const) {
			const bad = this.wrong(field, value);
			if (bad) throw new Error(`${title}: ${bad}`);
		}
		const id = await this.asClaude(() =>
			this.tasks.createTask({
				title,
				body: t.body,
				project: t.project ? this.project(t.project) : null,
				scheduled: t.scheduled || null,
				completeBy: t.complete_by || null,
				estimate: t.estimate ? Number(t.estimate) : null,
			}),
		);
		if (!id) throw new Error(`${title}: it couldn't be created`);
		const note = ["New", t.scheduled && `on ${dayName(t.scheduled)}`, t.complete_by && `due ${dayName(t.complete_by)}`, t.project && `in ${t.project}`].filter(Boolean).join(", ");
		return { do: "create", id, title, note, body: normalizeBody(t.body) };
	}

	private async set(id: string, field: Field, value: string, occurrence: string | null): Promise<void> {
		if (field === "status") return this.tasks.setStatusChar(id, charForStatus(value, this.tasks.variants()) ?? "", null, occurrence);
		if (field === "title") return this.tasks.setTitle(id, value);
		if (field === "scheduled") return this.tasks.setScheduled(id, value || null);
		if (field === "project") return this.tasks.setProject(id, value ? (this.project(value) ?? null) : null);
		return this.tasks.setField(id, KEYS[field], field === "estimate" ? Number(value) || null : value || null);
	}

	async update(p: Planned): Promise<Done> {
		const t = this.tasks.getTask(p.id);
		if (!t) throw new Error(`${p.title}: it's gone`);
		const occurrence = this.tasks.recurrence.listRow(t, null)?.instance?.occurrence ?? null;
		// Moving a task to another day looks for its line, so that goes last.
		const edits = [...p.edits].sort((a, b) => Number(a.field === "scheduled") - Number(b.field === "scheduled"));
		const done: Extract<Done, { do: "update" }> = {
			do: "update",
			id: p.id,
			title: p.title,
			note: p.summary,
			edits: edits.map((e) => ({ field: e.field, from: e.field === "title" ? String(t.frontmatter.title ?? t.file.basename) : this.value(p.id, e.field), to: e.value })),
			occurrence,
			// Changing a status touches these too.
			extra: { completedDate: t.frontmatter.completedDate ?? null, [WORKLOG_KEY]: t.frontmatter[WORKLOG_KEY] ?? null },
		};
		await this.asClaude(async () => {
			for (const e of edits) await this.set(p.id, e.field, e.value, occurrence);
		});
		return done;
	}

	async append(a: Append): Promise<Done> {
		const lines = a.text.replace(/\s+$/, "").split("\n");
		if (!a.text.trim()) throw new Error("there was nothing to add");
		const file = await this.note(a.note);
		if (!file) throw new Error(`there is no note called ${a.note}`);
		await this.tasks.editLines(file, (now) => addLines(now, a.heading, lines));
		return { do: "append", path: file.path, title: file.basename, note: `Added: ${a.text.trim().replace(/\s+/g, " ").slice(0, 80)}`, lines };
	}

	/** Put one change back. Returns why not, if the user has changed it since. */
	async undo(d: Done): Promise<string | null> {
		if (d.do === "append") {
			const file = this.app.vault.getAbstractFileByPath(d.path) as TFile | null;
			if (!file) return `${d.title}: the note is gone or was renamed`;
			let found = false;
			await this.tasks.editLines(file, (now) => {
				const at = now.findIndex((_, i) => d.lines.every((l, j) => now[i + j] === l));
				if (at < 0) return null;
				found = true;
				return [...now.slice(0, at), ...now.slice(at + d.lines.length)];
			});
			return found ? null : `${d.title}: you've changed that text since`;
		}
		const file = this.tasks.getFile(d.id);
		if (!file) return `${d.title}: it's already gone`;
		if (d.do === "create") {
			if ((await this.tasks.readFileBody(file)) !== d.body) return `${d.title}: you've written in it since`;
			const link = `- [[${this.tasks.linkTarget(file)}]]`;
			const day = this.tasks.getTask(d.id)?.frontmatter.scheduled;
			const daily = typeof day === "string" && day ? this.app.vault.getAbstractFileByPath(this.tasks.dailyNotePath(day)) : null;
			if (daily) await this.tasks.editLines(daily as TFile, (now) => (now.includes(link) ? now.filter((l) => l !== link) : null));
			await this.tasks.deleteTask(d.id);
			return null;
		}
		const changed = d.edits.filter((e) => (e.field === "status" && d.occurrence ? this.instance(d.id, d.occurrence) : this.value(d.id, e.field)) !== e.to);
		if (changed.length) return `${d.title}: you've changed it since`;
		await this.asClaude(async () => {
			for (const e of d.edits) {
				await this.set(d.id, e.field, e.from, d.occurrence);
				if (e.field === "status" && !d.occurrence) for (const [k, v] of Object.entries(d.extra)) await this.tasks.setField(d.id, k, v);
			}
		});
		return null;
	}
}

export function today(d = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function describe(field: Field, value: string): string {
	if (field === "status") return value === "done" ? "Checked off" : `Now ${value.replace(/-/g, " ")}`;
	if (field === "title") return `Renamed to “${value}”`;
	if (field === "project") return value ? `Moved to ${value}` : "Taken out of its project";
	if (field === "estimate") return value ? `Estimate ${value}h` : "Estimate cleared";
	const name = { scheduled: "Moved to", complete_by: "Due", not_before: "Not before" }[field];
	return value ? `${name} ${dayName(value)}` : { scheduled: "Taken off its day", complete_by: "Due date cleared", not_before: "Start date cleared" }[field];
}

/** Add lines at the end of a heading's section, or of the note. Never lands inside the history block. */
export function addLines(now: string[], heading: string, lines: string[]): string[] {
	const want = heading.replace(/^#+\s*/, "").trim().toLowerCase();
	const at = want ? now.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, "").trim().toLowerCase() === want) : -1;
	if (at < 0) return insertBeforeHistory(now, lines);
	let end = now.length;
	for (let i = at + 1; i < now.length; i++) {
		if (/^#{1,6}\s/.test(now[i]) || /^```history\b/.test(now[i])) {
			end = i;
			break;
		}
	}
	let last = end;
	while (last > at + 1 && !now[last - 1].trim()) last--;
	return [...now.slice(0, last), ...lines, ...(end < now.length ? [""] : []), ...now.slice(end)];
}
