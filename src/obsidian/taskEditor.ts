import { editorInfoField, editorLivePreviewField, TFile } from "obsidian";
import {
	Annotation,
	EditorSelection,
	EditorState,
	type Extension,
	RangeSetBuilder,
	Transaction,
	type TransactionSpec,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	type PluginValue,
	ViewPlugin,
	type ViewUpdate,
} from "@codemirror/view";
import type { AppServices } from "../react/contexts";
import {
	findMarker,
	parseTaskLine,
	type ParsedTaskLine,
	withMarker,
} from "../tasks/taskLine";

const markerWrite = Annotation.define<boolean>();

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
		if (toA <= ms) return tr;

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

		const userEvent = tr.annotation(Transaction.userEvent);
		return {
			changes: { from, to, insert: text },
			selection: EditorSelection.cursor(from + text.length),
			scrollIntoView: true,
			...(userEvent ? { userEvent } : {}),
		};
	},
);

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
		lines[i] = withMarker(lines[i], id);
		return lines.join("\n");
	});
}

function buildTaskTracker(services: AppServices) {
	return ViewPlugin.fromClass(
		class implements PluginValue {
			private dirty = new Set<number>();
			private lastFollowed: string | null = null;

			constructor(private view: EditorView) {}

			update(update: ViewUpdate) {
				if (update.docChanged) {
					const next = new Set<number>();
					for (const pos of this.dirty) {
						next.add(update.changes.mapPos(pos, -1));
					}
					const doc = update.state.doc;
					const isOwn = update.transactions.some((tr) =>
						tr.annotation(markerWrite),
					);
					if (!isOwn) {
						update.changes.iterChangedRanges(
							(_fA, _tA, fromB, toB) => {
								let pos = fromB;
								while (pos <= toB && pos <= doc.length) {
									const line = doc.lineAt(pos);
									next.add(line.from);
									pos = line.to + 1;
								}
							},
						);
					}
					this.dirty = next;
				}
				if (update.docChanged || update.selectionSet) {
					this.flush(false);
				}
				if (update.selectionSet || update.docChanged) {
					this.followCursor();
				}
			}

			destroy(): void {
				const file = fileOf(this.view);
				if (!file || !this.canCreate()) return;
				const doc = this.view.state.doc;
				for (const pos of this.dirty) {
					if (pos > doc.length) continue;
					const line = doc.lineAt(pos);
					const parsed = parseTaskLine(line.text);
					if (!parsed || parsed.id || !parsed.body) continue;
					const text = line.text;
					void services.tasks
						.createNote(file, text, parsed.body, parsed.char)
						.then((id) => {
							if (id) return addMarkerViaVault(services, file, text, id);
						});
				}
				this.dirty.clear();
			}

			private canCreate(): boolean {
				const s = services.settings.getState();
				return s.enableTaskNotes && s.autoCreateTaskNotes;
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
				const id = await services.tasks.createNote(
					file,
					text,
					parsed.body,
					parsed.char,
				);
				if (!id) return null;
				const line = findLineByText(this.view, text, pos);
				if (!line) {
					await addMarkerViaVault(services, file, text, id);
					return id;
				}
				const base = text
					.slice(0, parsed.markerStart ?? text.length)
					.replace(/\s+$/, "");
				this.view.dispatch({
					changes: {
						from: line.from + base.length,
						to: line.to,
						insert: ` ^${id}`,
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
					if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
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

export function buildTaskEditorExtensions(services: AppServices): Extension[] {
	return [markerHider, markerGuard, buildTaskTracker(services)];
}
