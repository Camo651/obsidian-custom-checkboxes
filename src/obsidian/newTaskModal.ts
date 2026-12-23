import { createElement } from "react";
import { type App, Modal } from "obsidian";
import type { AppServices } from "../react/contexts";
import { mountReact, type MountedRoot } from "../react/mountReact";
import {
	NewTaskForm,
	type NewTaskDefaults,
} from "../react/components/NewTaskForm";

export class NewTaskModal extends Modal {
	private root: MountedRoot | null = null;

	constructor(
		app: App,
		private services: AppServices,
		private defaults: NewTaskDefaults,
		private heading: string,
	) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("ccb-new-task-modal");
		this.root = mountReact(
			this.contentEl,
			this.services,
			createElement(NewTaskForm, {
				defaults: this.defaults,
				heading: this.heading,
				onDone: () => this.close(),
				onCreated: () => {},
			}),
		);
	}

	onClose(): void {
		this.root?.unmount();
		this.root = null;
		this.contentEl.empty();
	}
}
