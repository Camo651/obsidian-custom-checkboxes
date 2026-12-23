import { createElement } from "react";
import { Component, MarkdownView, type TFile, type WorkspaceLeaf } from "obsidian";
import type { AppServices } from "../react/contexts";
import { mountReact, type MountedRoot } from "../react/mountReact";
import { ProjectPage, ProjectPageState } from "../react/components/ProjectPage";
import { TaskPage } from "../react/components/TaskPage";
import type { EditorView } from "@codemirror/view";
import { hideFrontmatter, isFrontmatterHidden } from "./projectFrontmatter";

interface Mount {
	host: HTMLElement;
	root: MountedRoot;
	component: Component;
}

interface ViewEntry {
	view: MarkdownView;
	path: string;
	state: ProjectPageState;
	mounts: Mount[];
	observer: MutationObserver;
	frame: number | null;
	unsubscribe: () => void;
	kind: "project" | "task";
}

const PAGE_CLASS = "ccb-project-page";

export class ProjectPageManager {
	private entries = new Map<WorkspaceLeaf, ViewEntry>();
	private states = new Map<string, ProjectPageState>();

	constructor(private services: AppServices) {}

	refreshAll(): void {
		const seen = new Set<WorkspaceLeaf>();
		this.services.app.workspace.iterateAllLeaves((leaf) => {
			if (leaf.view instanceof MarkdownView) {
				seen.add(leaf);
				this.refresh(leaf, leaf.view);
			}
		});
		for (const leaf of Array.from(this.entries.keys())) {
			if (!seen.has(leaf)) this.detach(leaf);
		}
	}

	destroy(): void {
		for (const leaf of Array.from(this.entries.keys())) this.detach(leaf);
	}

	private refresh(leaf: WorkspaceLeaf, view: MarkdownView): void {
		const file = view.file;
		const tasks = this.services.tasks;
		const isProject =
			!!file &&
			this.services.settings.getState().enableTaskNotes &&
			(tasks.isProject(file) || !!tasks.idOf(file));
		const entry = this.entries.get(leaf);
		if (!isProject || !file) {
			if (entry) this.detach(leaf);
			return;
		}
		const kind = tasks.idOf(file) ? "task" : "project";
		if (
			entry &&
			(entry.view !== view || entry.path !== file.path || entry.kind !== kind)
		) {
			this.detach(leaf);
		}
		const current = this.entries.get(leaf) ?? this.attach(leaf, view, file, kind);
		this.ensureHosts(current);
	}

	private stateFor(path: string): ProjectPageState {
		let state = this.states.get(path);
		if (!state) {
			state = new ProjectPageState();
			this.states.set(path, state);
		}
		return state;
	}

	private attach(
		leaf: WorkspaceLeaf,
		view: MarkdownView,
		file: TFile,
		kind: "project" | "task",
	): ViewEntry {
		const state = this.stateFor(file.path);
		const entry: ViewEntry = {
			view,
			path: file.path,
			state,
			mounts: [],
			observer: new MutationObserver(() => this.schedule(entry)),
			frame: null,
			unsubscribe: state.subscribe(() => this.applyClasses(entry)),
			kind,
		};
		entry.observer.observe(view.contentEl, { childList: true, subtree: true });
		this.entries.set(leaf, entry);
		this.applyClasses(entry);
		return entry;
	}

	private detach(leaf: WorkspaceLeaf): void {
		const entry = this.entries.get(leaf);
		if (!entry) return;
		this.entries.delete(leaf);
		entry.observer.disconnect();
		entry.unsubscribe();
		if (entry.frame != null) window.cancelAnimationFrame(entry.frame);
		for (const m of entry.mounts) this.unmount(m);
		entry.mounts = [];
		entry.view.containerEl.removeClass(
			PAGE_CLASS,
			"ccb-tab-tasks",
			"ccb-show-raw-props",
			"ccb-task-page",
		);
		this.syncFrontmatter(entry.view, false);
	}

	private syncFrontmatter(view: MarkdownView, hidden: boolean): void {
		const cm = (view.editor as unknown as { cm?: EditorView }).cm;
		if (!cm || isFrontmatterHidden(cm) === hidden) return;
		cm.dispatch({ effects: hideFrontmatter.of(hidden) });
	}

	private schedule(entry: ViewEntry): void {
		if (entry.frame != null) return;
		entry.frame = window.requestAnimationFrame(() => {
			entry.frame = null;
			this.ensureHosts(entry);
		});
	}

	private applyClasses(entry: ViewEntry): void {
		const el = entry.view.containerEl;
		el.addClass(PAGE_CLASS);
		el.toggleClass("ccb-task-page", entry.kind === "task");
		el.toggleClass("ccb-tab-tasks", entry.state.tab !== "overview");
		el.toggleClass("ccb-show-raw-props", entry.state.showRawProperties);
		this.syncFrontmatter(entry.view, !entry.state.showRawProperties);
	}

	private slots(view: MarkdownView): { parent: HTMLElement; before: Element | null }[] {
		const out: { parent: HTMLElement; before: Element | null }[] = [];
		const sizer = view.contentEl.querySelector<HTMLElement>(
			".markdown-source-view .cm-sizer",
		);
		if (sizer) {
			const content = sizer.querySelector(":scope > .cm-contentContainer");
			out.push({ parent: sizer, before: content });
		}
		const header = view.contentEl.querySelector<HTMLElement>(
			".markdown-reading-view .markdown-preview-sizer > .mod-header",
		);
		if (header) {
			out.push({ parent: header, before: null });
		} else {
			const preview = view.contentEl.querySelector<HTMLElement>(
				".markdown-reading-view .markdown-preview-sizer",
			);
			if (preview) {
				const pusher = preview.querySelector(":scope > .markdown-preview-pusher");
				out.push({ parent: preview, before: pusher?.nextElementSibling ?? null });
			}
		}
		return out;
	}

	private ensureHosts(entry: ViewEntry): void {
		const file = entry.view.file;
		if (!file || file.path !== entry.path) return;
		this.syncFrontmatter(entry.view, !entry.state.showRawProperties);
		entry.mounts = entry.mounts.filter((m) => {
			if (m.host.isConnected) return true;
			this.unmount(m);
			return false;
		});
		for (const slot of this.slots(entry.view)) {
			const existing = entry.mounts.find((m) => m.host.parentElement === slot.parent);
			if (existing) {
				if (slot.before && existing.host.nextElementSibling !== slot.before) {
					slot.parent.insertBefore(existing.host, slot.before);
				}
				continue;
			}
			const host = createDiv({ cls: "ccb-project-host" });
			slot.parent.insertBefore(host, slot.before);
			const component = new Component();
			component.load();
			const root = mountReact(
				host,
				this.services,
				createElement(entry.kind === "task" ? TaskPage : ProjectPage, {
					file,
					state: entry.state,
					component,
				}),
			);
			entry.mounts.push({ host, root, component });
		}
	}

	private unmount(m: Mount): void {
		m.root.unmount();
		m.component.unload();
		m.host.remove();
	}
}
