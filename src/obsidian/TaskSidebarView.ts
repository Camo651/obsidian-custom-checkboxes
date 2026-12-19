import { createElement } from "react";
import { ItemView, type WorkspaceLeaf } from "obsidian";
import type { AppServices } from "../react/contexts";
import { mountReact, type MountedRoot } from "../react/mountReact";
import { TaskPanel } from "../react/components/TaskPanel";

export const TASK_VIEW_TYPE = "ccb-task-note";

export class TaskSidebarView extends ItemView {
	private root: MountedRoot | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private services: AppServices,
	) {
		super(leaf);
	}

	getViewType(): string {
		return TASK_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Task";
	}

	getIcon(): string {
		return "square-check-big";
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("ccb-task-view");
		this.root = mountReact(
			this.contentEl,
			this.services,
			createElement(TaskPanel, { component: this }),
		);
	}

	async onClose(): Promise<void> {
		this.root?.unmount();
		this.root = null;
	}
}
