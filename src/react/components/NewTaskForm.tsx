import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TFile } from "obsidian";
import { useApp, useTaskNotes } from "../contexts";
import { useVariantMap } from "../hooks/useSettings";
import { StatusIcon } from "./TaskPanel";
import { DatePicker } from "./DatePicker";
import { EstimatePicker } from "./EstimatePicker";
import { ProjectIcon } from "./ProjectChip";
import { Icon } from "./Props";
import { ProjectPickerModal, TaskPickerModal } from "../../obsidian/pickers";
import {
	createEmbeddedEditor,
	type EmbeddedEditorHandle,
} from "../../obsidian/embeddedEditor";

export interface NewTaskDefaults {
	project?: TFile | null;
	parent?: TFile | null;
	scheduled?: string | null;
}

function BodyEditor({
	initial,
	onChange,
	onSubmit,
}: {
	initial: string;
	onChange: (value: string) => void;
	onSubmit: () => void;
}) {
	const app = useApp();
	const host = useRef<HTMLDivElement | null>(null);
	const handle = useRef<EmbeddedEditorHandle | null>(null);
	const submit = useRef(onSubmit);
	submit.current = onSubmit;
	const [fallback, setFallback] = useState(false);
	const [text, setText] = useState(initial);
	const [empty, setEmpty] = useState(initial.trim() === "");
	const area = useRef<HTMLTextAreaElement | null>(null);

	useEffect(() => {
		const el = host.current;
		if (!el) return;
		const made = createEmbeddedEditor(app, el, initial, (v) => {
			setEmpty(v === "");
			onChange(v);
		}, () =>
			submit.current(),
		);
		if (!made) setFallback(true);
		handle.current = made;
		return () => {
			handle.current?.destroy();
			handle.current = null;
		};
	}, [app]);

	useLayoutEffect(() => {
		const el = area.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${el.scrollHeight}px`;
	}, [text, fallback]);

	return (
		<>
			<div
				ref={host}
				className={
					"ccb-new-task-body markdown-source-view mod-cm6 is-live-preview" +
					(empty ? " is-empty" : "")
				}
				data-placeholder="Add a description…"
				hidden={fallback}
			/>
			{fallback && (
				<textarea
					ref={area}
					className="ccb-new-task-body-input"
					placeholder="Add a description…"
					value={text}
					onChange={(e) => {
						setText(e.target.value);
						onChange(e.target.value);
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
							e.preventDefault();
							submit.current();
						}
					}}
				/>
			)}
		</>
	);
}

export function NewTaskForm({
	defaults,
	heading,
	onDone,
	onCreated,
}: {
	defaults: NewTaskDefaults;
	heading: string;
	onDone: () => void;
	onCreated: (id: string) => void;
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	const variantMap = useVariantMap();
	const [title, setTitle] = useState("");
	const body = useRef("");
	const [bodyKey, setBodyKey] = useState(0);
	const [char, setChar] = useState("");
	const [project, setProject] = useState<TFile | null>(defaults.project ?? null);
	const [parent, setParent] = useState<TFile | null>(defaults.parent ?? null);
	const [scheduled, setScheduled] = useState<string | null>(defaults.scheduled ?? null);
	const [notBefore, setNotBefore] = useState<string | null>(null);
	const [estimate, setEstimate] = useState<number | null>(null);
	const [completeBy, setCompleteBy] = useState<string | null>(null);
	const [more, setMore] = useState(false);
	const [busy, setBusy] = useState(false);
	const titleRef = useRef<HTMLTextAreaElement | null>(null);

	useLayoutEffect(() => {
		const el = titleRef.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${el.scrollHeight}px`;
	}, [title]);

	useEffect(() => {
		window.setTimeout(() => titleRef.current?.focus(), 0);
	}, [bodyKey]);

	const create = async () => {
		const t = title.replace(/\s*\n\s*/g, " ").trim();
		if (!t || busy) {
			titleRef.current?.focus();
			return;
		}
		setBusy(true);
		const id = await tasks.createTask({
			title: t,
			body: body.current,
			char,
			project,
			parent,
			scheduled,
			notBefore,
			estimate,
			completeBy,
		});
		setBusy(false);
		if (!id) return;
		onCreated(id);
		if (more) {
			setTitle("");
			body.current = "";
			setBodyKey((k) => k + 1);
		} else {
			onDone();
		}
	};

	const statusName =
		char === "" ? "Open" : variantMap.get(char)?.name || char;
	const parentTitle = parent
		? tasks.titleForId(tasks.idOf(parent) ?? "") || parent.basename
		: "";

	return (
		<div
			className="ccb-new-task"
			onKeyDown={(e) => {
				if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
					e.preventDefault();
					void create();
				}
			}}
		>
			{heading && <div className="ccb-new-task-crumb">{heading}</div>}
			<textarea
				ref={titleRef}
				className="ccb-new-task-title"
				rows={1}
				placeholder="Task title"
				value={title}
				onChange={(e) => setTitle(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
						e.preventDefault();
					}
				}}
			/>
			<BodyEditor
				key={bodyKey}
				initial=""
				onChange={(v) => (body.current = v)}
				onSubmit={() => void create()}
			/>
			<div className="ccb-new-task-fields">
				<span className="ccb-new-task-chip">
					<StatusIcon char={char} onPick={setChar} />
					<span>{statusName}</span>
				</span>
				<span
					className="ccb-new-task-chip is-clickable"
					onClick={() =>
						new ProjectPickerModal(
							app,
							tasks,
							null,
							(p) => setProject(p),
							"No project",
						).open()
					}
				>
					{project ? (
						<>
							<ProjectIcon file={project} />
							<span>{project.basename}</span>
						</>
					) : (
						<>
							<Icon name="folder-kanban" />
							<span className="ccb-task-muted">Project</span>
						</>
					)}
				</span>
				<span
					className="ccb-new-task-chip is-clickable"
					onClick={() =>
						new TaskPickerModal(
							app,
							tasks,
							new Set(),
							(t) => setParent(t.file),
							"Pick the parent task",
						).open()
					}
				>
					<Icon name="corner-left-up" />
					{parent ? (
						<span className="ccb-new-task-chip-text">{parentTitle}</span>
					) : (
						<span className="ccb-task-muted">Parent task</span>
					)}
					{parent && (
						<span
							className="ccb-new-task-clear"
							onClick={(e) => {
								e.stopPropagation();
								setParent(null);
							}}
						>
							<Icon name="x" />
						</span>
					)}
				</span>
				<DatePicker
					value={scheduled ?? ""}
					placeholder="Scheduled"
					onChange={setScheduled}
				/>
				<DatePicker
					value={notBefore ?? ""}
					placeholder="Can't start before"
					onChange={setNotBefore}
				/>
				<DatePicker
					value={completeBy ?? ""}
					placeholder="Complete by"
					onChange={setCompleteBy}
				/>
				<EstimatePicker value={estimate} placeholder="Estimate" onChange={setEstimate} />
			</div>
			<div className="ccb-new-task-foot">
				<div className="ccb-new-task-actions">
					<label className="ccb-new-task-more">
						<input
							type="checkbox"
							checked={more}
							onChange={(e) => setMore(e.target.checked)}
						/>
						Create more
					</label>
					<button className="mod-cta" disabled={busy} onClick={() => void create()}>
						Create task
					</button>
				</div>
				<div className="ccb-new-task-hint">
					{scheduled
						? "Goes on that day's note."
						: "Stays off your daily notes until it's scheduled."}
				</div>
			</div>
		</div>
	);
}
