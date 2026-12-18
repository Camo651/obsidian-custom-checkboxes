import { type App, FuzzySuggestModal, TFile } from "obsidian";
import type { TaskNoteService, TaskSnapshot } from "../tasks/TaskNoteService";
import { plainTitle } from "../tasks/taskLine";

export class TaskPickerModal extends FuzzySuggestModal<TaskSnapshot> {
	constructor(
		app: App,
		private tasks: TaskNoteService,
		private exclude: Set<string>,
		private onPick: (task: TaskSnapshot) => void,
	) {
		super(app);
		this.setPlaceholder("Pick the task that blocks this one");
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

export class ProjectPickerModal extends FuzzySuggestModal<TFile | string> {
	constructor(
		app: App,
		private tasks: TaskNoteService,
		private exclude: TFile | null,
		private onPick: (project: TFile) => void,
	) {
		super(app);
		this.setPlaceholder("Pick a project, or type a new project's name");
	}

	getItems(): (TFile | string)[] {
		const items: (TFile | string)[] = this.tasks
			.listProjects()
			.filter((p) => p !== this.exclude);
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

	getItemText(item: TFile | string): string {
		return item instanceof TFile ? item.basename : `New project: ${item}`;
	}

	onChooseItem(item: TFile | string): void {
		if (item instanceof TFile) {
			this.onPick(item);
			return;
		}
		void this.tasks.createProject(item).then((file) => this.onPick(file));
	}
}
