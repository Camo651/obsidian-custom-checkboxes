import {
	type MouseEvent as ReactMouseEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { type Component, MarkdownRenderer, Notice, TFile } from "obsidian";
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
import { EstimatePicker } from "./EstimatePicker";
import { FocusPicker } from "./FocusPicker";
import { readFocus } from "../../tasks/focus";
import { readEstimate } from "../../tasks/estimate";
import { plainTitle } from "../../tasks/taskLine";
import {
	type TaskRef,
	type TaskSnapshot,
} from "../../tasks/TaskNoteService";
import { ProjectChip } from "./ProjectChip";
import { Icon, Prop } from "./Props";
import { SidebarTimeline } from "./NoteTimeline";
import {
	ConfirmModal,
	ProjectPickerModal,
	TaskPickerModal,
} from "../../obsidian/pickers";
import { dayLabel } from "../../history/describe";
import { RecurrenceModal } from "../../obsidian/recurrenceModal";
import {
	describeMode,
	describeRule,
	parseSeries,
	streak,
} from "../../tasks/recurrence";
import { localDate } from "../../tasks/TaskNoteService";

interface TaskPanelProps {
	component: Component;
}

const KNOWN_KEYS = new Set([
	"taskId",
	"worked",
	"title",
	"status",
	"priority",
	"scheduled",
	"due",
	"notBefore",
	"notBeforeReason",
	"completeBy",
	"completeByReason",
	"estimate",
	"focus",
	"project",
	"projects",
	"contexts",
	"context",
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
	"recurrence",
	"recurrenceMode",
	"recurrenceStart",
	"recurrenceEnd",
	"recurrencePauses",
	"instances",
]);

export function asString(v: unknown): string {
	if (v == null) return "";
	if (Array.isArray(v)) return v.map(asString).join(", ");
	return String(v);
}

function contextSummary(links: string[]): string {
	if (links.length <= 3) return links.join(", ");
	const first = links[0];
	const last = links[links.length - 1];
	return `${first} … ${last} (${links.length} notes)`;
}

export function asList(v: unknown): string[] {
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

export function linkLabel(link: string): string {
	const inner = link.replace(/^\[\[|\]\]$/g, "");
	const shown = inner.split("|").pop() ?? inner;
	return shown.split("#")[0].split("/").pop() ?? shown;
}

export function useTasksVersion(): number {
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

export function StatusIcon({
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

export function TaskStatusIcon({ snap }: { snap: TaskSnapshot }) {
	const tasks = useTaskNotes();
	const variantMap = useVariantMap();
	const char = tasks.charOfTask(snap);
	if (snap.instance?.planned) {
		return (
			<span className="ccb-status-icon is-planned" title="Opens once the one before it is done">
				<CheckboxIcon char={char} variant={variantMap.get(char)} interactive={false} />
			</span>
		);
	}
	return <StatusIcon char={char} onPick={(c) => void tasks.setTaskChar(snap, c)} />;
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

export function RenderedText({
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

export function TitleField({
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
	const area = useRef<HTMLTextAreaElement | null>(null);
	const timer = useRef<number | null>(null);
	const saved = useRef("");
	const [isEmpty, setEmpty] = useState(true);
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState("");
	const [tick, setTick] = useState(0);
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		const evt = app.vault.on("modify", (f) => {
			if (f.path === file.path) setTick((t) => t + 1);
		});
		return () => app.vault.offref(evt);
	}, [app, file]);

	useEffect(() => {
		if (editing) return;
		let cancelled = false;
		void tasks.readFileBody(file).then((body) => {
			const el = ref.current;
			if (cancelled || !el) return;
			saved.current = body;
			el.empty();
			setEmpty(!body);
			if (body) {
				void MarkdownRenderer.render(app, body, el, file.path, component);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [file, version, app, tasks, component, editing, tick]);

	useLayoutEffect(() => {
		const el = area.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${el.scrollHeight}px`;
	}, [draft, editing]);

	useEffect(
		() => () => {
			if (timer.current != null) window.clearTimeout(timer.current);
		},
		[],
	);

	const save = async (text: string): Promise<boolean> => {
		if (timer.current != null) {
			window.clearTimeout(timer.current);
			timer.current = null;
		}
		if (text === saved.current) return true;
		const before = saved.current;
		saved.current = text;
		const ok = await tasks.writeFileBody(file, text).catch(() => false);
		if (!ok) saved.current = before;
		setFailed(!ok);
		return ok;
	};

	const startEditing = async () => {
		const body = await tasks.readFileBody(file);
		saved.current = body;
		setDraft(body);
		setEditing(true);
	};

	if (editing) {
		return (
			<div className="ccb-task-body is-editing">
				<textarea
					ref={area}
					className="ccb-task-body-input"
					autoFocus
					spellCheck
					value={draft}
					placeholder="Write notes for this task"
					onChange={(e) => {
						const text = e.target.value;
						setDraft(text);
						if (timer.current != null) window.clearTimeout(timer.current);
						timer.current = window.setTimeout(() => void save(text), 800);
					}}
					onBlur={() => {
						void save(draft).then((ok) => {
							if (ok) setEditing(false);
							else new Notice("Your notes weren't saved: the timeline or properties in this note look damaged.");
						});
					}}
					onKeyDown={(e) => {
						if (
							e.key === "Escape" ||
							(e.key === "Enter" && (e.metaKey || e.ctrlKey))
						) {
							e.preventDefault();
							(e.target as HTMLTextAreaElement).blur();
						}
					}}
				/>
				{failed && (
					<div className="ccb-query-error">
						Not saved. The timeline or properties in this note look damaged. Open the note to fix them, then click out of this box to save again.
					</div>
				)}
			</div>
		);
	}

	return (
		<div
			className="ccb-task-body is-editable"
			onClick={(e) => {
				if ((e.target as Element).closest("a, input, button, .ccb-task-pill, .ccb-linked-pill, .ccb-project-pill")) return;
				void startEditing();
			}}
		>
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

export function SectionHead({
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

export function TaskDetails({
	snap,
	component,
}: {
	snap: TaskSnapshot;
	component: Component;
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	const variantMap = useVariantMap();
	const id = snap.id;
	const fm = snap.frontmatter;
	const path = snap.file.path;
	const char = tasks.charOf(fm);
	const variant = variantMap.get(char);
	const scheduled = asString(fm.scheduled);
	const notBefore = asString(fm.notBefore);
	const completeBy = asString(fm.completeBy) || asString(fm.due);
	const projectLink = asString(fm.project) || asList(fm.projects)[0] || "";
	const project = tasks.resolveProject(projectLink, path);
	const blockers = tasks.blockersOf(id);
	const blocks = tasks.blocking(id);
	const extras = Object.keys(fm).filter((k) => !KNOWN_KEYS.has(k));
	const openBlockers = blockers.filter(
		(b) => !(variantMap.get(b.char)?.completed ?? false),
	);
	const isDone = variant?.completed ?? false;
	const parent = tasks.parentTaskOf(id);
	const series = parseSeries(fm);
	const editRepeat = () =>
		new RecurrenceModal(
			app,
			plainTitle(asString(fm.title) || snap.file.basename),
			fm,
			localDate(),
			series != null,
			series?.status === "paused",
			(s) => void tasks.recurrence.setRecurrence(id, s),
			(p) => void tasks.recurrence.setPaused(id, p),
		).open();
	const pickParent = () =>
		new TaskPickerModal(
			app,
			tasks,
			new Set([id, ...tasks.descendantsOf(snap.file)]),
			(t) => void tasks.setParentTask(id, t.file),
			"Pick the parent task",
		).open();

	return (
		<>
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

			<div className="ccb-project-props ccb-task-props">
				<Prop label="Repeats" icon="repeat">
					<span className="ccb-task-inline">
						{series ? (
							<span className="ccb-task-stack">
								<span>
									{describeRule(series.rule)}
									{series.end ? `, until ${formatDay(series.end)}` : ""}
									{series.status === "paused" ? " (paused)" : ""}
									{series.status === "ended" ? " (ended)" : ""}
								</span>
								<span className="ccb-task-muted">{describeMode(series.mode)}</span>
								{series.pauses
									.filter((p) => p.to >= localDate())
									.map((p) => (
										<span key={`${p.from}-${p.to}`} className="ccb-task-muted">
											{p.from <= localDate() ? "Paused" : "Pauses"}{" "}
											{p.from === p.to
												? dayLabel(p.from, Date.now())
												: `${dayLabel(p.from, Date.now())} to ${dayLabel(p.to, Date.now())}`}
										</span>
									))}
							</span>
						) : (
							<span className="ccb-task-muted">Doesn't repeat</span>
						)}
						<button
							className="clickable-icon ccb-edit-btn"
							aria-label="Change how this repeats"
							onClick={editRepeat}
						>
							<Icon name="pencil" />
						</button>
					</span>
				</Prop>
				{series ? (
					<Prop label="Next" icon="calendar">
						<span className={scheduled ? "" : "ccb-task-muted"}>
							{scheduled ? formatDay(scheduled) : "Nothing coming up"}
						</span>
					</Prop>
				) : (
					<Prop label="Scheduled" icon="calendar">
						<DatePicker
							value={scheduled}
							placeholder="Pick a day"
							onChange={(d) => void tasks.setScheduled(id, d)}
						/>
					</Prop>
				)}
				<Prop label="Can't start before" icon="hourglass">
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
				</Prop>
				<Prop label="Complete by" icon="flag">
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
				</Prop>
				<Prop label="Estimate" icon="timer">
					<EstimatePicker
						value={readEstimate(fm.estimate)}
						placeholder="No estimate"
						onChange={(h) => void tasks.setField(id, "estimate", h)}
					/>
				</Prop>
				<Prop label="Focus" icon="brain">
					<FocusPicker
						value={readFocus(fm.focus)}
						onChange={(f) => void tasks.setField(id, "focus", f === "full" ? null : f)}
					/>
				</Prop>
				<Prop label="Project" icon="folder-kanban">
					<span className="ccb-task-inline">
						{project ? (
							<ProjectChip file={project} />
						) : projectLink ? (
							<span className="ccb-task-chip">{linkLabel(projectLink)}</span>
						) : (
							<span className="ccb-task-muted">No project</span>
						)}
						<button
							className="clickable-icon ccb-edit-btn"
							aria-label="Change project"
							onClick={() =>
								new ProjectPickerModal(
									app,
									tasks,
									null,
									(p) => void tasks.setProject(id, p),
									"No project",
								).open()
							}
						>
							<Icon name="pencil" />
						</button>
					</span>
				</Prop>
				<Prop label="Parent task" icon="corner-left-up">
					<span className="ccb-task-inline">
						{parent ? (
							<TaskRow
								task={parent}
								onRemove={() => void tasks.setParentTask(id, null)}
							/>
						) : (
							<span className="ccb-task-muted">None</span>
						)}
						<button
							className="clickable-icon ccb-edit-btn"
							aria-label="Change parent task"
							onClick={pickParent}
						>
							<Icon name="pencil" />
						</button>
					</span>
				</Prop>
				{asList(fm.context).length > 0 && (
					<Prop label="Context" icon="history">
						<RenderedText
							markdown={contextSummary(asList(fm.context))}
							path={path}
							component={component}
							className="ccb-task-context"
						/>
					</Prop>
				)}
				{extras.map((k) => (
					<Prop key={k} label={k} icon="text">
						<span>{asString(fm[k])}</span>
					</Prop>
				))}
				{fm.completedDate != null && fm.completedDate !== "" && (
					<Prop label="Completed" icon="circle-check">
						<span className="ccb-task-muted">
							{formatDay(asString(fm.completedDate))}
						</span>
					</Prop>
				)}
				{fm.dateCreated != null && (
					<Prop label="Created" icon="clock">
						<span className="ccb-task-muted">
							{formatDateTime(fm.dateCreated)}
						</span>
					</Prop>
				)}
			</div>

			{series && series.instances.length > 0 && (
				<>
					<SectionHead title="History">
						<span className="ccb-task-muted">
							{(() => {
								const n = streak(series, tasks.recurrence.closed);
								return n > 0 ? `${n} in a row` : "";
							})()}
						</span>
					</SectionHead>
					<div className="ccb-task-history">
						{series.instances.slice(0, 12).map((e) => (
							<div key={e.occurrence} className="ccb-task-ref">
								<CheckboxIcon char={e.char} variant={variantMap.get(e.char)} interactive={false} />
								<span className="ccb-task-ref-title">{formatDay(e.occurrence)}</span>
								{e.date !== e.occurrence && (
									<span className="ccb-task-muted ccb-task-ref-sub">
										{formatDay(e.date)}
									</span>
								)}
							</div>
						))}
					</div>
				</>
			)}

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

		</>
	);
}

export function SubtaskList({ snap }: { snap: TaskSnapshot }) {
	const app = useApp();
	const tasks = useTaskNotes();
	const subtasks = tasks.subtasksOf(snap.file);
	const exclude = new Set([
		snap.id,
		...tasks.ancestorsOf(snap.id),
		...subtasks.map((t) => t.id),
	]);
	return (
		<>
			<SectionHead title="Subtasks">
				<span
					className="ccb-task-add"
					onClick={() =>
						new TaskPickerModal(
							app,
							tasks,
							exclude,
							(t) => void tasks.setParentTask(t.id, snap.file),
							"Pick a task to make a subtask of this one",
						).open()
					}
				>
					+ Add
				</span>
			</SectionHead>
			<div className="ccb-task-list">
				{subtasks.length === 0 ? (
					<div className="ccb-task-empty">No subtasks.</div>
				) : (
					subtasks.map((t) => (
						<TaskRow
							key={t.file.path}
							task={tasks.taskRef(t.file, snap.file.path)}
							onRemove={() => void tasks.setParentTask(t.id, null)}
						/>
					))
				)}
			</div>
		</>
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
	const id = snap.id;
	const fm = snap.frontmatter;
	const path = snap.file.path;
	const char = tasks.charOf(fm);

	return (
		<div className="ccb-task-panel">
			<div className="ccb-task-header">
				<StatusIcon char={char} onPick={(c) => void tasks.setStatusChar(id, c)} large />
				<TitleField
					value={asString(fm.title) || snap.file.basename}
					path={path}
					component={component}
					onCommit={(t) => void tasks.setTitle(id, t)}
				/>
			</div>
			<TaskDetails snap={snap} component={component} />
			<SubtaskList snap={snap} />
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
				empty="No notes yet. Click to write some."
			/>
			<SidebarTimeline file={snap.file} component={component} />
			<div className="ccb-task-actions">
				<button
					className="mod-warning ccb-task-delete"
					onClick={() =>
						new ConfirmModal(
							app,
							"Delete task?",
							`"${plainTitle(asString(fm.title) || snap.file.basename)}" will be moved to the trash. Lines that showed it become plain checkboxes.`,
							"Delete",
							() => {
								void tasks.deleteTask(id).then((ok) => {
									if (ok && panel.getCurrent()?.id === id) panel.set(null);
								});
							},
						).open()
					}
				>
					Delete task
				</button>
			</div>
		</div>
	);
}

export function TaskPanel({ component }: TaskPanelProps) {
	const tasks = useTaskNotes();
	const panel = useTaskPanel();
	useSettings();
	useTasksVersion();
	const target = useSyncExternalStore(panel.subscribe, panel.getCurrent);

	if (!target) {
		return (
			<div className="ccb-task-panel ccb-task-placeholder">
				Click a task's text to see its details here.
			</div>
		);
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
