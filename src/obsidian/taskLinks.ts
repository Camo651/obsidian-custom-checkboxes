import {
	editorInfoField,
	editorLivePreviewField,
	type MarkdownPostProcessorContext,
	TFile,
} from "obsidian";
import { type Extension, RangeSetBuilder } from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	type PluginValue,
	ViewPlugin,
	type ViewUpdate,
	WidgetType,
} from "@codemirror/view";
import type { AppServices } from "../react/contexts";
import { DEFAULT_SVG_EMPTY } from "../icons";
import { sanitizeSvg } from "../utils";
import { parseTaskLine } from "../tasks/taskLine";
import { createElement } from "react";
import { Checkbox } from "../react/components/Checkbox";
import { mountReact, type MountedRoot } from "../react/mountReact";
import { refreshProjectLinks } from "./projectLinks";

const WIKILINK = /(!?)\[\[([^\]\n]+?)\]\]/g;
const TAP_MS = 300;
const MOVE_PX = 10;

function charFor(services: AppServices, id: string): string {
	return services.tasks.charForId(id);
}

const roots = new WeakMap<HTMLElement, MountedRoot>();

export function mountTaskCheckbox(services: AppServices, id: string): HTMLElement {
	const host = createSpan({ cls: "ccb-linked-checkbox" });
	roots.set(
		host,
		mountReact(
			host,
			services,
			createElement(Checkbox, {
				initialChar: charFor(services, id),
				target: { kind: "task", id },
			}),
		),
	);
	return host;
}

function unmountTaskCheckbox(host: HTMLElement): void {
	roots.get(host)?.unmount();
	roots.delete(host);
}

class LinkedCheckboxWidget extends WidgetType {
	constructor(
		private services: AppServices,
		private id: string,
	) {
		super();
	}

	eq(other: LinkedCheckboxWidget): boolean {
		return other.id === this.id;
	}

	toDOM(): HTMLElement {
		return mountTaskCheckbox(this.services, this.id);
	}

	destroy(dom: HTMLElement): void {
		unmountTaskCheckbox(dom);
	}

	ignoreEvent(): boolean {
		return true;
	}
}

export function fillTaskIcon(
	services: AppServices,
	el: HTMLElement,
	id: string,
): void {
	const char = charFor(services, id);
	if (el.dataset.char === char && el.childElementCount > 0) return;
	const variant = services.settings.getVariantMap().get(char);
	const svg = sanitizeSvg(
		variant?.svgSource || (char === "" ? DEFAULT_SVG_EMPTY : ""),
	);
	el.dataset.char = char;
	el.dataset.taskId = id;
	el.empty();
	if (svg) el.innerHTML = svg;
	else el.setText(char || " ");
	el.style.color = variant?.color || "";
	el.toggleClass("is-closed", variant?.completed ?? false);
}

export function refreshTaskIcons(services: AppServices): void {
	document
		.querySelectorAll<HTMLElement>(".ccb-task-link-icon[data-task-id]")
		.forEach((el) => fillTaskIcon(services, el, el.dataset.taskId ?? ""));
}

function makeIcon(services: AppServices, id: string): HTMLElement {
	const span = createSpan({ cls: "ccb-task-link-icon" });
	fillTaskIcon(services, span, id);
	return span;
}

function isOwnLine(a: HTMLElement): boolean {
	const li = a.closest("li.task-list-item");
	if (!li) return false;
	const first = Array.from(li.querySelectorAll("a.internal-link")).find(
		(x) => x.closest("li") === li,
	);
	return first === a;
}

function ownText(li: HTMLElement): string {
	let out = "";
	li.childNodes.forEach((node) => {
		if (node instanceof HTMLElement) {
			if (node.matches("ul, ol, .list-bullet, .list-collapse-indicator, .collapse-indicator")) {
				return;
			}
			if (node.matches("p")) {
				out += ownText(node);
				return;
			}
		}
		out += node.textContent ?? "";
	});
	return out.trim();
}

function isLinkedLine(a: HTMLElement): HTMLElement | null {
	const li = a.closest<HTMLElement>("li");
	if (!li || li.classList.contains("task-list-item")) return null;
	if (li.querySelector(":scope > input, :scope > p > input")) return null;
	return ownText(li) === (a.textContent ?? "").trim() ? li : null;
}

export function processTaskLinks(
	services: AppServices,
	el: HTMLElement,
	ctx: MarkdownPostProcessorContext,
): void {
	if (!services.settings.getState().enableTaskNotes) return;
	el.querySelectorAll<HTMLElement>("a.internal-link").forEach((a) => {
		if (a.dataset.taskId) return;
		const href = a.getAttribute("data-href") ?? a.getAttribute("href") ?? "";
		const target = href.split("#")[0];
		const id = target ? services.tasks.idForTarget(target, ctx.sourcePath) : null;
		if (!id) return;
		a.dataset.taskId = id;
		a.addClass("ccb-task-link");
		const li = isLinkedLine(a);
		if (li) {
			li.addClass("task-list-item", "ccb-linked-task");
			a.before(mountTaskCheckbox(services, id));
			return;
		}
		if (!isOwnLine(a)) a.prepend(makeIcon(services, id));
	});
}

class TaskIconWidget extends WidgetType {
	constructor(
		private services: AppServices,
		private id: string,
		private char: string,
	) {
		super();
	}

	eq(other: TaskIconWidget): boolean {
		return other.id === this.id && other.char === this.char;
	}

	toDOM(): HTMLElement {
		return makeIcon(this.services, this.id);
	}

	ignoreEvent(): boolean {
		return false;
	}
}

function buildDecorations(
	view: EditorView,
	services: AppServices,
): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	if (!services.settings.getState().enableTaskNotes) return builder.finish();
	if (!view.state.field(editorLivePreviewField, false)) return builder.finish();
	const file = view.state.field(editorInfoField, false)?.file;
	const sourcePath = file instanceof TFile ? file.path : "";
	const selection = view.state.selection;
	const doc = view.state.doc;
	for (const { from, to } of view.visibleRanges) {
		const text = doc.sliceString(from, to);
		WIKILINK.lastIndex = 0;
		let m: RegExpExecArray | null;
		while ((m = WIKILINK.exec(text))) {
			if (m[1]) continue;
			const start = from + m.index;
			const end = start + m[0].length;
			const target = m[2].split("|")[0].split("#")[0].trim();
			const id = services.tasks.idForTarget(target, sourcePath);
			if (!id) continue;
			const line = doc.lineAt(start);
			const parsed = parseTaskLine(line.text);
			const own = parsed?.id === id && line.text.trimEnd().endsWith(m[0]);
			if (own && parsed?.linked) {
				const bullet = line.from + parsed.prefix.search(/[-*+]/);
				builder.add(line.from, line.from, Decoration.line({ class: "ccb-linked-task" }));
				builder.add(
					bullet,
					bullet + 1,
					Decoration.replace({ widget: new LinkedCheckboxWidget(services, id) }),
				);
			}
			if (selection.ranges.some((r) => r.from <= end && r.to >= start)) {
				continue;
			}
			builder.add(
				start,
				end,
				Decoration.mark({
					class: "ccb-task-link",
					attributes: { "data-task-id": id },
					inclusiveStart: true,
				}),
			);
			if (!own) {
				builder.add(
					start,
					start,
					Decoration.widget({
						widget: new TaskIconWidget(services, id, charFor(services, id)),
						side: 1,
					}),
				);
			}
		}
	}
	return builder.finish();
}

export function buildTaskLinkExtension(services: AppServices): Extension {
	return ViewPlugin.fromClass(
		class implements PluginValue {
			decorations: DecorationSet;

			constructor(view: EditorView) {
				this.decorations = buildDecorations(view, services);
			}

			update(update: ViewUpdate) {
				const refresh = update.transactions.some((tr) =>
					tr.effects.some((e) => e.is(refreshProjectLinks)),
				);
				if (
					refresh ||
					update.docChanged ||
					update.viewportChanged ||
					update.selectionSet ||
					update.startState.field(editorLivePreviewField, false) !==
						update.state.field(editorLivePreviewField, false)
				) {
					this.decorations = buildDecorations(update.view, services);
				}
			}
		},
		{ decorations: (v) => v.decorations },
	);
}

export class TaskLinkClicks {
	private pending: { id: string; timer: number } | null = null;
	private touch: { x: number; y: number; id: string } | null = null;

	constructor(
		private services: AppServices,
		private openNote: (id: string) => void,
	) {}

	private idAt(ev: Event): string | null {
		if (!this.services.settings.getState().enableTaskNotes) return null;
		const target = ev.target;
		if (!(target instanceof Element)) return null;
		const el = target.closest<HTMLElement>(".ccb-task-link[data-task-id]");
		return el?.dataset.taskId ?? null;
	}

	private plain(ev: MouseEvent): boolean {
		return (
			ev.button === 0 &&
			!ev.metaKey &&
			!ev.ctrlKey &&
			!ev.shiftKey &&
			!ev.altKey
		);
	}

	private stop(ev: Event): void {
		ev.preventDefault();
		ev.stopPropagation();
		ev.stopImmediatePropagation();
	}

	private tap(id: string): void {
		if (this.pending?.id === id) {
			window.clearTimeout(this.pending.timer);
			this.pending = null;
			this.openNote(id);
			return;
		}
		if (this.pending) window.clearTimeout(this.pending.timer);
		const timer = window.setTimeout(() => {
			this.pending = null;
			this.services.taskPanel.show(id);
		}, TAP_MS);
		this.pending = { id, timer };
	}

	onMouseDown = (ev: MouseEvent): void => {
		const id = this.idAt(ev);
		if (!id || !this.plain(ev)) return;
		this.stop(ev);
	};

	onMouseUp = (ev: MouseEvent): void => {
		const id = this.idAt(ev);
		if (!id || !this.plain(ev)) return;
		this.stop(ev);
	};

	onClick = (ev: MouseEvent): void => {
		const id = this.idAt(ev);
		if (!id || !this.plain(ev)) return;
		this.stop(ev);
		this.tap(id);
	};

	onDblClick = (ev: MouseEvent): void => {
		if (this.idAt(ev)) this.stop(ev);
	};

	onTouchStart = (ev: TouchEvent): void => {
		const id = this.idAt(ev);
		const t = ev.touches[0];
		this.touch = id && t && ev.touches.length === 1
			? { x: t.clientX, y: t.clientY, id }
			: null;
	};

	onTouchEnd = (ev: TouchEvent): void => {
		const start = this.touch;
		this.touch = null;
		if (!start) return;
		const t = ev.changedTouches[0];
		if (!t) return;
		if (
			Math.abs(t.clientX - start.x) > MOVE_PX ||
			Math.abs(t.clientY - start.y) > MOVE_PX
		) {
			return;
		}
		if (this.idAt(ev) !== start.id) return;
		this.stop(ev);
		this.tap(start.id);
	};

	destroy(): void {
		if (this.pending) window.clearTimeout(this.pending.timer);
		this.pending = null;
	}
}
