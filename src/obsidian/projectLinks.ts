import {
	editorInfoField,
	editorLivePreviewField,
	type MarkdownPostProcessorContext,
	setIcon,
	TFile,
} from "obsidian";
import { type Extension, RangeSetBuilder, StateEffect } from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	type PluginValue,
	ViewPlugin,
	type ViewUpdate,
	WidgetType,
} from "@codemirror/view";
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

class ProjectIconWidget extends WidgetType {
	constructor(
		private icon: string,
		private path: string,
	) {
		super();
	}

	eq(other: ProjectIconWidget): boolean {
		return other.icon === this.icon && other.path === this.path;
	}

	toDOM(): HTMLElement {
		const span = createSpan({ cls: "ccb-project-link-icon" });
		fillProjectIcon(span, this.icon);
		return span;
	}

	ignoreEvent(): boolean {
		return false;
	}
}

function buildDecorations(
	view: EditorView,
	tasks: TaskNoteService,
): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	if (!view.state.field(editorLivePreviewField, false)) return builder.finish();
	const file = view.state.field(editorInfoField, false)?.file;
	const sourcePath = file instanceof TFile ? file.path : "";
	const selection = view.state.selection;
	for (const { from, to } of view.visibleRanges) {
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
			builder.add(
				start,
				end,
				Decoration.mark({ class: "ccb-project-link", inclusiveStart: true }),
			);
			builder.add(
				start,
				start,
				Decoration.widget({
					widget: new ProjectIconWidget(tasks.projectIcon(project), project.path),
					side: 1,
				}),
			);
		}
	}
	return builder.finish();
}

export function buildProjectLinkExtension(tasks: TaskNoteService): Extension {
	return ViewPlugin.fromClass(
		class implements PluginValue {
			decorations: DecorationSet;

			constructor(view: EditorView) {
				this.decorations = buildDecorations(view, tasks);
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
					this.decorations = buildDecorations(update.view, tasks);
				}
			}
		},
		{ decorations: (v) => v.decorations },
	);
}
