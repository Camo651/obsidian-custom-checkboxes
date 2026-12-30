import { type ReactNode, useMemo, useState } from "react";
import { useApp, useServices, useTaskNotes, useTaskPanel } from "../contexts";
import { useSettings } from "../hooks/useSettings";
import type { TaskSnapshot } from "../../tasks/TaskNoteService";
import { isoDay } from "../../lists/listQuery";
import { RANKING_RULES, rankTasks } from "../../lists/ranking";
import { taskTitle } from "../../lists/fields";
import { asString, useTasksVersion } from "./TaskPanel";
import { TaskListRow } from "./TaskLists";
import { ProjectIcon } from "./ProjectChip";
import { Icon } from "./Props";
import { NewTaskModal } from "../../obsidian/newTaskModal";

function Section({
	title,
	icon,
	count,
	children,
	extra,
}: {
	title: string;
	icon: string;
	count?: number;
	children: ReactNode;
	extra?: ReactNode;
}) {
	return (
		<section className="ccb-home-section">
			<div className="ccb-home-section-head">
				<Icon name={icon} />
				<span className="ccb-home-section-title">{title}</span>
				{count != null && <span className="ccb-list-group-count">{count}</span>}
				{extra && <span className="ccb-home-section-extra">{extra}</span>}
			</div>
			<div className="ccb-list is-compact">{children}</div>
		</section>
	);
}

function SuggestionRow({ snap }: { snap: TaskSnapshot }) {
	const app = useApp();
	const tasks = useTaskNotes();
	const panel = useTaskPanel();
	const project = tasks.resolveProject(snap.frontmatter.project, snap.file.path);
	const accept = () => void tasks.setStatusChar(snap.id, "");
	const discard = async () => {
		await tasks.setStatusChar(snap.id, "-");
		await tasks.setField(snap.id, "suggestionDiscarded", isoDay(new Date()));
	};
	return (
		<div className="ccb-list-task ccb-home-suggestion">
			<span className="ccb-home-suggestion-mark">
				<Icon name="sparkles" />
			</span>
			<span className="ccb-list-task-title" onClick={() => panel.show(snap.id)}>
				{taskTitle(tasks, snap)}
			</span>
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
				<span
					className="clickable-icon ccb-home-act"
					aria-label="Edit"
					onClick={() => panel.show(snap.id)}
				>
					<Icon name="pencil" />
				</span>
				<span
					className="clickable-icon ccb-home-act is-accept"
					aria-label="Save as a to-do"
					onClick={accept}
				>
					<Icon name="check" />
				</span>
				<span
					className="clickable-icon ccb-home-act is-discard"
					aria-label="Discard"
					onClick={() => void discard()}
				>
					<Icon name="x" />
				</span>
			</span>
		</div>
	);
}

function Shown<T>({
	items,
	limit,
	render,
	empty,
}: {
	items: T[];
	limit: number;
	render: (item: T) => ReactNode;
	empty: string;
}) {
	const [shown, setShown] = useState(limit);
	if (items.length === 0) return <div className="ccb-task-empty ccb-list-empty">{empty}</div>;
	return (
		<>
			{items.slice(0, shown).map(render)}
			{items.length > shown && (
				<div className="ccb-list-more" onClick={() => setShown(shown + limit * 2)}>
					Show {Math.min(items.length - shown, limit * 2)} more
				</div>
			)}
		</>
	);
}

export function Home({
	openTasks,
	openProjects,
	openReview,
}: {
	openTasks: () => void;
	openProjects: () => void;
	openReview: () => void;
}) {
	const services = useServices();
	const { app, tasks } = services;
	useSettings();
	const version = useTasksVersion();
	const [showRules, setShowRules] = useState(false);
	const today = isoDay(new Date());

	const data = useMemo(() => {
		const all = tasks.tasksForList(null);
		const closed = new Set(
			tasks.variants().filter((v) => v.completed).map((v) => v.character),
		);
		const char = (t: TaskSnapshot) => tasks.charOfTask(t);
		const day = (v: unknown) => asString(v).slice(0, 10);
		const suggestions = all.filter((t) => char(t) === "+");
		const doing = all.filter((t) => char(t) === "/");
		const review = all.filter((t) => char(t) === "p");
		const onToday = new Map(
			tasks
				.tasksForList(today)
				.filter((t) => t.instance)
				.map((t) => [t.id, t]),
		);
		const todayList = all
			.map((t) => onToday.get(t.id) ?? t)
			.filter((t) => {
				const c = char(t);
				if (closed.has(c) || c === "/" || c === "+") return false;
				const s = day(t.frontmatter.scheduled);
				const due = day(t.frontmatter.completeBy) || day(t.frontmatter.due);
				return s === today || (due !== "" && due <= today);
			})
			.sort((a, b) =>
				day(a.frontmatter.scheduled).localeCompare(day(b.frontmatter.scheduled)),
			);
		const shownIds = new Set([...doing, ...todayList, ...review].map((t) => t.id));
		const ranked = rankTasks(tasks, today).filter((r) => !shownIds.has(r.task.id));
		return { suggestions, doing, review, todayList, ranked };
	}, [tasks, version, today]);

	const when = new Date().toLocaleDateString(undefined, {
		weekday: "long",
		month: "long",
		day: "numeric",
	});

	return (
		<div className="ccb-home">
			<div className="ccb-home-head">
				<div className="ccb-projects-dash-title">{when}</div>
				<div className="ccb-task-muted ccb-projects-dash-sub">
					{data.doing.length} in progress · {data.todayList.length} for today ·{" "}
					{data.suggestions.length} to review
				</div>
				<div className="ccb-home-actions">
					<button
						className="mod-cta ccb-list-btn"
						onClick={() => new NewTaskModal(app, services, {}, "New task").open()}
					>
						<Icon name="plus" />
						New task
					</button>
					<button className="ccb-list-btn" onClick={openTasks}>
						<Icon name="list-checks" />
						Tasks
					</button>
					<button className="ccb-list-btn" onClick={openProjects}>
						<Icon name="folder-kanban" />
						Projects
					</button>
					<button className="ccb-list-btn" onClick={openReview}>
						<Icon name="calendar-range" />
						Weekly review
					</button>
					<button
						className="ccb-list-btn"
						onClick={() =>
							(
								app as unknown as {
									commands: { executeCommandById(id: string): void };
								}
							).commands.executeCommandById("daily-notes")
						}
					>
						<Icon name="calendar-days" />
						Today's note
					</button>
					<button
						className="ccb-list-btn"
						onClick={() =>
							(
								app as unknown as {
									commands: { executeCommandById(id: string): void };
								}
							).commands.executeCommandById("switcher:open")
						}
					>
						<Icon name="search" />
						Go to file
					</button>
				</div>
			</div>

			{data.suggestions.length > 0 && (
				<Section title="Suggestions to review" icon="sparkles" count={data.suggestions.length}>
					{data.suggestions.map((t) => (
						<SuggestionRow key={t.file.path} snap={t} />
					))}
				</Section>
			)}

			<Section title="In progress" icon="loader" count={data.doing.length}>
				<Shown
					items={data.doing}
					limit={10}
					empty="Nothing in progress."
					render={(t) => <TaskListRow key={t.file.path} snap={t} showProject />}
				/>
			</Section>

			<Section title="Today" icon="calendar" count={data.todayList.length}>
				<Shown
					items={data.todayList}
					limit={12}
					empty="Nothing scheduled or due today."
					render={(t) => <TaskListRow key={t.file.path} snap={t} showProject />}
				/>
			</Section>

			{data.review.length > 0 && (
				<Section title="Waiting in review" icon="git-pull-request" count={data.review.length}>
					<Shown
						items={data.review}
						limit={6}
						empty=""
						render={(t) => <TaskListRow key={t.file.path} snap={t} showProject />}
					/>
				</Section>
			)}

			<Section
				title="Next best tasks"
				icon="trending-up"
				count={data.ranked.length}
				extra={
					<span className="ccb-home-rules-toggle" onClick={() => setShowRules(!showRules)}>
						{showRules ? "Hide" : "How it ranks"}
					</span>
				}
			>
				{showRules && (
					<ul className="ccb-home-rules">
						{RANKING_RULES.map((r) => (
							<li key={r}>{r}</li>
						))}
					</ul>
				)}
				<Shown
					items={data.ranked}
					limit={15}
					empty="Nothing to suggest right now."
					render={(r) => (
						<div key={r.task.file.path} className="ccb-home-ranked">
							<TaskListRow snap={r.task} showProject />
							{r.reasons.length > 0 && (
								<div className="ccb-home-reasons">
									{r.reasons.map((x) => (
										<span key={x}>{x}</span>
									))}
								</div>
							)}
						</div>
					)}
				/>
			</Section>
		</div>
	);
}
