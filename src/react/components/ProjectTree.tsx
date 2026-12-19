import { useState } from "react";
import type { TFile } from "obsidian";
import { useApp, useTaskNotes } from "../contexts";
import { asString } from "./TaskPanel";
import { ProjectIcon } from "./ProjectChip";
import { Icon } from "./Props";
import { formatDay } from "./DatePicker";
import { NameModal } from "../../obsidian/pickers";

const FINISHED = new Set(["done", "dropped"]);

function ProjectRow({
	file,
	depth,
	showFinished,
	trail,
}: {
	file: TFile;
	depth: number;
	showFinished: boolean;
	trail: Set<string>;
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	const [open, setOpen] = useState(depth < 1);
	const status = asString(tasks.projectFields(file).status) || "active";
	const children = tasks
		.subprojects(file)
		.filter((c) => !trail.has(c.path))
		.filter(
			(c) =>
				showFinished ||
				!FINISHED.has(asString(tasks.projectFields(c).status) || "active"),
		);
	const stats = tasks.projectStats(file);
	const pct = stats.total ? Math.round((stats.closed / stats.total) * 100) : 0;
	const nextTrail = new Set(trail).add(file.path);
	const label = status[0].toUpperCase() + status.slice(1);
	return (
		<>
			<div
				className={"ccb-tree-row" + (FINISHED.has(status) ? " is-finished" : "")}
				style={{ paddingLeft: `${depth * 20 + 4}px` }}
			>
				<span
					className={
						"ccb-tree-toggle" +
						(children.length ? "" : " is-leaf") +
						(open ? "" : " is-collapsed")
					}
					onClick={() => setOpen(!open)}
				>
					{children.length > 0 && <Icon name="chevron-down" />}
				</span>
				<span
					className="ccb-tree-name"
					onClick={(ev) =>
						void app.workspace
							.getLeaf(ev.metaKey || ev.ctrlKey ? "tab" : false)
							.openFile(file)
					}
				>
					<ProjectIcon file={file} />
					<span className="ccb-tree-label">{file.basename}</span>
				</span>
				<span className="ccb-tree-stats">
				<span className={`ccb-project-status is-${status} ccb-tree-status`}>
					<span className="ccb-project-status-dot" />
					{label}
				</span>
				<span
					className="ccb-tree-progress"
					title={
						stats.projects
							? `Includes ${stats.projects} subproject${stats.projects === 1 ? "" : "s"}`
							: undefined
					}
				>
					<span className="ccb-project-progress-bar">
						<span style={{ width: `${pct}%` }} />
					</span>
					<span className="ccb-task-muted">
						{stats.total ? `${stats.closed}/${stats.total}` : "No tasks"}
					</span>
				</span>
				<span className="ccb-tree-meta">
					{stats.inProgress > 0 && (
						<span className="ccb-project-meta" title="In progress">
							<Icon name="loader" />
							{stats.inProgress}
						</span>
					)}
					{stats.overdue > 0 && (
						<span className="ccb-project-meta is-warn" title="Overdue tasks">
							<Icon name="flag" />
							{stats.overdue} late
						</span>
					)}
					{stats.nextDeadline && (
						<span className="ccb-project-meta" title="Next task deadline">
							<Icon name="flag" />
							{formatDay(stats.nextDeadline)}
						</span>
					)}
				</span>
				</span>
			</div>
			{open &&
				children.map((c) => (
					<ProjectRow
						key={c.path}
						file={c}
						depth={depth + 1}
						showFinished={showFinished}
						trail={nextTrail}
					/>
				))}
		</>
	);
}

export function ProjectTree({
	parent,
	title,
}: {
	parent: TFile | null;
	title?: string;
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	const [showFinished, setShowFinished] = useState(false);
	const all = parent ? tasks.subprojects(parent) : tasks.rootProjects();
	const roots = all.filter(
		(p) =>
			showFinished ||
			!FINISHED.has(asString(tasks.projectFields(p).status) || "active"),
	);
	const hidden = all.length - roots.length;
	const create = () =>
		new NameModal(
			app,
			parent ? `New subproject of ${parent.basename}` : "New project",
			"Project name",
			(name) => {
				void tasks.createProject(name, { parent }).then((file) => {
					if (!parent) void app.workspace.getLeaf(false).openFile(file);
				});
			},
		).open();
	return (
		<div className="ccb-tree">
			<div className="ccb-tree-head">
				{title && <div className="ccb-tree-title">{title}</div>}
				<div className="ccb-tree-actions">
					{(hidden > 0 || showFinished) && (
						<span
							className="ccb-task-add"
							onClick={() => setShowFinished(!showFinished)}
						>
							{showFinished ? "Hide finished" : `Show ${hidden} finished`}
						</span>
					)}
					<button className="mod-cta ccb-tree-new" onClick={create}>
						<Icon name="plus" />
						{parent ? "New subproject" : "New project"}
					</button>
				</div>
			</div>
			{roots.length === 0 ? (
				<div className="ccb-task-empty ccb-project-empty">
					{parent ? "No subprojects yet." : "No projects yet."}
				</div>
			) : (
				roots.map((p) => (
					<ProjectRow
						key={p.path}
						file={p}
						depth={0}
						showFinished={showFinished}
						trail={new Set(parent ? [parent.path] : [])}
					/>
				))
			)}
		</div>
	);
}
