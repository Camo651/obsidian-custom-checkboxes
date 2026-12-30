import { MarkdownView, Notice, Plugin, TFile } from "obsidian";
import { Prec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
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
import { buildTaskEditorExtensions,
	makeTaskNotesAtSelection,
	promoteCheckboxAt, } from "./src/obsidian/taskEditor";
import { TASK_VIEW_TYPE, TaskSidebarView } from "./src/obsidian/TaskSidebarView";
import { NewTaskModal } from "./src/obsidian/newTaskModal";
import { TASKS_VIEW_TYPE, TasksView } from "./src/obsidian/TasksView";
import { convertBlocksInText, registerQueryBlocks } from "./src/obsidian/queryBlock";
import { buildTypingWatcher, registerHistoryBlock } from "./src/obsidian/historyBlock";
import { projectFields, taskFields } from "./src/lists/fields";
import {
	HOME_VIEW_TYPE,
	HomeView,
	REVIEW_VIEW_TYPE,
	WeeklyReviewView,
} from "./src/obsidian/HomeViews";
import { Cambot, CAMBOT_VIEW_TYPE, CambotView } from "./src/cambot/CambotView";
import { TaskNoteService } from "./src/tasks/TaskNoteService";
import { TaskPanelController } from "./src/tasks/TaskPanelController";
import { CalendarEvents } from "./src/timeline/events";
import { TIMELINE_VIEW_TYPE, TimelineView } from "./src/obsidian/TimelineView";
import { childrenText, parseTaskLine } from "./src/tasks/taskLine";
import { ProjectPickerModal } from "./src/obsidian/pickers";
import { ProjectPageManager } from "./src/obsidian/projectPage";
import { PROJECTS_VIEW_TYPE, ProjectsView } from "./src/obsidian/ProjectsView";
import { GraphIcons } from "./src/obsidian/graphIcons";
import {
	buildProjectLinkExtension,
	processProjectLinks,
	refreshProjectLinks,
} from "./src/obsidian/projectLinks";
import { EmojiPickerModal } from "./src/obsidian/emojiPicker";
import { buildProjectFrontmatterExtension } from "./src/obsidian/projectFrontmatter";
import {
	buildTaskLinkExtension,
	processTaskLinks,
	refreshTaskIcons,
	TaskLinkClicks,
} from "./src/obsidian/taskLinks";

/** Plugin entry point. Owns the lifecycle and wires services to the React tree. */
export default class CustomCheckboxesPlugin extends Plugin {
	private services!: AppServices;
	private menuRoot: MountedRoot | null = null;
	private menuHost: HTMLElement | null = null;
	private projectPages: ProjectPageManager | null = null;
	private cambot: Cambot | null = null;
	private projectIcons = new Map<string, string>();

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
		this.cambot?.destroy();
		this.cambot = null;
		this.services?.tasks.history.destroy();
		await this.services?.settings.flush();
		this.menuRoot?.unmount();
		this.menuRoot = null;
		this.menuHost?.remove();
		this.menuHost = null;
		this.services?.taskPanel.setHost(null);
		this.projectPages?.destroy();
		this.projectPages = null;
	}

	/** Build the singleton service bag consumed by every React tree. */
	private rerenderPreviews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			const view = leaf.view;
			if (view instanceof MarkdownView && view.getMode() === "preview") {
				view.previewMode.rerender(true);
			}
		}
	}

	private async buildServices(): Promise<AppServices> {
		const raw = await this.loadData();
		const settings = SettingsStore.hydrate(raw, async (s) => {
			await this.saveData(s);
		});
		const menu = new MenuService();
		const tasks = new TaskNoteService(this.app, settings);
		const checkbox = new CheckboxService(
			this.app,
			(lines, index) => tasks.sortAround(lines, index),
			{
				read: (id, date) => tasks.charForId(id, date),
				write: (id, char, date) => tasks.setStatusChar(id, char, date),
			},
		);
		const taskPanel = new TaskPanelController();
		const calendar = new CalendarEvents();
		return { app: this.app, settings, checkbox, menu, tasks, taskPanel, calendar };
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
		const pages = new ProjectPageManager(this.services);
		this.projectPages = pages;

		this.registerView(
			TASK_VIEW_TYPE,
			(leaf) => new TaskSidebarView(leaf, this.services),
		);
		this.registerView(
			PROJECTS_VIEW_TYPE,
			(leaf) => new ProjectsView(leaf, this.services),
		);
		this.addRibbonIcon("folder-kanban", "Open projects dashboard", () =>
			void this.openProjectsView(),
		);
		this.registerView(
			TASKS_VIEW_TYPE,
			(leaf) => new TasksView(leaf, this.services!),
		);
		this.addRibbonIcon("list-checks", "Open tasks dashboard", () =>
			void this.openTasksView(),
		);
		registerQueryBlocks(this, this.services!);
		registerHistoryBlock(this, this.services);
		this.registerEditorExtension(buildTypingWatcher(tasks.history));
		const onPropertyEdit = (ev: Event) => {
			const target = ev.target as HTMLElement | null;
			if (!target?.closest?.(".metadata-container")) return;
			const file = this.app.workspace.getActiveFile();
			if (file) tasks.history.noteTyped(file.path, true);
		};
		for (const type of ["pointerdown", "keydown"] as const) {
			this.registerDomEvent(document, type, onPropertyEdit, { capture: true });
		}
		this.registerDomEvent(document, "visibilitychange", () => {
			if (document.visibilityState === "hidden") void tasks.history.flush();
		});
		this.registerEvent(this.app.workspace.on("quit", (work) => work.add(() => tasks.history.flush())));
		this.registerView(HOME_VIEW_TYPE, (leaf) => new HomeView(leaf, this.services!));
		this.registerView(TIMELINE_VIEW_TYPE, (leaf) => new TimelineView(leaf, this.services!));
		this.registerView(
			REVIEW_VIEW_TYPE,
			(leaf) => new WeeklyReviewView(leaf, this.services!),
		);
		const cambot = new Cambot(this.app, tasks, taskPanel);
		this.cambot = cambot;
		this.registerView(CAMBOT_VIEW_TYPE, (leaf) => new CambotView(leaf, cambot));
		this.addRibbonIcon("message-circle", "Talk to Cambot", () => void cambot.show());
		this.addCommand({
			id: "talk-to-cambot",
			name: "Talk to Cambot",
			callback: () => void cambot.show(),
		});
		this.addCommand({
			id: "undo-cambot",
			name: "Undo Cambot's last changes",
			callback: () => void cambot.session.undoLast().then((text) => new Notice(text)),
		});
		this.addRibbonIcon("home", "Open homepage", () => void this.openSingleton(HOME_VIEW_TYPE));
		const takeOverEmpty = () => {
			if (!this.services?.settings.getState().homepageInNewTabs) return;
			this.app.workspace.iterateRootLeaves((leaf) => {
				if (leaf.view?.getViewType() === "empty") {
					void leaf.setViewState({ type: HOME_VIEW_TYPE, active: false });
				}
			});
		};
		this.app.workspace.onLayoutReady(() => {
			takeOverEmpty();
			this.registerEvent(this.app.workspace.on("layout-change", takeOverEmpty));
			this.registerEvent(this.app.workspace.on("active-leaf-change", takeOverEmpty));
		});
		taskPanel.setHost({
			open: () => void this.revealTaskView(),
			isOpen: () =>
				this.app.workspace.getLeavesOfType(TASK_VIEW_TYPE).length > 0,
		});

		this.registerEditorExtension(buildTaskEditorExtensions(this.services));
		this.registerEditorExtension(
			buildProjectLinkExtension(tasks, (target, sourcePath, newLeaf) => {
				void this.app.workspace.openLinkText(target, sourcePath, newLeaf);
			}),
		);
		this.registerEditorExtension(buildProjectFrontmatterExtension());
		this.registerEditorExtension(buildTaskLinkExtension(this.services));
		this.registerMarkdownPostProcessor((el, ctx) =>
			processTaskLinks(this.services, el, ctx),
		);
		const clicks = new TaskLinkClicks(this.services, (id) => {
			const file = tasks.getFile(id);
			if (file) void this.app.workspace.getLeaf(false).openFile(file);
		});
		this.register(() => clicks.destroy());
		const capture = { capture: true };
		this.registerDomEvent(document, "mousedown", clicks.onMouseDown, capture);
		this.registerDomEvent(document, "mouseup", clicks.onMouseUp, capture);
		this.registerDomEvent(document, "click", clicks.onClick, capture);
		this.registerDomEvent(document, "dblclick", clicks.onDblClick, capture);
		this.registerDomEvent(document, "touchstart", clicks.onTouchStart, {
			capture: true,
			passive: true,
		});
		this.registerDomEvent(document, "touchend", clicks.onTouchEnd, {
			capture: true,
			passive: false,
		});
		const promoteSelector = ".cm-line.ccb-plain-task .ccb-checkbox";
		const onShiftKey = (ev: KeyboardEvent) => {
			document.body.toggleClass("ccb-shift", ev.shiftKey);
		};
		this.registerDomEvent(document, "keydown", onShiftKey, capture);
		this.registerDomEvent(document, "keyup", onShiftKey, capture);
		this.registerDomEvent(window, "blur", () =>
			document.body.removeClass("ccb-shift"),
		);
		const swallowShift = (ev: MouseEvent) => {
			if (!ev.shiftKey || !this.services.settings.getState().enableTaskNotes) {
				return;
			}
			const target = ev.target as HTMLElement | null;
			const box = target?.closest<HTMLElement>(promoteSelector);
			if (!box) return;
			ev.preventDefault();
			ev.stopPropagation();
			if (ev.type === "click") promoteCheckboxAt(this.services, box);
		};
		for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"] as const) {
			this.registerDomEvent(document, type, swallowShift, capture);
		}
		let iconFrame: number | null = null;
		this.register(
			tasks.subscribe(() => {
				if (iconFrame != null) return;
				iconFrame = window.requestAnimationFrame(() => {
					iconFrame = null;
					refreshTaskIcons(this.services);
				});
			}),
		);
		this.registerMarkdownPostProcessor((el, ctx) =>
			processProjectLinks(tasks, el, ctx),
		);

		this.app.workspace.onLayoutReady(() => {
			tasks.rebuildIndex();
			tasks.history.start();
			this.rerenderPreviews();
			let firstResolve = true;
			this.registerEvent(
				this.app.metadataCache.on("changed", (file, _data, cache) => {
					tasks.onMetadataChanged(file, cache);
					tasks.history.onChanged(file, cache);
				}),
			);
			this.registerEvent(
				this.app.metadataCache.on("resolved", () => {
					tasks.rebuildIndex();
					if (firstResolve) {
						tasks.history.start();
						firstResolve = false;
						this.rerenderPreviews();
						if (tasks.enabled) void tasks.recurrence.dailyPass();
					}
				}),
			);
			this.registerEvent(
				this.app.vault.on("modify", (file) => tasks.onModified(file)),
			);
			this.registerEvent(
				this.app.vault.on("delete", (file) => {
					tasks.onDeleted(file);
					tasks.history.onDeleted(file.path);
				}),
			);
			this.registerEvent(
				this.app.vault.on("rename", (file, oldPath) => {
					tasks.onRenamed();
					tasks.history.onRenamed(file, oldPath);
				}),
			);
			this.registerEvent(
				this.app.vault.on("create", (file) => {
					if (!tasks.enabled || !(file instanceof TFile)) return;
					if (!tasks.isDailyNote(file)) return;
					window.setTimeout(
						() => void tasks.recurrence.onDailyNoteCreated(file),
						1500,
					);
				}),
			);
			window.setTimeout(() => {
				if (tasks.enabled) void tasks.recurrence.dailyPass();
			}, 3000);
			this.registerInterval(
				window.setInterval(() => {
					if (tasks.enabled) tasks.recurrence.tick();
					tasks.history.markSeen();
				}, 60_000),
			);
			const graphIcons = new GraphIcons(this.app, tasks);
			this.register(() => graphIcons.destroy());
			graphIcons.refresh();
			this.registerEvent(
				this.app.workspace.on("layout-change", () => graphIcons.refresh()),
			);
			this.registerEvent(
				this.app.workspace.on("active-leaf-change", () => graphIcons.refresh()),
			);
			this.registerEvent(
				this.app.workspace.on("file-open", () => pages.refreshAll()),
			);
			this.registerEvent(
				this.app.workspace.on("layout-change", () => pages.refreshAll()),
			);
			this.registerEvent(
				this.app.workspace.on("active-leaf-change", () => pages.refreshAll()),
			);
			this.registerEvent(
				this.app.vault.on("rename", () => pages.refreshAll()),
			);
			this.registerEvent(
				this.app.metadataCache.on("changed", (file) => {
					if (file.extension !== "md" || tasks.isTaskNotePath(file.path)) {
						return;
					}
					pages.refreshAll();
					this.onProjectMaybeChanged(file);
				}),
			);
			for (const p of tasks.listProjects()) {
				this.projectIcons.set(p.path, tasks.projectIcon(p));
			}
			pages.refreshAll();
		});

		this.addCommand({
			id: "open-task-panel",
			name: "Open task panel",
			callback: () => void this.revealTaskView(),
		});

		this.addCommand({
			id: "new-task",
			name: "New task",
			callback: () => {
				const active = this.app.workspace.getActiveFile();
				const project =
					active && tasks.isProject(active) ? active : null;
				new NewTaskModal(
					this.app,
					this.services!,
					{ project },
					project ? project.basename : "New task",
				).open();
			},
		});

		this.addCommand({
			id: "open-homepage",
			name: "Open homepage",
			callback: () => void this.openSingleton(HOME_VIEW_TYPE),
		});

		this.addCommand({
			id: "add-note-timeline",
			name: "Add a timeline to this note",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== "md") return false;
				if (!checking) {
					void this.app.vault.read(file).then(async (text) => {
						if (tasks.history.hasBlock(text)) {
							new Notice("This note already has a timeline.");
							return;
						}
						const added = await tasks.history.addBlock(file);
						new Notice(added ? "Timeline added at the end of this note." : "Couldn't add a timeline. Check this note's properties for errors.");
					});
				}
				return true;
			},
		});

		this.addCommand({
			id: "convert-query-blocks",
			name: "Convert query blocks in this note to YAML",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				const tasks = this.services?.tasks;
				if (!file || file.extension !== "md" || !tasks) return false;
				if (checking) return true;
				let result = { converted: 0, skipped: 0 };
				void this.app.vault
					.process(file, (text) => {
						const r = convertBlocksInText<unknown>(text, (lang) =>
							(lang === "projects" ? projectFields(tasks) : taskFields(tasks)) as never,
						);
						result = r;
						return r.text;
					})
					.then(() => {
						new Notice(
							result.converted || result.skipped
								? `Converted ${result.converted} block${result.converted === 1 ? "" : "s"}` +
										(result.skipped ? `, left ${result.skipped} with errors as they were.` : ".")
								: "No old-format query blocks in this note.",
						);
					});
				return true;
			},
		});

		this.addCommand({
			id: "open-day-timeline",
			name: "Open day timeline",
			callback: () => void this.revealTimeline(),
		});

		this.addCommand({
			id: "open-weekly-review",
			name: "Open weekly review",
			callback: () => void this.openSingleton(REVIEW_VIEW_TYPE),
		});

		this.addCommand({
			id: "open-tasks-dashboard",
			name: "Open tasks dashboard",
			callback: () => void this.openTasksView(),
		});

		this.addCommand({
			id: "open-projects-dashboard",
			name: "Open projects dashboard",
			callback: () => void this.openProjectsView(),
		});

		this.addCommand({
			id: "new-project",
			name: "New project",
			callback: () =>
				new ProjectPickerModal(this.app, tasks, null, (file) => {
					if (file) void this.app.workspace.getLeaf(false).openFile(file);
				}).open(),
		});

		this.addCommand({
			id: "set-project-icon",
			name: "Set this project's icon",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || !tasks.isProject(file)) return false;
				if (!checking) {
					new EmojiPickerModal(this.app, tasks.projectIcon(file), (emoji) => {
						void tasks.setProjectIcon(file, emoji);
					}).open();
				}
				return true;
			},
		});

		this.addCommand({
			id: "make-task-note",
			name: "Make this line a task note",
			editorCheckCallback: (checking, editor) => {
				if (!this.services.settings.getState().enableTaskNotes) return false;
				const file = this.app.workspace.getActiveFile();
				if (file && tasks.isTaskNotePath(file.path)) return false;
				const view = (editor as unknown as { cm?: EditorView }).cm;
				if (!view) return false;
				if (!checking) makeTaskNotesAtSelection(this.services, view);
				return true;
			},
		});

		this.addCommand({
			id: "convert-note-to-task",
			name: "Convert this note to a task",
			checkCallback: (checking) => {
				if (!this.services.settings.getState().enableTaskNotes) return false;
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== "md" || tasks.idOf(file)) return false;
				if (tasks.isDailyNote(file)) return false;
				if (!checking) {
					const moved = tasks.isProject(file)
						? tasks.tasksForProject(file).length
						: 0;
					void tasks.convertToTask(file).then(() => {
						pages.refreshAll();
						new Notice(
							moved
								? `${file.basename} is now a task, with ${moved} subtask${moved === 1 ? "" : "s"}.`
								: `${file.basename} is now a task.`,
						);
					});
				}
				return true;
			},
		});

		this.addCommand({
			id: "convert-note-to-project",
			name: "Convert this note to a project",
			checkCallback: (checking) => {
				if (!this.services.settings.getState().enableTaskNotes) return false;
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== "md" || tasks.isProject(file)) return false;
				if (tasks.isDailyNote(file)) return false;
				if (!checking) {
					const moved = tasks.idOf(file) ? tasks.subtasksOf(file).length : 0;
					void tasks.convertToProject(file).then(() => {
						pages.refreshAll();
						new Notice(
							moved
								? `${file.basename} is now a project, with ${moved} task${moved === 1 ? "" : "s"}.`
								: `${file.basename} is now a project.`,
						);
					});
				}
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

	private async openSingleton(type: string): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(type)[0];
		const leaf = existing ?? this.app.workspace.getLeaf("tab");
		if (!existing) await leaf.setViewState({ type, active: true });
		void this.app.workspace.revealLeaf(leaf);
	}

	private async openTasksView(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(TASKS_VIEW_TYPE)[0];
		const leaf = existing ?? this.app.workspace.getLeaf("tab");
		if (!existing) await leaf.setViewState({ type: TASKS_VIEW_TYPE, active: true });
		void this.app.workspace.revealLeaf(leaf);
	}

	private async openProjectsView(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(PROJECTS_VIEW_TYPE)[0];
		const leaf = existing ?? this.app.workspace.getLeaf("tab");
		if (!existing) await leaf.setViewState({ type: PROJECTS_VIEW_TYPE, active: true });
		void this.app.workspace.revealLeaf(leaf);
	}

	private onProjectMaybeChanged(file: TFile): void {
		const { tasks } = this.services;
		const icon = tasks.isProject(file) ? tasks.projectIcon(file) : null;
		const before = this.projectIcons.get(file.path);
		if (icon === null && before === undefined) return;
		if (icon === before) return;
		if (icon === null) this.projectIcons.delete(file.path);
		else this.projectIcons.set(file.path, icon);
		this.app.workspace.iterateAllLeaves((leaf) => {
			const view = leaf.view;
			if (!(view instanceof MarkdownView)) return;
			const cm = (view.editor as unknown as { cm?: EditorView }).cm;
			cm?.dispatch({ effects: refreshProjectLinks.of(null) });
			if (view.getMode() === "preview") view.previewMode.rerender(true);
		});
	}

	private async revealTimeline(): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(TIMELINE_VIEW_TYPE)[0];
		if (!leaf) {
			const right = workspace.getRightLeaf(false);
			if (!right) return;
			await right.setViewState({ type: TIMELINE_VIEW_TYPE, active: true });
			leaf = right;
		}
		await workspace.revealLeaf(leaf);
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
					editor.setLine(i, tasks.linkLine(line, id));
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
					return tasks.linkLine(line, id);
				})
				.join("\n"),
		);
	}
}
