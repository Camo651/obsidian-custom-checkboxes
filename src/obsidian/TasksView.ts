import { createElement } from "react";
import { ItemView, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { AppServices } from "../react/contexts";
import { mountReact, type MountedRoot } from "../react/mountReact";
import {
	DEFAULT_TASKS_QUERY,
	TasksDashboard,
} from "../react/components/TaskLists";
import type { ListQuery } from "../lists/listQuery";

export const TASKS_VIEW_TYPE = "ccb-tasks";

export class TasksView extends ItemView {
	private root: MountedRoot | null = null;
	private query: ListQuery = DEFAULT_TASKS_QUERY;

	constructor(
		leaf: WorkspaceLeaf,
		private services: AppServices,
	) {
		super(leaf);
	}

	getViewType(): string {
		return TASKS_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Tasks";
	}

	getIcon(): string {
		return "list-checks";
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), query: this.query };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const q = (state as { query?: ListQuery } | null)?.query;
		if (q && Array.isArray(q.filters)) {
			this.query = { ...DEFAULT_TASKS_QUERY, ...q };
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
			createElement(TasksDashboard, {
				key: JSON.stringify(this.query),
				initial: this.query,
				onQueryChange: (q) => {
					this.query = q;
					this.app.workspace.requestSaveLayout();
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
