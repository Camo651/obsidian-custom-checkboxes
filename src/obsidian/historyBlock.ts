import { createElement } from "react";
import { EditorView } from "@codemirror/view";
import { type App, editorInfoField, MarkdownRenderChild, type MarkdownPostProcessorContext, TFile } from "obsidian";
import type { AppServices } from "../react/contexts";
import { mountReact, type MountedRoot } from "../react/mountReact";
import { NoteTimeline } from "../react/components/NoteTimeline";
import { HISTORY_LANG } from "../history/log";
import type { HistoryService } from "../history/HistoryService";

class HistoryChild extends MarkdownRenderChild {
	private root: MountedRoot | null = null;
	private unsubscribe: (() => void) | null = null;

	constructor(
		el: HTMLElement,
		private services: AppServices,
		private file: TFile,
		private lines: string[],
	) {
		super(el);
	}

	onload(): void {
		this.draw();
		this.unsubscribe = this.services.settings.subscribe(() => this.draw());
	}

	onunload(): void {
		this.unsubscribe?.();
		this.root?.unmount();
		this.root = null;
	}

	private draw(): void {
		const show = this.services.tasks.history.showing;
		this.containerEl.toggleClass("ccb-history-off", !show);
		if (show && !this.root) {
			this.root = mountReact(
				this.containerEl,
				this.services,
				createElement(NoteTimeline, {
					file: this.file,
					lines: this.lines,
					component: this,
					slot: `note:${this.file.path}`,
				}),
				true,
			);
		} else if (!show && this.root) {
			this.root.unmount();
			this.root = null;
		}
	}
}

export function registerHistoryBlock(
	plugin: {
		app: App;
		registerMarkdownCodeBlockProcessor: (
			lang: string,
			handler: (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => void,
		) => unknown;
	},
	services: AppServices,
): void {
	plugin.registerMarkdownCodeBlockProcessor(HISTORY_LANG, (source, el, ctx) => {
		const file = plugin.app.vault.getAbstractFileByPath(ctx.sourcePath);
		if (!(file instanceof TFile)) return;
		el.addClass("ccb-history-block");
		ctx.addChild(new HistoryChild(el, services, file, source.split("\n")));
	});
}

export function buildTypingWatcher(history: HistoryService) {
	return EditorView.updateListener.of((update) => {
		if (!update.docChanged) return;
		const typed = update.transactions.some((tr) =>
			["input", "delete", "move", "undo", "redo"].some((kind) => tr.isUserEvent(kind)),
		);
		if (!typed) return;
		const path = update.state.field(editorInfoField, false)?.file?.path;
		if (!path) return;
		const doc = update.startState.doc;
		let end = 0;
		if (/^---\s*$/.test(doc.line(1).text)) {
			for (let n = 2; n <= doc.lines; n++) {
				if (!/^---\s*$/.test(doc.line(n).text)) continue;
				end = doc.line(n).to;
				break;
			}
		}
		let inProperties = false;
		update.changes.iterChangedRanges((from) => {
			if (from <= end) inProperties = true;
		});
		history.noteTyped(path, inProperties);
	});
}
