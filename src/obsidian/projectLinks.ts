import {
	editorInfoField,
	editorLivePreviewField,
	type MarkdownPostProcessorContext,
	setIcon,
	TFile,
} from "obsidian";
import { type Extension, Prec, RangeSetBuilder, StateEffect } from "@codemirror/state";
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
import type { TaskNoteService } from "../tasks/TaskNoteService";

export const refreshProjectLinks = StateEffect.define<null>();

const WIKILINK = /(!?)\[\[([^\]\n]+?)\]\]/g;

export function fillProjectIcon(el: HTMLElement, icon: string): void {
	el.empty();
	if (icon) {
		el.setText(icon);
		el.removeClass("is-default");
	} else {
		setIcon(el, "box");
		el.addClass("is-default");
	}
}

export function decorateProjectAnchor(
	tasks: TaskNoteService,
	a: HTMLElement,
	sourcePath: string,
): void {
	const href = a.getAttribute("data-href") ?? a.getAttribute("href") ?? "";
	const project = href ? tasks.projectForLink(href, sourcePath) : null;
	const existing = a.querySelector<HTMLElement>(":scope > .ccb-project-link-icon");
	if (!project) {
		if (existing) {
			existing.remove();
			a.removeClass("ccb-project-link");
		}
		return;
	}
	a.addClass("ccb-project-link");
	const icon = existing ?? createSpan({ cls: "ccb-project-link-icon" });
	fillProjectIcon(icon, tasks.projectIcon(project));
	if (!existing) a.prepend(icon);
}

export function processProjectLinks(
	tasks: TaskNoteService,
	el: HTMLElement,
	ctx: MarkdownPostProcessorContext,
): void {
	el.querySelectorAll<HTMLElement>("a.internal-link").forEach((a) =>
		decorateProjectAnchor(tasks, a, ctx.sourcePath),
	);
}

type OpenLink = (target: string, sourcePath: string, newLeaf: boolean) => void;

class ProjectPillWidget extends WidgetType {
	constructor(
		private icon: string,
		private label: string,
		private target: string,
		private sourcePath: string,
		private open: OpenLink,
	) {
		super();
	}

	eq(other: ProjectPillWidget): boolean {
		return (
			other.icon === this.icon &&
			other.label === this.label &&
			other.target === this.target &&
			other.sourcePath === this.sourcePath
		);
	}

	toDOM(): HTMLElement {
		const pill = createSpan({ cls: "ccb-project-link ccb-project-pill" });
		const icon = pill.createSpan({ cls: "ccb-project-link-icon" });
		fillProjectIcon(icon, this.icon);
		pill.createSpan({ cls: "ccb-project-pill-title", text: this.label });
		pill.addEventListener("mousedown", (ev) => {
			if (ev.button !== 0 && ev.button !== 1) return;
			ev.preventDefault();
			ev.stopPropagation();
		});
		pill.addEventListener("click", (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			this.open(this.target, this.sourcePath, ev.metaKey || ev.ctrlKey || ev.button === 1);
		});
		return pill;
	}

	ignoreEvent(): boolean {
		return true;
	}
}

interface ProjectDecorations {
	all: DecorationSet;
	atomic: DecorationSet;
}

function buildDecorations(
	view: EditorView,
	tasks: TaskNoteService,
	open: OpenLink,
): ProjectDecorations {
	const builder = new RangeSetBuilder<Decoration>();
	if (!view.state.field(editorLivePreviewField, false)) {
		return { all: Decoration.none, atomic: Decoration.none };
	}
	const file = view.state.field(editorInfoField, false)?.file;
	const sourcePath = file instanceof TFile ? file.path : "";
	const selection = view.state.selection;
	for (const { from, to } of decoratedRanges(view)) {
		const text = view.state.doc.sliceString(from, to);
		WIKILINK.lastIndex = 0;
		let m: RegExpExecArray | null;
		while ((m = WIKILINK.exec(text))) {
			if (m[1]) continue;
			const start = from + m.index;
			const end = start + m[0].length;
			if (selection.ranges.some((r) => r.from <= end && r.to >= start)) {
				continue;
			}
			const project = tasks.projectForLink(m[2], sourcePath);
			if (!project) continue;
			const [target, alias] = m[2].split("|");
			const label = alias?.trim() || project.basename;
			builder.add(
				start,
				end,
				Decoration.replace({
					widget: new ProjectPillWidget(
						tasks.projectIcon(project),
						label,
						target.trim(),
						sourcePath,
						open,
					),
				}),
			);
		}
	}
	const all = builder.finish();
	return { all, atomic: all };
}

export function buildProjectLinkExtension(
	tasks: TaskNoteService,
	open: OpenLink,
): Extension {
	const plugin = ViewPlugin.fromClass(
		class implements PluginValue {
			decorations: DecorationSet;
			atomic: DecorationSet;

			constructor(view: EditorView) {
				const built = buildDecorations(view, tasks, open);
				this.decorations = built.all;
				this.atomic = built.atomic;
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
					const built = buildDecorations(update.view, tasks, open);
					this.decorations = built.all;
					this.atomic = built.atomic;
				}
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
