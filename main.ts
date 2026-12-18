import { MarkdownView, Plugin, TFile } from "obsidian";
import { Prec } from "@codemirror/state";
import { createElement } from "react";

import { SettingsStore } from "./src/state/SettingsStore";
import { CheckboxService } from "./src/state/CheckboxService";
import { MenuService } from "./src/state/MenuService";
import { type AppServices } from "./src/react/contexts";
import { mountReact, type MountedRoot } from "./src/react/mountReact";
import { MenuRoot } from "./src/react/components/MenuRoot";
import {
	buildEditorEventHandlers,
	buildLivePreviewExtension,
} from "./src/obsidian/livePreview";
import { processReadingView } from "./src/obsidian/readingView";
import { CustomCheckboxSettingTab } from "./src/obsidian/settingsTab";
import { buildTaskEditorExtensions } from "./src/obsidian/taskEditor";
import { TASK_VIEW_TYPE, TaskSidebarView } from "./src/obsidian/TaskSidebarView";
import { TaskNoteService } from "./src/tasks/TaskNoteService";
import { TaskPanelController } from "./src/tasks/TaskPanelController";
import { childrenText, parseTaskLine, withMarker } from "./src/tasks/taskLine";
import { ProjectPickerModal } from "./src/obsidian/pickers";

/** Plugin entry point. Owns the lifecycle and wires services to the React tree. */
export default class CustomCheckboxesPlugin extends Plugin {
	private services!: AppServices;
	private menuRoot: MountedRoot | null = null;
	private menuHost: HTMLElement | null = null;

	async onload() {
		this.services = await this.buildServices();

		this.mountMenuRoot();
		this.addSettingTab(
			new CustomCheckboxSettingTab(this.app, this, this.services),
		);
		this.registerIntegrations();
		this.registerTaskNotes();
	}

	async onunload() {
		await this.services?.settings.flush();
		this.menuRoot?.unmount();
		this.menuRoot = null;
		this.menuHost?.remove();
		this.menuHost = null;
		this.services?.taskPanel.setHost(null);
	}

	/** Build the singleton service bag consumed by every React tree. */
	private async buildServices(): Promise<AppServices> {
		const raw = await this.loadData();
		const settings = SettingsStore.hydrate(raw, async (s) => {
			await this.saveData(s);
		});
		const checkbox = new CheckboxService(this.app);
		const menu = new MenuService();
		const tasks = new TaskNoteService(this.app, settings);
		const taskPanel = new TaskPanelController();
		return { app: this.app, settings, checkbox, menu, tasks, taskPanel };
	}

	/** Mount the singleton MenuRoot into body so any checkbox can open a menu. */
	private mountMenuRoot(): void {
		this.menuHost = document.createElement("div");
		document.body.appendChild(this.menuHost);
		this.menuRoot = mountReact(
			this.menuHost,
			this.services,
			createElement(MenuRoot),
		);
	}

	/** Register reading-view and live-preview integrations based on settings. */
	private registerIntegrations(): void {
		const { settings } = this.services;
		const { enableReadingView, enableLivePreview } = settings.getState();

		if (enableReadingView) {
			this.registerMarkdownPostProcessor((el, ctx) =>
				processReadingView(this.services, el, ctx),
			);
		}
		if (enableLivePreview) {
			this.registerEditorExtension(
				buildLivePreviewExtension(this.services),
			);
			this.registerEditorExtension(
				Prec.highest(buildEditorEventHandlers()),
			);
		}
	}

	private registerTaskNotes(): void {
		const { tasks, taskPanel } = this.services;

		this.registerView(
			TASK_VIEW_TYPE,
			(leaf) => new TaskSidebarView(leaf, this.services),
		);
		taskPanel.setHost({
			open: () => void this.revealTaskView(),
			isOpen: () =>
				this.app.workspace.getLeavesOfType(TASK_VIEW_TYPE).length > 0,
		});

		this.registerEditorExtension(buildTaskEditorExtensions(this.services));

		this.app.workspace.onLayoutReady(() => {
			tasks.rebuildIndex();
			this.registerEvent(
				this.app.metadataCache.on("changed", (file, _data, cache) =>
					tasks.onMetadataChanged(file, cache),
				),
			);
			this.registerEvent(
				this.app.metadataCache.on("resolved", () => tasks.rebuildIndex()),
			);
			this.registerEvent(
				this.app.vault.on("modify", (file) => tasks.onModified(file)),
			);
			this.registerEvent(
				this.app.vault.on("delete", (file) => tasks.onDeleted(file)),
			);
			this.registerEvent(
				this.app.vault.on("rename", () => tasks.onRenamed()),
			);
			this.registerEvent(
				this.app.workspace.on("file-open", (file) => {
					if (file && tasks.isProject(file)) {
						taskPanel.followProject(file.path);
					}
				}),
			);
		});

		this.addCommand({
			id: "open-task-panel",
			name: "Open task panel",
			callback: () => void this.revealTaskView(),
		});

		this.addCommand({
			id: "new-project",
			name: "New project",
			callback: () =>
				new ProjectPickerModal(this.app, tasks, null, (file) => {
					void this.app.workspace.getLeaf(false).openFile(file);
					taskPanel.showProject(file.path);
				}).open(),
		});

		this.addCommand({
			id: "show-project-panel",
			name: "Show this project in the task panel",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || !tasks.isProject(file)) return false;
				if (!checking) taskPanel.showProject(file.path);
				return true;
			},
		});

		this.addCommand({
			id: "convert-tasks-in-note",
			name: "Turn every task in this note into a task note",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== "md") return false;
				if (tasks.isTaskNotePath(file.path)) return false;
				if (!checking) void this.convertAllInFile(file);
				return true;
			},
		});
	}

	private async revealTaskView(): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(TASK_VIEW_TYPE)[0];
		if (!leaf) {
			const right = workspace.getRightLeaf(false);
			if (!right) return;
			await right.setViewState({ type: TASK_VIEW_TYPE, active: false });
			leaf = right;
		}
		await workspace.revealLeaf(leaf);
	}

	private async convertAllInFile(file: TFile): Promise<void> {
		const { tasks } = this.services;
		const content = await this.app.vault.read(file);
		const created = new Map<string, string>();
		const all = content.split("\n");
		for (let i = 0; i < all.length; i++) {
			const text = all[i];
			const parsed = parseTaskLine(text);
			if (!parsed || parsed.id || !parsed.body || created.has(text)) {
				continue;
			}
			const id = await tasks.createNote(
				file,
				text,
				parsed.body,
				parsed.char,
				childrenText(all, i),
			);
			if (id) created.set(text, id);
		}
		if (created.size === 0) return;
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (view?.file === file && view.getMode() === "source") {
			const editor = view.editor;
			for (let i = 0; i < editor.lineCount(); i++) {
				const line = editor.getLine(i);
				const id = created.get(line);
				if (id) {
					editor.setLine(i, withMarker(line, id));
					created.delete(line);
				}
			}
			return;
		}
		await this.app.vault.process(file, (current) =>
			current
				.split("\n")
				.map((line) => {
					const id = created.get(line);
					if (!id) return line;
					created.delete(line);
					return withMarker(line, id);
				})
				.join("\n"),
		);
	}
}
