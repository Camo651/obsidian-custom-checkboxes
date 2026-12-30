import type { TFile } from "obsidian";
import type { TaskNoteService } from "./TaskNoteService";
import { readWorkLog } from "./worklog";

const SPREAD_DAYS = 3;
const CUTOFF_DAYS = 10;
const DAY_MS = 86_400_000;
const HIDDEN_STATUSES = new Set(["done", "dropped"]);

function dayNumber(iso: string): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
	if (!m) return null;
	return Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS);
}

function text(v: unknown): string {
	return typeof v === "string" ? v : "";
}

export function activeProjects(tasks: TaskNoteService, today: string, limit: number): TFile[] {
	const base = dayNumber(today);
	if (base == null) return [];
	const scores = new Map<TFile, number>();
	for (const snap of tasks.allTasks()) {
		const fm = snap.frontmatter;
		const project = tasks.resolveProject(fm.project, snap.file.path);
		if (!project) continue;
		const dates = [text(fm.scheduled), text(fm.completedDate), ...readWorkLog(fm).map((e) => e.date)];
		let closest: number | null = null;
		for (const d of dates) {
			const n = dayNumber(d);
			if (n == null) continue;
			const gap = Math.abs(n - base);
			if (closest == null || gap < closest) closest = gap;
		}
		if (closest == null || closest > CUTOFF_DAYS) continue;
		const weight = Math.exp(-(closest * closest) / (2 * SPREAD_DAYS * SPREAD_DAYS));
		scores.set(project, (scores.get(project) ?? 0) + weight);
	}
	return [...scores.entries()]
		.filter(([p]) => !HIDDEN_STATUSES.has(String(tasks.projectFields(p).status ?? "")))
		.sort((a, b) => b[1] - a[1] || a[0].basename.localeCompare(b[0].basename))
		.slice(0, limit)
		.map(([p]) => p);
}
