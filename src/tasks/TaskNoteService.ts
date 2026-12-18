import {
	type App,
	type CachedMetadata,
	MarkdownView,
	normalizePath,
	TAbstractFile,
	TFile,
} from "obsidian";
import type { SettingsStore } from "../state/SettingsStore";
import {
	charForStatus,
	dateFromNoteName,
	isCompletedChar,
	makeTaskId,
	parseTaskLine,
	statusForChar,
	titleToFilename,
	withBody,
	withChar,
} from "./taskLine";

type Listener = () => void;

export interface TaskSnapshot {
	id: string;
	file: TFile;
	frontmatter: Record<string, unknown>;
}

export interface SourceLocation {
	file: TFile;
	line: number;
	text: string;
}

const SOURCE_LINK_REGEX = /^\[\[([^\]#|]+)(?:#\^?[^\]|]*)?(?:\|[^\]]*)?\]\]$/;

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

function yamlString(value: string): string {
	return JSON.stringify(value);
}

export class TaskNoteService {
	private byId = new Map<string, TFile>();
	private listeners = new Set<Listener>();
	private syncTimers = new Map<string, number>();
	private pendingCreates = new Map<string, Promise<string | null>>();

	constructor(
		private app: App,
		private settings: SettingsStore,
	) {}

	get enabled(): boolean {
		return this.settings.getState().enableTaskNotes;
	}

	get folder(): string {
		return normalizePath(this.settings.getState().taskNotesFolder || "Tasks");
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

	private notify(): void {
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
			this.indexFile(file, cache);
			this.notify();
		}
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

	onModified(file: TAbstractFile): void {
		if (!this.enabled) return;
		if (!(file instanceof TFile) || file.extension !== "md") return;
		if (this.isTaskNotePath(file.path)) return;
		const prev = this.syncTimers.get(file.path);
		if (prev != null) window.clearTimeout(prev);
		this.syncTimers.set(
			file.path,
			window.setTimeout(() => {
				this.syncTimers.delete(file.path);
				void this.syncFromSource(file);
			}, 600),
		);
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

	private variants() {
		return this.settings.getState().variants;
	}

	private sourceLink(source: TFile, notePath: string, id: string): string {
		const linktext = this.app.metadataCache.fileToLinktext(
			source,
			notePath,
			true,
		);
		return `[[${linktext}#^${id}]]`;
	}

	private uniqueNotePath(base: string, current?: TFile): string {
		let n = 1;
		for (;;) {
			const name = n === 1 ? base : `${base} (${n})`;
			const path = normalizePath(`${this.folder}/${name}.md`);
			const existing = this.app.vault.getAbstractFileByPath(path);
			if (!existing || existing === current) return path;
			n++;
		}
	}

	private async ensureFolder(): Promise<void> {
		const parts = this.folder.split("/");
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
	): Promise<string | null> {
		const key = `${source.path}\u0000${lineKey}`;
		const pending = this.pendingCreates.get(key);
		if (pending) return pending;
		const p = this.doCreateNote(source, body, char).finally(() => {
			this.pendingCreates.delete(key);
		});
		this.pendingCreates.set(key, p);
		return p;
	}

	private async doCreateNote(
		source: TFile,
		body: string,
		char: string,
	): Promise<string | null> {
		if (!body.trim()) return null;
		await this.ensureFolder();
		const id = makeTaskId((x) => this.byId.has(x));
		const path = this.uniqueNotePath(titleToFilename(body));
		const variants = this.variants();
		const scheduled = dateFromNoteName(source.basename);
		const now = new Date();
		const lines = [
			"---",
			`taskId: ${id}`,
			`title: ${yamlString(body.trim())}`,
			`status: ${statusForChar(char, variants)}`,
			"priority: none",
			`scheduled: ${scheduled ?? ""}`,
			"due: ",
			"projects: []",
			"contexts: []",
			`source: ${yamlString(this.sourceLink(source, path, id))}`,
			`dateCreated: ${localIsoNow(now)}`,
		];
		if (isCompletedChar(char, variants)) {
			lines.push(`completedDate: ${localDate(now)}`);
		}
		lines.push("tags:", "  - task", "---", "", "");
		const file = await this.app.vault.create(path, lines.join("\n"));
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
			await this.syncNote(file, parsed.id, source, parsed.body, parsed.char);
		}
	}

	private async syncNote(
		file: TFile,
		id: string,
		source: TFile,
		body: string,
		char: string,
	): Promise<void> {
		const variants = this.variants();
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
		const status = statusForChar(char, variants);
		const link = this.sourceLink(source, file.path, id);
		const newDate = dateFromNoteName(source.basename);
		const oldSource = this.resolveSourceFile(fm.source, file.path);
		const oldDate = oldSource ? dateFromNoteName(oldSource.basename) : null;
		const completed = isCompletedChar(char, variants);

		const patch: Record<string, unknown> = {};
		const removals: string[] = [];
		if (body && fm.title !== body) patch.title = body;
		if (fm.status !== status) patch.status = status;
		if (fm.source !== link) patch.source = link;
		if (
			newDate &&
			fm.scheduled !== newDate &&
			(!fm.scheduled || fm.scheduled === oldDate)
		) {
			patch.scheduled = newDate;
		}
		if (completed && !fm.completedDate) patch.completedDate = localDate();
		if (!completed && fm.completedDate) removals.push("completedDate");

		if (Object.keys(patch).length || removals.length) {
			await this.app.fileManager.processFrontMatter(file, (front) => {
				Object.assign(front, patch);
				for (const k of removals) delete front[k];
			});
		}
		if (body) await this.maybeRename(file, body);
	}

	private async maybeRename(file: TFile, body: string): Promise<void> {
		const base = titleToFilename(body);
		const current = file.basename;
		if (current === base || current.startsWith(`${base} (`)) return;
		const path = this.uniqueNotePath(base, file);
		if (path === file.path) return;
		await this.app.fileManager.renameFile(file, path);
	}

	private resolveSourceFile(source: unknown, notePath: string): TFile | null {
		if (typeof source !== "string") return null;
		const m = SOURCE_LINK_REGEX.exec(source.trim());
		if (!m) return null;
		return this.app.metadataCache.getFirstLinkpathDest(m[1], notePath);
	}

	async findSource(id: string): Promise<SourceLocation | null> {
		const note = this.byId.get(id);
		const candidates: TFile[] = [];
		if (note) {
			const fm = this.app.metadataCache.getFileCache(note)?.frontmatter;
			const hinted = this.resolveSourceFile(fm?.source, note.path);
			if (hinted) candidates.push(hinted);
		}
		const needle = `^${id}`;
		const scan = async (file: TFile): Promise<SourceLocation | null> => {
			const content = await this.app.vault.cachedRead(file);
			if (!content.includes(needle)) return null;
			const lines = content.split("\n");
			for (let i = 0; i < lines.length; i++) {
				const parsed = parseTaskLine(lines[i]);
				if (parsed?.id === id) return { file, line: i, text: lines[i] };
			}
			return null;
		};
		for (const f of candidates) {
			const hit = await scan(f);
			if (hit) return hit;
		}
		for (const f of this.app.vault.getMarkdownFiles()) {
			if (this.isTaskNotePath(f.path) || candidates.includes(f)) continue;
			const hit = await scan(f);
			if (hit) return hit;
		}
		return null;
	}

	private async rewriteSourceLine(
		id: string,
		transform: (text: string) => string,
	): Promise<SourceLocation | null> {
		const loc = await this.findSource(id);
		if (!loc) return null;
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			const view = leaf.view;
			if (
				view instanceof MarkdownView &&
				view.file?.path === loc.file.path &&
				view.getMode() === "source"
			) {
				const editor = view.editor;
				for (let i = 0; i < editor.lineCount(); i++) {
					const parsed = parseTaskLine(editor.getLine(i));
					if (parsed?.id === id) {
						const next = transform(editor.getLine(i));
						editor.setLine(i, next);
						return { file: loc.file, line: i, text: next };
					}
				}
			}
		}
		let result: SourceLocation | null = null;
		await this.app.vault.process(loc.file, (content) => {
			const lines = content.split("\n");
			for (let i = 0; i < lines.length; i++) {
				const parsed = parseTaskLine(lines[i]);
				if (parsed?.id === id) {
					lines[i] = transform(lines[i]);
					result = { file: loc.file, line: i, text: lines[i] };
					break;
				}
			}
			return lines.join("\n");
		});
		return result;
	}

	private async syncAfterLineEdit(
		id: string,
		loc: SourceLocation | null,
	): Promise<void> {
		const note = this.byId.get(id);
		if (!note || !loc) return;
		const parsed = parseTaskLine(loc.text);
		if (!parsed) return;
		await this.syncNote(note, id, loc.file, parsed.body, parsed.char);
	}

	async setStatusChar(id: string, char: string): Promise<void> {
		const loc = await this.rewriteSourceLine(id, (t) => withChar(t, char));
		if (loc) {
			await this.syncAfterLineEdit(id, loc);
			return;
		}
		const note = this.byId.get(id);
		if (!note) return;
		const status = statusForChar(char, this.variants());
		await this.app.fileManager.processFrontMatter(note, (front) => {
			front.status = status;
		});
	}

	async setStatus(id: string, status: string): Promise<void> {
		const char = charForStatus(status, this.variants());
		if (char == null) return;
		await this.setStatusChar(id, char);
	}

	async setTitle(id: string, title: string): Promise<void> {
		const clean = title.replace(/\s*\n\s*/g, " ").trim();
		if (!clean) return;
		const loc = await this.rewriteSourceLine(id, (t) => withBody(t, clean));
		if (loc) {
			await this.syncAfterLineEdit(id, loc);
			return;
		}
		const note = this.byId.get(id);
		if (!note) return;
		await this.app.fileManager.processFrontMatter(note, (front) => {
			front.title = clean;
		});
		await this.maybeRename(note, clean);
	}

	async setField(id: string, key: string, value: unknown): Promise<void> {
		const note = this.byId.get(id);
		if (!note) return;
		await this.app.fileManager.processFrontMatter(note, (front) => {
			const empty =
				value == null ||
				value === "" ||
				(Array.isArray(value) && value.length === 0);
			if (empty && (key === "due" || key === "scheduled")) {
				front[key] = null;
			} else if (empty && Array.isArray(front[key])) {
				front[key] = [];
			} else if (empty) {
				delete front[key];
			} else {
				front[key] = value;
			}
		});
	}

	async readBody(id: string): Promise<string> {
		const note = this.byId.get(id);
		if (!note) return "";
		const content = await this.app.vault.cachedRead(note);
		const cache = this.app.metadataCache.getFileCache(note);
		const end = cache?.frontmatterPosition?.end.offset;
		return (end != null ? content.slice(end) : content).trim();
	}
}
