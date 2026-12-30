import {
	type App,
	type CachedMetadata,
	getLinkpath,
	MarkdownView,
	normalizePath,
	TAbstractFile,
	TFile,
} from "obsidian";
import { HistoryService, type WriteMeta } from "../history/HistoryService";
import { insertBeforeHistory, splitNoteParts } from "../history/log";
import { WORKLOG_KEY, applyStatusToLog, extendOpen } from "./worklog";
import type { SettingsStore } from "../state/SettingsStore";
import { RecurrenceService } from "./RecurrenceService";
import {
	charForStatus,
	childEnd,
	childrenText,
	dateFromNoteName,
	dedent,
	isCompletedChar,
	makeTaskId,
	normalizeBody,
	parseTaskLine,
	plainTitle,
	setTaskLinkResolver,
	setTaskStatusResolver,
	setTaskTitleResolver,
	sortTaskBlock,
	statusForChar,
	titleToFilename,
	aliasFor,
	withBody,
	withChar,
	withTaskLink,
} from "./taskLine";
import { type TaskInstance, isRecurring, lineChar, parseSeries } from "./recurrence";

type Listener = () => void;

export interface NewTaskOptions {
	title: string;
	body?: string;
	char?: string;
	project?: TFile | null;
	parent?: TFile | null;
	scheduled?: string | null;
	notBefore?: string | null;
	completeBy?: string | null;
	estimate?: number | null;
}

export interface TaskSnapshot {
	id: string;
	file: TFile;
	frontmatter: Record<string, unknown>;
	instance?: TaskInstance;
}

export interface TaskRef {
	id: string | null;
	file: TFile;
	title: string;
	char: string;
	link: string;
}

export interface SourceLocation {
	file: TFile;
	line: number;
	text: string;
}

export interface ProjectStats {
	total: number;
	closed: number;
	inProgress: number;
	overdue: number;
	projects: number;
	nextDeadline: string;
}

export const PROJECT_STATUSES = [
	"idea",
	"planned",
	"active",
	"paused",
	"done",
	"dropped",
];

const WIKILINK_REGEX = /^\[\[([^\]#|]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]$/;

function pad(n: number): string {
	return String(n).padStart(2, "0");
}

export function localIsoNow(d = new Date()): string {
	const off = -d.getTimezoneOffset();
	const sign = off >= 0 ? "+" : "-";
	const abs = Math.abs(off);
	return (
		`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
		`T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
		`${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
	);
}

export function localDate(d = new Date()): string {
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

type MomentLike = (input?: string, format?: string) => {
	format(f: string): string;
};

function formatDate(date: string, format: string): string {
	const m = (window as unknown as { moment?: MomentLike }).moment;
	if (m) return m(date, "YYYY-MM-DD").format(format);
	const [y, mo, d] = date.split("-");
	return format.replace("YYYY", y).replace("MM", mo).replace("DD", d);
}

function nowTime(): string {
	const d = new Date();
	return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function yamlString(value: string): string {
	return JSON.stringify(value);
}

function asList(v: unknown): string[] {
	if (Array.isArray(v)) return v.filter((x) => typeof x === "string");
	if (typeof v === "string" && v.trim()) return [v.trim()];
	return [];
}

export function linkTarget(link: unknown): string | null {
	if (typeof link !== "string") return null;
	const m = WIKILINK_REGEX.exec(link.trim());
	return m ? m[1] : null;
}

export class TaskNoteService {
	private byId = new Map<string, TFile>();
	private listeners = new Set<Listener>();
	private syncTimers = new Map<string, number>();
	private pendingCreates = new Map<string, Promise<string | null>>();
	private editing = new Set<string>();
	private selfWrites = new Set<string>();
	readonly recurrence: RecurrenceService;
	readonly history: HistoryService;

	constructor(
		private app: App,
		private settings: SettingsStore,
	) {
		this.recurrence = new RecurrenceService(app, this);
		this.history = new HistoryService(app, settings, (path) => {
			const file = app.vault.getAbstractFileByPath(path);
			return this.enabled && file instanceof TFile && this.idOf(file) != null;
		});
		setTaskLinkResolver((target) => this.idForTarget(target));
		setTaskStatusResolver((id, date) => this.charForId(id, date));
		setTaskTitleResolver((id) => this.titleForId(id));
	}

	private statusOverride = new Map<string, string>();

	charForId(id: string, date: string | null = null): string {
		const recurring = this.recurrence.charFor(id, date);
		if (recurring != null) return recurring;
		const override = this.statusOverride.get(id);
		if (override != null) return override;
		const file = this.byId.get(id);
		if (!file) return "";
		return this.charOf(this.app.metadataCache.getFileCache(file)?.frontmatter ?? {});
	}

	idForTarget(target: string, sourcePath = ""): string | null {
		const file = this.app.metadataCache.getFirstLinkpathDest(target, sourcePath);
		if (!file || !this.isTaskNotePath(file.path)) return null;
		const id = this.app.metadataCache.getFileCache(file)?.frontmatter?.taskId;
		if (typeof id === "string" && this.byId.get(id) === file) return id;
		for (const [key, f] of this.byId) if (f === file) return key;
		return null;
	}

	linkTarget(file: TFile): string {
		return this.app.metadataCache.fileToLinktext(file, "", true);
	}

	titleForId(id: string): string {
		const file = this.byId.get(id);
		if (!file) return "";
		const title = this.app.metadataCache.getFileCache(file)?.frontmatter?.title;
		return typeof title === "string" && title.trim() ? title : file.basename;
	}

	linkingFiles(note: TFile): TFile[] {
		const out: TFile[] = [];
		const links = this.app.metadataCache.resolvedLinks;
		for (const [path, targets] of Object.entries(links)) {
			if (!targets[note.path] || this.isTaskNotePath(path)) continue;
			const f = this.app.vault.getAbstractFileByPath(path);
			if (f instanceof TFile) out.push(f);
		}
		return out;
	}

	linkLine(text: string, id: string): string {
		const file = this.byId.get(id);
		const parsed = parseTaskLine(text);
		if (!file || !parsed) return text;
		return withTaskLink(text, this.linkTarget(file));
	}

	get enabled(): boolean {
		return this.settings.getState().enableTaskNotes;
	}

	get folder(): string {
		return normalizePath(this.settings.getState().taskNotesFolder || "Tasks");
	}

	get projectsFolder(): string {
		return normalizePath(
			this.settings.getState().projectsFolder || "Projects",
		);
	}

	isTaskNotePath(path: string): boolean {
		return path.startsWith(this.folder + "/");
	}

	subscribe = (listener: Listener): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	notify(): void {
		this.projectCache = null;
		this.listeners.forEach((l) => l());
	}

	rebuildIndex(): void {
		this.byId.clear();
		for (const file of this.app.vault.getMarkdownFiles()) {
			this.indexFile(file, this.app.metadataCache.getFileCache(file));
		}
		this.notify();
	}

	private indexFile(file: TFile, cache: CachedMetadata | null): void {
		if (!this.isTaskNotePath(file.path)) return;
		const id = cache?.frontmatter?.taskId;
		if (typeof id === "string" && id) {
			this.byId.set(id, file);
		}
	}

	onMetadataChanged(file: TFile, cache: CachedMetadata): void {
		if (this.isTaskNotePath(file.path)) {
			for (const [id, f] of this.byId) {
				if (f === file && cache.frontmatter?.taskId !== id) {
					this.byId.delete(id);
				}
			}
			const changedId = cache.frontmatter?.taskId;
			if (typeof changedId === "string") {
				this.statusOverride.delete(changedId);
				this.recurrence.clearOverrides(changedId);
			}
			this.indexFile(file, cache);
		}
		this.notify();
	}

	onDeleted(file: TAbstractFile): void {
		for (const [id, f] of this.byId) {
			if (f.path === file.path) this.byId.delete(id);
		}
		this.notify();
	}

	onRenamed(): void {
		this.notify();
	}

	setEditing(prev: string | null, next: string | null): void {
		if (prev) this.editing.delete(prev);
		if (next) this.editing.add(next);
	}

	isEditing(id: string): boolean {
		return this.editing.has(id);
	}

	onModified(file: TAbstractFile): void {
		if (!this.enabled) return;
		if (!(file instanceof TFile) || file.extension !== "md") return;
		if (this.isTaskNotePath(file.path)) {
			this.selfWrites.delete(file.path);
			return;
		}
		this.debounce(this.syncTimers, file.path, 600, () => {
			void this.syncFromSource(file);
		});
	}

	private debounce(
		map: Map<string, number>,
		key: string,
		ms: number,
		fn: () => void,
	): void {
		const prev = map.get(key);
		if (prev != null) window.clearTimeout(prev);
		map.set(
			key,
			window.setTimeout(() => {
				map.delete(key);
				fn();
			}, ms),
		);
	}

	idOf(file: TFile): string | null {
		const id = this.app.metadataCache.getFileCache(file)?.frontmatter?.taskId;
		if (typeof id === "string" && this.byId.get(id) === file) return id;
		for (const [k, f] of this.byId) if (f === file) return k;
		return null;
	}

	getFile(id: string): TFile | null {
		return this.byId.get(id) ?? null;
	}

	getTask(id: string): TaskSnapshot | null {
		const file = this.byId.get(id);
		if (!file) return null;
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
		return { id, file, frontmatter: { ...fm } };
	}

	allTasks(): TaskSnapshot[] {
		const out: TaskSnapshot[] = [];
		for (const id of this.byId.keys()) {
			const t = this.getTask(id);
			if (t) out.push(t);
		}
		return out;
	}

	tasksForList(day: string | null): TaskSnapshot[] {
		const out: TaskSnapshot[] = [];
		for (const t of this.allTasks()) {
			const row = this.recurrence.listRow(t, day);
			if (row) out.push(row);
		}
		return out;
	}

	charOfTask(t: TaskSnapshot): string {
		return t.instance ? t.instance.char : this.charOf(t.frontmatter);
	}

	async setTaskChar(t: TaskSnapshot, char: string): Promise<void> {
		if (t.instance?.planned) return;
		await this.setStatusChar(t.id, char, null, t.instance?.occurrence ?? null);
	}

	variants() {
		return this.settings.getState().variants;
	}

	charOf(fm: Record<string, unknown>): string {
		const series = parseSeries(fm);
		if (series) {
			return lineChar(series, null, localDate(), this.recurrence.closed);
		}
		return charForStatus(String(fm.status ?? "open"), this.variants()) ?? "";
	}

	linkTo(file: TFile, from: string): string {
		return `[[${this.app.metadataCache.fileToLinktext(file, from, true)}]]`;
	}

	resolveLink(link: unknown, from: string): TFile | null {
		const target = linkTarget(link);
		if (!target) return null;
		return this.app.metadataCache.getFirstLinkpathDest(target, from);
	}

	private uniquePath(folder: string, base: string, current?: TFile): string {
		let n = 1;
		for (;;) {
			const name = n === 1 ? base : `${base} (${n})`;
			const path = normalizePath(`${folder}/${name}.md`);
			const existing = this.app.vault.getAbstractFileByPath(path);
			if (!existing || existing === current) return path;
			n++;
		}
	}

	private async ensureFolder(folder: string): Promise<void> {
		const parts = folder.split("/");
		let acc = "";
		for (const part of parts) {
			acc = acc ? `${acc}/${part}` : part;
			if (!this.app.vault.getAbstractFileByPath(acc)) {
				await this.app.vault.createFolder(acc);
			}
		}
	}

	createNote(
		source: TFile,
		lineKey: string,
		body: string,
		char: string,
		noteBody = "",
		extra: Record<string, string> = {},
	): Promise<string | null> {
		const key = `${source.path}\u0000${lineKey}`;
		const pending = this.pendingCreates.get(key);
		if (pending) return pending;
		const p = this.doCreateNote(source, body, char, noteBody, extra).finally(
			() => {
				this.pendingCreates.delete(key);
			},
		);
		this.pendingCreates.set(key, p);
		return p;
	}

	private async doCreateNote(
		source: TFile,
		body: string,
		char: string,
		noteBody: string,
		extra: Record<string, string>,
	): Promise<string | null> {
		if (!body.trim()) return null;
		await this.ensureFolder(this.folder);
		const id = makeTaskId((x) => this.byId.has(x));
		const path = this.uniquePath(this.folder, titleToFilename(body));
		const variants = this.variants();
		const scheduled = dateFromNoteName(source.basename);
		const now = new Date();
		const project =
			extra.project ??
			(this.isProject(source) ? this.linkTo(source, path) : "");
		const lines = [
			"---",
			`taskId: ${id}`,
			`title: ${yamlString(body.trim())}`,
			`status: ${statusForChar(char, variants)}`,
			`scheduled: ${scheduled ?? ""}`,
			`project: ${project ? yamlString(project) : ""}`,
		];
		if (extra.parent) lines.push(`parent: ${yamlString(extra.parent)}`);
		lines.push(
			"blockedBy: []",
			`dateCreated: ${localIsoNow(now)}`,
		);
		if (isCompletedChar(char, variants)) {
			lines.push(`completedDate: ${localDate(now)}`);
		}
		lines.push("tags:", "  - task", "---", "");
		const text = normalizeBody(noteBody);
		const content =
			lines.join("\n") +
			(text ? `${text}\n` : "\n") +
			this.history.newNoteBlock(lines.slice(0, -1).join("\n"), "");
		this.selfWrites.add(path);
		const file = await this.app.vault.create(path, content);
		this.byId.set(id, file);
		this.notify();
		return id;
	}

	async syncFromSource(source: TFile): Promise<void> {
		if (!this.enabled || this.isTaskNotePath(source.path)) return;
		const content = await this.app.vault.cachedRead(source);
		const lines = content.split("\n");
		const seen = new Set<string>();
		for (const text of lines) {
			const parsed = parseTaskLine(text);
			if (!parsed?.id || seen.has(parsed.id)) continue;
			seen.add(parsed.id);
			const file = this.byId.get(parsed.id);
			if (!file) continue;
			await this.syncNote(
				file,
				parsed.id,
				source,
				this.isEditing(parsed.id) || parsed.linked ? "" : parsed.body,
				parsed.linked ? null : parsed.char,
			);
		}
	}

	async syncLine(source: TFile, id: string, text?: string): Promise<void> {
		const file = this.byId.get(id);
		if (!file) return;
		const lines =
			text != null ? [text] : (await this.readLive(source)).split("\n");
		for (const line of lines) {
			const parsed = parseTaskLine(line);
			if (parsed?.id === id) {
				await this.syncNote(
					file,
					id,
					source,
					parsed.linked ? "" : parsed.body,
					parsed.linked ? null : parsed.char,
				);
				return;
			}
		}
	}

	private async syncNote(
		file: TFile,
		id: string,
		source: TFile,
		body: string,
		char: string | null,
	): Promise<void> {
		const variants = this.variants();
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
		const newDate = dateFromNoteName(source.basename);

		const patch: Record<string, unknown> = {};
		const removals: string[] = [];
		if (body && fm.title !== body && aliasFor(String(fm.title ?? "")) !== body) {
			patch.title = body;
		}
		if (char != null) {
			const status = statusForChar(char, variants);
			const completed = isCompletedChar(char, variants);
			if (fm.status !== status) patch.status = status;
			if (completed && !fm.completedDate) patch.completedDate = localDate();
			if (!completed && fm.completedDate) removals.push("completedDate");
		}
		if ("source" in fm) removals.push("source");
		if (newDate && fm.scheduled !== newDate && !isRecurring(fm)) {
			const old = typeof fm.scheduled === "string" ? fm.scheduled : "";
			const oldNote = old
				? this.app.vault.getAbstractFileByPath(this.dailyNotePath(old))
				: null;
			const stillThere =
				oldNote instanceof TFile &&
				!!this.app.metadataCache.resolvedLinks[oldNote.path]?.[file.path];
			if (!old || !stillThere) patch.scheduled = newDate;
		}

		if (Object.keys(patch).length || removals.length) {
			await this.patchFrontmatter(file, (front) => {
				Object.assign(front, patch);
				for (const k of removals) delete front[k];
			}, { by: this.history.typedRecently(source.path) ? "user" : "outside", stable: true });
		}
		if (body) await this.maybeRename(file, body);
	}

	private async maybeRename(file: TFile, body: string): Promise<void> {
		const base = titleToFilename(body);
		const current = file.basename;
		if (current === base || current.startsWith(`${base} (`)) return;
		const path = this.uniquePath(this.folder, base, file);
		if (path === file.path) return;
		const oldTargets = [this.linkTarget(file), file.path.replace(/\.md$/, "")];
		const sources = this.linkingFiles(file);
		await this.app.fileManager.renameFile(file, path);
		const newTarget = this.linkTarget(file);
		for (const source of sources) {
			await this.editLines(source, (lines) => {
				let changed = false;
				const out = lines.map((line) => {
					let next = line;
					for (const old of oldTargets) {
						if (old === newTarget) continue;
						next = next
							.split(`[[${old}|`)
							.join(`[[${newTarget}|`)
							.split(`[[${old}]]`)
							.join(`[[${newTarget}]]`);
					}
					if (next !== line) changed = true;
					return next;
				});
				return changed ? out : null;
			});
		}
	}

	async findSource(id: string): Promise<SourceLocation | null> {
		const note = this.byId.get(id);
		if (!note) return null;
		const fm = this.app.metadataCache.getFileCache(note)?.frontmatter;
		const candidates: TFile[] = [];
		const daily = typeof fm?.scheduled === "string" && fm.scheduled
			? this.app.vault.getAbstractFileByPath(this.dailyNotePath(fm.scheduled))
			: null;
		if (daily instanceof TFile) candidates.push(daily);
		for (const f of this.linkingFiles(note)) {
			if (!candidates.includes(f)) candidates.push(f);
		}
		for (const file of candidates) {
			const content = await this.readLive(file);
			const lines = content.split("\n");
			for (let i = 0; i < lines.length; i++) {
				if (parseTaskLine(lines[i])?.id === id) {
					return { file, line: i, text: lines[i] };
				}
			}
		}
		return null;
	}

	private sourceEditor(file: TFile) {
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			const view = leaf.view;
			if (
				view instanceof MarkdownView &&
				view.file?.path === file.path &&
				view.getMode() === "source"
			) {
				return view.editor;
			}
		}
		return null;
	}

	private async readLive(file: TFile): Promise<string> {
		const editor = this.sourceEditor(file);
		if (editor) return editor.getValue();
		return this.app.vault.cachedRead(file);
	}

	async editLines(
		file: TFile,
		edit: (lines: string[]) => string[] | null,
	): Promise<boolean> {
		const editor = this.sourceEditor(file);
		if (editor) {
			const before = editor.getValue().split("\n");
			const after = edit(before.slice());
			if (!after) return false;
			let start = 0;
			while (
				start < before.length &&
				start < after.length &&
				before[start] === after[start]
			) {
				start++;
			}
			let endB = before.length;
			let endA = after.length;
			while (
				endB > start &&
				endA > start &&
				before[endB - 1] === after[endA - 1]
			) {
				endB--;
				endA--;
			}
			if (start === endB && start === endA) return true;
			const inserted = after.slice(start, endA);
			if (endB > start) {
				const toLine = endB - 1;
				if (inserted.length === 0) {
					if (toLine + 1 < before.length) {
						editor.replaceRange(
							"",
							{ line: start, ch: 0 },
							{ line: toLine + 1, ch: 0 },
						);
					} else if (start > 0) {
						editor.replaceRange(
							"",
							{ line: start - 1, ch: before[start - 1].length },
							{ line: toLine, ch: before[toLine].length },
						);
					} else {
						editor.replaceRange(
							"",
							{ line: 0, ch: 0 },
							{ line: toLine, ch: before[toLine].length },
						);
					}
				} else {
					editor.replaceRange(
						inserted.join("\n"),
						{ line: start, ch: 0 },
						{ line: toLine, ch: before[toLine].length },
					);
				}
			} else if (start < before.length) {
				editor.replaceRange(inserted.join("\n") + "\n", {
					line: start,
					ch: 0,
				});
			} else {
				const last = before.length - 1;
				editor.replaceRange("\n" + inserted.join("\n"), {
					line: last,
					ch: before[last].length,
				});
			}
			return true;
		}
		let changed = false;
		await this.app.vault.process(file, (content) => {
			const after = edit(content.split("\n"));
			if (!after) return content;
			changed = true;
			return after.join("\n");
		});
		return changed;
	}

	private async rewriteSourceLine(
		id: string,
		transform: (text: string) => string,
		sort = false,
	): Promise<SourceLocation | null> {
		const loc = await this.findSource(id);
		if (!loc) return null;
		let result: SourceLocation | null = null;
		await this.editLines(loc.file, (lines) => {
			for (let i = 0; i < lines.length; i++) {
				if (parseTaskLine(lines[i])?.id === id) {
					lines[i] = transform(lines[i]);
					result = { file: loc.file, line: i, text: lines[i] };
					return sort ? this.sortAround(lines, i) : lines;
				}
			}
			return null;
		});
		return result;
	}

	sortAround(lines: string[], index: number): string[] {
		const s = this.settings.getState();
		if (!s.sortTasksByStatus) return lines;
		const sorted = sortTaskBlock(lines, index, s.statusSortOrder);
		if (!sorted) return lines;
		lines.splice(sorted.start, sorted.end - sorted.start, ...sorted.lines);
		return lines;
	}

	private async syncAfterLineEdit(
		id: string,
		loc: SourceLocation | null,
	): Promise<void> {
		if (!loc) return;
		await this.syncLine(loc.file, id, loc.text);
	}

	async setStatusChar(
		id: string,
		char: string,
		date: string | null = null,
		occurrence: string | null = null,
	): Promise<void> {
		await this.logWork(id, char);
		if (this.recurrence.isRecurring(id)) {
			await this.recurrence.setInstanceChar(id, char, date, occurrence);
			return;
		}
		const found = await this.findSource(id);
		const linked = found ? parseTaskLine(found.text)?.linked ?? false : false;
		if (found && !linked) {
			const loc = await this.rewriteSourceLine(
				id,
				(t) => withChar(t, char),
				true,
			);
			if (loc) {
				await this.syncAfterLineEdit(id, loc);
				return;
			}
		}
		const note = this.byId.get(id);
		if (!note) return;
		const variants = this.variants();
		const status = statusForChar(char, variants);
		this.statusOverride.set(id, char);
		this.notify();
		await this.patchFrontmatter(note, (front) => {
			front.status = status;
			if (isCompletedChar(char, variants)) {
				front.completedDate = front.completedDate || localDate();
			} else {
				delete front.completedDate;
			}
		});
		if (found) {
			await this.editLines(found.file, (lines) => {
				const i = lines.findIndex((l) => parseTaskLine(l)?.id === id);
				if (i < 0) return null;
				const before = lines.join("\n");
				const after = this.sortAround(lines, i);
				return after.join("\n") === before ? null : after;
			});
		}
	}

	private async logWork(id: string, char: string): Promise<void> {
		const note = this.byId.get(id);
		if (!note) return;
		const fm = this.app.metadataCache.getFileCache(note)?.frontmatter ?? {};
		const grace = this.settings.getState().timelineGraceMinutes;
		const next = applyStatusToLog(fm, char === "/", grace);
		if (!next) return;
		await this.patchFrontmatter(note, (front) => {
			front[WORKLOG_KEY] = next;
		});
	}

	async extendWork(id: string, hours: number): Promise<void> {
		const note = this.byId.get(id);
		if (!note) return;
		const fm = this.app.metadataCache.getFileCache(note)?.frontmatter ?? {};
		const next = extendOpen(fm, hours);
		if (!next) return;
		await this.patchFrontmatter(note, (front) => {
			front[WORKLOG_KEY] = next;
		});
		this.notify();
	}

	async setTitle(id: string, title: string): Promise<void> {
		const clean = title.replace(/\s*\n\s*/g, " ").trim();
		if (!clean) return;
		const found = await this.findSource(id);
		if (found && !parseTaskLine(found.text)?.link) {
			const loc = await this.rewriteSourceLine(id, (t) => withBody(t, clean));
			if (loc) {
				await this.syncAfterLineEdit(id, loc);
				return;
			}
		}
		const note = this.byId.get(id);
		if (!note) return;
		await this.patchFrontmatter(note, (front) => {
			front.title = clean;
		});
		await this.maybeRename(note, clean);
		this.notify();
	}

	async patchFrontmatter(
		file: TFile,
		fn: (front: Record<string, unknown>) => void,
		meta: WriteMeta = {},
	): Promise<void> {
		this.selfWrites.add(file.path);
		let before: Record<string, unknown> = {};
		let after: Record<string, unknown> = {};
		let at = Date.now();
		await this.app.fileManager.processFrontMatter(file, (front) => {
			before = JSON.parse(JSON.stringify(front));
			fn(front);
			after = JSON.parse(JSON.stringify(front));
			at = Date.now();
		});
		this.history.queue(file, before, after, at, meta);
	}

	dateForPath(path: string): string | null {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile) || !this.isDailyNote(file)) return null;
		return dateFromNoteName(file.basename);
	}

	async setField(id: string, key: string, value: unknown, meta: WriteMeta = {}): Promise<void> {
		const note = this.byId.get(id);
		if (!note) return;
		await this.setFrontmatter(note, key, value, meta);
	}

	async setFrontmatter(
		file: TFile,
		key: string,
		value: unknown,
		meta: WriteMeta = {},
	): Promise<void> {
		await this.patchFrontmatter(file, (front) => {
			const empty =
				value == null ||
				value === "" ||
				(Array.isArray(value) && value.length === 0);
			if (empty && Array.isArray(front[key])) {
				front[key] = [];
			} else if (empty) {
				delete front[key];
			} else {
				front[key] = value;
			}
		}, meta);
	}

	async readBody(id: string): Promise<string> {
		const note = this.byId.get(id);
		if (!note) return "";
		return this.readFileBody(note);
	}

	async readFileBody(file: TFile): Promise<string> {
		return normalizeBody(splitNoteParts(await this.app.vault.cachedRead(file)).main);
	}

	async writeFileBody(file: TFile, body: string): Promise<boolean> {
		this.selfWrites.add(file.path);
		return this.history.writeMain(file, normalizeBody(body));
	}

	async deleteTask(id: string): Promise<boolean> {
		const note = this.byId.get(id);
		if (!note) return false;
		const fm = this.app.metadataCache.getFileCache(note)?.frontmatter ?? {};
		const title = plainTitle(this.titleForId(id)) || note.basename;
		const char = this.charOf(fm) || " ";
		const links = this.app.metadataCache.resolvedLinks;
		const sources: TFile[] = [];
		for (const [path, targets] of Object.entries(links)) {
			if (path === note.path || !targets[note.path]) continue;
			const f = this.app.vault.getAbstractFileByPath(path);
			if (f instanceof TFile && f.extension === "md") sources.push(f);
		}
		for (const file of sources) {
			const cache = this.app.metadataCache.getFileCache(file);
			const hits = (cache?.links ?? [])
				.filter(
					(l) =>
						this.app.metadataCache.getFirstLinkpathDest(
							getLinkpath(l.link),
							file.path,
						) === note,
				)
				.sort((a, b) => b.position.start.offset - a.position.start.offset);
			if (hits.length) {
				this.selfWrites.add(file.path);
				await this.app.vault.process(file, (content) => {
					let text = content;
					const taskLines = new Set<number>();
					const lines = text.split("\n");
					for (const hit of hits) {
						const line = hit.position.start.line;
						const parsed = parseTaskLine(lines[line] ?? "");
						if (parsed?.id === id && parsed.link) taskLines.add(line);
					}
					for (const hit of hits) {
						if (taskLines.has(hit.position.start.line)) continue;
						const { start, end } = hit.position;
						if (text.slice(start.offset, end.offset) !== hit.original) continue;
						const label =
							hit.displayText && hit.displayText !== hit.link
								? hit.displayText
								: title;
						text = text.slice(0, start.offset) + label + text.slice(end.offset);
					}
					const out = text.split("\n");
					for (const line of taskLines) {
						const m = /^(\s*[-*+]\s+)/.exec(out[line] ?? "");
						if (m) out[line] = `${m[1]}[${char}] ${title}`;
					}
					return out.join("\n");
				});
			}
			if (this.isTaskNotePath(file.path)) {
				const front = this.app.metadataCache.getFileCache(file)?.frontmatter;
				const parentHit = this.resolveLink(front?.parent, file.path) === note;
				const blockers = asList(front?.blockedBy);
				const kept = blockers.filter(
					(l) => this.resolveLink(l, file.path) !== note,
				);
				if (parentHit || kept.length !== blockers.length) {
					await this.patchFrontmatter(file, (f) => {
						if (parentHit) delete f.parent;
						if (kept.length !== blockers.length) f.blockedBy = kept;
					}, { auto: "cleanup" });
				}
			}
		}
		await this.app.fileManager.trashFile(note);
		this.byId.delete(id);
		this.notify();
		return true;
	}

	dailyNoteSettings(): { folder: string; format: string; template: string } {
		const internal = (
			this.app as unknown as {
				internalPlugins?: {
					getPluginById?: (id: string) => {
						instance?: { options?: Record<string, string> };
					} | null;
				};
			}
		).internalPlugins;
		const opts = internal?.getPluginById?.("daily-notes")?.instance?.options;
		return {
			folder: (opts?.folder ?? "").trim(),
			format: (opts?.format || "YYYY-MM-DD").trim(),
			template: (opts?.template ?? "").trim(),
		};
	}

	dailyNotePath(date: string): string {
		const { folder, format } = this.dailyNoteSettings();
		const name = formatDate(date, format);
		return normalizePath(folder ? `${folder}/${name}.md` : `${name}.md`);
	}

	isDailyNote(file: TFile): boolean {
		const date = dateFromNoteName(file.basename);
		return date != null && this.dailyNotePath(date) === file.path;
	}

	async dailyNote(date: string): Promise<TFile> {
		const path = this.dailyNotePath(date);
		const existing = this.app.vault.getAbstractFileByPath(path);
		if (existing instanceof TFile) return existing;
		const { folder, template, format } = this.dailyNoteSettings();
		if (folder) await this.ensureFolder(folder);
		let content = "## Todo\n";
		if (template) {
			const t =
				this.app.metadataCache.getFirstLinkpathDest(template, "") ??
				this.app.vault.getAbstractFileByPath(normalizePath(template + ".md"));
			if (t instanceof TFile) {
				const name = formatDate(date, format);
				content = (await this.app.vault.read(t))
					.replace(/{{\s*date\s*}}/gi, name)
					.replace(/{{\s*title\s*}}/gi, name)
					.replace(/{{\s*time\s*}}/gi, nowTime());
			}
		}
		return this.app.vault.create(path, content);
	}

	insertIntoTodo(lines: string[], block: string[]): string[] {
		const heading = lines.findIndex((l) =>
			/^#{1,6}\s+todo\s*$/i.test(l.trim()),
		);
		if (heading < 0) {
			return insertBeforeHistory(lines, ["## Todo", ...block]);
		}
		let at = heading + 1;
		for (let i = heading + 1; i < lines.length; i++) {
			const l = lines[i];
			if (l.trim() === "" || /^#{1,6}\s/.test(l)) break;
			at = i + 1;
		}
		const out = lines.slice();
		out.splice(at, 0, ...block);
		return out;
	}

	async setScheduled(id: string, date: string | null): Promise<void> {
		const note = this.byId.get(id);
		if (!note || this.recurrence.isRecurring(id)) return;
		if (!date) {
			await this.setField(id, "scheduled", null);
			return;
		}
		const loc = await this.findSource(id);
		const canMove =
			loc != null &&
			this.isDailyNote(loc.file) &&
			dateFromNoteName(loc.file.basename) !== date;
		await this.setField(id, "scheduled", date);
		if (!loc || !canMove) return;
		const target = await this.dailyNote(date);
		let block: string[] = [];
		await this.editLines(loc.file, (lines) => {
			const i = lines.findIndex((l) => parseTaskLine(l)?.id === id);
			if (i < 0) return null;
			const end = childEnd(lines, i);
			block = dedent(lines.slice(i, end));
			lines.splice(i, end - i);
			return lines;
		});
		if (block.length === 0) return;
		await this.editLines(target, (lines) => this.insertIntoTodo(lines, block));
		await this.syncLine(target, id);
	}

	taskRef(file: TFile, from: string): TaskRef {
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
		const id = typeof fm.taskId === "string" ? fm.taskId : null;
		return {
			id,
			file,
			title: String(fm.title ?? file.basename),
			char: this.charOf(fm),
			link: this.linkTo(file, from),
		};
	}

	blockersOf(id: string): TaskRef[] {
		const note = this.byId.get(id);
		if (!note) return [];
		const fm = this.app.metadataCache.getFileCache(note)?.frontmatter ?? {};
		const out: TaskRef[] = [];
		for (const link of asList(fm.blockedBy)) {
			const f = this.resolveLink(link, note.path);
			if (f) out.push({ ...this.taskRef(f, note.path), link });
		}
		return out;
	}

	blocking(id: string): TaskRef[] {
		const note = this.byId.get(id);
		if (!note) return [];
		const out: TaskRef[] = [];
		for (const [otherId, f] of this.byId) {
			if (otherId === id) continue;
			const fm = this.app.metadataCache.getFileCache(f)?.frontmatter ?? {};
			const hit = asList(fm.blockedBy).some(
				(l) => this.resolveLink(l, f.path) === note,
			);
			if (hit) out.push(this.taskRef(f, note.path));
		}
		return out;
	}

	async addBlocker(id: string, blocker: TFile): Promise<void> {
		const note = this.byId.get(id);
		if (!note || blocker === note) return;
		const link = this.linkTo(blocker, note.path);
		await this.patchFrontmatter(note, (front) => {
			const list = asList(front.blockedBy);
			if (!list.some((l) => this.resolveLink(l, note.path) === blocker)) {
				list.push(link);
			}
			front.blockedBy = list;
		});
	}

	async removeBlocker(id: string, link: string): Promise<void> {
		const note = this.byId.get(id);
		if (!note) return;
		await this.patchFrontmatter(note, (front) => {
			front.blockedBy = asList(front.blockedBy).filter((l) => l !== link);
		});
	}

	resolveProject(link: unknown, from: string): TFile | null {
		const file = this.resolveLink(link, from);
		if (file && this.isProject(file)) return file;
		const target = linkTarget(link);
		if (!target) return null;
		const name = target.split("/").pop()?.replace(/\.md$/, "") ?? "";
		return this.listProjects().find((p) => p.basename === name) ?? null;
	}

	isProject(file: TFile): boolean {
		if (file.extension !== "md") return false;
		if (this.isTaskNotePath(file.path)) return false;
		if (file.path.startsWith(this.projectsFolder + "/")) return true;
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
		return fm?.type === "project";
	}

	private projectCache: TFile[] | null = null;

	listProjects(): TFile[] {
		if (!this.projectCache) {
			this.projectCache = this.app.vault
				.getMarkdownFiles()
				.filter((f) => this.isProject(f))
				.sort((a, b) => a.basename.localeCompare(b.basename));
		}
		return this.projectCache.slice();
	}

	projectFields(file: TFile): Record<string, unknown> {
		return {
			...(this.app.metadataCache.getFileCache(file)?.frontmatter ?? {}),
		};
	}

	projectIcon(file: TFile): string {
		const icon = this.app.metadataCache.getFileCache(file)?.frontmatter?.icon;
		return typeof icon === "string" ? icon.trim() : "";
	}

	async setProjectIcon(file: TFile, icon: string | null): Promise<void> {
		await this.setFrontmatter(file, "icon", icon || null);
	}

	projectForLink(linktext: string, sourcePath: string): TFile | null {
		const path = linktext.split("|")[0].split("#")[0].trim();
		if (!path) return null;
		const file = this.app.metadataCache.getFirstLinkpathDest(path, sourcePath);
		return file && this.isProject(file) ? file : null;
	}

	tasksForProject(project: TFile): TaskSnapshot[] {
		return this.allTasks().filter(
			(t) => this.resolveProject(t.frontmatter.project, t.file.path) === project,
		);
	}

	subprojects(project: TFile): TFile[] {
		return this.listProjects().filter(
			(p) =>
				p !== project &&
				this.resolveProject(this.projectFields(p).parent, p.path) === project,
		);
	}

	async setProject(id: string, project: TFile | null): Promise<void> {
		const note = this.byId.get(id);
		if (!note) return;
		await this.setFrontmatter(
			note,
			"project",
			project ? this.linkTo(project, note.path) : null,
		);
	}

	projectStats(project: TFile): ProjectStats {
		const variants = this.variants();
		const stats: ProjectStats = {
			total: 0,
			closed: 0,
			inProgress: 0,
			overdue: 0,
			projects: 0,
			nextDeadline: "",
		};
		const today = localDate();
		const seen = new Set<TFile>();
		const walk = (p: TFile) => {
			if (seen.has(p)) return;
			seen.add(p);
			stats.projects++;
			for (const t of this.tasksForProject(p)) {
				const char = this.charOf(t.frontmatter);
				const closed = isCompletedChar(char, variants);
				stats.total++;
				if (closed) stats.closed++;
				if (char === "/") stats.inProgress++;
				const by = String(t.frontmatter.completeBy ?? t.frontmatter.due ?? "");
				if (!closed && by && by < today) stats.overdue++;
				if (!closed && by && by >= today && (!stats.nextDeadline || by < stats.nextDeadline)) {
					stats.nextDeadline = by;
				}
			}
			for (const c of this.subprojects(p)) walk(c);
		};
		walk(project);
		stats.projects--;
		return stats;
	}

	rootProjects(): TFile[] {
		return this.listProjects().filter((p) => {
			const parent = this.resolveProject(this.projectFields(p).parent, p.path);
			return !parent || parent === p || !this.isProject(parent);
		});
	}

	async createProject(
		name: string,
		fields: { parent?: TFile | null; icon?: string } = {},
	): Promise<TFile> {
		await this.ensureFolder(this.projectsFolder);
		const path = this.uniquePath(
			this.projectsFolder,
			name.replace(/[\\/:*?"<>|#^[\]]/g, "").trim() || "Project",
		);
		const lines = [
			"---",
			"type: project",
			"status: active",
		];
		if (fields.icon) lines.push(`icon: ${yamlString(fields.icon)}`);
		if (fields.parent) {
			lines.push(`parent: ${yamlString(this.linkTo(fields.parent, path))}`);
		}
		lines.push(
			`dateCreated: ${localIsoNow()}`,
			"tags:",
			"  - project",
			"---",
			"",
			"",
		);
		return this.app.vault.create(path, lines.join("\n"));
	}

	parentTaskOf(id: string): TaskRef | null {
		const note = this.byId.get(id);
		if (!note) return null;
		const fm = this.app.metadataCache.getFileCache(note)?.frontmatter ?? {};
		const parent = this.resolveLink(fm.parent, note.path);
		if (!parent || parent === note || !this.idOf(parent)) return null;
		return { ...this.taskRef(parent, note.path), link: String(fm.parent) };
	}

	subtasksOf(file: TFile): TaskSnapshot[] {
		return this.allTasks().filter(
			(t) =>
				t.file !== file &&
				this.resolveLink(t.frontmatter.parent, t.file.path) === file,
		);
	}

	ancestorsOf(id: string): Set<string> {
		const out = new Set<string>();
		let current = this.parentTaskOf(id);
		while (current?.id && !out.has(current.id)) {
			out.add(current.id);
			current = this.parentTaskOf(current.id);
		}
		return out;
	}

	descendantsOf(file: TFile): Set<string> {
		const out = new Set<string>();
		const walk = (f: TFile) => {
			for (const t of this.subtasksOf(f)) {
				if (out.has(t.id)) continue;
				out.add(t.id);
				walk(t.file);
			}
		};
		walk(file);
		return out;
	}

	async setParentTask(id: string, parent: TFile | null): Promise<void> {
		const note = this.byId.get(id);
		if (!note || parent === note) return;
		if (parent) {
			const parentId = this.idOf(parent);
			if (!parentId || this.descendantsOf(note).has(parentId)) return;
		}
		await this.setFrontmatter(
			note,
			"parent",
			parent ? this.linkTo(parent, note.path) : null,
		);
	}

	async createTask(opts: NewTaskOptions): Promise<string | null> {
		const title = opts.title.trim();
		if (!title) return null;
		await this.ensureFolder(this.folder);
		const id = makeTaskId((x) => this.byId.has(x));
		const path = this.uniquePath(this.folder, titleToFilename(title));
		const variants = this.variants();
		const char = opts.char ?? "";
		const now = new Date();
		const lines = [
			"---",
			`taskId: ${id}`,
			`title: ${yamlString(title)}`,
			`status: ${statusForChar(char, variants)}`,
			`scheduled: ${opts.scheduled ?? ""}`,
			`project: ${opts.project ? yamlString(this.linkTo(opts.project, path)) : ""}`,
		];
		if (opts.parent) lines.push(`parent: ${yamlString(this.linkTo(opts.parent, path))}`);
		if (opts.notBefore) lines.push(`notBefore: ${opts.notBefore}`);
		if (opts.completeBy) lines.push(`completeBy: ${opts.completeBy}`);
		if (opts.estimate) lines.push(`estimate: ${opts.estimate}`);
		lines.push("blockedBy: []", `dateCreated: ${localIsoNow(now)}`);
		if (isCompletedChar(char, variants)) {
			lines.push(`completedDate: ${localDate(now)}`);
		}
		lines.push("tags:", "  - task", "---", "");
		const text = normalizeBody(opts.body ?? "");
		const content =
			lines.join("\n") +
			(text ? `${text}\n` : "\n") +
			this.history.newNoteBlock(lines.slice(0, -1).join("\n"), "");
		this.selfWrites.add(path);
		const file = await this.app.vault.create(path, content);
		this.byId.set(id, file);
		this.notify();
		if (opts.scheduled) {
			const day = await this.dailyNote(opts.scheduled);
			await this.editLines(day, (ls) =>
				ls.some((l) => /^\s*(```|~~~)tasks\b/.test(l))
					? null
					: this.insertIntoTodo(ls, [`- [[${this.linkTarget(file)}]]`]),
			);
		}
		return id;
	}

	private async moveInto(file: TFile, folder: string): Promise<TFile> {
		if (file.parent?.path === folder) return file;
		await this.ensureFolder(folder);
		const path = this.uniquePath(folder, file.basename, file);
		await this.app.fileManager.renameFile(file, path);
		return file;
	}

	async convertToProject(file: TFile): Promise<TFile> {
		const id = this.idOf(file);
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
		const variants = this.variants();
		const char = this.charOf(fm);
		const status = char === "-" ? "dropped"
			: isCompletedChar(char, variants) ? "done"
			: char === "s" || char === "v" ? "paused"
			: char === "" || char === "+" || char === "?" ? "planned"
			: "active";
		const subtasks = id ? this.subtasksOf(file) : [];
		const parentProject = this.resolveProject(fm.project, file.path);
		await this.moveInto(file, this.projectsFolder);
		await this.patchFrontmatter(file, (front) => {
			for (const key of [
				"taskId", "title", "status", "scheduled", "notBefore", "notBeforeReason",
				"completeByReason", "estimate", "worked", "project", "parent", "blockedBy", "completedDate",
				"context", "priority", "due", "projects", "contexts",
			]) {
				delete front[key];
			}
			front.type = "project";
			front.status = id ? status : PROJECT_STATUSES.includes(String(fm.status)) ? fm.status : "active";
			if (parentProject && parentProject !== file) {
				front.parent = this.linkTo(parentProject, file.path);
			}
			if (!front.dateCreated) front.dateCreated = localIsoNow();
			const tags = asList(front.tags).filter((t) => t !== "task");
			if (!tags.includes("project")) tags.push("project");
			front.tags = tags;
		});
		for (const t of subtasks) {
			await this.patchFrontmatter(t.file, (front) => {
				delete front.parent;
				front.project = this.linkTo(file, t.file.path);
			});
		}
		this.rebuildIndex();
		return file;
	}

	async convertToTask(file: TFile): Promise<TFile> {
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
		const wasProject = this.isProject(file);
		const members = wasProject ? this.tasksForProject(file) : [];
		const children = wasProject ? this.subprojects(file) : [];
		const parentProject = wasProject ? this.resolveProject(fm.parent, file.path) : null;
		const status = String(fm.status ?? "");
		const wanted: Record<string, string> = {
			done: "x",
			dropped: "-",
			active: "/",
			paused: "v",
			idea: "s",
		};
		const char = this.variants().some((v) => v.character === wanted[status])
			? wanted[status]
			: "";
		const title = file.basename;
		await this.moveInto(file, this.folder);
		const id = makeTaskId((x) => this.byId.has(x));
		await this.patchFrontmatter(file, (front) => {
			for (const key of ["type", "icon", "parent", "kind"]) delete front[key];
			const keep = { ...front };
			for (const key of Object.keys(front)) delete front[key];
			front.taskId = id;
			front.title = title;
			front.status = statusForChar(char, this.variants());
			front.scheduled = keep.scheduled ?? null;
			front.project = parentProject ? this.linkTo(parentProject, file.path) : null;
			front.blockedBy = [];
			front.dateCreated = keep.dateCreated ?? localIsoNow();
			if (isCompletedChar(char, this.variants())) front.completedDate = localDate();
			for (const [k, v] of Object.entries(keep)) {
				if (!(k in front) && k !== "status" && k !== "tags") front[k] = v;
			}
			const tags = asList(keep.tags).filter((t) => t !== "project");
			if (!tags.includes("task")) tags.push("task");
			front.tags = tags;
		});
		this.byId.set(id, file);
		for (const t of members) {
			await this.patchFrontmatter(t.file, (front) => {
				front.parent = this.linkTo(file, t.file.path);
				front.project = parentProject ? this.linkTo(parentProject, t.file.path) : null;
			});
		}
		for (const p of children) {
			await this.patchFrontmatter(p, (front) => {
				if (parentProject) front.parent = this.linkTo(parentProject, p.path);
				else delete front.parent;
			});
		}
		this.rebuildIndex();
		return file;
	}
}
