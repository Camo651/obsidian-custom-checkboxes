import { useState } from "react";
import type { TFile } from "obsidian";
import { useApp, useTaskNotes } from "../contexts";
import { asString } from "./TaskPanel";
import { ProjectIcon } from "./ProjectChip";
import { Icon } from "./Props";
import { formatDayShort } from "./DatePicker";
import { NameModal } from "../../obsidian/pickers";

const FINISHED = new Set(["done", "dropped"]);
const STATUS_ORDER = ["active", "planned", "idea", "paused", "done", "dropped"];

export type OpenProject = (file: TFile, newTab: boolean) => void;

function statusRank(status: string): number {
	const i = STATUS_ORDER.indexOf(status);
	return i >= 0 ? i : STATUS_ORDER.indexOf("paused") + 0.5;
}

function byStatus(tasks: ReturnType<typeof useTaskNotes>, files: TFile[]): TFile[] {
	const status = (f: TFile) => asString(tasks.projectFields(f).status) || "active";
	return files
		.slice()
		.sort(
			(a, b) =>
				statusRank(status(a)) - statusRank(status(b)) ||
				a.basename.localeCompare(b.basename),
		);
}

export function ProjectRowBody({
	file,
	open: openFile,
}: {
	file: TFile;
	open: OpenProject;
}) {
	const tasks = useTaskNotes();
	const status = asString(tasks.projectFields(file).status) || "active";
	const stats = tasks.projectStats(file);
	const pct = stats.total ? Math.round((stats.closed / stats.total) * 100) : 0;
	const label = status[0].toUpperCase() + status.slice(1);
	return (
		<>
				<span
				className="ccb-tree-name"
				onClick={(ev) => openFile(file, ev.metaKey || ev.ctrlKey)}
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
						{formatDayShort(stats.nextDeadline)}
					</span>
				)}
			</span>
			</span>
		</>
	);
}

function ProjectRow({
	file,
	depth,
	trail,
	open: openFile,
}: {
	file: TFile;
	depth: number;
	trail: Set<string>;
	open: OpenProject;
}) {
	const tasks = useTaskNotes();
	const [open, setOpen] = useState(depth < 1);
	const status = asString(tasks.projectFields(file).status) || "active";
	const children = byStatus(
		tasks,
		tasks.subprojects(file).filter((c) => !trail.has(c.path)),
	);
	const nextTrail = new Set(trail).add(file.path);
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
				<ProjectRowBody file={file} open={openFile} />
			</div>
			{open &&
				children.map((c) => (
					<ProjectRow
						key={c.path}
						file={c}
						depth={depth + 1}
						trail={nextTrail}
						open={openFile}
					/>
				))}
		</>
	);
}

export function ProjectTree({
	parent,
	title,
	open,
}: {
	parent: TFile | null;
	title?: string;
	open?: OpenProject;
}) {
	const app = useApp();
	const tasks = useTaskNotes();
	const openFile: OpenProject =
		open ??
		((file, newTab) => void app.workspace.getLeaf(newTab ? "tab" : false).openFile(file));
	const roots = byStatus(
		tasks,
		parent ? tasks.subprojects(parent) : tasks.rootProjects(),
	);
	const create = () =>
		new NameModal(
			app,
			parent ? `New subproject of ${parent.basename}` : "New project",
			"Project name",
			(name) => {
				void tasks.createProject(name, { parent }).then((file) => {
					if (!parent) openFile(file, false);
				});
			},
		).open();
	return (
		<div className="ccb-tree">
			<div className="ccb-tree-head">
				{title && <div className="ccb-tree-title">{title}</div>}
				<div className="ccb-tree-actions">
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
						trail={new Set(parent ? [parent.path] : [])}
						open={openFile}
					/>
				))
			)}
		</div>
	);
}
