import { type ReactNode, useMemo, useState } from "react";
import type { TFile } from "obsidian";
import { useApp, useTaskNotes } from "../contexts";
import { useSettings } from "../hooks/useSettings";
import type { TaskSnapshot } from "../../tasks/TaskNoteService";
import { isoDay } from "../../lists/listQuery";
import { asString, useTasksVersion } from "./TaskPanel";
import { TaskListRow } from "./TaskLists";
import { ProjectIcon } from "./ProjectChip";
import { Icon } from "./Props";
import { formatDay } from "./DatePicker";

const DAY = 86400000;
const STALE_DAYS = 30;
const STALLED_DAYS = 7;

function startOfWeek(d: Date): Date {
	const out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
	const back = (out.getDay() + 6) % 7;
	out.setDate(out.getDate() - back);
	return out;
}

function Block({
	title,
	icon,
	hint,
	count,
	children,
}: {
	title: string;
	icon: string;
	hint: string;
	count: number;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(true);
	return (
		<section className="ccb-home-section">
			<div className="ccb-home-section-head" onClick={() => setOpen(!open)}>
				<Icon name={icon} />
				<span className="ccb-home-section-title">{title}</span>
				<span className="ccb-list-group-count">{count}</span>
				<span className="ccb-home-section-extra ccb-task-muted">{hint}</span>
			</div>
			{open && <div className="ccb-list is-compact">{children}</div>}
		</section>
	);
}

function StaleRow({ snap }: { snap: TaskSnapshot }) {
	const tasks = useTaskNotes();
	return (
		<div className="ccb-review-stale">
			<TaskListRow snap={snap} showProject />
			<span className="ccb-review-actions">
				<span
					className="clickable-icon ccb-home-act"
					aria-label="Move to Someday"
					onClick={() => void tasks.setStatusChar(snap.id, "s")}
				>
					<Icon name="archive" />
				</span>
				<span
					className="clickable-icon ccb-home-act is-discard"
					aria-label="Drop (cancel)"
					onClick={() => void tasks.setStatusChar(snap.id, "-")}
				>
					<Icon name="x" />
				</span>
			</span>
		</div>
	);
}

export function WeeklyReview() {
	const app = useApp();
	const tasks = useTaskNotes();
	useSettings();
	const version = useTasksVersion();
	const [offset, setOffset] = useState(0);
	const start = useMemo(() => {
		const s = startOfWeek(new Date());
		s.setDate(s.getDate() + offset * 7);
		return s;
	}, [offset]);
	const from = isoDay(start);
	const end = new Date(start.getTime() + 6 * DAY);
	const to = isoDay(end);

	const data = useMemo(() => {
		const all = tasks.allTasks();
		const variants = tasks.variants();
		const closed = new Set(variants.filter((v) => v.completed).map((v) => v.character));
		const char = (t: TaskSnapshot) => tasks.charOf(t.frontmatter);
		const day = (v: unknown) => asString(v).slice(0, 10);
		const inWeek = (d: string) => d !== "" && d >= from && d <= to;
		const refDay = offset === 0 ? isoDay(new Date()) : isoDay(new Date(end.getTime() + DAY));
		const ago = (d: string) =>
			d ? (new Date(refDay).getTime() - new Date(d).getTime()) / DAY : Infinity;
		const idle = (t: TaskSnapshot) => {
			const s = day(t.frontmatter.scheduled);
			if (s) return ago(s);
			return ago(day(t.frontmatter.dateCreated)) / 2;
		};
		const finished = all.filter(
			(t) => char(t) !== "-" && closed.has(char(t)) && inWeek(day(t.frontmatter.completedDate)),
		);
		const added = all.filter((t) => inWeek(day(t.frontmatter.dateCreated)));
		const missed = all.filter((t) => {
			const c = char(t);
			if (closed.has(c) || c === "+" || c === "s") return false;
			const s = day(t.frontmatter.scheduled);
			const due = day(t.frontmatter.completeBy) || day(t.frontmatter.due);
			return inWeek(s) || (inWeek(due) && due < isoDay(new Date()));
		});
		const stalled = all.filter(
			(t) => (char(t) === "/" || char(t) === "p") && idle(t) >= STALLED_DAYS,
		);
		const stale = all
			.filter((t) => {
				const c = char(t);
				if (closed.has(c) || c === "s" || c === "+" || c === "/" || c === "p") return false;
				const s = day(t.frontmatter.scheduled);
				if (s && ago(s) < 14) return false;
				return ago(day(t.frontmatter.dateCreated)) >= STALE_DAYS;
			})
			.sort((a, b) =>
				day(a.frontmatter.dateCreated).localeCompare(day(b.frontmatter.dateCreated)),
			);
		const byProject = new Map<string, { file: TFile | null; count: number }>();
		for (const t of finished) {
			const p = tasks.resolveProject(t.frontmatter.project, t.file.path);
			const key = p?.path ?? "";
			const e = byProject.get(key) ?? { file: p, count: 0 };
			e.count++;
			byProject.set(key, e);
		}
		const quiet = tasks
			.listProjects()
			.filter((p) => (String(tasks.projectFields(p).status ?? "active") || "active") === "active")
			.filter((p) => !byProject.has(p.path))
			.filter((p) => {
				const s = tasks.projectStats(p);
				return s.total - s.closed > 0;
			});
		return {
			finished,
			added,
			missed,
			stalled,
			stale,
			byProject: Array.from(byProject.values()).sort((a, b) => b.count - a.count),
			quiet,
		};
	}, [tasks, version, from, to, offset]);

	return (
		<div className="ccb-home ccb-review">
			<div className="ccb-home-head">
				<div className="ccb-review-nav">
					<span className="clickable-icon" onClick={() => setOffset(offset - 1)}>
						<Icon name="chevron-left" />
					</span>
					<div className="ccb-projects-dash-title">
						Week of {formatDay(from)}
					</div>
					<span
						className={"clickable-icon" + (offset >= 0 ? " is-disabled" : "")}
						onClick={() => offset < 0 && setOffset(offset + 1)}
					>
						<Icon name="chevron-right" />
					</span>
				</div>
				<div className="ccb-task-muted ccb-projects-dash-sub">
					{data.finished.length} finished · {data.added.length} added ·{" "}
					{data.missed.length} slipped · {data.stalled.length} stalled ·{" "}
					{data.stale.length} gone stale
				</div>
			</div>

			<Block title="Finished" icon="circle-check" count={data.finished.length} hint="completed this week">
				{data.byProject.length > 0 && (
					<div className="ccb-review-projects">
						{data.byProject.map((e) => (
							<span
								key={e.file?.path ?? "none"}
								className="ccb-list-task-project"
								onClick={() => e.file && void app.workspace.getLeaf(false).openFile(e.file)}
							>
								{e.file && <ProjectIcon file={e.file} />}
								{e.file?.basename ?? "No project"} · {e.count}
							</span>
						))}
					</div>
				)}
				{data.finished.length === 0 ? (
					<div className="ccb-task-empty ccb-list-empty">Nothing finished this week yet.</div>
				) : (
					data.finished.map((t) => <TaskListRow key={t.file.path} snap={t} showProject />)
				)}
			</Block>

			<Block title="Slipped" icon="calendar-x" count={data.missed.length} hint="scheduled or due this week, still open">
				{data.missed.length === 0 ? (
					<div className="ccb-task-empty ccb-list-empty">Nothing slipped.</div>
				) : (
					data.missed.map((t) => <TaskListRow key={t.file.path} snap={t} showProject />)
				)}
			</Block>

			<Block title="Stalled" icon="pause-circle" count={data.stalled.length} hint={`in progress or in review, last scheduled ${STALLED_DAYS}+ days ago`}>
				{data.stalled.length === 0 ? (
					<div className="ccb-task-empty ccb-list-empty">Nothing stalled.</div>
				) : (
					data.stalled.map((t) => <TaskListRow key={t.file.path} snap={t} showProject />)
				)}
			</Block>

			<Block title="Quiet projects" icon="folder-clock" count={data.quiet.length} hint="active, open tasks, nothing finished this week">
				{data.quiet.length === 0 ? (
					<div className="ccb-task-empty ccb-list-empty">Every active project moved.</div>
				) : (
					<div className="ccb-review-projects">
						{data.quiet.map((p) => (
							<span
								key={p.path}
								className="ccb-list-task-project"
								onClick={() => void app.workspace.getLeaf(false).openFile(p)}
							>
								<ProjectIcon file={p} />
								{p.basename}
							</span>
						))}
					</div>
				)}
			</Block>

			<Block title="Gone stale" icon="hourglass" count={data.stale.length} hint={`open ${STALE_DAYS}+ days with nothing planned in the last 2 weeks: park in Someday or drop`}>
				{data.stale.length === 0 ? (
					<div className="ccb-task-empty ccb-list-empty">Nothing stale.</div>
				) : (
					data.stale.slice(0, 40).map((t) => <StaleRow key={t.file.path} snap={t} />)
				)}
			</Block>
		</div>
	);
}
