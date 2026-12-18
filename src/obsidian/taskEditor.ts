import { editorInfoField, editorLivePreviewField, TFile } from "obsidian";
import {
	Annotation,
	type ChangeSpec,
	EditorSelection,
	EditorState,
	type Extension,
	Prec,
	RangeSetBuilder,
	type SelectionRange,
	type Text,
	Transaction,
	type TransactionSpec,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	keymap,
	type PluginValue,
	ViewPlugin,
	type ViewUpdate,
} from "@codemirror/view";
import type { AppServices } from "../react/contexts";
import {
	ancestorTaskLines,
	childrenText,
	cleanMarkers,
	findMarker,
	parseTaskLine,
	type ParsedTaskLine,
	sortTaskBlock,
} from "../tasks/taskLine";

export const markerWrite = Annotation.define<boolean>();
export const sortWrite = Annotation.define<boolean>();

const IGNORED_CLICK_TARGETS = [
	".ccb-checkbox",
	"a",
	".cm-link",
	".cm-url",
	".cm-hmd-internal-link",
	".internal-link",
	".external-link",
	".cm-fold-indicator",
	".collapse-indicator",
	".list-bullet",
	".cm-formatting-list",
	"img",
	"button",
].join(", ");

function isLivePreview(state: EditorState): boolean {
	return state.field(editorLivePreviewField, false) ?? false;
}

function buildMarkerDecorations(view: EditorView): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	if (!isLivePreview(view.state)) return builder.finish();
	const doc = view.state.doc;
	for (const { from, to } of view.visibleRanges) {
		let pos = from;
		while (pos <= to && pos <= doc.length) {
			const line = doc.lineAt(pos);
			const marker = findMarker(line.text);
			if (marker) {
				builder.add(
					line.from + marker.start,
					line.from + marker.end,
					Decoration.replace({}),
				);
			}
			pos = line.to + 1;
		}
	}
	return builder.finish();
}

const markerHider = ViewPlugin.fromClass(
	class implements PluginValue {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = buildMarkerDecorations(view);
		}

		update(update: ViewUpdate) {
			if (
				update.docChanged ||
				update.viewportChanged ||
				isLivePreview(update.startState) !==
					isLivePreview(update.state)
			) {
				this.decorations = buildMarkerDecorations(update.view);
			}
		}
	},
	{
		decorations: (v) => v.decorations,
		provide: (plugin) =>
			EditorView.atomicRanges.of(
				(view) => view.plugin(plugin)?.decorations ?? Decoration.none,
			),
	},
);

const markerGuard = EditorState.transactionFilter.of(
	(tr): TransactionSpec | readonly TransactionSpec[] => {
		if (!tr.docChanged || tr.annotation(markerWrite)) return tr;
		if (!isLivePreview(tr.startState)) return tr;
		if (!tr.isUserEvent("input") && !tr.isUserEvent("delete")) return tr;

		const changes: { fromA: number; toA: number; text: string }[] = [];
		tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
			changes.push({ fromA, toA, text: inserted.toString() });
		});
		if (changes.length !== 1) return tr;
		const { fromA, toA, text } = changes[0];
		if (text.includes("\n")) return tr;

		const doc = tr.startState.doc;
		const line = doc.lineAt(fromA);
		if (toA > line.to) return tr;
		const parsed = parseTaskLine(line.text);
		if (!parsed || parsed.markerStart == null) return tr;
		const ms = line.from + parsed.markerStart;
		const bare = doc.sliceString(ms, ms + 1) === "^";
		if (toA < ms || (toA === ms && !(bare && fromA === toA))) return tr;

		const bodyStart = Math.min(ms, line.from + parsed.prefix.length + 4);
		let from = fromA;
		let to = toA;
		if (from === to) {
			from = to = ms;
		} else if (from < ms) {
			to = ms;
		} else {
			const len = to - from;
			to = ms;
			from = Math.max(bodyStart, ms - len);
		}
		if (from === to && text === "") return [];

		const insert = bare && from === ms && text !== "" ? text + " " : text;
		const userEvent = tr.annotation(Transaction.userEvent);
		return {
			changes: { from, to, insert },
			selection: EditorSelection.cursor(from + text.length),
			scrollIntoView: true,
			...(userEvent ? { userEvent } : {}),
		};
	},
);

function touchedLines(doc: Text, tr: Transaction): number[] {
	const out = new Set<number>();
	tr.changes.iterChangedRanges((_fA, _tA, fromB, toB) => {
		let pos = fromB;
		while (pos <= toB && pos <= doc.length) {
			const line = doc.lineAt(pos);
			out.add(line.number);
			pos = line.to + 1;
		}
	});
	return Array.from(out);
}

function minimalChange(
	from: number,
	before: string,
	after: string,
): ChangeSpec {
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
	while (endB > start && endA > start && before[endB - 1] === after[endA - 1]) {
		endB--;
		endA--;
	}
	return {
		from: from + start,
		to: from + endB,
		insert: after.slice(start, endA),
	};
}

const markerCleanup = EditorState.transactionFilter.of(
	(tr): TransactionSpec | readonly TransactionSpec[] => {
		if (!tr.docChanged || tr.annotation(markerWrite)) return tr;
		if (
			!tr.isUserEvent("input") &&
			!tr.isUserEvent("delete") &&
			!tr.isUserEvent("move")
		) {
			return tr;
		}
		const doc = tr.newDoc;
		const fixes: ChangeSpec[] = [];
		for (const n of touchedLines(doc, tr)) {
			const line = doc.line(n);
			if (!line.text.includes("^t-")) continue;
			const clean = cleanMarkers(line.text);
			if (clean !== line.text) {
				fixes.push(minimalChange(line.from, line.text, clean));
			}
		}
		if (fixes.length === 0) return tr;
		return [
			tr,
			{
				changes: fixes,
				sequential: true,
				annotations: markerWrite.of(true),
			},
		];
	},
);

function statusChangedLines(tr: Transaction): number[] {
	const out: number[] = [];
	tr.changes.iterChanges((fromA, toA, fromB, toB) => {
		const before = tr.startState.doc.lineAt(fromA);
		if (toA > before.to) return;
		const after = tr.newDoc.lineAt(fromB);
		if (toB > after.to) return;
		if (before.text.length !== after.text.length) return;
		const a = parseTaskLine(before.text);
		const b = parseTaskLine(after.text);
		if (!a || !b || a.char === b.char) return;
		const at = a.prefix.length + 1;
		if (
			before.text.slice(0, at) !== after.text.slice(0, at) ||
			before.text.slice(at + 1) !== after.text.slice(at + 1)
		) {
			return;
		}
		out.push(after.number);
	});
	return out;
}

function buildStatusSorter(services: AppServices): Extension {
	return EditorState.transactionFilter.of(
		(tr): TransactionSpec | readonly TransactionSpec[] => {
			if (!tr.docChanged || tr.annotation(sortWrite)) return tr;
			const settings = services.settings.getState();
			if (!settings.sortTasksByStatus) return tr;
			const changed = statusChangedLines(tr);
			if (changed.length !== 1) return tr;
			const doc = tr.newDoc;
			const lines = doc.toString().split("\n");
			const sorted = sortTaskBlock(
				lines,
				changed[0] - 1,
				settings.statusSortOrder,
			);
			if (!sorted) return tr;
			const from = doc.line(sorted.start + 1).from;
			const to = doc.line(sorted.end).to;
			const insert = sorted.lines.join("\n");
			const head = tr.newSelection.main.head;
			let selection: SelectionRange | undefined;
			if (head >= from && head <= to) {
				const line = doc.lineAt(head);
				const target = sorted.moved[line.number - 1 - sorted.start];
				let pos = from;
				for (let i = sorted.start; i < target; i++) {
					pos += sorted.lines[i - sorted.start].length + 1;
				}
				selection = EditorSelection.cursor(pos + (head - line.from));
			}
			return [
				tr,
				{
					changes: { from, to, insert },
					sequential: true,
					annotations: sortWrite.of(true),
					...(selection ? { selection } : {}),
				},
			];
		},
	);
}

function fileOf(view: EditorView): TFile | null {
	const info = view.state.field(editorInfoField, false);
	const file = info?.file;
	return file instanceof TFile ? file : null;
}

function findLineByText(
	view: EditorView,
	text: string,
	near: number,
): { from: number; to: number } | null {
	const doc = view.state.doc;
	let best: { from: number; to: number } | null = null;
	let bestDist = Infinity;
	for (let n = 1; n <= doc.lines; n++) {
		const line = doc.line(n);
		if (line.text !== text) continue;
		const dist = Math.abs(line.from - near);
		if (dist < bestDist) {
			best = { from: line.from, to: line.to };
			bestDist = dist;
		}
	}
	return best;
}

async function addMarkerViaVault(
	services: AppServices,
	file: TFile,
	text: string,
	id: string,
): Promise<void> {
	await services.app.vault.process(file, (content) => {
		const lines = content.split("\n");
		const i = lines.indexOf(text);
		if (i < 0) return content;
		lines[i] = services.tasks.linkLine(lines[i], id);
		return lines.join("\n");
	});
}

function docLines(view: EditorView): string[] {
	return view.state.doc.toString().split("\n");
}

function withoutMarker(text: string, parsed: ParsedTaskLine): string {
	if (parsed.markerStart != null) {
		return text.slice(0, parsed.markerStart).replace(/\s+$/, "");
	}
	return text.replace(/\s?\^t-[a-z0-9]{6}/g, "").replace(/\s+$/, "");
}

function buildTaskTracker(services: AppServices) {
	return ViewPlugin.fromClass(
		class implements PluginValue {
			private dirty = new Set<number>();
			private bodyDirty = new Set<number>();
			private bodyTimer: number | null = null;
			private lastFollowed: string | null = null;
			private editingId: string | null = null;

			constructor(private view: EditorView) {}

			update(update: ViewUpdate) {
				if (update.docChanged) {
					const next = new Set<number>();
					for (const pos of this.dirty) {
						next.add(update.changes.mapPos(pos, -1));
					}
					const nextBody = new Set<number>();
					for (const pos of this.bodyDirty) {
						nextBody.add(update.changes.mapPos(pos, -1));
					}
					const doc = update.state.doc;
					const bodyEdit = update.transactions.some(
						(tr) => tr.docChanged && !tr.annotation(markerWrite),
					);
					const userEdit =
						bodyEdit &&
						!update.transactions.some((tr) => tr.annotation(sortWrite));
					let touched = false;
					if (bodyEdit) {
						update.changes.iterChangedRanges((_fA, _tA, fromB, toB) => {
							let pos = fromB;
							while (pos <= toB && pos <= doc.length) {
								const line = doc.lineAt(pos);
								if (userEdit) next.add(line.from);
								nextBody.add(line.from);
								touched = true;
								pos = line.to + 1;
							}
						});
					}
					this.dirty = next;
					this.bodyDirty = nextBody;
					if (touched) this.scheduleBodySync();
				}
				if (update.docChanged || update.selectionSet) {
					this.trackEditing();
					this.flush(false);
					this.followCursor();
				}
			}

			destroy(): void {
				if (this.bodyTimer != null) window.clearTimeout(this.bodyTimer);
				this.syncBodies();
				const prevEditing = this.editingId;
				services.tasks.setEditing(prevEditing, null);
				const file = fileOf(this.view);
				if (prevEditing && file) {
					const text = this.lineTextFor(prevEditing);
					void services.tasks.syncLine(file, prevEditing, text ?? undefined);
				}
				if (!file || !this.canCreate()) return;
				const lines = docLines(this.view);
				const doc = this.view.state.doc;
				for (const pos of this.dirty) {
					if (pos > doc.length) continue;
					const line = doc.lineAt(pos);
					const parsed = parseTaskLine(line.text);
					if (!parsed || parsed.id || !parsed.body) continue;
					const text = line.text;
					const body = childrenText(lines, line.number - 1);
					void services.tasks
						.createNote(file, text, parsed.body, parsed.char, body)
						.then((id) => {
							if (id) return addMarkerViaVault(services, file, text, id);
						});
				}
				this.dirty.clear();
			}

			private lineTextFor(id: string): string | null {
				const doc = this.view.state.doc;
				for (let n = 1; n <= doc.lines; n++) {
					const text = doc.line(n).text;
					if (parseTaskLine(text)?.id === id) return text;
				}
				return null;
			}

			private canCreate(): boolean {
				const s = services.settings.getState();
				return s.enableTaskNotes && s.autoCreateTaskNotes;
			}

			private trackEditing(): void {
				const state = this.view.state;
				const line = state.doc.lineAt(state.selection.main.head);
				const parsed = parseTaskLine(line.text);
				if (
					parsed?.markerStart != null &&
					line.text[parsed.markerStart] === "^"
				) {
					const at = line.from + parsed.markerStart;
					queueMicrotask(() => {
						if (this.view.state.doc.sliceString(at, at + 1) !== "^") return;
						this.view.dispatch({
							changes: { from: at, insert: " " },
							annotations: [
								markerWrite.of(true),
								Transaction.addToHistory.of(false),
							],
						});
					});
				}
				const id = parsed?.id ?? null;
				if (id === this.editingId) return;
				const prev = this.editingId;
				this.editingId = id;
				services.tasks.setEditing(prev, id);
				const file = fileOf(this.view);
				if (!prev || !file) return;
				const text = this.lineTextFor(prev);
				if (text != null) void services.tasks.syncLine(file, prev, text);
			}

			private scheduleBodySync(): void {
				if (this.bodyTimer != null) window.clearTimeout(this.bodyTimer);
				this.bodyTimer = window.setTimeout(() => {
					this.bodyTimer = null;
					this.syncBodies();
				}, 700);
			}

			private syncBodies(): void {
				if (this.bodyDirty.size === 0) return;
				if (!services.settings.getState().enableTaskNotes) {
					this.bodyDirty.clear();
					return;
				}
				const doc = this.view.state.doc;
				const lines = docLines(this.view);
				const ids = new Map<string, number>();
				for (const pos of this.bodyDirty) {
					if (pos > doc.length) continue;
					const index = doc.lineAt(pos).number - 1;
					for (const a of ancestorTaskLines(lines, index)) {
						const id = parseTaskLine(lines[a])?.id;
						if (id && !ids.has(id)) ids.set(id, a);
					}
				}
				this.bodyDirty.clear();
				for (const [id, index] of ids) {
					void services.tasks.setBodyFromLine(
						id,
						childrenText(lines, index),
					);
				}
			}

			flush(all: boolean): void {
				if (this.dirty.size === 0) return;
				const state = this.view.state;
				const doc = state.doc;
				const cursorLine = doc.lineAt(state.selection.main.head).number;
				for (const pos of Array.from(this.dirty)) {
					if (pos > doc.length) {
						this.dirty.delete(pos);
						continue;
					}
					const line = doc.lineAt(pos);
					if (!all && line.number === cursorLine) continue;
					this.dirty.delete(pos);
					if (!this.canCreate()) continue;
					const parsed = parseTaskLine(line.text);
					if (!parsed || !parsed.body) continue;
					if (parsed.id && !this.isDuplicate(parsed.id, line.number)) {
						continue;
					}
					void this.convert(line.from, line.text, parsed);
				}
			}

			private isDuplicate(id: string, lineNumber: number): boolean {
				const doc = this.view.state.doc;
				for (let n = 1; n < lineNumber; n++) {
					if (parseTaskLine(doc.line(n).text)?.id === id) return true;
				}
				return false;
			}

			async convert(
				pos: number,
				text: string,
				parsed: ParsedTaskLine,
			): Promise<string | null> {
				const file = fileOf(this.view);
				if (!file || services.tasks.isTaskNotePath(file.path)) {
					return null;
				}
				const doc = this.view.state.doc;
				const lines = docLines(this.view);
				const index = doc.lineAt(Math.min(pos, doc.length)).number - 1;
				const body =
					lines[index] === text ? childrenText(lines, index) : "";
				const id = await services.tasks.createNote(
					file,
					text,
					parsed.body,
					parsed.char,
					body,
				);
				if (!id) return null;
				const line = findLineByText(this.view, text, pos);
				if (!line) {
					await addMarkerViaVault(services, file, text, id);
					return id;
				}
				this.view.dispatch({
					changes: {
						from: line.from,
						to: line.to,
						insert: services.tasks.linkLine(withoutMarker(text, parsed), id),
					},
					annotations: [
						markerWrite.of(true),
						Transaction.addToHistory.of(false),
					],
				});
				return id;
			}

			private followCursor(): void {
				const state = this.view.state;
				const line = state.doc.lineAt(state.selection.main.head);
				const parsed = parseTaskLine(line.text);
				const id = parsed?.id ?? null;
				if (!id || id === this.lastFollowed) return;
				this.lastFollowed = id;
				services.taskPanel.follow(id);
			}

			async openAt(pos: number): Promise<void> {
				const line = this.view.state.doc.lineAt(pos);
				const parsed = parseTaskLine(line.text);
				if (!parsed || !parsed.body) return;
				if (pos < line.from + parsed.prefix.length + 3) return;
				if (parsed.id) {
					services.taskPanel.show(parsed.id);
					return;
				}
				if (!services.settings.getState().enableTaskNotes) return;
				this.dirty.delete(line.from);
				const id = await this.convert(line.from, line.text, parsed);
				if (id) services.taskPanel.show(id);
			}
		},
		{
			eventHandlers: {
				focusout() {
					this.flush(true);
				},
				click(event: MouseEvent, view: EditorView) {
					if (!services.settings.getState().enableTaskNotes) return false;
					if (event.button !== 0) return false;
					if (
						event.shiftKey ||
						event.metaKey ||
						event.ctrlKey ||
						event.altKey
					) {
						return false;
					}
					const target = event.target;
					if (!(target instanceof Element)) return false;
					if (target.closest(IGNORED_CLICK_TARGETS)) return false;
					if (!view.state.selection.main.empty) return false;
					const pos = view.posAtCoords({
						x: event.clientX,
						y: event.clientY,
					});
					if (pos == null) return false;
					void this.openAt(pos);
					return false;
				},
			},
		},
	);
}

function continueLinkedTask(view: EditorView): boolean {
	const sel = view.state.selection.main;
	if (!sel.empty) return false;
	const line = view.state.doc.lineAt(sel.head);
	if (sel.head !== line.to) return false;
	const parsed = parseTaskLine(line.text);
	if (!parsed?.linked) return false;
	const insert = `\n${parsed.prefix}[ ] `;
	view.dispatch({
		changes: { from: sel.head, insert },
		selection: EditorSelection.cursor(sel.head + insert.length),
		scrollIntoView: true,
		userEvent: "input",
	});
	return true;
}

export function buildTaskEditorExtensions(services: AppServices): Extension[] {
	return [
		Prec.highest(keymap.of([{ key: "Enter", run: continueLinkedTask }])),
		markerHider,
		markerGuard,
		markerCleanup,
		buildStatusSorter(services),
		buildTaskTracker(services),
	];
}
