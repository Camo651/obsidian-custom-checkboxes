import { type App, TFile } from "obsidian";
import type { TaskNoteService } from "./TaskNoteService";
import { localDate } from "./TaskNoteService";
import type { WriteMeta } from "../history/HistoryService";
import {
	childEnd,
	childIndent,
	dateFromNoteName,
	dedent,
	indentBody,
	isCompletedChar,
	parseTaskLine,
	withLineDate,
} from "./taskLine";
import {
	type ClosedTest,
	type InstanceEntry,
	type RecurrenceMode,
	type Series,
	currentOccurrence,
	dueOn,
	formatEntry,
	isFinished,
	lineChar,
	lineOccurrence,
	nextDue,
	normalizeRule,
	openOccurrence,
	parseSeries,
	withEntry,
} from "./recurrence";

export interface RecurrenceSettings {
	rule: string;
	mode: RecurrenceMode;
	start: string;
	end: string | null;
}

export class RecurrenceService {
	private overrides = new Map<string, string>();
	private running: Promise<void> = Promise.resolve();
	private lastDay = localDate();

	constructor(
		private app: App,
		private tasks: TaskNoteService,
	) {}

	private async patch(
		file: TFile,
		fn: (front: Record<string, unknown>) => void,
		meta: WriteMeta = {},
	): Promise<void> {
		const cache = this.app.metadataCache;
		const settled = new Promise<void>((resolve) => {
			const done = () => {
				cache.offref(ref);
				window.clearTimeout(timer);
				resolve();
			};
			const ref = cache.on("changed", (f) => {
				if (f.path === file.path) done();
			});
			const timer = window.setTimeout(done, 2000);
		});
		await this.tasks.patchFrontmatter(file, fn, meta);
		await settled;
	}

	closed: ClosedTest = (char) => isCompletedChar(char, this.tasks.variants());

	today(): string {
		return localDate();
	}

	series(id: string): Series | null {
		const file = this.tasks.getFile(id);
		if (!file) return null;
		return parseSeries(this.app.metadataCache.getFileCache(file)?.frontmatter);
	}

	isRecurring(id: string): boolean {
		return this.series(id) != null;
	}

	clearOverrides(id: string): void {
		for (const key of Array.from(this.overrides.keys())) {
			if (key.startsWith(`${id}|`)) this.overrides.delete(key);
		}
	}

	charFor(id: string, date: string | null): string | null {
		const series = this.series(id);
		if (!series) return null;
		const override = this.overrides.get(`${id}|${date ?? ""}`);
		if (override != null) return override;
		return lineChar(series, date, this.today(), this.closed);
	}

	nextDue(id: string): string | null {
		const series = this.series(id);
		if (!series) return null;
		return nextDue(series, this.today(), this.closed);
	}

	private serial(fn: () => Promise<void>): Promise<void> {
		const next = this.running.then(fn, fn);
		this.running = next.catch((e) => console.error("custom-checkboxes recurrence", e));
		return this.running;
	}

	async setInstanceChar(id: string, char: string, date: string | null): Promise<void> {
		const series = this.series(id);
		const file = this.tasks.getFile(id);
		if (!series || !file) return;
		const today = this.today();
		const occ = date
			? lineOccurrence(series, date, this.closed)
			: currentOccurrence(series, today, this.closed);
		if (!occ) return;
		const clean = char === " " ? "" : char;
		this.overrides.set(`${id}|${date ?? ""}`, clean);
		this.tasks.notify();
		const instances = withEntry(series, occ, clean, today);
		await this.writeInstances(file, series, instances);
		await this.serial(async () => {
			await this.reconcile(id, series.mode !== "fixed");
			if (date) await this.sortIn(id, date);
		});
	}

	private async writeInstances(
		file: TFile,
		series: Series,
		instances: InstanceEntry[],
	): Promise<void> {
		const next: Series = { ...series, instances };
		const today = this.today();
		const due = nextDue(next, today, this.closed);
		const finished = isFinished(next, today, this.closed);
		await this.patch(file, (front) => {
			front.instances = instances.map(formatEntry);
			front.scheduled = due ?? null;
			if (finished) front.status = "ended";
			else if (front.status === "ended") front.status = "active";
		}, { auto: (field) => (field === "instances" ? undefined : "repeat") });
	}

	async setRecurrence(id: string, settings: RecurrenceSettings | null): Promise<void> {
		const file = this.tasks.getFile(id);
		if (!file) return;
		if (!settings) {
			await this.patch(file, (front) => {
				delete front.recurrence;
				delete front.recurrenceMode;
				delete front.recurrenceStart;
				delete front.recurrenceEnd;
				delete front.instances;
				if (["active", "paused", "ended"].includes(String(front.status))) {
					front.status = "open";
				}
				if (Array.isArray(front.tags)) {
					front.tags = front.tags.filter((t: unknown) => t !== "recurring");
				}
			});
			return;
		}
		const rule = normalizeRule(settings.rule);
		await this.patch(file, (front) => {
			const wasRecurring = typeof front.recurrence === "string" && front.recurrence;
			front.recurrence = rule;
			front.recurrenceMode = settings.mode;
			front.recurrenceStart = settings.start;
			front.recurrenceEnd = settings.end ?? null;
			if (!Array.isArray(front.instances)) front.instances = [];
			if (!wasRecurring || !["active", "paused", "ended"].includes(String(front.status))) {
				front.status = "active";
			}
			delete front.completedDate;
			const tags = Array.isArray(front.tags) ? front.tags : [];
			if (!tags.includes("recurring")) front.tags = [...tags, "recurring"];
		});
		await this.refreshScheduled(id);
		await this.serial(() => this.reconcile(id));
	}

	async setPaused(id: string, paused: boolean): Promise<void> {
		const file = this.tasks.getFile(id);
		if (!file || !this.isRecurring(id)) return;
		await this.patch(file, (front) => {
			front.status = paused ? "paused" : "active";
		});
		await this.refreshScheduled(id);
		await this.serial(() => this.reconcile(id));
	}

	private async refreshScheduled(id: string): Promise<void> {
		const series = this.series(id);
		const file = this.tasks.getFile(id);
		if (!series || !file) return;
		const due = nextDue(series, this.today(), this.closed);
		await this.patch(file, (front) => {
			front.scheduled = due ?? null;
		}, { auto: "repeat" });
	}

	private dailyNotes(): { file: TFile; date: string }[] {
		const out: { file: TFile; date: string }[] = [];
		for (const file of this.app.vault.getMarkdownFiles()) {
			if (!this.tasks.isDailyNote(file)) continue;
			const date = dateFromNoteName(file.basename);
			if (date) out.push({ file, date });
		}
		return out.sort((a, b) => (a.date < b.date ? -1 : 1));
	}

	private dailyNotesLinking(id: string): { file: TFile; date: string }[] {
		const note = this.tasks.getFile(id);
		if (!note) return [];
		return this.tasks
			.linkingFiles(note)
			.filter((f) => this.tasks.isDailyNote(f))
			.map((file) => ({ file, date: dateFromNoteName(file.basename) as string }))
			.filter((x) => !!x.date);
	}

	private recurringIds(): string[] {
		return this.tasks
			.allTasks()
			.filter((t) => parseSeries(t.frontmatter) != null)
			.map((t) => t.id);
	}

	private lineIndex(lines: string[], id: string, date: string): number {
		return withLineDate(date, () =>
			lines.findIndex((l) => {
				const p = parseTaskLine(l);
				return p?.linked === true && p.id === id;
			}),
		);
	}

	private async lineBlock(id: string): Promise<string[]> {
		const file = this.tasks.getFile(id);
		if (!file) return [];
		const body = await this.tasks.readFileBody(file);
		const head = `- [[${this.tasks.linkTarget(file)}]]`;
		return body ? [head, ...indentBody(body, "\t")] : [head];
	}

	private async addLine(id: string, file: TFile, date: string): Promise<void> {
		const block = await this.lineBlock(id);
		if (!block.length) return;
		await this.tasks.editLines(file, (lines) => {
			if (this.lineIndex(lines, id, date) >= 0) return null;
			return this.tasks.insertIntoTodo(lines, block);
		});
	}

	private async removeLine(id: string, file: TFile, date: string): Promise<string[]> {
		let block: string[] = [];
		await this.tasks.editLines(file, (lines) => {
			const i = this.lineIndex(lines, id, date);
			if (i < 0) return null;
			const end = childEnd(lines, i);
			block = dedent(lines.slice(i, end));
			lines.splice(i, end - i);
			return lines;
		});
		return block;
	}

	private isOpenOn(series: Series, date: string): boolean {
		const occ = lineOccurrence(series, date, this.closed);
		if (!occ) return true;
		const entry = series.instances.find((e) => e.occurrence === occ);
		return !entry || !this.closed(entry.char);
	}

	async reconcile(id: string, prune = true): Promise<void> {
		const series = this.series(id);
		if (!series) return;
		const today = this.today();
		const linked = new Map(this.dailyNotesLinking(id).map((x) => [x.date, x.file]));
		for (const { file, date } of this.dailyNotes()) {
			if (date < today) continue;
			const want = dueOn(series, date, today, this.closed);
			const has = linked.has(date);
			if (want && !has) await this.addLine(id, file, date);
			if (prune && !want && has && this.isOpenOn(series, date)) {
				const entry = series.instances.find(
					(e) => e.occurrence === date || e.date === date,
				);
				if (!entry) await this.removeLine(id, file, date);
			}
		}
		await this.carry(id, series, today, linked);
	}

	private async carry(
		id: string,
		series: Series,
		today: string,
		linked: Map<string, TFile>,
	): Promise<void> {
		if (series.mode === "fixed" || series.status !== "active") return;
		const open = openOccurrence(series, this.closed);
		if (!open || open > today) return;
		const todayFile = this.app.vault.getAbstractFileByPath(
			this.tasks.dailyNotePath(today),
		);
		if (!(todayFile instanceof TFile)) return;
		let moved: string[] = [];
		for (const [date, file] of linked) {
			if (date >= today) continue;
			if (lineOccurrence(series, date, this.closed) !== open) continue;
			if (!this.isOpenOn(series, date)) continue;
			const block = await this.removeLine(id, file, date);
			if (block.length && !moved.length) moved = block;
		}
		await this.tasks.editLines(todayFile, (lines) => {
			if (this.lineIndex(lines, id, today) >= 0) return null;
			if (!moved.length) return null;
			return this.tasks.insertIntoTodo(lines, moved);
		});
		if (!moved.length) await this.addLine(id, todayFile, today);
	}

	private async sortIn(id: string, date: string): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(this.tasks.dailyNotePath(date));
		if (!(file instanceof TFile)) return;
		await this.tasks.editLines(file, (lines) =>
			withLineDate(date, () => {
				const i = this.lineIndex(lines, id, date);
				if (i < 0) return null;
				const before = lines.join("\n");
				const after = this.tasks.sortAround(lines, i);
				return after.join("\n") === before ? null : after;
			}),
		);
	}

	async onDailyNoteCreated(file: TFile): Promise<void> {
		const date = dateFromNoteName(file.basename);
		if (!date || !this.tasks.isDailyNote(file)) return;
		const today = this.today();
		if (date < today) return;
		await this.serial(async () => {
			for (const id of this.recurringIds()) {
				const series = this.series(id);
				if (!series) continue;
				if (dueOn(series, date, today, this.closed)) {
					await this.addLine(id, file, date);
				}
				if (date === today) {
					const linked = new Map(
						this.dailyNotesLinking(id).map((x) => [x.date, x.file]),
					);
					await this.carry(id, series, today, linked);
				}
			}
		});
	}

	async dailyPass(): Promise<void> {
		this.lastDay = this.today();
		await this.serial(async () => {
			for (const id of this.recurringIds()) {
				await this.reconcile(id, false);
				const series = this.series(id);
				const file = this.tasks.getFile(id);
				if (!series || !file) continue;
				const today = this.today();
				const due = nextDue(series, today, this.closed);
				const finished = isFinished(series, today, this.closed);
				const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
				if ((fm.scheduled ?? null) !== (due ?? null) || (finished && fm.status !== "ended")) {
					await this.patch(file, (front) => {
						front.scheduled = due ?? null;
						if (finished) front.status = "ended";
					}, { auto: "repeat", stable: true });
				}
			}
		});
	}

	tick(): void {
		if (this.today() !== this.lastDay) void this.dailyPass();
	}
}
