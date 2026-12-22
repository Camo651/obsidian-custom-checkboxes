import { createElement } from "react";
import { ItemView, type WorkspaceLeaf } from "obsidian";
import type { AppServices } from "../react/contexts";
import { mountReact, type MountedRoot } from "../react/mountReact";
import { ProjectsDashboard } from "../react/components/ProjectsDashboard";

export const PROJECTS_VIEW_TYPE = "ccb-projects";

export class ProjectsView extends ItemView {
	private root: MountedRoot | null = null;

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

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("ccb-projects-view");
		this.root = mountReact(
			this.contentEl,
			this.services,
			createElement(ProjectsDashboard, {
				onOpen: (file, newTab) => {
					const leaf = newTab ? this.app.workspace.getLeaf("tab") : this.leaf;
					void leaf.openFile(file);
				},
			}),
		);
	}

	async onClose(): Promise<void> {
		this.root?.unmount();
		this.root = null;
	}
}
