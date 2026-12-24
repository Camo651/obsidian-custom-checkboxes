import { plainTitle } from "../../tasks/taskLine";
import { useMemo, useState } from "react";
import type { TFile } from "obsidian";
import { useApp, useServices, useTaskNotes, useTaskPanel } from "../contexts";
import { useSettings, useVariantMap } from "../hooks/useSettings";
import type { TaskSnapshot } from "../../tasks/TaskNoteService";
import { type FieldDef, type ListQuery, isoDay, queryDay } from "../../lists/listQuery";
import {
	type ProjectItem,
	projectFields,
	taskFields,
	taskTitle,
} from "../../lists/fields";
import { asString, TaskStatusIcon, useTasksVersion } from "./TaskPanel";
import { formatDay, formatDayShort, isPast } from "./DatePicker";
import { formatEstimate, readEstimate } from "../../tasks/estimate";
import { ProjectIcon } from "./ProjectChip";
import { Icon } from "./Props";
import { ListView } from "./ListView";
import { type OpenProject, ProjectRowBody } from "./ProjectTree";
import { NameModal } from "../../obsidian/pickers";
import { NewTaskModal } from "../../obsidian/newTaskModal";
import { type QuickEditAt, taskMenuEntries, useQuickEditTrigger } from "./TaskQuickEdit";
import { CascadeMenu } from "./CascadeMenu";
import { DragMenu } from "./DragMenu";

export function useTaskHoldMenu(snap: TaskSnapshot) {
	const app = useApp();
	const tasks = useTaskNotes();
	const panel = useTaskPanel();
	const settings = useSettings();
	const [at, setAt] = useState<(QuickEditAt & { drag: boolean; mouse: boolean }) | null>(null);
	const hold = useQuickEditTrigger((pos, drag, mouse) => setAt({ ...pos, drag, mouse }));
	const id = snap.id;
	let menu = null;
	if (at) {
		const entries = taskMenuEntries({
			app,
			tasks,
			settings,
			snap,
			showPanel: () => panel.show(id),
			clearPanelIf: () => {
				if (panel.getCurrent()?.id === id) panel.set(null);
			},
		});
		const Menu = at.mouse ? CascadeMenu : DragMenu;
		menu = (
			<Menu
				x={at.x}
				y={at.y}
				dragMode={at.drag}
				onClose={() => setAt(null)}
				entries={entries}
			/>
		);
	}
	return {
		handlers: hold.handlers,
		open: at != null,
		menu,
		consumeClick: () => {
			if (!hold.fired.current) return false;
			hold.fired.current = false;
			return true;
		},
	};
}

export function TaskListRow({
	snap,
	showProject,
	hideDate = null,
}: {
	snap: TaskSnapshot;
	showProject: boolean;
	hideDate?: string | null;
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	const panel = useTaskPanel();
	const variantMap = useVariantMap();
	const fm = snap.frontmatter;
	const id = snap.id;
	const char = tasks.charOfTask(snap);
	const closed = variantMap.get(char)?.completed ?? false;
	const scheduled = asString(fm.scheduled).slice(0, 10);
	const completeBy = (asString(fm.completeBy) || asString(fm.due)).slice(0, 10);
	const estimate = readEstimate(fm.estimate);
	const project = showProject
		? tasks.resolveProject(fm.project, snap.file.path)
		: null;
	const parent = tasks.parentTaskOf(id);
	const hold = useTaskHoldMenu(snap);
	const menu = hold.open;
	const parentTitle = parent ? plainTitle(parent.title) || parent.file.basename : null;
	return (
		<div
			className={"ccb-list-task" + (closed ? " is-closed" : "") + (snap.instance?.planned ? " is-planned" : "") + (menu ? " is-editing" : "")}
			{...hold.handlers}
			onClick={(ev) => {
				if (hold.consumeClick()) return;
				if ((ev.target as Element).closest(".ccb-status-icon, .ccb-list-task-project")) return;
				if (ev.metaKey || ev.ctrlKey) {
					void app.workspace.getLeaf("tab").openFile(snap.file);
					return;
				}
				panel.show(id);
			}}
			onDoubleClick={(ev) => {
				if (menu || (ev.target as Element).closest(".ccb-status-icon")) return;
				void app.workspace.getLeaf(false).openFile(snap.file);
			}}
		>
			<TaskStatusIcon snap={snap} />
			<div className="ccb-list-task-main">
			{parentTitle && (
				<span className="ccb-list-task-parent" title={`Subtask of ${parentTitle}`}>
					<Icon name="corner-left-up" />
					<span className="ccb-list-task-parent-name">{parentTitle}</span>
				</span>
			)}
			<div className="ccb-list-task-line">
			<span className="ccb-list-task-title">{taskTitle(tasks, snap)}</span>
			<span className="ccb-list-task-metas">
			{project && (
				<span
					className="ccb-list-task-project"
					onClick={() => void app.workspace.getLeaf(false).openFile(project)}
				>
					<ProjectIcon file={project} />
					{project.basename}
				</span>
			)}
			{scheduled && scheduled !== hideDate && (
				<span className="ccb-list-task-meta" title={`Scheduled ${formatDay(scheduled)}`}>
					<Icon name="calendar" />
					{formatDayShort(scheduled)}
				</span>
			)}
			{estimate != null && (
				<span className="ccb-list-task-meta" title={`Estimate: ${estimate} h`}>
					<Icon name="timer" />
					{formatEstimate(estimate)}
				</span>
			)}
			{completeBy && (
				<span
					className={"ccb-list-task-meta" + (isPast(completeBy) && !closed ? " is-warn" : "")}
					title={`Complete by ${formatDay(completeBy)}`}
				>
					<Icon name="flag" />
					{formatDayShort(completeBy)}
				</span>
			)}
			</span>
			</div>
			</div>
			{hold.menu}
		</div>
	);
}

function searchTask(tasks: ReturnType<typeof useTaskNotes>) {
	return (t: TaskSnapshot) =>
		`${taskTitle(tasks, t)} ${asString(t.frontmatter.project)} ${t.file.basename}`;
}

export function useTaskItems(day: string | null): {
	items: TaskSnapshot[];
	fields: FieldDef<TaskSnapshot>[];
	search: (t: TaskSnapshot) => string;
} {
	const tasks = useTaskNotes();
	useSettings();
	const version = useTasksVersion();
	const today = isoDay(new Date());
	const items = useMemo(() => tasks.tasksForList(day), [tasks, version, day, today]);
	const fields = useMemo(() => taskFields(tasks), [tasks, version]);
	const search = useMemo(() => searchTask(tasks), [tasks, version]);
	return { items, fields, search };
}

export const DEFAULT_TASKS_QUERY: ListQuery = {
	filters: [{ field: "state", op: "is", value: "open" }],
	sort: [
		{ field: "status", desc: false },
		{ field: "scheduled", desc: false },
	],
	group: "project",
	search: "",
	limit: null,
};

export function TaskList({
	query,
	onQueryChange,
	noteDate = null,
	toolbar = true,
	newTask,
	compact = true,
	title,
}: {
	query: ListQuery;
	onQueryChange?: (q: ListQuery) => void;
	noteDate?: string | null;
	toolbar?: boolean;
	newTask?: { project?: TFile | null; scheduled?: string | null } | null;
	compact?: boolean;
	title?: string;
}) {
	const services = useServices();
	const all = useTaskItems(queryDay(query, { today: isoDay(new Date()), noteDate }));
	const { items, fields, search } = all;
	const groupedByProject = query.group === "project";
	const newButton = newTask ? (
		<button
			className="ccb-list-btn ccb-list-new"
			onClick={() =>
				new NewTaskModal(
					services.app,
					services,
					{ project: newTask.project ?? null, scheduled: newTask.scheduled ?? null },
					title ?? "New task",
				).open()
			}
		>
			<Icon name="plus" />
			New task
		</button>
	) : null;
	const list = (
		<ListView
			items={items}
			fields={fields}
			query={query}
			onQueryChange={onQueryChange}
			noteDate={noteDate}
			searchText={search}
			rowKey={(t) => t.file.path}
			renderRow={(t) => (
				<TaskListRow snap={t} showProject={!groupedByProject} hideDate={noteDate ?? null} />
			)}
			noun={["task", "tasks"]}
			toolbar={toolbar}
			compact={compact}
			actions={newButton}
			empty="No tasks match."
		/>
	);
	if (toolbar || !newTask) return list;
	return (
		<>
			{list}
			<div
				className="ccb-list-add"
				onClick={() =>
					new NewTaskModal(
						services.app,
						services,
						{ project: newTask.project ?? null, scheduled: newTask.scheduled ?? null },
						title ?? "New task",
					).open()
				}
			>
				<Icon name="plus" />
				New task
			</div>
		</>
	);
}

export function TasksDashboard({
	initial,
	onQueryChange,
}: {
	initial: ListQuery;
	onQueryChange: (q: ListQuery) => void;
}) {
	const [query, setQuery] = useState(initial);
	return (
		<div className="ccb-projects-dashboard ccb-tasks-dashboard">
			<div className="ccb-projects-dash-title">Tasks</div>
			<TaskList
				query={query}
				onQueryChange={(q) => {
					setQuery(q);
					onQueryChange(q);
				}}
				newTask={{}}
			/>
		</div>
	);
}

export const DEFAULT_PROJECTS_QUERY: ListQuery = {
	filters: [{ field: "status", op: "does not contain", value: "dropped, done, idea" }],
	sort: [
		{ field: "status", desc: false },
		{ field: "name", desc: false },
	],
	group: "hierarchy",
	search: "",
	limit: null,
};

export function ProjectList({
	query,
	onQueryChange,
	open,
	toolbar = true,
	parent = null,
}: {
	query: ListQuery;
	onQueryChange?: (q: ListQuery) => void;
	open: OpenProject;
	toolbar?: boolean;
	parent?: TFile | null;
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	useSettings();
	const version = useTasksVersion();
	const items = useMemo<ProjectItem[]>(
		() =>
			tasks.listProjects().map((file) => ({ file, fm: tasks.projectFields(file) })),
		[tasks, version],
	);
	const byPath = useMemo(() => new Map(items.map((p) => [p.file.path, p])), [items]);
	const fields = useMemo(() => projectFields(tasks), [tasks, version]);
	const parentOf = useMemo(
		() => (p: ProjectItem) => {
			const f = tasks.resolveProject(p.fm.parent, p.file.path);
			return f ? (byPath.get(f.path) ?? null) : null;
		},
		[tasks, byPath],
	);
	const create = () =>
		new NameModal(app, "New project", "Project name", (name) => {
			void tasks.createProject(name, { parent }).then((file) => open(file, false));
		}).open();
	return (
		<ListView
			items={items}
			fields={fields}
			query={query}
			onQueryChange={onQueryChange}
			searchText={(p) => p.file.basename}
			rowKey={(p) => p.file.path}
			parentOf={parentOf}
			renderRow={(p, _depth, dim) => (
				<div
					className={
						"ccb-tree-row ccb-list-project" +
						(["done", "dropped"].includes(asString(p.fm.status)) ? " is-finished" : "") +
						(dim ? " is-context" : "")
					}
				>
					<ProjectRowBody file={p.file} open={open} />
				</div>
			)}
			noun={["project", "projects"]}
			toolbar={toolbar}
			actions={
				<button className="mod-cta ccb-tree-new" onClick={create}>
					<Icon name="plus" />
					New project
				</button>
			}
			empty="No projects match."
		/>
	);
}

export function ProjectsListDashboard({
	initial,
	onQueryChange,
	onOpen,
}: {
	initial: ListQuery;
	onQueryChange: (q: ListQuery) => void;
	onOpen: OpenProject;
}) {
	const tasks = useTaskNotes();
	useTasksVersion();
	const [query, setQuery] = useState(initial);
	const linked = tasks
		.allTasks()
		.filter((t) => tasks.resolveProject(t.frontmatter.project, t.file.path)).length;
	return (
		<div className="ccb-projects-dashboard">
			<div className="ccb-projects-dash-title">Projects</div>
			<div className="ccb-task-muted ccb-projects-dash-sub">
				{tasks.listProjects().length} projects · {linked} tasks linked to a project
			</div>
			<ProjectList
				query={query}
				onQueryChange={(q) => {
					setQuery(q);
					onQueryChange(q);
				}}
				open={onOpen}
			/>
		</div>
	);
}
