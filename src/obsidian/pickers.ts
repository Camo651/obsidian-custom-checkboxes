import { type App, type FuzzyMatch, FuzzySuggestModal, Modal, setIcon, TFile } from "obsidian";
import { fillProjectIcon } from "./projectLinks";
import type { TaskNoteService, TaskSnapshot } from "../tasks/TaskNoteService";
import { plainTitle } from "../tasks/taskLine";

export class TaskPickerModal extends FuzzySuggestModal<TaskSnapshot> {
	constructor(
		app: App,
		private tasks: TaskNoteService,
		private exclude: Set<string>,
		private onPick: (task: TaskSnapshot) => void,
		placeholder = "Pick the task that blocks this one",
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}

	getItems(): TaskSnapshot[] {
		const variants = this.tasks.variants();
		return this.tasks
			.allTasks()
			.filter((t) => !this.exclude.has(t.id))
			.sort((a, b) => {
				const done = (t: TaskSnapshot) =>
					variants.find(
						(v) => v.character === this.tasks.charOf(t.frontmatter),
					)?.completed
						? 1
						: 0;
				return done(a) - done(b);
			});
	}

	getItemText(item: TaskSnapshot): string {
		const status = String(item.frontmatter.status ?? "open");
		return `${plainTitle(String(item.frontmatter.title ?? item.file.basename))}  ·  ${status}`;
	}

	onChooseItem(item: TaskSnapshot): void {
		this.onPick(item);
	}
}

const NO_PROJECT = Symbol("no-project");
type ProjectItem = TFile | string | typeof NO_PROJECT;

export class ProjectPickerModal extends FuzzySuggestModal<ProjectItem> {
	constructor(
		app: App,
		private tasks: TaskNoteService,
		private exclude: TFile | null,
		private onPick: (project: TFile | null) => void,
		private noneLabel: string | null = null,
	) {
		super(app);
		this.setPlaceholder("Pick a project, or type a new project's name");
	}

	getItems(): ProjectItem[] {
		const items: ProjectItem[] = [];
		if (this.noneLabel) items.push(NO_PROJECT);
		items.push(...this.tasks.listProjects().filter((p) => p !== this.exclude));
		const query = this.inputEl.value.trim();
		if (
			query &&
			!items.some(
				(p) =>
					p instanceof TFile &&
					p.basename.toLowerCase() === query.toLowerCase(),
			)
		) {
			items.push(query);
		}
		return items;
	}

	getItemText(item: ProjectItem): string {
		if (item === NO_PROJECT) return this.noneLabel ?? "";
		return item instanceof TFile ? item.basename : `New project: ${item}`;
	}

	renderSuggestion(match: FuzzyMatch<ProjectItem>, el: HTMLElement): void {
		const item = match.item;
		el.addClass("ccb-project-suggestion");
		const icon = el.createSpan({ cls: "ccb-project-link-icon" });
		const name = el.createSpan({ cls: "ccb-project-suggestion-name" });
		if (item === NO_PROJECT) {
			setIcon(icon, "circle-off");
			icon.addClass("is-default");
			name.setText(this.noneLabel ?? "");
			el.addClass("is-none");
			return;
		}
		if (!(item instanceof TFile)) {
			setIcon(icon, "plus");
			icon.addClass("is-default");
			name.setText(`New project: ${item}`);
			return;
		}
		fillProjectIcon(icon, this.tasks.projectIcon(item));
		name.setText(item.basename);
		const status = String(this.tasks.projectFields(item).status ?? "active");
		const pill = el.createSpan({ cls: `ccb-project-status is-${status}` });
		pill.createSpan({ cls: "ccb-project-status-dot" });
		pill.createSpan({ text: status[0].toUpperCase() + status.slice(1) });
	}

	onChooseItem(item: ProjectItem): void {
		if (item === NO_PROJECT) {
			this.onPick(null);
			return;
		}
		if (item instanceof TFile) {
			this.onPick(item);
			return;
		}
		void this.tasks.createProject(item).then((file) => this.onPick(file));
	}
}

export class NameModal extends Modal {
	constructor(
		app: App,
		private heading: string,
		private placeholder: string,
		private onSubmit: (name: string) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText(this.heading);
		const input = this.contentEl.createEl("input", {
			type: "text",
			cls: "ccb-name-input",
			attr: { placeholder: this.placeholder },
		});
		const row = this.contentEl.createDiv({ cls: "modal-button-container" });
		const ok = row.createEl("button", { text: "Create", cls: "mod-cta" });
		const submit = () => {
			const name = input.value.trim();
			if (!name) return;
			this.close();
			this.onSubmit(name);
		};
		ok.addEventListener("click", submit);
		input.addEventListener("keydown", (ev) => {
			if (ev.key !== "Enter" || ev.isComposing) return;
			ev.preventDefault();
			ev.stopPropagation();
			submit();
		});
		window.setTimeout(() => input.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export class ConfirmModal extends Modal {
	constructor(
		app: App,
		private heading: string,
		private message: string,
		private confirmLabel: string,
		private onConfirm: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText(this.heading);
		this.contentEl.createEl("p", { text: this.message });
		const row = this.contentEl.createDiv({ cls: "modal-button-container" });
		const ok = row.createEl("button", {
			text: this.confirmLabel,
			cls: "mod-warning",
		});
		const cancel = row.createEl("button", { text: "Cancel" });
		ok.addEventListener("click", () => {
			this.close();
			this.onConfirm();
		});
		cancel.addEventListener("click", () => this.close());
		window.setTimeout(() => cancel.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
