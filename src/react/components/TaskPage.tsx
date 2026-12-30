import { useSyncExternalStore } from "react";
import type { Component, TFile } from "obsidian";
import { useServices } from "../contexts";
import { NewTaskModal } from "../../obsidian/newTaskModal";
import { useSettings } from "../hooks/useSettings";
import {
	asString,
	StatusIcon,
	TaskDetails,
	TitleField,
	useTasksVersion,
} from "./TaskPanel";
import { type ProjectPageState, ProjectTabs, TasksTab } from "./ProjectPage";

export function TaskPage({
	file,
	state,
	component,
}: {
	file: TFile;
	state: ProjectPageState;
	component: Component;
}) {
	const services = useServices();
	const tasks = services.tasks;
	useSettings();
	useTasksVersion();
	useSyncExternalStore(state.subscribe, state.getVersion);
	const id = tasks.idOf(file);
	const snap = id ? tasks.getTask(id) : null;
	if (!snap) return null;
	const fm = snap.frontmatter;
	const subtasks = tasks.subtasksOf(file);
	return (
		<div className="ccb-project-page-head ccb-task-page-head">
			<div className="ccb-panel-header ccb-task-page-title">
				<StatusIcon
					char={tasks.charOf(fm)}
					onPick={(c) => void tasks.setStatusChar(snap.id, c)}
					large
				/>
				<TitleField
					value={asString(fm.title) || file.basename}
					path={file.path}
					component={component}
					onCommit={(t) => void tasks.setTitle(snap.id, t)}
				/>
			</div>
			<ProjectTabs state={state} taskCount={subtasks.length} tasksLabel="Subtasks" />
			{state.tab === "overview" ? (
				<div className="ccb-task-page-details">
					<TaskDetails snap={snap} component={component} />
				</div>
			) : (
				<TasksTab
					all={subtasks}
					onNew={() => {
						const project = tasks.resolveProject(fm.project, file.path);
						new NewTaskModal(
							services.app,
							services,
							{ parent: file, project },
							asString(fm.title) || file.basename,
						).open();
					}}
					label="New subtask"
					empty="No subtasks yet. Add one above, or set a parent from a task's sidebar."
				/>
			)}
		</div>
	);
}
