import { createElement } from "react";
import { ItemView, type WorkspaceLeaf } from "obsidian";
import type { AppServices } from "../react/contexts";
import { mountReact, type MountedRoot } from "../react/mountReact";
import { Home } from "../react/components/Home";
import { WeeklyReview } from "../react/components/WeeklyReview";

export const HOME_VIEW_TYPE = "ccb-home";
export const REVIEW_VIEW_TYPE = "ccb-weekly-review";

export class HomeView extends ItemView {
	private root: MountedRoot | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private services: AppServices,
	) {
		super(leaf);
	}

	getViewType(): string {
		return HOME_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Home";
	}

	getIcon(): string {
		return "home";
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("ccb-projects-view");
		this.root = mountReact(
			this.contentEl,
			this.services,
			createElement(Home, {
				openTasks: () => void this.leaf.setViewState({ type: "ccb-tasks", active: true }),
				openProjects: () => void this.leaf.setViewState({ type: "ccb-projects", active: true }),
				openReview: () => void this.leaf.setViewState({ type: REVIEW_VIEW_TYPE, active: true }),
			}),
		);
	}

	async onClose(): Promise<void> {
		this.root?.unmount();
		this.root = null;
	}
}

export class WeeklyReviewView extends ItemView {
	private root: MountedRoot | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private services: AppServices,
	) {
		super(leaf);
	}

	getViewType(): string {
		return REVIEW_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Weekly review";
	}

	getIcon(): string {
		return "calendar-range";
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("ccb-projects-view");
		this.root = mountReact(this.contentEl, this.services, createElement(WeeklyReview));
	}

	async onClose(): Promise<void> {
		this.root?.unmount();
		this.root = null;
	}
}
