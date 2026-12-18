import { useLayoutEffect, useRef } from "react";
import type { TFile } from "obsidian";
import { useApp, useTaskNotes } from "../contexts";
import { fillProjectIcon } from "../../obsidian/projectLinks";

export function ProjectIcon({ file }: { file: TFile }) {
	const tasks = useTaskNotes();
	const ref = useRef<HTMLSpanElement | null>(null);
	const icon = tasks.projectIcon(file);
	useLayoutEffect(() => {
		if (ref.current) fillProjectIcon(ref.current, icon);
	}, [icon]);
	return <span ref={ref} className="ccb-project-link-icon" />;
}

export function ProjectChip({ file }: { file: TFile }) {
	const app = useApp();
	return (
		<span
			className="ccb-project-link ccb-project-chip"
			onClick={(ev) =>
				void app.workspace
					.getLeaf(ev.metaKey || ev.ctrlKey ? "tab" : false)
					.openFile(file)
			}
		>
			<ProjectIcon file={file} />
			{file.basename}
		</span>
	);
}
