import { useSyncExternalStore } from "react";
import type { Component, TFile } from "obsidian";
import { useTaskNotes } from "../contexts";
import { useSettings } from "../hooks/useSettings";
import {
	asString,
	StatusIcon,
	TaskDetails,
	TitleField,
	useTasksVersion,
} from "./TaskPanel";
import { type ProjectPageState, Tabs, TasksTab } from "./ProjectPage";

export function TaskPage({
	file,
	state,
	component,
}: {
	file: TFile;
	state: ProjectPageState;
	component: Component;
}) {
	const tasks = useTaskNotes();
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
			<div className="ccb-task-header ccb-task-page-title">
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
			<Tabs state={state} taskCount={subtasks.length} tasksLabel="Subtasks" />
			{state.tab === "overview" ? (
				<div className="ccb-task-page-details">
					<TaskDetails snap={snap} component={component} />
				</div>
			) : (
				<TasksTab
					all={subtasks}
					onAdd={(text) => void tasks.addSubtask(file, text)}
					placeholder="New subtask (goes on today's note)"
					empty="No subtasks yet. Add one above, or set a parent from a task's sidebar."
				/>
			)}
		</div>
	);
}
