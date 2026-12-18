import {
	type MouseEvent as ReactMouseEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { type Component, MarkdownRenderer } from "obsidian";
import { useApp, useMenuService, useTaskNotes, useTaskPanel } from "../contexts";
import { useSettings, useVariantMap } from "../hooks/useSettings";
import { CheckboxIcon } from "./CheckboxIcon";
import { charForStatus } from "../../tasks/taskLine";
import type { TaskSnapshot } from "../../tasks/TaskNoteService";

interface TaskPanelProps {
	component: Component;
}

const PRIORITIES = ["none", "low", "normal", "high", "urgent"];

const KNOWN_KEYS = new Set([
	"taskId",
	"title",
	"status",
	"priority",
	"scheduled",
	"due",
	"projects",
	"contexts",
	"tags",
	"source",
	"dateCreated",
	"dateModified",
	"completedDate",
	"position",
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

function splitList(text: string): string[] {
	return text
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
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

function formatDay(v: unknown): string {
	const s = asString(v);
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
	if (!m) return s;
	const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
	return d.toLocaleDateString(undefined, {
		weekday: "short",
		month: "short",
		day: "numeric",
	});
}

function useTaskSnapshot(id: string | null): TaskSnapshot | null {
	const tasks = useTaskNotes();
	const app = useApp();
	const [snap, setSnap] = useState<TaskSnapshot | null>(() =>
		id ? tasks.getTask(id) : null,
	);
	useEffect(() => {
		const refresh = () => setSnap(id ? tasks.getTask(id) : null);
		refresh();
		const unsub = tasks.subscribe(refresh);
		const ref = app.metadataCache.on("changed", (file) => {
			if (id && tasks.getFile(id) === file) refresh();
		});
		return () => {
			unsub();
			app.metadataCache.offref(ref);
		};
	}, [id, tasks, app]);
	return snap;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="ccb-task-row">
			<div className="ccb-task-label">{label}</div>
			<div className="ccb-task-value">{children}</div>
		</div>
	);
}

function Chips({
	items,
	sourcePath,
}: {
	items: string[];
	sourcePath: string;
}) {
	const app = useApp();
	return (
		<span className="ccb-task-chips">
			{items.map((item) => {
				const link = /^\[\[([^\]|#]+)(?:[^\]]*)\]\]$/.exec(item);
				const label = link
					? item.replace(/^\[\[|\]\]$/g, "").split("|").pop()
					: item;
				return (
					<span
						key={item}
						className={"ccb-task-chip" + (link ? " is-link" : "")}
						onClick={
							link
								? () =>
										void app.workspace.openLinkText(
											link[1],
											sourcePath,
										)
								: undefined
						}
					>
						{label}
					</span>
				);
			})}
		</span>
	);
}

function ListField({
	value,
	sourcePath,
	placeholder,
	onCommit,
}: {
	value: string[];
	sourcePath: string;
	placeholder: string;
	onCommit: (next: string[]) => void;
}) {
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState("");
	if (!editing) {
		return (
			<div
				className="ccb-task-editable"
				onClick={() => {
					setDraft(value.join(", "));
					setEditing(true);
				}}
			>
				{value.length ? (
					<Chips items={value} sourcePath={sourcePath} />
				) : (
					<span className="ccb-task-empty">{placeholder}</span>
				)}
			</div>
		);
	}
	const commit = () => {
		setEditing(false);
		const next = splitList(draft);
		if (next.join("\u0000") !== value.join("\u0000")) onCommit(next);
	};
	return (
		<input
			className="ccb-task-input"
			autoFocus
			value={draft}
			placeholder="[[Project]], another"
			onChange={(e) => setDraft(e.target.value)}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === "Enter") commit();
				if (e.key === "Escape") setEditing(false);
			}}
		/>
	);
}

function DateField({
	value,
	onCommit,
}: {
	value: string;
	onCommit: (next: string) => void;
}) {
	return (
		<span className="ccb-task-date">
			<input
				type="date"
				className="ccb-task-input"
				value={/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ""}
				onChange={(e) => onCommit(e.target.value)}
			/>
		</span>
	);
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
	const app = useApp();
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(value);
	const ref = useRef<HTMLTextAreaElement | null>(null);
	const viewRef = useRef<HTMLDivElement | null>(null);
	useEffect(() => setDraft(value), [value]);
	useEffect(() => {
		const el = viewRef.current;
		if (editing || !el) return;
		el.empty();
		void MarkdownRenderer.render(app, value, el, path, component).then(() => {
			const only = el.firstElementChild;
			if (only && only.tagName === "P" && el.childElementCount === 1) {
				only.replaceWith(...Array.from(only.childNodes));
			}
		});
	}, [value, editing, app, path, component]);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${el.scrollHeight}px`;
	}, [draft, editing]);
	if (!editing) {
		return (
			<div
				ref={viewRef}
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
	id,
	path,
	component,
	version,
}: {
	id: string;
	path: string;
	component: Component;
	version: unknown;
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	const ref = useRef<HTMLDivElement | null>(null);
	const [empty, setEmpty] = useState(true);
	useEffect(() => {
		let cancelled = false;
		void tasks.readBody(id).then((body) => {
			const el = ref.current;
			if (cancelled || !el) return;
			el.empty();
			setEmpty(!body);
			if (body) void MarkdownRenderer.render(app, body, el, path, component);
		});
		return () => {
			cancelled = true;
		};
	}, [id, path, version, app, tasks, component]);
	return (
		<div className="ccb-task-body">
			<div ref={ref} className="markdown-rendered" />
			{empty && (
				<div className="ccb-task-empty">
					No notes yet. Open the note to add details.
				</div>
			)}
		</div>
	);
}

export function TaskPanel({ component }: TaskPanelProps) {
	const app = useApp();
	const tasks = useTaskNotes();
	const panel = useTaskPanel();
	const menu = useMenuService();
	const settings = useSettings();
	const variantMap = useVariantMap();
	const id = useSyncExternalStore(panel.subscribe, panel.getCurrent);
	const snap = useTaskSnapshot(id);

	if (!id) {
		return (
			<div className="ccb-task-panel ccb-task-placeholder">
				Click a task's text to see its details here.
			</div>
		);
	}
	if (!snap) {
		return (
			<div className="ccb-task-panel ccb-task-placeholder">
				No task note found for this task yet.
			</div>
		);
	}

	const fm = snap.frontmatter;
	const path = snap.file.path;
	const status = asString(fm.status) || "open";
	const char = charForStatus(status, settings.variants) ?? "";
	const variant = variantMap.get(char);
	const source = asString(fm.source);
	const sourceLabel = source.replace(/^\[\[|\]\]$/g, "").split("#")[0];
	const extras = Object.keys(fm).filter((k) => !KNOWN_KEYS.has(k));

	const openMenu = (ev: ReactMouseEvent) => {
		menu.open({
			clientX: ev.clientX,
			clientY: ev.clientY,
			currentChar: char,
			onSelect: (next) => void tasks.setStatusChar(id, next),
		});
	};

	return (
		<div className="ccb-task-panel">
			<div className="ccb-task-header">
				<span
					className="ccb-task-status-icon"
					onClick={(ev) => {
						if (ev.shiftKey) {
							openMenu(ev);
							return;
						}
						void tasks.setStatusChar(id, variant?.next ?? "");
					}}
					onContextMenu={(ev) => {
						ev.preventDefault();
						openMenu(ev);
					}}
				>
					<CheckboxIcon char={char} variant={variant} interactive={false} />
				</span>
				<TitleField
					value={asString(fm.title) || snap.file.basename}
					path={path}
					component={component}
					onCommit={(t) => void tasks.setTitle(id, t)}
				/>
			</div>

			<div className="ccb-task-fields">
				<Row label="Status">
					<span className="ccb-task-pill" onClick={openMenu}>
						{variant?.name || status}
					</span>
				</Row>
				<Row label="Priority">
					<select
						className="dropdown ccb-task-select"
						value={asString(fm.priority) || "none"}
						onChange={(e) =>
							void tasks.setField(id, "priority", e.target.value)
						}
					>
						{PRIORITIES.concat(
							PRIORITIES.includes(asString(fm.priority)) ||
								!fm.priority
								? []
								: [asString(fm.priority)],
						).map((p) => (
							<option key={p} value={p}>
								{p}
							</option>
						))}
					</select>
				</Row>
				<Row label="Scheduled">
					<DateField
						value={asString(fm.scheduled)}
						onCommit={(v) => void tasks.setField(id, "scheduled", v)}
					/>
				</Row>
				<Row label="Due">
					<DateField
						value={asString(fm.due)}
						onCommit={(v) => void tasks.setField(id, "due", v)}
					/>
				</Row>
				<Row label="Projects">
					<ListField
						value={asList(fm.projects)}
						sourcePath={path}
						placeholder="Add a project"
						onCommit={(v) => void tasks.setField(id, "projects", v)}
					/>
				</Row>
				<Row label="Contexts">
					<ListField
						value={asList(fm.contexts)}
						sourcePath={path}
						placeholder="Add a context"
						onCommit={(v) => void tasks.setField(id, "contexts", v)}
					/>
				</Row>
				{asList(fm.tags).length > 0 && (
					<Row label="Tags">
						<Chips items={asList(fm.tags).map((t) => `#${t}`)} sourcePath={path} />
					</Row>
				)}
				{extras.map((k) => (
					<Row key={k} label={k}>
						<span>{asString(fm[k])}</span>
					</Row>
				))}
				{source && (
					<Row label="From">
						<a
							className="internal-link"
							onClick={() =>
								void app.workspace.openLinkText(
									source.replace(/^\[\[|\]\]$/g, ""),
									path,
								)
							}
						>
							{sourceLabel}
						</a>
					</Row>
				)}
				{fm.completedDate != null && fm.completedDate !== "" && (
					<Row label="Completed">
						<span className="ccb-task-muted">{formatDay(fm.completedDate)}</span>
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

			<div className="ccb-task-section-head">
				<span>Notes</span>
				<button
					className="clickable-icon ccb-task-open"
					onClick={() => void app.workspace.getLeaf(false).openFile(snap.file)}
				>
					Open note
				</button>
			</div>
			<NoteBody id={id} path={path} component={component} version={fm} />
		</div>
	);
}
