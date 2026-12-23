import { createElement } from "react";
import { type App, Modal, Platform } from "obsidian";
import type { AppServices } from "../react/contexts";
import { mountReact, type MountedRoot } from "../react/mountReact";
import {
	NewTaskForm,
	type NewTaskDefaults,
} from "../react/components/NewTaskForm";

export class NewTaskModal extends Modal {
	private root: MountedRoot | null = null;
	private stopViewport: (() => void) | null = null;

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
		if (Platform.isPhone || window.innerWidth < 600) this.dockAsDrawer();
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

	private dockAsDrawer(): void {
		const container = this.containerEl;
		container.addClass("ccb-drawer");
		const vv = window.visualViewport;
		const update = () => {
			const height = vv ? vv.height : window.innerHeight;
			const keyboard = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
			container.style.setProperty("--ccb-drawer-space", `${height}px`);
			container.style.setProperty("--ccb-drawer-keyboard", `${keyboard}px`);
			container.toggleClass("has-keyboard", keyboard > 40);
			const focused = this.modalEl.querySelector<HTMLElement>(":focus");
			if (focused && keyboard > 40) focused.scrollIntoView({ block: "nearest" });
		};
		update();
		if (vv) {
			vv.addEventListener("resize", update);
			vv.addEventListener("scroll", update);
		}
		window.addEventListener("resize", update);
		this.stopViewport = () => {
			vv?.removeEventListener("resize", update);
			vv?.removeEventListener("scroll", update);
			window.removeEventListener("resize", update);
		};
	}

	onClose(): void {
		this.stopViewport?.();
		this.stopViewport = null;
		this.root?.unmount();
		this.root = null;
		this.contentEl.empty();
	}
}
