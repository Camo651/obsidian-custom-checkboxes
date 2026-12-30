import { type App, ItemView, Modal, Notice, Platform, requestUrl, TFile, type WorkspaceLeaf } from "obsidian";
import { dockAsDrawer, type MountedRoot, mountRoot } from "obsidian-ui-kit";
import { createElement } from "react";
import type { TaskNoteService } from "../tasks/TaskNoteService";
import type { TaskPanelController } from "../tasks/TaskPanelController";
import { type Actions, CambotPanel } from "./CambotPanel";
import { Claude } from "./claude";
import { type Request, Session } from "./session";
import { VaultTools } from "./vault";

export const CAMBOT_VIEW_TYPE = "ccb-cambot";
const KEY = "custom-checkboxes-claude-key";
const UNDO = "custom-checkboxes-cambot-undo";
/** Shorter than this, there is no room to talk. */
const MIN_HEIGHT = 300;

/** Kept on this device only. Plugin settings sync through git, so the key must never go there. */
export const loadKey = (app: App): string => (app.loadLocalStorage(KEY) as string | null) ?? "";
export const saveKey = (app: App, key: string): void => app.saveLocalStorage(KEY, key.trim() || null);

/** Owns the one conversation, and whichever screen shows it. */
export class Cambot {
	readonly session: Session;
	readonly actions: Actions;
	/** How many panels are open. News pops up only when there are none. */
	private watching = 0;
	private drawer: CambotDrawer | null = null;

	constructor(
		private app: App,
		tasks: TaskNoteService,
		panel: TaskPanelController,
	) {
		const claude = new Claude(
			async (req) => {
				const res = await requestUrl({ url: req.url, method: "POST", headers: req.headers, body: req.body, throw: false });
				let json: unknown = null;
				try {
					json = res.json;
				} catch {
					// An error page from a proxy isn't JSON. The status says enough.
				}
				return { status: res.status, json };
			},
			() => loadKey(app),
		);
		this.session = new Session(
			claude,
			new VaultTools(app, tasks),
			{
				load: () => (app.loadLocalStorage(UNDO) as Request[] | null) ?? [],
				save: (r) => app.saveLocalStorage(UNDO, r),
			},
			(text) => {
				if (this.watching) return;
				const notice = new Notice(text, 10_000);
				(notice as unknown as { messageEl?: HTMLElement }).messageEl?.addEventListener("click", () => void this.show());
			},
		);
		this.actions = {
			open: (d) => {
				if (d.do !== "append" && !Platform.isPhone && tasks.getFile(d.id)) return panel.show(d.id);
				const file = d.do === "append" ? app.vault.getAbstractFileByPath(d.path) : tasks.getFile(d.id);
				if (!(file instanceof TFile)) return;
				this.drawer?.close();
				void app.workspace.getLeaf(false).openFile(file);
			},
			say: (text) => void new Notice(text, 6000),
		};
	}

	mount(el: HTMLElement, drawer: boolean): () => void {
		this.watching++;
		const root: MountedRoot = mountRoot(el, createElement(CambotPanel, { session: this.session, actions: this.actions, drawer }));
		return () => {
			this.watching--;
			root.unmount();
		};
	}

	async show(): Promise<void> {
		if (Platform.isPhone) {
			this.drawer?.close();
			this.drawer = new CambotDrawer(this.app, this);
			this.drawer.open();
			return;
		}
		const { workspace } = this.app;
		let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(CAMBOT_VIEW_TYPE)[0] ?? null;
		if (!leaf) {
			leaf = workspace.getRightLeaf(false);
			if (!leaf) return;
			await leaf.setViewState({ type: CAMBOT_VIEW_TYPE, active: true });
		}
		await workspace.revealLeaf(leaf);
		const shown = leaf;
		// The side panel can be split into stacked sections, and this can land in a tiny one.
		window.setTimeout(() => {
			const height = shown.view.containerEl.clientHeight;
			if (!height || height >= MIN_HEIGHT) return;
			shown.detach();
			const beside = workspace.getLeaf("split", "vertical");
			void beside.setViewState({ type: CAMBOT_VIEW_TYPE, active: true }).then(() => workspace.revealLeaf(beside));
		}, 300);
	}

	destroy(): void {
		this.session.stop();
		this.drawer?.close();
	}
}

export class CambotView extends ItemView {
	private unmount: (() => void) | null = null;
	constructor(
		leaf: WorkspaceLeaf,
		private cambot: Cambot,
	) {
		super(leaf);
	}
	getViewType(): string {
		return CAMBOT_VIEW_TYPE;
	}
	getDisplayText(): string {
		return "Cambot";
	}
	getIcon(): string {
		return "message-circle";
	}
	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("ccb-cam-view");
		this.unmount = this.cambot.mount(this.contentEl, false);
	}
	async onClose(): Promise<void> {
		this.unmount?.();
		this.unmount = null;
	}
}

class CambotDrawer extends Modal {
	private unmount: (() => void) | null = null;
	private undock: (() => void) | null = null;
	constructor(
		app: App,
		private cambot: Cambot,
	) {
		super(app);
	}
	onOpen(): void {
		this.setTitle("Talk to Cambot");
		this.undock = dockAsDrawer(this);
		this.unmount = this.cambot.mount(this.contentEl, true);
	}
	onClose(): void {
		this.undock?.();
		this.unmount?.();
		this.unmount = null;
		this.contentEl.empty();
	}
}
