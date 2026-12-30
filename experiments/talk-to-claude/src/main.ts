import { type App, ItemView, Modal, Notice, Platform, Plugin, requestUrl, TFile, type WorkspaceLeaf } from "obsidian";
import { dockAsDrawer, type MountedRoot, mountRoot } from "obsidian-ui-kit";
import { createElement } from "react";
import type { TaskNoteService } from "../../../src/tasks/TaskNoteService";
import type { TaskPanelController } from "../../../src/tasks/TaskPanelController";
import { Claude } from "./claude";
import { type Request, Session } from "./session";
import { type Actions, Panel } from "./ui";
import { VaultTools } from "./vault";

const VIEW = "talk-to-claude";
const UNDO = "talk-to-claude-undo";

/** The task plugin's own services, borrowed while this is an experiment. */
interface TaskPlugin {
	services?: { tasks: TaskNoteService; taskPanel: TaskPanelController };
}

export default class TalkToClaude extends Plugin {
	private session: Session | null = null;
	/** How many panels are on screen. News only pops up when it's none. */
	watching = 0;

	async onload(): Promise<void> {
		this.registerView(VIEW, (leaf) => new TalkView(leaf, this));
		this.addRibbonIcon("message-circle", "Talk to Claude", () => void this.show());
		this.addCommand({ id: "open", name: "Open", icon: "message-circle", callback: () => void this.show() });
		this.addCommand({
			id: "undo",
			name: "Undo Claude's last changes",
			callback: () => void this.getSession()?.undoLast().then((text) => new Notice(text)),
		});
	}

	onunload(): void {
		this.session?.stop();
	}

	private tasks(): TaskPlugin["services"] {
		const plugins = (this.app as unknown as { plugins: { plugins: Record<string, TaskPlugin | undefined> } }).plugins.plugins;
		return plugins["custom-checkboxes"]?.services;
	}

	/** Made on first use, since the task plugin may load after this one. */
	getSession(): Session | null {
		if (this.session) return this.session;
		const services = this.tasks();
		if (!services?.tasks) return null;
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
			() => (this.app.loadLocalStorage("knowledge-tree-api-key") as string | null) ?? "",
		);
		this.session = new Session(
			claude,
			new VaultTools(this.app, services.tasks),
			{
				load: () => (this.app.loadLocalStorage(UNDO) as Request[] | null) ?? [],
				save: (r) => this.app.saveLocalStorage(UNDO, r),
			},
			(text) => {
				if (this.watching) return;
				const notice = new Notice(text, 10_000);
				notice.messageEl?.addEventListener("click", () => void this.show());
			},
		);
		return this.session;
	}

	actions: Actions = {
		open: (d) => {
			const services = this.tasks();
			if (d.do !== "append" && !Platform.isPhone && services?.tasks.getFile(d.id)) return services.taskPanel.show(d.id);
			const file = d.do === "append" ? this.app.vault.getAbstractFileByPath(d.path) : services?.tasks.getFile(d.id);
			if (file instanceof TFile) {
				this.drawer?.close();
				void this.app.workspace.getLeaf(false).openFile(file);
			}
		},
		say: (text) => void new Notice(text, 6000),
	};
	private drawer: TalkDrawer | null = null;

	private async show(): Promise<void> {
		if (!this.getSession()) {
			new Notice("Talk to Claude needs the Custom Checkboxes plugin turned on.");
			return;
		}
		if (Platform.isPhone) {
			this.drawer?.close();
			this.drawer = new TalkDrawer(this.app, this);
			this.drawer.open();
			return;
		}
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(VIEW)[0];
		if (!leaf) {
			const right = workspace.getRightLeaf(false);
			if (!right) return;
			leaf = right;
			await leaf.setViewState({ type: VIEW, active: true });
		}
		await workspace.revealLeaf(leaf);
	}
}

function mount(el: HTMLElement, plugin: TalkToClaude, drawer: boolean): MountedRoot | null {
	const session = plugin.getSession();
	if (!session) {
		el.createDiv({ cls: "ttc-panel ttc-dim", text: "Turn on the Custom Checkboxes plugin, then open this again." });
		return null;
	}
	plugin.watching++;
	const root = mountRoot(el, createElement(Panel, { session, actions: plugin.actions, drawer }));
	return {
		unmount: () => {
			plugin.watching--;
			root.unmount();
		},
	} as MountedRoot;
}

class TalkView extends ItemView {
	private root: MountedRoot | null = null;
	constructor(
		leaf: WorkspaceLeaf,
		private plugin: TalkToClaude,
	) {
		super(leaf);
		this.icon = "message-circle";
	}
	getViewType(): string {
		return VIEW;
	}
	getDisplayText(): string {
		return "Claude";
	}
	async onOpen(): Promise<void> {
		this.contentEl.addClass("ttc-view");
		// When Obsidian restores this panel at startup, the task plugin may not be ready yet.
		this.app.workspace.onLayoutReady(() => {
			this.contentEl.empty();
			this.root = mount(this.contentEl, this.plugin, false);
		});
	}
	async onClose(): Promise<void> {
		this.root?.unmount();
		this.root = null;
	}
}

class TalkDrawer extends Modal {
	private root: MountedRoot | null = null;
	private undock: (() => void) | null = null;
	constructor(
		app: App,
		private plugin: TalkToClaude,
	) {
		super(app);
	}
	onOpen(): void {
		this.setTitle("Talk to Claude");
		this.undock = dockAsDrawer(this);
		this.root = mount(this.contentEl, this.plugin, true);
	}
	onClose(): void {
		this.undock?.();
		this.root?.unmount();
		this.root = null;
		this.contentEl.empty();
	}
}
