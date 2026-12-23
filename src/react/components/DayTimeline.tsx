import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { useServices } from "../contexts";
import { useSettings } from "../hooks/useSettings";
import { isoDay } from "../../lists/listQuery";
import { GROUP_ORDER, taskTitle } from "../../lists/fields";
import { readEstimate, formatEstimate } from "../../tasks/estimate";
import { focusPercent, readFocus } from "../../tasks/focus";
import { dateFromNoteName } from "../../tasks/taskLine";
import { type Block, formatClock, type LoggedSpan, parseClock, planDay, type PlanTask } from "../../timeline/plan";
import { isOpen, plannedEnd, readWorkLog } from "../../tasks/worklog";
import { asString, StatusIcon, useTasksVersion } from "./TaskPanel";
import { Icon } from "./Props";

const PX_PER_HOUR = 60;
const QUICK_ESTIMATES = [0.25, 0.5, 1, 2, 4];
const TICK_MS = 30000;

function hoursOf(d: Date): number {
	return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}

function shift(day: string, by: number): string {
	const [y, m, d] = day.split("-").map(Number);
	return isoDay(new Date(y, m - 1, d + by));
}

function dayLabel(day: string): string {
	const [y, m, d] = day.split("-").map(Number);
	const date = new Date(y, m - 1, d);
	return date.toLocaleDateString(undefined, {
		weekday: "short",
		month: "short",
		day: "numeric",
		...(y !== new Date().getFullYear() ? { year: "numeric" } : {}),
	});
}

function relative(day: string, today: string): string {
	if (day === today) return "Today";
	if (day === shift(today, 1)) return "Tomorrow";
	if (day === shift(today, -1)) return "Yesterday";
	return "";
}

function useNow(): Date {
	const [now, setNow] = useState(() => new Date());
	useEffect(() => {
		const id = window.setInterval(() => setNow(new Date()), TICK_MS);
		return () => window.clearInterval(id);
	}, []);
	return now;
}

function useFollowedDay(): [string, (d: string) => void] {
	const { app, tasks } = useServices();
	const [day, setDay] = useState(() => {
		const file = app.workspace.getActiveFile();
		const date = file && tasks.isDailyNote(file) ? dateFromNoteName(file.basename) : null;
		return date ?? isoDay(new Date());
	});
	useEffect(() => {
		const ref = app.workspace.on("file-open", (file) => {
			if (!file || !tasks.isDailyNote(file)) return;
			const date = dateFromNoteName(file.basename);
			if (date) setDay(date);
		});
		return () => app.workspace.offref(ref);
	}, [app, tasks]);
	return [day, setDay];
}

function focusLevelOf(percent: number): string {
	if (percent >= 100) return "full";
	return percent <= 0 ? "background" : "partial";
}

function rank(char: string): number {
	const c = char === "" ? " " : char;
	const i = GROUP_ORDER.indexOf(c);
	return i >= 0 ? i : GROUP_ORDER.indexOf(" ") + 0.5;
}

function blockStyle(b: Block, start: number): CSSProperties {
	const top = (b.start - start) * PX_PER_HOUR;
	const height = Math.max(14, (b.end - b.start) * PX_PER_HOUR - 2);
	const style: CSSProperties = { top: top + 1, height };
	if (b.kind !== "free" && b.columns > 1) {
		style.left = `calc(${(b.column / b.columns) * 100}% + 2px)`;
		style.width = `calc(${100 / b.columns}% - 4px)`;
		style.right = "auto";
	}
	return style;
}

export function DayTimeline() {
	const { tasks, taskPanel, calendar } = useServices();
	const settings = useSettings();
	const version = useTasksVersion();
	const now = useNow();
	const [day, setDay] = useFollowedDay();
	const [calTick, setCalTick] = useState(0);
	useEffect(() => calendar.subscribe(() => setCalTick((x) => x + 1)), [calendar]);
	const events = useMemo(() => calendar.eventsFor(day), [calendar, calTick, day]);
	const today = isoDay(now);
	const dayStart = parseClock(settings.timelineDayStart, 9);
	const dayEnd = Math.max(dayStart + 1, parseClock(settings.timelineDayEnd, 18));
	const isToday = day === today;
	const isPast = day < today;
	const nowHours = hoursOf(now);
	const from = isToday ? Math.max(dayStart, Math.ceil(nowHours * 12) / 12) : dayStart;

	const dayTasks = useMemo(() => {
		const closed = new Set(
			tasks.variants().filter((v) => v.completed).map((v) => v.character),
		);
		return tasks
			.allTasks()
			.filter((t) => asString(t.frontmatter.scheduled).slice(0, 10) === day)
			.filter((t) => !closed.has(tasks.charOf(t.frontmatter)))
			.sort((a, b) => rank(tasks.charOf(a.frontmatter)) - rank(tasks.charOf(b.frontmatter)));
	}, [tasks, version, day]);

	const byId = useMemo(() => new Map(dayTasks.map((t) => [t.id, t])), [dayTasks]);

	const unestimated = useMemo(
		() => dayTasks.filter((t) => readEstimate(t.frontmatter.estimate) == null),
		[dayTasks],
	);

	const runs = useMemo(() => {
		const map = new Map<string, { start: number; end: number }>();
		if (!isToday) return map;
		for (const t of dayTasks) {
			if (tasks.charOf(t.frontmatter) !== "/") continue;
			const entry = readWorkLog(t.frontmatter).find((e) => isOpen(e) && e.date === day);
			const end = entry ? plannedEnd(entry, readEstimate(t.frontmatter.estimate)) : null;
			if (entry && end != null) map.set(t.id, { start: entry.start, end });
		}
		return map;
	}, [dayTasks, tasks, isToday, day]);

	const overdue = dayTasks.filter((t) => {
		const run = runs.get(t.id);
		return run != null && from >= run.end;
	});

	const logged = useMemo(() => {
		const spans: LoggedSpan[] = [];
		for (const t of tasks.allTasks()) {
			for (const e of readWorkLog(t.frontmatter)) {
				if (e.date !== day || e.end == null) continue;
				spans.push({ id: t.id, title: taskTitle(tasks, t), start: e.start, end: e.end, guessed: e.guessed });
			}
		}
		return spans;
	}, [tasks, version, day]);

	const plan = useMemo(() => {
		const list: PlanTask[] = [];
		const spans = [...logged];
		for (const t of dayTasks) {
			const estimate = readEstimate(t.frontmatter.estimate);
			if (estimate == null) continue;
			const run = runs.get(t.id);
			const task: PlanTask = {
				id: t.id,
				title: taskTitle(tasks, t),
				estimate,
				focus: focusPercent(readFocus(t.frontmatter.focus), settings),
			};
			if (run && from >= run.end) {
				spans.push({ id: t.id, title: task.title, start: run.start, end: run.end, guessed: true });
				continue;
			}
			if (run) task.fixed = run;
			list.push(task);
		}
		return planDay({ tasks: list, events, dayStart, dayEnd, from, logged: spans });
	}, [dayTasks, events, dayStart, dayEnd, from, tasks, settings, runs, logged]);

	const background = plan.blocks.filter(
		(b): b is Extract<Block, { kind: "task" }> => b.kind === "task" && b.task.focus <= 0,
	);
	const railIds = [...new Set(background.map((b) => b.task.id))];
	const shown = plan.blocks.filter((b) => !(b.kind === "task" && b.task.focus <= 0));
	const hours: number[] = [];
	for (let h = Math.ceil(dayStart); h <= Math.floor(dayEnd); h++) hours.push(h);
	const connected = calendar.connected();
	const calendarIndex = new Map(connected.map((p, i) => [p.id, i]));

	return (
		<div className="ccb-timeline">
			<div className="ccb-timeline-head">
				<button
					className="clickable-icon"
					aria-label="Previous day"
					onClick={() => setDay(shift(day, -1))}
				>
					<Icon name="chevron-left" />
				</button>
				<div className="ccb-timeline-day">
					<span>{dayLabel(day)}</span>
					{relative(day, today) && (
						<span className="ccb-timeline-rel">{relative(day, today)}</span>
					)}
				</div>
				<button
					className="clickable-icon"
					aria-label="Next day"
					onClick={() => setDay(shift(day, 1))}
				>
					<Icon name="chevron-right" />
				</button>
				{!isToday && (
					<button className="ccb-timeline-today" onClick={() => setDay(today)}>
						Today
					</button>
				)}
			</div>
			<div className="ccb-timeline-summary">
				{dayTasks.length === 0
					? "No open tasks scheduled for this day."
					: `${dayTasks.length - unestimated.length} planned (${formatEstimate(plan.plannedHours)}) · ${formatEstimate(plan.freeHours)} free`}
				{unestimated.length > 0 && (
					<span className="ccb-timeline-warn">
						{" "}
						· {unestimated.length} need{unestimated.length === 1 ? "s" : ""} an estimate
					</span>
				)}
			</div>
			{connected.length === 0 && (
				<div className="ccb-timeline-note">
					No calendar connected, so the whole day counts as free.
				</div>
			)}
			{isPast && <div className="ccb-timeline-note">This day is over. Showing how it would have flowed.</div>}
			{unestimated.length > 0 && (
				<div className="ccb-timeline-needs">
					<div className="ccb-timeline-bg-head">Needs an estimate</div>
					<div className="ccb-timeline-note">These stay off the timeline until you say how long they take.</div>
					{unestimated.map((t) => (
						<div key={t.id} className="ccb-timeline-needs-row">
							<span
								className="ccb-timeline-needs-title"
								onClick={() => taskPanel.show(t.id)}
							>
								{taskTitle(tasks, t)}
							</span>
							<span className="ccb-timeline-needs-chips">
								{QUICK_ESTIMATES.map((h) => (
									<button
										key={h}
										type="button"
										className="ccb-timeline-chip"
										onClick={() => void tasks.setField(t.id, "estimate", h)}
									>
										{formatEstimate(h)}
									</button>
								))}
							</span>
						</div>
					))}
				</div>
			)}
			{overdue.length > 0 && (
				<div className="ccb-timeline-still">
					{overdue.map((t) => {
						const run = runs.get(t.id);
						return (
							<div key={t.id} className="ccb-timeline-still-row">
								<div className="ccb-timeline-bg-head">Still going?</div>
								<span className="ccb-timeline-needs-title" onClick={() => taskPanel.show(t.id)}>
									{taskTitle(tasks, t)}
								</span>
								<span className="ccb-timeline-note">
									Its time ran out at {formatClock(run?.end ?? 0)}. Until you answer, the rest of the day plans as if it's finished.
								</span>
								<span className="ccb-timeline-needs-chips">
									<button type="button" className="ccb-timeline-chip mod-cta" onClick={() => void tasks.setStatusChar(t.id, "x")}>
										Done
									</button>
									<button type="button" className="ccb-timeline-chip" onClick={() => void tasks.extendWork(t.id, 0.25)}>
										+15m
									</button>
									<button type="button" className="ccb-timeline-chip" onClick={() => void tasks.extendWork(t.id, 0.5)}>
										+30m
									</button>
									<button type="button" className="ccb-timeline-chip" onClick={() => void tasks.extendWork(t.id, 1)}>
										+1h
									</button>
									<button type="button" className="ccb-timeline-chip" onClick={() => void tasks.setStatusChar(t.id, " ")}>
										Paused
									</button>
								</span>
							</div>
						);
					})}
				</div>
			)}
			<div className="ccb-timeline-grid" style={{ height: (dayEnd - dayStart) * PX_PER_HOUR }}>
				{hours.map((h) => (
					<div
						key={h}
						className="ccb-timeline-hour"
						style={{ top: (h - dayStart) * PX_PER_HOUR }}
					>
						<span>{formatClock(h)}</span>
					</div>
				))}
				{railIds.length > 0 && (
					<div className="ccb-timeline-rails">
						{background.map((b) => (
							<div
								key={`rail-${b.task.id}-${b.part}`}
								className="ccb-timeline-rail"
								style={{
									top: (b.start - dayStart) * PX_PER_HOUR + 1,
									height: Math.max(6, (b.end - b.start) * PX_PER_HOUR - 2),
									left: railIds.indexOf(b.task.id) * 6,
								}}
								title={`${b.task.title} · ${formatClock(b.start)} – ${formatClock(b.end)} · in the background`}
								onClick={() => taskPanel.show(b.task.id)}
							/>
						))}
					</div>
				)}
				<div className="ccb-timeline-lane" style={{ left: railIds.length * 6 + (railIds.length ? 2 : 0) }}>
					{shown.map((b) => {
						const style = blockStyle(b, dayStart);
						const short = (b.end - b.start) * PX_PER_HOUR < 40;
						const time = `${formatClock(b.start)} – ${formatClock(b.end)}`;
						if (b.kind === "free") {
							return (
								<div
									key={`free-${b.start}`}
									className="ccb-timeline-block is-free"
									style={style}
								>
									{formatEstimate(b.end - b.start)} free
								</div>
							);
						}
						if (b.kind === "event") {
							const idx = calendarIndex.get(b.event.calendar) ?? 0;
							return (
								<div
									key={`event-${b.event.id}`}
									className={`ccb-timeline-block is-event is-cal-${idx % 4}${short ? " is-short" : ""}`}
									style={style}
									title={`${b.event.title} · ${time}`}
								>
									<span className="ccb-timeline-title">{b.event.title}</span>
									{!short && <span className="ccb-timeline-time">{time}</span>}
								</div>
							);
						}
						if (b.kind === "logged") {
							return (
								<div
									key={`log-${b.span.id}-${b.start}`}
									className={`ccb-timeline-block is-logged${b.span.guessed ? " is-guessed" : ""}${short ? " is-short" : ""}`}
									style={style}
									title={`${b.span.title} · ${time}${b.span.guessed ? " · end is a guess" : ""}`}
									onClick={() => taskPanel.show(b.span.id)}
								>
									<span className="ccb-timeline-title">{b.span.title}</span>
									{!short && (
										<span className="ccb-timeline-time">
											{time}
											{b.span.guessed ? " · end guessed" : ""}
										</span>
									)}
								</div>
							);
						}
						const snap = byId.get(b.task.id);
						const char = snap ? tasks.charOf(snap.frontmatter) : "";
						return (
							<div
								key={`task-${b.task.id}-${b.part}`}
								className={`ccb-timeline-block is-task is-focus-${focusLevelOf(b.task.focus)}${short ? " is-short" : ""}${b.running ? " is-running" : ""}${b.columns > 2 ? " is-narrow" : ""}`}
								title={`${b.task.title} · ${time} · ${b.task.focus}% focus`}
								style={style}
								onClick={(e) => {
									if ((e.target as Element).closest(".ccb-status-icon")) return;
									taskPanel.show(b.task.id);
								}}
							>
								<StatusIcon char={char} onPick={(c) => void tasks.setStatusChar(b.task.id, c)} />
								<span className="ccb-timeline-main">
									<span className="ccb-timeline-title">{b.task.title}</span>
									{!short && (
										<span className="ccb-timeline-time">
											{time} ·{" "}
											{b.running ? "started" : formatEstimate(b.task.estimate ?? 0)}
										</span>
									)}
								</span>
								{b.parts > 1 && (
									<span className="ccb-timeline-part">
										{b.part} of {b.parts}
									</span>
								)}
							</div>
						);
					})}
					{isToday && nowHours >= dayStart && nowHours <= dayEnd && (
						<div
							className="ccb-timeline-now"
							style={{ top: (nowHours - dayStart) * PX_PER_HOUR }}
						/>
					)}
				</div>
			</div>
			{background.length > 0 && (
				<div className="ccb-timeline-bg">
					<div className="ccb-timeline-bg-head">In the background</div>
					{railIds.map((tid) => {
						const parts = background.filter((b) => b.task.id === tid);
						const first = parts[0];
						const last = parts[parts.length - 1];
						return (
							<div
								key={tid}
								className="ccb-timeline-overflow-row"
								onClick={() => taskPanel.show(tid)}
							>
								<span>{first.task.title}</span>
								<span className="ccb-task-muted">
									{formatClock(first.start)} – {formatClock(last.end)}
								</span>
							</div>
						);
					})}
				</div>
			)}
			{plan.overflow.length > 0 && (
				<div className="ccb-timeline-overflow">
					<div className="ccb-timeline-overflow-head">Doesn't fit this day</div>
					{plan.overflow.map((o) => (
						<div
							key={o.task.id}
							className="ccb-timeline-overflow-row"
							onClick={() => taskPanel.show(o.task.id)}
						>
							<span>{o.task.title}</span>
							<span className="ccb-timeline-warn">
								{formatEstimate(o.hoursLeft)} {o.started ? "left over" : "over"}
							</span>
						</div>
					))}
				</div>
			)}
		</div>
	);
}
