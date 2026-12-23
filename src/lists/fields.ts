import type { TFile } from "obsidian";
import type { TaskNoteService, TaskSnapshot } from "../tasks/TaskNoteService";
import { isRecurring, parseSeries } from "../tasks/recurrence";
import { plainTitle } from "../tasks/taskLine";
import { formatEstimate, readEstimate } from "../tasks/estimate";
import { focusLabel, readFocus } from "../tasks/focus";
import type { FieldDef, FieldValue } from "./listQuery";

export const GROUP_ORDER = "p/! ?>vs+x-";
const PROJECT_STATUS_ORDER = ["active", "planned", "idea", "paused", "done", "dropped"];

function str(v: unknown): string {
	if (v == null) return "";
	if (Array.isArray(v)) return v.map(str).join(", ");
	return String(v).trim();
}

function day(v: unknown): string | null {
	const m = /^(\d{4}-\d{2}-\d{2})/.exec(str(v));
	return m ? m[1] : null;
}

function charRank(v: FieldValue): number {
	const c = v == null || v === "" ? " " : String(v);
	const i = GROUP_ORDER.indexOf(c);
	return i >= 0 ? i : GROUP_ORDER.indexOf(" ") + 0.5;
}

export function taskTitle(tasks: TaskNoteService, t: TaskSnapshot): string {
	return plainTitle(str(t.frontmatter.title)) || t.file.basename;
}

export function taskFields(tasks: TaskNoteService): FieldDef<TaskSnapshot>[] {
	const variantName = (c: string) =>
		c.trim() === ""
			? "Open"
			: tasks.variants().find((v) => v.character === c)?.name || c;
	const isClosed = (t: TaskSnapshot) => {
		const c = tasks.charOf(t.frontmatter);
		return tasks.variants().find((v) => v.character === c)?.completed ?? false;
	};
	const project = (t: TaskSnapshot): TFile | null =>
		tasks.resolveProject(t.frontmatter.project, t.file.path);
	const parent = (t: TaskSnapshot) => tasks.parentTaskOf(t.id);
	return [
		{
			key: "title",
			label: "Title",
			icon: "text",
			type: "text",
			aliases: ["name"],
			get: (t) => taskTitle(tasks, t),
			groupable: false,
		},
		{
			key: "status",
			label: "Status",
			icon: "circle-dot",
			type: "text",
			get: (t) => tasks.charOf(t.frontmatter) || " ",
			values: (t) => {
				const c = tasks.charOf(t.frontmatter);
				return [str(t.frontmatter.status) || "open", variantName(c), c || " "];
			},
			rank: charRank,
			groupLabel: (v) => variantName(String(v ?? "")),
			options: () => [
				"Open",
				...tasks
					.variants()
					.filter((v) => v.character.trim() !== "" && v.name && v.name !== "Open")
					.map((v) => v.name),
			],
		},
		{
			key: "state",
			label: "State",
			icon: "circle-check",
			type: "text",
			aliases: ["done", "completed?"],
			get: (t) => (isClosed(t) ? "closed" : "open"),
			values: (t) => (isClosed(t) ? ["closed", "done"] : ["open", "not done"]),
			rank: (v) => (v === "open" ? 0 : 1),
			groupLabel: (v) => (v === "open" ? "Open" : "Closed"),
			options: () => ["open", "closed"],
		},
		{
			key: "project",
			label: "Project",
			icon: "folder-kanban",
			type: "text",
			get: (t) => project(t)?.basename ?? null,
			values: (t) => {
				const p = project(t);
				return p ? [p.basename, p.path.replace(/\.md$/, "")] : [];
			},
			groupLabel: (v) => (v ? String(v) : "No project"),
			options: () => tasks.listProjects().map((p) => p.basename),
		},
		{
			key: "scheduled",
			label: "Scheduled",
			icon: "calendar",
			type: "date",
			aliases: ["date", "day"],
			get: (t) => day(t.frontmatter.scheduled),
		},
		{
			key: "notBefore",
			label: "Can't start before",
			icon: "hourglass",
			type: "date",
			aliases: ["start", "starts", "not before"],
			get: (t) => day(t.frontmatter.notBefore),
		},
		{
			key: "completeBy",
			label: "Complete by",
			icon: "flag",
			type: "date",
			aliases: ["due", "deadline"],
			get: (t) => day(t.frontmatter.completeBy) ?? day(t.frontmatter.due),
		},
		{
			key: "estimate",
			label: "Estimate (hours)",
			icon: "timer",
			type: "number",
			aliases: ["time", "hours", "duration"],
			get: (t) => readEstimate(t.frontmatter.estimate),
			groupLabel: (v) => (typeof v === "number" ? formatEstimate(v) : "No estimate"),
		},
		{
			key: "focus",
			label: "Focus",
			icon: "brain",
			type: "text",
			get: (t) => focusLabel(readFocus(t.frontmatter.focus)),
			options: () => ["Full", "Partial", "Background"],
		},
		{
			key: "created",
			label: "Created",
			icon: "clock",
			type: "date",
			get: (t) => day(t.frontmatter.dateCreated),
		},
		{
			key: "completed",
			label: "Completed",
			icon: "circle-check",
			type: "date",
			aliases: ["completed date", "done date"],
			get: (t) => day(t.frontmatter.completedDate),
		},
		{
			key: "parent",
			label: "Parent task",
			icon: "corner-left-up",
			type: "text",
			aliases: ["parent"],
			get: (t) => {
				const p = parent(t);
				return p ? plainTitle(p.title) || p.file.basename : null;
			},
			groupLabel: (v) => (v ? String(v) : "No parent task"),
		},
		{
			key: "blocked",
			label: "Blocked",
			icon: "octagon-alert",
			type: "text",
			get: (t) => {
				if (isClosed(t)) return "no";
				const closed = new Set(
					tasks.variants().filter((v) => v.completed).map((v) => v.character),
				);
				return tasks.blockersOf(t.id).some((b) => !closed.has(b.char)) ? "yes" : "no";
			},
			groupLabel: (v) => (v === "yes" ? "Blocked" : "Not blocked"),
			options: () => ["yes", "no"],
		},
		{
			key: "repeats",
			label: "Repeats",
			icon: "repeat",
			type: "text",
			aliases: ["recurring"],
			get: (t) => (isRecurring(t.frontmatter) && parseSeries(t.frontmatter) ? "yes" : "no"),
			groupLabel: (v) => (v === "yes" ? "Repeating" : "One-off"),
			options: () => ["yes", "no"],
		},
		{
			key: "context",
			label: "Context",
			icon: "history",
			type: "text",
			get: (t) => str(t.frontmatter.context) || null,
			values: (t) =>
				Array.isArray(t.frontmatter.context)
					? t.frontmatter.context.map(str)
					: str(t.frontmatter.context)
						? [str(t.frontmatter.context)]
						: [],
		},
		{
			key: "folder",
			label: "File",
			icon: "file",
			type: "text",
			aliases: ["path"],
			get: (t) => t.file.path,
			groupable: false,
		},
	];
}

export interface ProjectItem {
	file: TFile;
	fm: Record<string, unknown>;
}

export function projectFields(tasks: TaskNoteService): FieldDef<ProjectItem>[] {
	const parent = (p: ProjectItem) => tasks.resolveProject(p.fm.parent, p.file.path);
	return [
		{
			key: "name",
			label: "Name",
			icon: "text",
			type: "text",
			aliases: ["title"],
			get: (p) => p.file.basename,
			groupable: false,
		},
		{
			key: "status",
			label: "Status",
			icon: "circle-dot",
			type: "text",
			get: (p) => str(p.fm.status) || "active",
			rank: (v) => {
				const i = PROJECT_STATUS_ORDER.indexOf(String(v));
				return i >= 0 ? i : 3.5;
			},
			groupLabel: (v) => {
				const s = String(v ?? "");
				return s ? s[0].toUpperCase() + s.slice(1) : "Active";
			},
			options: () => PROJECT_STATUS_ORDER,
		},
		{
			key: "parent",
			label: "Parent project",
			icon: "corner-left-up",
			type: "text",
			aliases: ["parent", "part of"],
			get: (p) => parent(p)?.basename ?? null,
			groupLabel: (v) => (v ? String(v) : "Top level"),
			options: () => tasks.listProjects().map((p) => p.basename),
		},
		{
			key: "completeBy",
			label: "Complete by",
			icon: "flag",
			type: "date",
			aliases: ["due", "deadline"],
			get: (p) => day(p.fm.completeBy),
		},
		{
			key: "tasks",
			label: "Tasks",
			icon: "list-checks",
			type: "number",
			get: (p) => tasks.projectStats(p.file).total,
			groupable: false,
		},
		{
			key: "open",
			label: "Open tasks",
			icon: "circle",
			type: "number",
			get: (p) => {
				const s = tasks.projectStats(p.file);
				return s.total - s.closed;
			},
			groupable: false,
		},
		{
			key: "progress",
			label: "Progress",
			icon: "percent",
			type: "number",
			get: (p) => {
				const s = tasks.projectStats(p.file);
				return s.total ? Math.round((s.closed / s.total) * 100) : 0;
			},
			groupable: false,
		},
		{
			key: "overdue",
			label: "Overdue tasks",
			icon: "alarm-clock",
			type: "number",
			aliases: ["late"],
			get: (p) => tasks.projectStats(p.file).overdue,
			groupable: false,
		},
	];
}
