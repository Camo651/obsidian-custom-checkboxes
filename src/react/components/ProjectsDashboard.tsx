import { useTaskNotes } from "../contexts";
import { useSettings } from "../hooks/useSettings";
import { useTasksVersion } from "./TaskPanel";
import { type OpenProject, ProjectTree } from "./ProjectTree";

export function ProjectsDashboard({ onOpen }: { onOpen: OpenProject }) {
	const tasks = useTaskNotes();
	useSettings();
	useTasksVersion();
	const projects = tasks.listProjects();
	const open = tasks
		.allTasks()
		.filter((t) => tasks.resolveProject(t.frontmatter.project, t.file.path)).length;
	return (
		<div className="ccb-projects-dashboard">
			<div className="ccb-projects-dash-title">Projects</div>
			<div className="ccb-task-muted ccb-projects-dash-sub">
				{projects.length} projects · {open} tasks linked to a project
			</div>
			<ProjectTree parent={null} open={onOpen} />
		</div>
	);
}
