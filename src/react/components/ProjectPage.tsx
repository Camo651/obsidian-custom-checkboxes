import {
	type ReactNode,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { type Component, setIcon, type TFile } from "obsidian";
import { useApp, useTaskNotes, useTaskPanel } from "../contexts";
import { useSettings, useVariantMap } from "../hooks/useSettings";
import { CheckboxIcon } from "./CheckboxIcon";
import { DatePicker, formatDay, isPast } from "./DatePicker";
import {
	asString,
	linkLabel,
	RenderedText,
	StatusIcon,
	useTasksVersion,
} from "./TaskPanel";
import { ProjectChip, ProjectIcon } from "./ProjectChip";
import { plainTitle } from "../../tasks/taskLine";
import {
	PROJECT_STATUSES,
	type TaskSnapshot,
} from "../../tasks/TaskNoteService";
import { ProjectPickerModal } from "../../obsidian/pickers";
import { EmojiPickerModal } from "../../obsidian/emojiPicker";

export type ProjectTab = "overview" | "tasks";

export class ProjectPageState {
	tab: ProjectTab = "overview";
	showRawProperties = false;
	private listeners = new Set<() => void>();
	private version = 0;

	getVersion = (): number => this.version;

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	update(patch: Partial<Pick<ProjectPageState, "tab" | "showRawProperties">>) {
		Object.assign(this, patch);
		this.version++;
		this.listeners.forEach((l) => l());
	}
}

const PAGE_KEYS = new Set([
	"type",
	"status",
	"icon",
	"parent",
	"completeBy",
	"tags",
	"dateCreated",
	"kind",
	"aliases",
	"cssclasses",
	"position",
]);

const GROUP_ORDER = "p/! ?>vs+x-";
const COLLAPSED_BY_DEFAULT = new Set(["x", "-"]);

function groupRank(char: string): number {
	const c = char === "" ? " " : char;
	const i = GROUP_ORDER.indexOf(c);
	return i >= 0 ? i : GROUP_ORDER.indexOf(" ") + 0.5;
}

function Icon({ name, className }: { name: string; className?: string }) {
	const ref = useRef<HTMLSpanElement | null>(null);
	useEffect(() => {
		if (ref.current) setIcon(ref.current, name);
	}, [name]);
	return <span ref={ref} className={"ccb-icon " + (className ?? "")} />;
}

function PageTitle({ file }: { file: TFile }) {
	const app = useApp();
	const tasks = useTaskNotes();
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(file.basename);
	useEffect(() => setDraft(file.basename), [file.basename]);
	const icon = tasks.projectIcon(file);
	const pickIcon = () =>
		new EmojiPickerModal(app, icon, (emoji) => {
			void tasks.setProjectIcon(file, emoji);
		}).open();
	const commit = () => {
		setEditing(false);
		const name = draft.replace(/[\\/:*?"<>|#^[\]]/g, "").trim();
		if (!name || name === file.basename) {
			setDraft(file.basename);
			return;
		}
		const dir = file.parent?.path && file.parent.path !== "/" ? file.parent.path + "/" : "";
		void app.fileManager.renameFile(file, `${dir}${name}.${file.extension}`);
	};
	return (
		<div className="ccb-project-title-row">
			<button
				className={"ccb-project-icon-btn" + (icon ? "" : " is-empty")}
				aria-label={icon ? "Change icon" : "Add an icon"}
				onClick={pickIcon}
			>
				{icon || <Icon name="smile-plus" />}
			</button>
			{editing ? (
				<input
					className="ccb-project-title is-editing"
					value={draft}
					autoFocus
					onChange={(e) => setDraft(e.target.value)}
					onBlur={commit}
					onKeyDown={(e) => {
						if (e.key === "Enter") (e.target as HTMLInputElement).blur();
						if (e.key === "Escape") {
							setDraft(file.basename);
							setEditing(false);
						}
					}}
				/>
			) : (
				<div className="ccb-project-title" onClick={() => setEditing(true)}>
					{file.basename}
				</div>
			)}
		</div>
	);
}

function Tabs({
	state,
	taskCount,
}: {
	state: ProjectPageState;
	taskCount: number;
}) {
	const tab = (id: ProjectTab, label: string, icon: string, count?: number) => (
		<button
			className={"ccb-project-tab" + (state.tab === id ? " is-active" : "")}
			onClick={() => state.update({ tab: id })}
		>
			<Icon name={icon} />
			<span>{label}</span>
			{count != null && <span className="ccb-project-tab-count">{count}</span>}
		</button>
	);
	return (
		<div className="ccb-project-tabs" role="tablist">
			{tab("overview", "Overview", "file-text")}
			{tab("tasks", "Tasks", "list-checks", taskCount)}
		</div>
	);
}

function Prop({ label, icon, children }: { label: string; icon: string; children: ReactNode }) {
	return (
		<div className="ccb-project-prop">
			<div className="ccb-project-prop-label">
				<Icon name={icon} />
				<span>{label}</span>
			</div>
			<div className="ccb-project-prop-value">{children}</div>
		</div>
	);
}

function Overview({
	file,
	state,
	component,
	all,
}: {
	file: TFile;
	state: ProjectPageState;
	component: Component;
	all: TaskSnapshot[];
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	const variantMap = useVariantMap();
	const fm = tasks.projectFields(file);
	const status = asString(fm.status) || "active";
	const completeBy = asString(fm.completeBy);
	const parent = tasks.resolveLink(fm.parent, file.path);
	const subs = tasks.subprojects(file);
	const set = (key: string, value: unknown) =>
		void tasks.setFrontmatter(file, key, value);
	const closed = all.filter(
		(t) => variantMap.get(tasks.charOf(t.frontmatter))?.completed ?? false,
	).length;
	const pct = all.length ? Math.round((closed / all.length) * 100) : 0;
	const extras = Object.keys(fm).filter((k) => !PAGE_KEYS.has(k));
	const done = status === "done" || status === "dropped";

	return (
		<div className="ccb-project-props">
			<Prop label="Status" icon="circle-dot">
				<span className={`ccb-project-status is-${status}`}>
					<span className="ccb-project-status-dot" />
					<select
						className="ccb-project-status-select"
						value={status}
						onChange={(e) => set("status", e.target.value)}
					>
						{PROJECT_STATUSES.concat(
							PROJECT_STATUSES.includes(status) ? [] : [status],
						).map((s) => (
							<option key={s} value={s}>
								{s[0].toUpperCase() + s.slice(1)}
							</option>
						))}
					</select>
				</span>
			</Prop>
			<Prop label="Complete by" icon="flag">
				<DatePicker
					value={completeBy}
					placeholder="No deadline"
					tone={completeBy && isPast(completeBy) && !done ? "warn" : "normal"}
					onChange={(d) => set("completeBy", d)}
				/>
			</Prop>
			<Prop label="Part of" icon="folder-tree">
				<span className="ccb-task-inline">
					{parent && <ProjectChip file={parent} />}
					<span
						className="ccb-task-add"
						onClick={() =>
							new ProjectPickerModal(app, tasks, file, (p) =>
								set("parent", tasks.linkTo(p, file.path)),
							).open()
						}
					>
						{parent ? "Change" : "Add a parent project"}
					</span>
					{parent && (
						<span
							className="ccb-task-x"
							aria-label="Remove parent"
							onClick={() => set("parent", null)}
						>
							×
						</span>
					)}
				</span>
			</Prop>
			{subs.length > 0 && (
				<Prop label="Subprojects" icon="git-fork">
					<span className="ccb-task-inline">
						{subs.map((p) => (
							<ProjectChip key={p.path} file={p} />
						))}
					</span>
				</Prop>
			)}
			<Prop label="Progress" icon="chart-no-axes-column">
				{all.length === 0 ? (
					<span className="ccb-task-muted">No tasks yet</span>
				) : (
					<span
						className="ccb-project-progress"
						onClick={() => state.update({ tab: "tasks" })}
					>
						<span className="ccb-project-progress-bar">
							<span style={{ width: `${pct}%` }} />
						</span>
						<span className="ccb-task-muted">
							{closed} of {all.length} closed
						</span>
					</span>
				)}
			</Prop>
			{extras.map((k) => (
				<Prop key={k} label={k} icon="text">
					<RenderedText
						markdown={asString(fm[k])}
						path={file.path}
						component={component}
						className="ccb-project-prop-text"
					/>
				</Prop>
			))}
			<div className="ccb-project-props-foot">
				<span
					className="ccb-task-add"
					onClick={() =>
						state.update({ showRawProperties: !state.showRawProperties })
					}
				>
					{state.showRawProperties ? "Hide raw properties" : "Edit raw properties"}
				</span>
			</div>
		</div>
	);
}

function TaskLine({ snap, projectPath }: { snap: TaskSnapshot; projectPath: string }) {
	const tasks = useTaskNotes();
	const panel = useTaskPanel();
	const variantMap = useVariantMap();
	const fm = snap.frontmatter;
	const id = snap.id;
	const char = tasks.charOf(fm);
	const closed = variantMap.get(char)?.completed ?? false;
	const scheduled = asString(fm.scheduled);
	const completeBy = asString(fm.completeBy) || asString(fm.due);
	const source = asString(fm.source);
	const blocked =
		!closed &&
		tasks
			.blockersOf(id)
			.some((b) => !(variantMap.get(b.char)?.completed ?? false));
	const sourceLabel = source ? linkLabel(source) : "";
	return (
		<div
			className={"ccb-project-task" + (closed ? " is-closed" : "")}
			onClick={(ev) => {
				if ((ev.target as Element).closest(".ccb-status-icon")) return;
				panel.show(id);
			}}
		>
			<StatusIcon char={char} onPick={(c) => void tasks.setStatusChar(id, c)} />
			<span className="ccb-project-task-title">
				{plainTitle(asString(fm.title) || snap.file.basename)}
			</span>
			<span className="ccb-project-task-meta">
				{blocked && (
					<span className="ccb-project-meta is-warn">
						<Icon name="octagon-alert" />
						Blocked
					</span>
				)}
				{scheduled && (
					<span className="ccb-project-meta" title="Scheduled to do on">
						<Icon name="calendar" />
						{formatDay(scheduled)}
					</span>
				)}
				{completeBy && (
					<span
						className={
							"ccb-project-meta" +
							(isPast(completeBy) && !closed ? " is-warn" : "")
						}
						title="Complete by"
					>
						<Icon name="flag" />
						{formatDay(completeBy)}
					</span>
				)}
				{sourceLabel && sourceLabel !== projectPath && sourceLabel !== scheduled && (
					<span className="ccb-project-meta is-source" title="Lives in">
						{sourceLabel}
					</span>
				)}
			</span>
		</div>
	);
}

function TasksTab({ file, all }: { file: TFile; all: TaskSnapshot[] }) {
	const tasks = useTaskNotes();
	const variantMap = useVariantMap();
	const [draft, setDraft] = useState("");
	const [toggled, setToggled] = useState<Set<string>>(new Set());
	const groups = new Map<string, TaskSnapshot[]>();
	for (const t of all) {
		const c = tasks.charOf(t.frontmatter);
		if (!groups.has(c)) groups.set(c, []);
		groups.get(c)!.push(t);
	}
	const ordered = Array.from(groups.entries()).sort(
		(a, b) => groupRank(a[0]) - groupRank(b[0]),
	);
	const byDate = (a: TaskSnapshot, b: TaskSnapshot) =>
		(asString(a.frontmatter.scheduled) || "9999").localeCompare(
			asString(b.frontmatter.scheduled) || "9999",
		) ||
		asString(a.frontmatter.dateCreated).localeCompare(
			asString(b.frontmatter.dateCreated),
		);
	const isCollapsed = (c: string) =>
		COLLAPSED_BY_DEFAULT.has(c) !== toggled.has(c);
	const flip = (c: string) =>
		setToggled((prev) => {
			const next = new Set(prev);
			if (next.has(c)) next.delete(c);
			else next.add(c);
			return next;
		});
	const add = () => {
		const text = draft.trim();
		if (!text) return;
		setDraft("");
		void tasks.addTaskToProject(file, text);
	};

	return (
		<div className="ccb-project-tasks">
			<div className="ccb-project-new">
				<Icon name="plus" />
				<input
					value={draft}
					placeholder="New task (goes on today's note)"
					enterKeyHint="done"
					onChange={(e) => setDraft(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter") add();
					}}
				/>
			</div>
			{ordered.length === 0 && (
				<div className="ccb-task-empty ccb-project-empty">
					No tasks in this project yet. Add one above, or set the project from
					a task's sidebar.
				</div>
			)}
			{ordered.map(([c, list]) => {
				const variant = variantMap.get(c);
				const name = c === "" ? "Open" : variant?.name || c;
				const collapsed = isCollapsed(c);
				return (
					<div key={c || "open"} className="ccb-project-group">
						<div
							className={"ccb-project-group-head" + (collapsed ? " is-collapsed" : "")}
							onClick={() => flip(c)}
						>
							<Icon name="chevron-down" className="ccb-project-chevron" />
							<span className="ccb-project-group-icon">
								<CheckboxIcon char={c} variant={variant} interactive={false} />
							</span>
							<span className="ccb-project-group-name">{name}</span>
							<span className="ccb-project-group-count">{list.length}</span>
						</div>
						{!collapsed &&
							list
								.slice()
								.sort(byDate)
								.map((t) => (
									<TaskLine key={t.file.path} snap={t} projectPath={file.basename} />
								))}
					</div>
				);
			})}
		</div>
	);
}

export function ProjectPage({
	file,
	state,
	component,
}: {
	file: TFile;
	state: ProjectPageState;
	component: Component;
}) {
	const tasks = useTaskNotes();
	useSettings();
	useTasksVersion();
	useSyncExternalStore(state.subscribe, state.getVersion);
	const all = tasks.tasksForProject(file);
	return (
		<div className="ccb-project-page-head">
			<PageTitle file={file} />
			<Tabs state={state} taskCount={all.length} />
			{state.tab === "overview" ? (
				<Overview file={file} state={state} component={component} all={all} />
			) : (
				<TasksTab file={file} all={all} />
			)}
		</div>
	);
}

export { ProjectChip, ProjectIcon };
