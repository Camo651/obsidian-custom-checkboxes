import {
	editorInfoField,
	editorLivePreviewField,
	type MarkdownPostProcessorContext,
	TFile,
} from "obsidian";
import { type Extension, Prec, RangeSetBuilder } from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	type PluginValue,
	ViewPlugin,
	type ViewUpdate,
	WidgetType,
} from "@codemirror/view";
import { decoratedRanges } from "./ranges";
import type { AppServices } from "../react/contexts";
import { DEFAULT_SVG_EMPTY } from "../icons";
import { sanitizeSvg } from "../utils";
import { parseTaskLine, plainTitle, withLineDate } from "../tasks/taskLine";
import { createElement } from "react";
import { Checkbox } from "../react/components/Checkbox";
import { mountReact, type MountedRoot } from "../react/mountReact";
import { refreshProjectLinks } from "./projectLinks";

const WIKILINK = /(!?)\[\[([^\]\n]+?)\]\]/g;
const TAP_MS = 300;
const MOVE_PX = 10;

function charFor(services: AppServices, id: string, date: string | null = null): string {
	return services.tasks.charForId(id, date);
}

const roots = new WeakMap<HTMLElement, MountedRoot>();

export function mountTaskCheckbox(
	services: AppServices,
	id: string,
	date: string | null = null,
): HTMLElement {
	const host = createSpan({ cls: "ccb-linked-checkbox" });
	roots.set(
		host,
		mountReact(
			host,
			services,
			createElement(Checkbox, {
				initialChar: charFor(services, id, date),
				target: { kind: "task", id, date },
			}),
			true,
		),
	);
	return host;
}

function unmountTaskCheckbox(host: HTMLElement): void {
	roots.get(host)?.unmount();
	roots.delete(host);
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
		const date = services.tasks.dateForPath(ctx.sourcePath);
		if (!id) return;
		a.dataset.taskId = id;
		a.addClass("ccb-task-link");
		const shown = (a.textContent ?? "").trim();
		const plainLink =
			shown === target || shown === target.split("/").pop() || shown === href;
		const title = titleFor(services, id);
		const li = isLinkedLine(a);
		if (plainLink) a.setText(title);
		if (li) {
			li.addClass("task-list-item", "ccb-linked-task");
			const pill = createSpan({ cls: "ccb-linked-pill" });
			a.replaceWith(pill);
			a.addClass("ccb-linked-title");
			pill.append(mountTaskCheckbox(services, id, date), a);
			return;
		}
		a.addClass("ccb-task-pill");
		if (!isOwnLine(a)) a.prepend(makeIcon(services, id));
	});
}

function titleFor(services: AppServices, id: string): string {
	return plainTitle(services.tasks.titleForId(id)) || "Task";
}

class TaskPillWidget extends WidgetType {
	constructor(
		private services: AppServices,
		private id: string,
		private title: string,
		private char: string,
	) {
		super();
	}

	eq(other: TaskPillWidget): boolean {
		return (
			other.id === this.id &&
			other.title === this.title &&
			other.char === this.char
		);
	}

	toDOM(): HTMLElement {
		const pill = createSpan({ cls: "ccb-task-link ccb-task-pill" });
		pill.dataset.taskId = this.id;
		pill.append(makeIcon(this.services, this.id));
		pill.createSpan({ cls: "ccb-task-pill-title", text: this.title });
		return pill;
	}

	ignoreEvent(): boolean {
		return true;
	}
}

class LinkedCheckboxWidget extends WidgetType {
	constructor(
		private services: AppServices,
		private id: string,
		private date: string | null,
	) {
		super();
	}

	eq(other: LinkedCheckboxWidget): boolean {
		return other.id === this.id && other.date === this.date;
	}

	toDOM(): HTMLElement {
		const part = createSpan({ cls: "ccb-linked-pill ccb-linked-pill-start" });
		part.append(mountTaskCheckbox(this.services, this.id, this.date));
		return part;
	}

	destroy(dom: HTMLElement): void {
		const host = dom.querySelector<HTMLElement>(".ccb-linked-checkbox");
		if (host) unmountTaskCheckbox(host);
	}

	ignoreEvent(): boolean {
		return true;
	}
}

class LinkedTitleWidget extends WidgetType {
	constructor(
		private id: string,
		private title: string,
	) {
		super();
	}

	eq(other: LinkedTitleWidget): boolean {
		return other.id === this.id && other.title === this.title;
	}

	toDOM(): HTMLElement {
		const title = createSpan({
			cls: "ccb-task-link ccb-linked-title ccb-linked-pill-end",
			text: this.title,
		});
		title.dataset.taskId = this.id;
		return title;
	}

	ignoreEvent(): boolean {
		return true;
	}
}

interface TaskDecorations {
	all: DecorationSet;
	atomic: DecorationSet;
}

function buildDecorations(
	view: EditorView,
	services: AppServices,
): TaskDecorations {
	const builder = new RangeSetBuilder<Decoration>();
	const atomic = new RangeSetBuilder<Decoration>();
	const empty = { all: Decoration.none, atomic: Decoration.none };
	if (!services.settings.getState().enableTaskNotes) return empty;
	if (!view.state.field(editorLivePreviewField, false)) return empty;
	const file = view.state.field(editorInfoField, false)?.file;
	const sourcePath = file instanceof TFile ? file.path : "";
	const date = services.tasks.dateForPath(sourcePath);
	const doc = view.state.doc;
	for (const { from, to } of decoratedRanges(view)) {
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
			const parsed = withLineDate(date, () => parseTaskLine(line.text));
			const title = titleFor(services, id);
			if (parsed?.linked && parsed.id === id) {
				const bullet = line.from + parsed.prefix.search(/[-*+]/);
				const linkStart = line.from + parsed.prefix.length;
				const box = Decoration.replace({
					widget: new LinkedCheckboxWidget(services, id, date),
				});
				const name = Decoration.replace({
					widget: new LinkedTitleWidget(id, title),
				});
				builder.add(line.from, line.from, Decoration.line({ class: "ccb-linked-task" }));
				builder.add(bullet, linkStart, box);
				builder.add(start, end, name);
				atomic.add(bullet, end, Decoration.mark({}));
				continue;
			}
			const deco = Decoration.replace({
				widget: new TaskPillWidget(services, id, title, charFor(services, id, date)),
			});
			builder.add(start, end, deco);
			atomic.add(start, end, deco);
		}
	}
	return { all: builder.finish(), atomic: atomic.finish() };
}

export function buildTaskLinkExtension(services: AppServices): Extension {
	const plugin = ViewPlugin.fromClass(
		class implements PluginValue {
			decorations: DecorationSet;
			atomic: DecorationSet;
			private frame: number | null = null;
			private unsubscribe: () => void;

			constructor(private view: EditorView) {
				const built = buildDecorations(view, services);
				this.decorations = built.all;
				this.atomic = built.atomic;
				this.unsubscribe = services.tasks.subscribe(() => {
					if (this.frame != null) return;
					this.frame = window.requestAnimationFrame(() => {
						this.frame = null;
						this.view.dispatch({ effects: refreshProjectLinks.of(null) });
					});
				});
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
					const built = buildDecorations(update.view, services);
					this.decorations = built.all;
					this.atomic = built.atomic;
				}
			}

			destroy(): void {
				this.unsubscribe();
				if (this.frame != null) window.cancelAnimationFrame(this.frame);
			}
		},
		{ decorations: (v) => v.decorations },
	);
	return [
		Prec.highest(plugin),
		EditorView.atomicRanges.of(
			(view) => view.plugin(plugin)?.atomic ?? Decoration.none,
		),
	];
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
