import { createElement } from "react";
import { ItemView, type WorkspaceLeaf } from "obsidian";
import type { AppServices } from "../react/contexts";
import { mountReact, type MountedRoot } from "../react/mountReact";
import { DayTimeline } from "../react/components/DayTimeline";

export const TIMELINE_VIEW_TYPE = "ccb-day-timeline";

export class TimelineView extends ItemView {
	private root: MountedRoot | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private services: AppServices,
	) {
		super(leaf);
	}

	getViewType(): string {
		return TIMELINE_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Day timeline";
	}

	getIcon(): string {
		return "calendar-clock";
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("ccb-timeline-view");
		this.root = mountReact(this.contentEl, this.services, createElement(DayTimeline));
	}

	async onClose(): Promise<void> {
		this.root?.unmount();
		this.root = null;
	}
}
