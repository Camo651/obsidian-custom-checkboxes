import { createElement } from "react";
import { ItemView, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { AppServices } from "../react/contexts";
import { mountReact, type MountedRoot } from "../react/mountReact";
import {
	DEFAULT_PROJECTS_QUERY,
	ProjectsListDashboard,
} from "../react/components/TaskLists";
import type { ListQuery } from "../lists/listQuery";

const QUERY_VERSION = 3;

export const PROJECTS_VIEW_TYPE = "ccb-projects";

export class ProjectsView extends ItemView {
	private root: MountedRoot | null = null;
	private query: ListQuery = DEFAULT_PROJECTS_QUERY;

	constructor(
		leaf: WorkspaceLeaf,
		private services: AppServices,
	) {
		super(leaf);
	}

	getViewType(): string {
		return PROJECTS_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Projects";
	}

	getIcon(): string {
		return "folder-kanban";
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), query: this.query, queryVersion: QUERY_VERSION };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const saved = state as { query?: ListQuery; queryVersion?: number } | null;
		const q = saved?.query;
		if (q && Array.isArray(q.filters) && saved?.queryVersion === QUERY_VERSION) {
			this.query = { ...DEFAULT_PROJECTS_QUERY, ...q };
			this.render();
		}
		await super.setState(state, result);
	}

	private render(): void {
		this.root?.unmount();
		this.contentEl.empty();
		this.contentEl.addClass("ccb-projects-view");
		this.root = mountReact(
			this.contentEl,
			this.services,
			createElement(ProjectsListDashboard, {
				key: JSON.stringify(this.query),
				initial: this.query,
				onQueryChange: (q) => {
					this.query = q;
					this.app.workspace.requestSaveLayout();
				},
				onOpen: (file, newTab) => {
					const leaf = newTab ? this.app.workspace.getLeaf("tab") : this.leaf;
					void leaf.openFile(file);
				},
			}),
		);
	}

	async onOpen(): Promise<void> {
		this.render();
	}

	async onClose(): Promise<void> {
		this.root?.unmount();
		this.root = null;
	}
}
