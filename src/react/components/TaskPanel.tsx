import {
	type MouseEvent as ReactMouseEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { type Component, MarkdownRenderer, TFile } from "obsidian";
import {
	useApp,
	useMenuService,
	useTaskNotes,
	useTaskPanel,
} from "../contexts";
import { useSettings, useVariantMap } from "../hooks/useSettings";
import { useCheckboxInteractions } from "../hooks/useCheckboxInteractions";
import { CheckboxIcon } from "./CheckboxIcon";
import { DatePicker, formatDay, isPast } from "./DatePicker";
import { plainTitle } from "../../tasks/taskLine";
import {
	PROJECT_KINDS,
	PROJECT_STATUSES,
	type TaskRef,
	type TaskSnapshot,
} from "../../tasks/TaskNoteService";
import { ProjectPickerModal, TaskPickerModal } from "../../obsidian/pickers";

interface TaskPanelProps {
	component: Component;
}

const KNOWN_KEYS = new Set([
	"taskId",
	"title",
	"status",
	"priority",
	"scheduled",
	"due",
	"notBefore",
	"notBeforeReason",
	"completeBy",
	"completeByReason",
	"project",
	"projects",
	"contexts",
	"blockedBy",
	"tags",
	"source",
	"dateCreated",
	"dateModified",
	"completedDate",
	"position",
	"type",
	"kind",
	"parent",
]);

function asString(v: unknown): string {
	if (v == null) return "";
	if (Array.isArray(v)) return v.map(asString).join(", ");
	return String(v);
}

function asList(v: unknown): string[] {
	if (Array.isArray(v)) return v.map(asString).filter(Boolean);
	if (typeof v === "string" && v.trim()) return [v.trim()];
	return [];
}

function formatDateTime(v: unknown): string {
	const s = asString(v);
	if (!s) return "";
	const d = new Date(s);
	if (isNaN(d.getTime())) return s;
	return d.toLocaleString(undefined, {
		month: "short",
		day: "numeric",
		year: "numeric",
		hour: "numeric",
		minute: "2-digit",
	});
}

function linkLabel(link: string): string {
	const inner = link.replace(/^\[\[|\]\]$/g, "");
	const shown = inner.split("|").pop() ?? inner;
	return shown.split("#")[0].split("/").pop() ?? shown;
}

function useTasksVersion(): number {
	const tasks = useTaskNotes();
	const app = useApp();
	const [v, setV] = useState(0);
	useEffect(() => {
		const bump = () => setV((x) => x + 1);
		const unsub = tasks.subscribe(bump);
		const ref = app.metadataCache.on("changed", bump);
		return () => {
			unsub();
			app.metadataCache.offref(ref);
		};
	}, [tasks, app]);
	return v;
}

function StatusIcon({
	char,
	onPick,
	large = false,
}: {
	char: string;
	onPick: (next: string) => void;
	large?: boolean;
}) {
	const ref = useRef<HTMLSpanElement | null>(null);
	const menu = useMenuService();
	const settings = useSettings();
	const variantMap = useVariantMap();
	const variant = variantMap.get(char);
	useCheckboxInteractions(ref, {
		onShortClick: () => onPick(variantMap.get(char)?.next ?? ""),
		onOpenMenu: (ev, dragMode) =>
			menu.open({
				clientX: ev.clientX,
				clientY: ev.clientY,
				currentChar: char,
				dragMode,
				onSelect: onPick,
			}),
		onQuickPick: (digit) => {
			const next = settings.variants[digit - 1]?.character;
			if (next !== undefined) onPick(next);
		},
	});
	return (
		<span ref={ref} className={"ccb-status-icon" + (large ? " is-large" : "")}>
			<CheckboxIcon char={char} variant={variant} interactive={false} />
		</span>
	);
}

function Row({
	label,
	hint,
	children,
}: {
	label: string;
	hint?: string;
	children: ReactNode;
}) {
	return (
		<div className="ccb-task-row">
			<div className="ccb-task-label" title={hint}>
				{label}
			</div>
			<div className="ccb-task-value">{children}</div>
		</div>
	);
}

function ReasonField({
	value,
	placeholder,
	onCommit,
}: {
	value: string;
	placeholder: string;
	onCommit: (next: string) => void;
}) {
	const [draft, setDraft] = useState(value);
	const ref = useRef<HTMLTextAreaElement | null>(null);
	useEffect(() => setDraft(value), [value]);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${el.scrollHeight}px`;
	}, [draft]);
	return (
		<textarea
			ref={ref}
			className="ccb-task-reason"
			rows={1}
			value={draft}
			placeholder={placeholder}
			onChange={(e) => setDraft(e.target.value)}
			onBlur={() => {
				const next = draft.trim();
				if (next !== value) onCommit(next);
			}}
			onKeyDown={(e) => {
				if (e.key === "Enter" && !e.shiftKey) {
					e.preventDefault();
					(e.target as HTMLTextAreaElement).blur();
				}
			}}
		/>
	);
}

function RenderedText({
	markdown,
	path,
	component,
	className,
	onClick,
}: {
	markdown: string;
	path: string;
	component: Component;
	className?: string;
	onClick?: (e: ReactMouseEvent) => void;
}) {
	const app = useApp();
	const ref = useRef<HTMLDivElement | null>(null);
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		el.empty();
		void MarkdownRenderer.render(app, markdown, el, path, component).then(
			() => {
				const only = el.firstElementChild;
				if (only && only.tagName === "P" && el.childElementCount === 1) {
					only.replaceWith(...Array.from(only.childNodes));
				}
			},
		);
	}, [markdown, path, app, component]);
	return <div ref={ref} className={className} onClick={onClick} />;
}

function TitleField({
	value,
	path,
	component,
	onCommit,
}: {
	value: string;
	path: string;
	component: Component;
	onCommit: (next: string) => void;
}) {
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(value);
	const ref = useRef<HTMLTextAreaElement | null>(null);
	useEffect(() => setDraft(value), [value]);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${el.scrollHeight}px`;
	}, [draft, editing]);
	if (!editing) {
		return (
			<RenderedText
				markdown={value}
				path={path}
				component={component}
				className="ccb-task-title ccb-task-title-view"
				onClick={(e) => {
					if ((e.target as Element).closest("a")) return;
					setEditing(true);
				}}
			/>
		);
	}
	const commit = () => {
		setEditing(false);
		const next = draft.replace(/\s*\n\s*/g, " ").trim();
		if (next && next !== value) onCommit(next);
		else setDraft(value);
	};
	return (
		<textarea
			ref={ref}
			className="ccb-task-title"
			rows={1}
			autoFocus
			value={draft}
			onChange={(e) => setDraft(e.target.value)}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === "Enter") {
					e.preventDefault();
					(e.target as HTMLTextAreaElement).blur();
				}
				if (e.key === "Escape") {
					setDraft(value);
					setEditing(false);
				}
			}}
		/>
	);
}

function NoteBody({
	file,
	component,
	version,
	empty,
}: {
	file: TFile;
	component: Component;
	version: unknown;
	empty: string;
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	const ref = useRef<HTMLDivElement | null>(null);
	const [isEmpty, setEmpty] = useState(true);
	useEffect(() => {
		let cancelled = false;
		void tasks.readFileBody(file).then((body) => {
			const el = ref.current;
			if (cancelled || !el) return;
			el.empty();
			setEmpty(!body);
			if (body) {
				void MarkdownRenderer.render(app, body, el, file.path, component);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [file, version, app, tasks, component]);
	return (
		<div className="ccb-task-body">
			<div ref={ref} className="markdown-rendered" />
			{isEmpty && <div className="ccb-task-empty">{empty}</div>}
		</div>
	);
}

function TaskRow({
	task,
	onRemove,
	sub,
}: {
	task: TaskRef;
	onRemove?: () => void;
	sub?: string;
}) {
	const tasks = useTaskNotes();
	const panel = useTaskPanel();
	const variantMap = useVariantMap();
	const done = variantMap.get(task.char)?.completed ?? false;
	const id = task.id;
	return (
		<div className={"ccb-task-ref" + (done ? " is-done" : "")}>
			<StatusIcon
				char={task.char}
				onPick={(c) => {
					if (id) void tasks.setStatusChar(id, c);
				}}
			/>
			<span
				className="ccb-task-ref-title"
				onClick={() => {
					if (id) panel.show(id);
				}}
			>
				{plainTitle(task.title)}
			</span>
			{sub && <span className="ccb-task-muted ccb-task-ref-sub">{sub}</span>}
			{onRemove && (
				<span className="ccb-task-x" aria-label="Remove" onClick={onRemove}>
					×
				</span>
			)}
		</div>
	);
}

function SectionHead({
	title,
	children,
}: {
	title: string;
	children?: ReactNode;
}) {
	return (
		<div className="ccb-task-section-head">
			<span>{title}</span>
			{children}
		</div>
	);
}

function TaskView({
	snap,
	component,
}: {
	snap: TaskSnapshot;
	component: Component;
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	const panel = useTaskPanel();
	const menu = useMenuService();
	const variantMap = useVariantMap();
	const id = snap.id;
	const fm = snap.frontmatter;
	const path = snap.file.path;
	const char = tasks.charOf(fm);
	const variant = variantMap.get(char);
	const status = asString(fm.status) || "open";
	const scheduled = asString(fm.scheduled);
	const notBefore = asString(fm.notBefore);
	const completeBy = asString(fm.completeBy) || asString(fm.due);
	const projectLink = asString(fm.project) || asList(fm.projects)[0] || "";
	const project = tasks.resolveLink(projectLink, path);
	const blockers = tasks.blockersOf(id);
	const blocks = tasks.blocking(id);
	const source = asString(fm.source);
	const extras = Object.keys(fm).filter((k) => !KNOWN_KEYS.has(k));
	const openBlockers = blockers.filter(
		(b) => !(variantMap.get(b.char)?.completed ?? false),
	);
	const isDone = variant?.completed ?? false;
	const setChar = (c: string) => void tasks.setStatusChar(id, c);

	return (
		<div className="ccb-task-panel">
			<div className="ccb-task-header">
				<StatusIcon char={char} onPick={setChar} large />
				<TitleField
					value={asString(fm.title) || snap.file.basename}
					path={path}
					component={component}
					onCommit={(t) => void tasks.setTitle(id, t)}
				/>
			</div>

			{!isDone && openBlockers.length > 0 && (
				<div className="ccb-task-banner">
					Blocked by {openBlockers.length} open{" "}
					{openBlockers.length === 1 ? "task" : "tasks"}
				</div>
			)}
			{!isDone && notBefore && !isPast(notBefore) && (
				<div className="ccb-task-banner">
					Can't start until {formatDay(notBefore)}
				</div>
			)}

			<div className="ccb-task-fields">
				<Row label="Status">
					<span
						className="ccb-task-pill"
						onClick={(ev) =>
							menu.open({
								clientX: ev.clientX,
								clientY: ev.clientY,
								currentChar: char,
								onSelect: setChar,
							})
						}
					>
						{variant?.name || status}
					</span>
				</Row>
				<Row
					label="Scheduled to do on"
					hint="The day you'll do it. The task moves onto that day's daily note."
				>
					<DatePicker
						value={scheduled}
						placeholder="Pick a day"
						onChange={(d) => void tasks.setScheduled(id, d)}
					/>
				</Row>
				<Row label="Can't start before" hint="Blocked until this date">
					<div className="ccb-task-stack">
						<DatePicker
							value={notBefore}
							placeholder="Any time"
							onChange={(d) => void tasks.setField(id, "notBefore", d)}
						/>
						{(notBefore || asString(fm.notBeforeReason)) && (
							<ReasonField
								value={asString(fm.notBeforeReason)}
								placeholder="Why? What's it waiting on?"
								onCommit={(r) =>
									void tasks.setField(id, "notBeforeReason", r)
								}
							/>
						)}
					</div>
				</Row>
				<Row label="Complete by" hint="The latest this can be done">
					<div className="ccb-task-stack">
						<DatePicker
							value={completeBy}
							placeholder="No deadline"
							tone={completeBy && isPast(completeBy) && !isDone ? "warn" : "normal"}
							onChange={(d) => {
								void tasks
									.setField(id, "completeBy", d)
									.then(() =>
										fm.due != null ? tasks.setField(id, "due", null) : undefined,
									);
							}}
						/>
						{(completeBy || asString(fm.completeByReason)) && (
							<ReasonField
								value={asString(fm.completeByReason)}
								placeholder="What happens if it slips?"
								onCommit={(r) =>
									void tasks.setField(id, "completeByReason", r)
								}
							/>
						)}
					</div>
				</Row>
				<Row label="Project">
					<span className="ccb-task-inline">
						{project ? (
							<span
								className="ccb-task-chip is-link"
								onClick={() => panel.showProject(project.path)}
							>
								{project.basename}
							</span>
						) : projectLink ? (
							<span className="ccb-task-chip">{linkLabel(projectLink)}</span>
						) : null}
						<span
							className="ccb-task-add"
							onClick={() =>
								new ProjectPickerModal(app, tasks, null, (p) => {
									void tasks.setProject(id, p);
								}).open()
							}
						>
							{projectLink ? "Change" : "Add to a project"}
						</span>
						{projectLink && (
							<span
								className="ccb-task-x"
								aria-label="Remove project"
								onClick={() => void tasks.setProject(id, null)}
							>
								×
							</span>
						)}
					</span>
				</Row>
				{extras.map((k) => (
					<Row key={k} label={k}>
						<span>{asString(fm[k])}</span>
					</Row>
				))}
				{source && (
					<Row label="Lives in">
						<a
							className="internal-link"
							onClick={() =>
								void app.workspace.openLinkText(
									source.replace(/^\[\[|\]\]$/g, ""),
									path,
								)
							}
						>
							{linkLabel(source)}
						</a>
					</Row>
				)}
				{fm.completedDate != null && fm.completedDate !== "" && (
					<Row label="Completed">
						<span className="ccb-task-muted">
							{formatDay(asString(fm.completedDate))}
						</span>
					</Row>
				)}
				{fm.dateCreated != null && (
					<Row label="Created">
						<span className="ccb-task-muted">
							{formatDateTime(fm.dateCreated)}
						</span>
					</Row>
				)}
			</div>

			<SectionHead title="Blocked by">
				<span
					className="ccb-task-add"
					onClick={() =>
						new TaskPickerModal(
							app,
							tasks,
							new Set([id, ...blockers.map((b) => b.id ?? "")]),
							(t) => {
								void tasks.addBlocker(id, t.file);
							},
						).open()
					}
				>
					+ Add
				</span>
			</SectionHead>
			<div className="ccb-task-list">
				{blockers.length === 0 ? (
					<div className="ccb-task-empty">Nothing blocks this.</div>
				) : (
					blockers.map((b) => (
						<TaskRow
							key={b.link}
							task={b}
							onRemove={() => void tasks.removeBlocker(id, b.link)}
						/>
					))
				)}
			</div>

			{blocks.length > 0 && (
				<>
					<SectionHead title="Blocks" />
					<div className="ccb-task-list">
						{blocks.map((b) => (
							<TaskRow key={b.file.path} task={b} />
						))}
					</div>
				</>
			)}

			<SectionHead title="Notes">
				<button
					className="clickable-icon ccb-task-open"
					onClick={() => void app.workspace.getLeaf(false).openFile(snap.file)}
				>
					Open note
				</button>
			</SectionHead>
			<NoteBody
				file={snap.file}
				component={component}
				version={fm}
				empty="Nothing yet. Indent lines under the task in your note to add details and subtasks."
			/>
		</div>
	);
}

function ProjectView({
	file,
	component,
}: {
	file: TFile;
	component: Component;
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	const panel = useTaskPanel();
	const variantMap = useVariantMap();
	const [showDone, setShowDone] = useState(false);
	const [draft, setDraft] = useState("");
	const fm = tasks.projectFields(file);
	const kind = asString(fm.kind) || "finite";
	const status = asString(fm.status) || "active";
	const parent = tasks.resolveLink(fm.parent, file.path);
	const subs = tasks.subprojects(file);
	const isDone = (c: string) => variantMap.get(c)?.completed ?? false;
	const all = tasks.tasksForProject(file).map((t) => ({
		...tasks.taskRef(t.file, file.path),
		sched: asString(t.frontmatter.scheduled),
	}));
	const open = all
		.filter((t) => !isDone(t.char))
		.sort((a, b) => (a.sched || "9999").localeCompare(b.sched || "9999"));
	const done = all.filter((t) => isDone(t.char));
	const set = (key: string, value: unknown) =>
		void tasks.setFrontmatter(file, key, value);
	const badge = (k: string) => (k === "ongoing" ? "∞" : "◆");

	return (
		<div className="ccb-task-panel">
			<div className="ccb-task-header">
				<span className="ccb-project-badge">{badge(kind)}</span>
				<div className="ccb-task-title ccb-task-title-view">
					{file.basename}
				</div>
			</div>
			<div className="ccb-task-fields">
				<Row label="Status">
					<select
						className="dropdown ccb-task-select"
						value={status}
						onChange={(e) => set("status", e.target.value)}
					>
						{PROJECT_STATUSES.concat(
							PROJECT_STATUSES.includes(status) ? [] : [status],
						).map((s) => (
							<option key={s} value={s}>
								{s}
							</option>
						))}
					</select>
				</Row>
				<Row
					label="Kind"
					hint="Finite projects get done. Ongoing ones keep running."
				>
					<span className="ccb-seg">
						{PROJECT_KINDS.map((k) => (
							<span
								key={k}
								className={"ccb-seg-item" + (k === kind ? " is-active" : "")}
								onClick={() => set("kind", k)}
							>
								{k === "finite" ? "Has an end" : "Ongoing"}
							</span>
						))}
					</span>
				</Row>
				{kind === "finite" && (
					<Row label="Complete by">
						<DatePicker
							value={asString(fm.completeBy)}
							placeholder="No deadline"
							onChange={(d) => set("completeBy", d)}
						/>
					</Row>
				)}
				<Row label="Part of">
					<span className="ccb-task-inline">
						{parent && (
							<span
								className="ccb-task-chip is-link"
								onClick={() => panel.showProject(parent.path)}
							>
								{parent.basename}
							</span>
						)}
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
							<span className="ccb-task-x" onClick={() => set("parent", null)}>
								×
							</span>
						)}
					</span>
				</Row>
			</div>

			{subs.length > 0 && (
				<>
					<SectionHead title="Subprojects" />
					<div className="ccb-task-list">
						{subs.map((p) => {
							const count = tasks
								.tasksForProject(p)
								.filter((t) => !isDone(tasks.charOf(t.frontmatter))).length;
							return (
								<div key={p.path} className="ccb-task-ref">
									<span className="ccb-project-badge is-small">
										{badge(asString(tasks.projectFields(p).kind))}
									</span>
									<span
										className="ccb-task-ref-title"
										onClick={() => panel.showProject(p.path)}
									>
										{p.basename}
									</span>
									<span className="ccb-task-muted">{count} open</span>
								</div>
							);
						})}
					</div>
				</>
			)}

			<SectionHead title={`Tasks · ${open.length} open`} />
			<div className="ccb-task-list">
				{open.map((t) => (
					<TaskRow
						key={t.file.path}
						task={t}
						sub={t.sched ? formatDay(t.sched) : undefined}
					/>
				))}
				<input
					className="ccb-task-new"
					placeholder="+ New task (goes on today's note)"
					value={draft}
					onChange={(e) => setDraft(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter" && draft.trim()) {
							const text = draft;
							setDraft("");
							void tasks.addTaskToProject(file, text);
						}
					}}
				/>
				{done.length > 0 && (
					<div className="ccb-task-toggle" onClick={() => setShowDone((s) => !s)}>
						{showDone ? "Hide" : "Show"} {done.length} done
					</div>
				)}
				{showDone && done.map((t) => <TaskRow key={t.file.path} task={t} />)}
			</div>

			<SectionHead title="Context">
				<button
					className="clickable-icon ccb-task-open"
					onClick={() => void app.workspace.getLeaf(false).openFile(file)}
				>
					Open note
				</button>
			</SectionHead>
			<NoteBody
				file={file}
				component={component}
				version={fm}
				empty="Write the project's context in its note."
			/>
		</div>
	);
}

export function TaskPanel({ component }: TaskPanelProps) {
	const app = useApp();
	const tasks = useTaskNotes();
	const panel = useTaskPanel();
	useSettings();
	useTasksVersion();
	const target = useSyncExternalStore(panel.subscribe, panel.getCurrent);

	if (!target) {
		return (
			<div className="ccb-task-panel ccb-task-placeholder">
				Click a task's text, or open a project, to see its details here.
			</div>
		);
	}
	if (target.kind === "project") {
		const file = app.vault.getAbstractFileByPath(target.path);
		if (!(file instanceof TFile)) {
			return (
				<div className="ccb-task-panel ccb-task-placeholder">
					That project note is gone.
				</div>
			);
		}
		return <ProjectView file={file} component={component} />;
	}
	const snap = tasks.getTask(target.id);
	if (!snap) {
		return (
			<div className="ccb-task-panel ccb-task-placeholder">
				No task note found for this task yet.
			</div>
		);
	}
	return <TaskView snap={snap} component={component} />;
}
