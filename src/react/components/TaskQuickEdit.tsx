import { useEffect, useRef, useState } from "react";
import type { TaskSnapshot } from "../../tasks/TaskNoteService";
import { CheckboxIcon } from "./CheckboxIcon";
import { CalendarBody } from "./DatePicker";
import { FOCUS_LEVELS, focusLabel, readFocus } from "../../tasks/focus";
import { ESTIMATE_PRESETS, formatEstimate, parseEstimate, readEstimate } from "../../tasks/estimate";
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
import { asString } from "./TaskPanel";
import {
	ProjectPickerModal,
	TaskPickerModal,
} from "../../obsidian/pickers";

export interface QuickEditAt {
	x: number;
	y: number;
}

const HOLD_MS = 400;
const MOVE_PX = 8;

export function useQuickEditTrigger(open: (at: QuickEditAt, drag: boolean, mouse: boolean) => void) {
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
				const mouse = e.pointerType === "mouse";
				timer.current = window.setTimeout(() => {
					fired.current = true;
					timer.current = null;
					navigator.vibrate?.(10);
					open(at, true, mouse);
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
				const type = (e.nativeEvent as PointerEvent).pointerType;
				open({ x: e.clientX, y: e.clientY }, false, type !== "touch" && type !== "pen");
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
}: {
	app: App;
	tasks: TaskNoteService;
	settings: Settings;
	snap: TaskSnapshot;
	showPanel: () => void;
	clearPanelIf: () => void;
}): DragMenuEntry[] {
	const id = snap.id;
	const fm = snap.frontmatter;
	const char = tasks.charOf(fm);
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
		{
			key: `${key}-pick`,
			label: "Pick a date…",
			icon: "calendar-search",
			panel: (close) => (
				<CalendarBody
					value={current}
					onPick={(d) => {
						close();
						set(d);
					}}
				/>
			),
		},
		...(current
			? (["separator", { key: `${key}-clear`, label: clearLabel, icon: "x", run: () => set(null) }] as DragMenuEntry[])
			: []),
	];
	return [
		{
			key: "status",
			label: "Status",
			icon: "circle-dot",
			children: [
				...settings.variants.filter((v) => v.character === "x" || v.character === "/").sort((a) => (a.character === "x" ? -1 : 1)),
				...settings.variants.filter((v) => v.character !== "x" && v.character !== "/"),
			].map((v) => ({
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
				{
					key: "estimate-custom",
					label: "Custom…",
					icon: "pencil",
					panel: (close) => (
						<EstimateInput
							value={estimate}
							onSet={(h) => {
								close();
								void tasks.setField(id, "estimate", h);
							}}
						/>
					),
				},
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

function EstimateInput({ value, onSet }: { value: number | null; onSet: (h: number) => void }) {
	const [text, setText] = useState(value != null ? formatEstimate(value) : "");
	const parsed = parseEstimate(text);
	const ref = useRef<HTMLInputElement | null>(null);
	useEffect(() => {
		ref.current?.focus();
		ref.current?.select();
	}, []);
	return (
		<div className="ccb-drag-input">
			<input
				ref={ref}
				type="text"
				inputMode="text"
				placeholder="e.g. 20m, 1.5h, 1h 30m"
				value={text}
				onChange={(e) => setText(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter" && parsed != null) {
						e.preventDefault();
						e.stopPropagation();
						onSet(parsed);
					}
				}}
			/>
			<button
				type="button"
				className="mod-cta"
				disabled={parsed == null}
				onClick={() => parsed != null && onSet(parsed)}
			>
				{parsed != null ? `Set ${formatEstimate(parsed)}` : "Set"}
			</button>
		</div>
	);
}
