import { type App, type CachedMetadata, MarkdownView, parseYaml, Platform, type TAbstractFile, TFile } from "obsidian";
import { Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { SettingsStore } from "../state/SettingsStore";
import {
	type Change,
	type HistoryEvent,
	type Props,
	type QueuedEvent,
	diffProps,
	formatBlock,
	makeEventId,
	recordChanges,
	replaceMain,
	splitNoteParts,
	stableEventId,
	startEvents,
	toProps,
} from "./log";

const QUEUED_DELAY = 300;
const TYPING_DELAY = 4000;
const OUTSIDE_DELAY = 2500;
const RETRY_DELAY = 500;
const MAX_RETRIES = 60;
const TYPED_WINDOW = 10_000;
const RENAME_WINDOW = 120_000;
const SEEN_KEY = "ccb-history-seen";

export interface WriteMeta {
	by?: string;
	auto?: string | ((field: string) => string | undefined);
	stable?: boolean;
	reason?: string;
}

interface Pending {
	file: TFile;
	before: Props | null;
	queued: QueuedEvent[];
	at: number;
	by: string;
	timer: number | null;
	due: number;
	tries: number;
}

interface Rename {
	names: Set<string>;
	file: TFile;
	at: number;
}

type EditResult = "written" | "unchanged" | "busy";

function linkPath(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const m = /^\[\[([^\]#|]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]$/.exec(value.trim());
	return m ? m[1].trim() : null;
}

function localDay(at: number): string {
	const d = new Date(at);
	return [d.getFullYear(), d.getMonth() + 1, d.getDate()].join("-");
}

export class HistoryService {
	readonly drafts = new Map<string, string>();
	readonly expanded = new Set<string>();
	draftFocus: string | null = null;
	private pending = new Map<string, Pending>();
	private known = new Map<string, Record<string, unknown> | null>();
	private typed = new Map<string, number>();
	private typedProps = new Map<string, number>();
	private renames: Rename[] = [];
	private running: Promise<void> = Promise.resolve();
	private ready = false;

	constructor(
		private app: App,
		private settings: SettingsStore,
		private isTask: (path: string) => boolean,
	) {}

	get recording(): boolean {
		return this.settings.getState().historyRecord;
	}

	get showing(): boolean {
		return this.settings.getState().historyShow;
	}

	parse = (source: string): unknown => parseYaml(source);

	private actor = "user";

	/** Record what changes while `work` runs as someone else's. */
	async as<T>(actor: string, work: () => Promise<T>): Promise<T> {
		const before = this.actor;
		this.actor = actor;
		try {
			return await work();
		} finally {
			this.actor = before;
		}
	}

	newNoteBlock(head: string, name: string): string {
		if (!this.recording) return "";
		const front = this.parse(head.replace(/^---\n/, "").replace(/\n---\s*$/, ""));
		return "\n" + formatBlock(startEvents(toProps(front, name), Date.now(), this.actor)) + "\n";
	}

	noteTyped(path: string, inProperties: boolean): void {
		this.typed.set(path, Date.now());
		if (inProperties) this.typedProps.set(path, Date.now());
	}

	typedRecently(path: string): boolean {
		return Date.now() - (this.typed.get(path) ?? 0) < TYPED_WINDOW;
	}

	queue(
		file: TFile,
		before: Record<string, unknown>,
		after: Record<string, unknown>,
		at: number,
		meta: WriteMeta,
	): void {
		if (!this.recording) return;
		const from = toProps(before, file.basename);
		const by = meta.by ?? this.actor;
		const events = diffProps(from, toProps(after, file.basename)).map((c): QueuedEvent => {
			const auto = typeof meta.auto === "function" ? meta.auto(c.field as string) : meta.auto;
			const reason = c.field === "scheduled" || c.field === "status" ? meta.reason : undefined;
			return {
				...c,
				at,
				by: auto ? "plugin" : by,
				id: meta.stable ? stableEventId(c.field, c.from, c.to, c.value, localDay(at)) : makeEventId(),
				auto,
				reason,
			};
		});
		if (!events.length) return;
		const p = this.pendingFor(file, from, "outside", at);
		p.queued.push(...events);
		this.schedule(p, QUEUED_DELAY, true);
	}

	start(): void {
		for (const file of this.app.vault.getMarkdownFiles()) {
			const cache = this.app.metadataCache.getFileCache(file);
			if (cache && !this.known.has(file.path)) this.known.set(file.path, cache.frontmatter ?? null);
		}
		if (this.ready) return;
		this.ready = true;
		if (!Platform.isMobile) void this.catchUp();
	}

	private async catchUp(): Promise<void> {
		const seen = Number(this.app.loadLocalStorage(SEEN_KEY));
		this.markSeen();
		if (!seen || !this.recording) return;
		for (const file of this.app.vault.getMarkdownFiles()) {
			if (file.stat.mtime <= seen || !this.mayHaveBlock(this.app.metadataCache.getFileCache(file))) continue;
			this.schedule(this.pendingFor(file, null, "outside", file.stat.mtime), OUTSIDE_DELAY);
		}
	}

	markSeen(): void {
		if (this.ready && !this.pending.size) this.app.saveLocalStorage(SEEN_KEY, String(Date.now() - 5000));
	}

	private mayHaveBlock(cache: CachedMetadata | null): boolean {
		return !!cache?.sections?.some((s) => s.type === "code");
	}

	onChanged(file: TFile, cache: CachedMetadata): void {
		if (!this.ready || file.extension !== "md") return;
		const front = cache.frontmatter ?? null;
		const had = this.known.has(file.path);
		const prev = this.known.get(file.path) ?? null;
		this.known.set(file.path, front);
		if (!had || !this.recording) return;
		const before = toProps(prev, file.basename);
		if (!diffProps(before, toProps(front, file.basename)).length) return;
		const typed = Date.now() - (this.typedProps.get(file.path) ?? 0) < TYPED_WINDOW;
		const waiting = this.pending.get(file.path);
		if (waiting?.queued.length) return;
		const renamed = this.renames.length > 0;
		if (!typed && !renamed && Platform.isMobile) return;
		if (!this.mayHaveBlock(cache) && !(typed && this.isTask(file.path))) return;
		const p = this.pendingFor(file, before, typed ? "user" : "outside", file.stat.mtime);
		p.at = file.stat.mtime;
		if (typed) p.by = "user";
		this.schedule(p, typed ? TYPING_DELAY : OUTSIDE_DELAY);
	}

	onRenamed(file: TAbstractFile, oldPath: string): void {
		if (!(file instanceof TFile) || file.extension !== "md") return;
		const noExt = oldPath.replace(/\.md$/, "");
		const now = Date.now();
		this.renames = this.renames.filter((r) => now - r.at < RENAME_WINDOW);
		this.renames.push({ names: new Set([oldPath, noExt, noExt.split("/").pop() ?? noExt]), file, at: now });
		for (const map of [this.known, this.typed, this.typedProps, this.drafts, this.pending] as Map<string, unknown>[]) {
			if (!map.has(oldPath)) continue;
			map.set(file.path, map.get(oldPath));
			map.delete(oldPath);
		}
		if (this.expanded.delete(oldPath)) this.expanded.add(file.path);
		if (!this.recording || !this.mayHaveBlock(this.app.metadataCache.getFileCache(file))) return;
		const p = this.pendingFor(file, null, "user", now);
		this.schedule(p, QUEUED_DELAY * 2);
	}

	onDeleted(path: string): void {
		const p = this.pending.get(path);
		if (p?.timer != null) window.clearTimeout(p.timer);
		this.pending.delete(path);
		this.known.delete(path);
		this.drafts.delete(path);
	}

	private autoFor = (c: Change): string | undefined => {
		const now = Date.now();
		const from = linkPath(c.do === "set" ? c.from : c.value);
		const to = linkPath(c.do === "set" ? c.to : c.value);
		const hit = this.renames.some((r) => {
			if (now - r.at > RENAME_WINDOW) return false;
			const old = from != null && r.names.has(from);
			const current = to != null && this.app.metadataCache.getFirstLinkpathDest(to, "") === r.file;
			if (c.do === "remove") return old;
			if (c.do === "add") return current;
			return old && current;
		});
		return hit ? "rename" : undefined;
	};

	private pendingFor(file: TFile, before: Props | null, by: string, at: number): Pending {
		const existing = this.pending.get(file.path);
		if (existing) {
			if (!existing.before) existing.before = before;
			return existing;
		}
		const p: Pending = { file, before, queued: [], at, by, timer: null, due: 0, tries: 0 };
		this.pending.set(file.path, p);
		return p;
	}

	private schedule(p: Pending, delay: number, sooner = false): void {
		const due = Date.now() + delay;
		if (sooner && p.timer != null && p.due <= due) return;
		if (p.timer != null) window.clearTimeout(p.timer);
		p.due = due;
		p.timer = window.setTimeout(() => {
			p.timer = null;
			void this.run(p);
		}, delay);
	}

	private serial<T>(fn: () => Promise<T>): Promise<T> {
		const next = this.running.then(fn);
		this.running = next.then(
			() => undefined,
			(e) => console.error("custom-checkboxes timeline", e),
		);
		return next;
	}

	private run(p: Pending): Promise<void> {
		return this.serial(async () => {
			if (p.timer != null || this.pending.get(p.file.path) !== p) return;
			if (!this.recording) {
				this.pending.delete(p.file.path);
				return;
			}
			const taken = p.queued.length;
			const result = await this.edit(p.file, (text) =>
				recordChanges(text, {
					name: p.file.basename,
					parse: this.parse,
					queued: p.queued.slice(0, taken),
					before: p.before,
					at: p.at,
					by: p.by,
					gaps: !Platform.isMobile || p.by === "user",
					create: this.isTask(p.file.path) && (p.by === "user" || p.queued.some((q) => q.by === "user")),
					autoFor: this.autoFor,
				}),
			);
			if (result === "busy" && p.tries++ < MAX_RETRIES) {
				this.schedule(p, RETRY_DELAY);
				return;
			}
			if (p.queued.length > taken) {
				p.queued.splice(0, taken);
				p.before = null;
				p.tries = 0;
				this.schedule(p, QUEUED_DELAY, true);
				return;
			}
			if (p.timer == null) this.pending.delete(p.file.path);
		});
	}

	async flush(): Promise<void> {
		for (const p of Array.from(this.pending.values())) {
			if (p.timer != null) window.clearTimeout(p.timer);
			p.timer = null;
			void this.run(p);
		}
		await this.running;
		this.markSeen();
	}

	destroy(): void {
		for (const p of this.pending.values()) if (p.timer != null) window.clearTimeout(p.timer);
		this.pending.clear();
	}

	private openEditor(file: TFile): EditorView | null {
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			const view = leaf.view;
			if (view instanceof MarkdownView && view.file?.path === file.path && view.getMode() === "source") {
				const cm = (view.editor as unknown as { cm?: EditorView }).cm;
				if (cm) return cm;
			}
		}
		return null;
	}

	private async edit(
		file: TFile,
		change: (text: string) => string | null,
		opts: { live?: boolean; undo?: boolean } = {},
	): Promise<EditResult> {
		if (this.app.vault.getAbstractFileByPath(file.path) !== file) return "unchanged";
		if (this.openEditor(file)) {
			const disk = opts.live ? null : (await this.app.vault.read(file)).replace(/\r\n/g, "\n");
			const cm = this.openEditor(file);
			if (cm) {
				const text = cm.state.doc.toString();
				if (disk != null && disk !== text) return "busy";
				const next = change(text);
				if (next == null || next === text) return "unchanged";
				let start = 0;
				while (start < text.length && start < next.length && text[start] === next[start]) start++;
				let end = 0;
				while (
					end < text.length - start &&
					end < next.length - start &&
					text[text.length - 1 - end] === next[next.length - 1 - end]
				) {
					end++;
				}
				cm.dispatch({
					changes: { from: start, to: text.length - end, insert: next.slice(start, next.length - end) },
					annotations: opts.undo ? [] : [Transaction.addToHistory.of(false)],
				});
				return "written";
			}
		}
		let written = false;
		await this.app.vault.process(file, (text) => {
			const next = change(text);
			written = next != null && next !== text;
			return written ? (next as string) : text;
		});
		return written ? "written" : "unchanged";
	}

	async writeMain(file: TFile, main: string): Promise<boolean> {
		let ok = true;
		await this.serial(() =>
			this.edit(
				file,
				(text) => {
					const parts = splitNoteParts(text);
					ok = !parts.damaged;
					if (!ok || parts.main.trim() === main) return null;
					return replaceMain(text, main);
				},
				{ live: true, undo: true },
			),
		);
		return ok;
	}

	hasBlock(text: string): boolean {
		return splitNoteParts(text).blocks > 0;
	}

	addBlock(file: TFile): Promise<boolean> {
		return this.append(file, []);
	}

	addComment(file: TFile, text: string): Promise<boolean> {
		return this.append(file, [{ do: "comment", text }]);
	}

	setResolved(file: TFile, id: string, resolved: boolean): Promise<boolean> {
		return this.append(file, [{ do: resolved ? "resolve" : "reopen", of: id }]);
	}

	private async append(file: TFile, extra: Pick<HistoryEvent, "do" | "text" | "of">[]): Promise<boolean> {
		const result = await this.serial(() =>
			this.edit(
				file,
				(text) =>
					recordChanges(text, {
						name: file.basename,
						parse: this.parse,
						at: Date.now(),
						by: "user",
						gaps: false,
						create: true,
						extra,
					}),
				{ live: true },
			),
		);
		return result === "written";
	}
}
