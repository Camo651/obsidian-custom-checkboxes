import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useApp, useTaskNotes, useTaskPanel } from "../contexts";
import { useSettings, useVariantMap } from "../hooks/useSettings";
import type { TaskSnapshot } from "../../tasks/TaskNoteService";
import { plainTitle } from "../../tasks/taskLine";
import { CheckboxIcon } from "./CheckboxIcon";
import { DatePicker, isPast } from "./DatePicker";
import { EstimatePicker } from "./EstimatePicker";
import { FocusPicker } from "./FocusPicker";
import { FOCUS_LEVELS, focusLabel, readFocus } from "../../tasks/focus";
import { ESTIMATE_PRESETS, formatEstimate, readEstimate } from "../../tasks/estimate";
import { isoDay } from "../../lists/listQuery";
import type { DragMenuEntry } from "./DragMenu";
import type { TaskNoteService } from "../../tasks/TaskNoteService";
import type { App } from "obsidian";
import type { CustomCheckboxesSettings as Settings } from "../../types";

export function shortcutDays(): { label: string; day: string }[] {
	const t = new Date();
	const at = (n: number) => isoDay(new Date(t.getFullYear(), t.getMonth(), t.getDate() + n));
	const toMonday = ((8 - t.getDay()) % 7) || 7;
	return [
		{ label: "Today", day: at(0) },
		{ label: "Tomorrow", day: at(1) },
		{ label: "Next week", day: at(toMonday) },
	];
}
import { ProjectIcon } from "./ProjectChip";
import { Icon } from "./Props";
import { asString } from "./TaskPanel";
import {
	ConfirmModal,
	ProjectPickerModal,
	TaskPickerModal,
} from "../../obsidian/pickers";

export interface QuickEditAt {
	x: number;
	y: number;
}

const SHEET_WIDTH = 600;

export function TaskQuickEdit({
	snap,
	at,
	onClose,
}: {
	snap: TaskSnapshot;
	at: QuickEditAt;
	onClose: () => void;
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	const panel = useTaskPanel();
	const settings = useSettings();
	const variantMap = useVariantMap();
	const ref = useRef<HTMLDivElement | null>(null);
	const sheet = window.innerWidth < SHEET_WIDTH;
	const [pos, setPos] = useState({ top: at.y, left: at.x });
	const id = snap.id;
	const fm = snap.frontmatter;
	const char = tasks.charOf(fm);
	const closed = variantMap.get(char)?.completed ?? false;
	const title = plainTitle(asString(fm.title)) || snap.file.basename;
	const project = tasks.resolveProject(fm.project, snap.file.path);
	const parent = tasks.parentTaskOf(id);
	const scheduled = asString(fm.scheduled).slice(0, 10);
	const notBefore = asString(fm.notBefore).slice(0, 10);
	const completeBy = (asString(fm.completeBy) || asString(fm.due)).slice(0, 10);

	useLayoutEffect(() => {
		if (sheet) return;
		const w = ref.current?.offsetWidth ?? 280;
		const h = ref.current?.offsetHeight ?? 360;
		const left = Math.max(8, Math.min(at.x, window.innerWidth - w - 8));
		const top = Math.max(8, Math.min(at.y, window.innerHeight - h - 8));
		setPos({ top, left });
	}, [at, sheet]);

	useEffect(() => {
		const down = (e: PointerEvent) => {
			const t = e.target as Element;
			if (ref.current?.contains(t) || t.closest?.(".ccb-pop, .modal-container, .menu")) return;
			onClose();
		};
		const key = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		const timer = window.setTimeout(
			() => document.addEventListener("pointerdown", down, true),
			0,
		);
		document.addEventListener("keydown", key, true);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("pointerdown", down, true);
			document.removeEventListener("keydown", key, true);
		};
	}, [onClose]);

	const row = (icon: string, label: string, body: React.ReactNode) => (
		<div className="ccb-quick-row">
			<span className="ccb-quick-label">
				<Icon name={icon} />
				{label}
			</span>
			<span className="ccb-quick-value">{body}</span>
		</div>
	);

	return createPortal(
		<>
			{sheet && (
				<div
					className="ccb-quick-scrim"
					onPointerDown={(e) => e.stopPropagation()}
					onClick={(e) => {
						e.stopPropagation();
						onClose();
					}}
				/>
			)}
			<div
				ref={ref}
				className={"ccb-quick" + (sheet ? " is-sheet" : "")}
				style={sheet ? undefined : { position: "fixed", top: pos.top, left: pos.left }}
				onClick={(e) => e.stopPropagation()}
				onDoubleClick={(e) => e.stopPropagation()}
				onPointerDown={(e) => e.stopPropagation()}
				onContextMenu={(e) => e.stopPropagation()}
			>
				<div className="ccb-quick-title">{title}</div>
				<div className="ccb-quick-statuses">
					{settings.variants.map((v) => (
						<span
							key={v.character}
							className={"ccb-quick-status" + (v.character === char ? " is-current" : "")}
							aria-label={v.name || "Open"}
							title={v.name || "Open"}
							onClick={() => void tasks.setStatusChar(id, v.character)}
						>
							<CheckboxIcon char={v.character} variant={v} interactive={false} />
						</span>
					))}
				</div>
				{row(
					"folder-kanban",
					"Project",
					<span
						className={"ccb-quick-pick" + (project ? "" : " is-empty")}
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
						{project ? (
							<>
								<ProjectIcon file={project} />
								{project.basename}
							</>
						) : (
							"No project"
						)}
					</span>,
				)}
				{row(
					"corner-left-up",
					"Parent task",
					<span
						className={"ccb-quick-pick" + (parent ? "" : " is-empty")}
						onClick={() =>
							new TaskPickerModal(
								app,
								tasks,
								new Set([id, ...tasks.descendantsOf(snap.file)]),
								(t) => void tasks.setParentTask(id, t.file),
								"Pick the parent task",
							).open()
						}
					>
						{parent ? plainTitle(parent.title) || parent.file.basename : "None"}
					</span>,
				)}
				{row(
					"calendar",
					"Scheduled",
					<span className="ccb-quick-schedule">
						<DatePicker
							value={scheduled}
							placeholder="Pick a day"
							onChange={(d) => void tasks.setScheduled(id, d)}
						/>
						<span className="ccb-quick-shortcuts">
							{shortcutDays()
								.filter((s) => s.day !== scheduled)
								.map((s) => (
									<span
										key={s.label}
										className="ccb-quick-shortcut"
										onClick={() => void tasks.setScheduled(id, s.day)}
									>
										{s.label}
									</span>
								))}
						</span>
					</span>,
				)}
				{row(
					"hourglass",
					"Can't start before",
					<DatePicker
						value={notBefore}
						placeholder="Any time"
						onChange={(d) => void tasks.setField(id, "notBefore", d)}
					/>,
				)}
				{row(
					"flag",
					"Complete by",
					<DatePicker
						value={completeBy}
						placeholder="No deadline"
						tone={completeBy && isPast(completeBy) && !closed ? "warn" : "normal"}
						onChange={(d) => {
							void tasks
								.setField(id, "completeBy", d)
								.then(() => (fm.due != null ? tasks.setField(id, "due", null) : undefined));
						}}
					/>,
				)}
				{row(
					"timer",
					"Estimate",
					<EstimatePicker
						value={readEstimate(fm.estimate)}
						placeholder="No estimate"
						onChange={(h) => void tasks.setField(id, "estimate", h)}
					/>,
				)}
				{row(
					"brain",
					"Focus",
					<FocusPicker
						value={readFocus(fm.focus)}
						onChange={(f) => void tasks.setField(id, "focus", f === "full" ? null : f)}
					/>,
				)}
				<div className="ccb-quick-actions">
					<span
						className="ccb-quick-action"
						onClick={() => {
							onClose();
							void app.workspace.getLeaf(false).openFile(snap.file);
						}}
					>
						<Icon name="file-text" />
						Open note
					</span>
					<span
						className="ccb-quick-action"
						onClick={() => {
							onClose();
							panel.show(id);
						}}
					>
						<Icon name="panel-right" />
						Details
					</span>
					<span
						className="ccb-quick-action is-danger"
						onClick={() => {
							onClose();
							new ConfirmModal(
								app,
								"Delete task?",
								`"${title}" will be moved to the trash. Lines that showed it become plain checkboxes.`,
								"Delete",
								() => {
									void tasks.deleteTask(id).then((ok) => {
										if (ok && panel.getCurrent()?.id === id) panel.set(null);
									});
								},
							).open();
						}}
					>
						<Icon name="trash-2" />
						Delete
					</span>
				</div>
			</div>
		</>,
		document.body,
	);
}

const HOLD_MS = 400;
const MOVE_PX = 8;

export function useQuickEditTrigger(open: (at: QuickEditAt, drag: boolean) => void) {
	const timer = useRef<number | null>(null);
	const start = useRef<{ x: number; y: number } | null>(null);
	const fired = useRef(false);
	const cancel = () => {
		if (timer.current != null) window.clearTimeout(timer.current);
		timer.current = null;
		start.current = null;
	};
	const skip = (t: EventTarget | null) =>
		!!(t as Element | null)?.closest?.(".ccb-status-icon, .ccb-list-task-project");
	return {
		fired,
		handlers: {
			onPointerDown: (e: React.PointerEvent) => {
				fired.current = false;
				if (e.button !== 0 || skip(e.target)) return;
				start.current = { x: e.clientX, y: e.clientY };
				const at = { x: e.clientX, y: e.clientY };
				timer.current = window.setTimeout(() => {
					fired.current = true;
					timer.current = null;
					navigator.vibrate?.(10);
					open(at, true);
				}, HOLD_MS);
			},
			onPointerMove: (e: React.PointerEvent) => {
				const s = start.current;
				if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > MOVE_PX) cancel();
			},
			onPointerUp: cancel,
			onPointerCancel: cancel,
			onPointerLeave: cancel,
			onContextMenu: (e: React.MouseEvent) => {
				if (skip(e.target)) return;
				e.preventDefault();
				if (fired.current) return;
				cancel();
				fired.current = true;
				open({ x: e.clientX, y: e.clientY }, false);
			},
		},
	};
}

export function taskMenuEntries({
	app,
	tasks,
	settings,
	snap,
	showPanel,
	clearPanelIf,
	editAll,
}: {
	app: App;
	tasks: TaskNoteService;
	settings: Settings;
	snap: TaskSnapshot;
	showPanel: () => void;
	clearPanelIf: () => void;
	editAll: () => void;
}): DragMenuEntry[] {
	const id = snap.id;
	const fm = snap.frontmatter;
	const char = tasks.charOf(fm);
	const title = plainTitle(asString(fm.title)) || snap.file.basename;
	const scheduled = asString(fm.scheduled).slice(0, 10);
	const notBefore = asString(fm.notBefore).slice(0, 10);
	const completeBy = (asString(fm.completeBy) || asString(fm.due)).slice(0, 10);
	const project = tasks.resolveProject(fm.project, snap.file.path);
	const parent = tasks.parentTaskOf(id);
	const days = shortcutDays();
	const estimate = readEstimate(fm.estimate);
	const dateMenu = (
		key: string,
		current: string,
		set: (d: string | null) => void,
		clearLabel: string,
	): DragMenuEntry[] => [
		...days.map((d) => ({
			key: `${key}-${d.label}`,
			label: d.label,
			icon: "calendar",
			active: d.day === current,
			run: () => set(d.day),
		})),
		{ key: `${key}-pick`, label: "Pick a date…", icon: "calendar-search", run: editAll },
		...(current
			? (["separator", { key: `${key}-clear`, label: clearLabel, icon: "x", run: () => set(null) }] as DragMenuEntry[])
			: []),
	];
	const done = settings.variants.find((v) => v.character === "x") ?? settings.variants.find((v) => v.completed);
	const doing = settings.variants.find((v) => v.character === "/");
	const quick: DragMenuEntry[] = [
		...days.map((d) => ({
			key: `quick-${d.label}`,
			label: d.label,
			icon: d.label === "Today" ? "sun" : d.label === "Tomorrow" ? "sunrise" : "calendar-range",
			active: d.day === scheduled,
			run: () => void tasks.setScheduled(id, d.day),
		})),
		...(done
			? [{
				key: "quick-done",
				label: done.name || "Done",
				iconNode: <CheckboxIcon char={done.character} variant={done} interactive={false} />,
				active: done.character === char,
				run: () => void tasks.setStatusChar(id, done.character),
			}]
			: []),
		...(doing
			? [{
				key: "quick-doing",
				label: doing.name || "In progress",
				iconNode: <CheckboxIcon char={doing.character} variant={doing} interactive={false} />,
				active: doing.character === char,
				run: () => void tasks.setStatusChar(id, doing.character),
			}]
			: []),
	];
	return [
		...quick,
		"separator",
		{
			key: "status",
			label: "Status",
			icon: "circle-dot",
			children: settings.variants.map((v) => ({
				key: `status-${v.character || "open"}`,
				label: v.name || "Open",
				iconNode: <CheckboxIcon char={v.character} variant={v} interactive={false} />,
				active: v.character === char,
				run: () => void tasks.setStatusChar(id, v.character),
			})),
		},
		{
			key: "schedule",
			label: "Reschedule",
			icon: "calendar",
			children: dateMenu("schedule", scheduled, (d) => void tasks.setScheduled(id, d), "Unschedule"),
		},
		{
			key: "project",
			label: "Project",
			icon: "folder-kanban",
			hint: project?.basename,
			children: [
				{
					key: "project-pick",
					label: "Choose project…",
					icon: "folder-search",
					run: () =>
						new ProjectPickerModal(app, tasks, null, (p) => void tasks.setProject(id, p), "No project").open(),
				},
				...(project
					? ([{ key: "project-clear", label: "Remove from project", icon: "x", run: () => void tasks.setProject(id, null) }] as DragMenuEntry[])
					: []),
			],
		},
		{
			key: "parent",
			label: "Parent task",
			icon: "corner-left-up",
			children: [
				{
					key: "parent-pick",
					label: "Choose parent…",
					icon: "search",
					run: () =>
						new TaskPickerModal(
							app,
							tasks,
							new Set([id, ...tasks.descendantsOf(snap.file)]),
							(t) => void tasks.setParentTask(id, t.file),
							"Pick the parent task",
						).open(),
				},
				...(parent
					? ([{ key: "parent-clear", label: "Remove parent", icon: "x", run: () => void tasks.setParentTask(id, null) }] as DragMenuEntry[])
					: []),
			],
		},
		{
			key: "estimate",
			label: "Estimate",
			icon: "timer",
			hint: estimate != null ? formatEstimate(estimate) : undefined,
			children: [
				...ESTIMATE_PRESETS.map((h) => ({
					key: `estimate-${h}`,
					label: formatEstimate(h),
					icon: "timer",
					active: h === estimate,
					run: () => void tasks.setField(id, "estimate", h),
				})),
				{ key: "estimate-custom", label: "Custom…", icon: "pencil", run: editAll },
				...(estimate != null
					? (["separator", { key: "estimate-clear", label: "Clear estimate", icon: "x", run: () => void tasks.setField(id, "estimate", null) }] as DragMenuEntry[])
					: []),
			],
		},
		{
			key: "focus",
			label: "Focus",
			icon: "brain",
			hint: focusLabel(readFocus(fm.focus)),
			children: FOCUS_LEVELS.map((f) => ({
				key: `focus-${f.level}`,
				label: f.label,
				icon: f.icon,
				active: readFocus(fm.focus) === f.level,
				run: () => void tasks.setField(id, "focus", f.level === "full" ? null : f.level),
			})),
		},
		{
			key: "due",
			label: "Complete by",
			icon: "flag",
			children: dateMenu(
				"due",
				completeBy,
				(d) =>
					void tasks
						.setField(id, "completeBy", d)
						.then(() => (fm.due != null ? tasks.setField(id, "due", null) : undefined)),
				"Remove deadline",
			),
		},
		{
			key: "start",
			label: "Can't start before",
			icon: "hourglass",
			children: dateMenu("start", notBefore, (d) => void tasks.setField(id, "notBefore", d), "Clear"),
		},
	];
}
