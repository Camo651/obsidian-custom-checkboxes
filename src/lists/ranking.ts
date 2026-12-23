import type { TaskNoteService, TaskSnapshot } from "../tasks/TaskNoteService";
import { isoDay } from "./listQuery";

export interface Ranked {
	task: TaskSnapshot;
	score: number;
	reasons: string[];
}

function day(v: unknown): string | null {
	const m = /^(\d{4}-\d{2}-\d{2})/.exec(v == null ? "" : String(v));
	return m ? m[1] : null;
}

function daysBetween(a: string, b: string): number {
	const [ay, am, ad] = a.split("-").map(Number);
	const [by, bm, bd] = b.split("-").map(Number);
	return Math.round(
		(Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000,
	);
}

const STATUS_WEIGHT: Record<string, [number, string]> = {
	"/": [35, "In progress"],
	"!": [30, "Marked important"],
	p: [-20, "Waiting in review"],
	"?": [-10, "Unsure"],
	v: [-30, "Deprioritized"],
};

const PROJECT_WEIGHT: Record<string, [number, string]> = {
	active: [10, "Active project"],
	planned: [-10, "Planned project"],
	idea: [-20, "Idea-stage project"],
	paused: [-25, "Paused project"],
	done: [-40, "Finished project"],
	dropped: [-40, "Dropped project"],
};

export const RANKING_RULES = [
	"Overdue deadline: +100, plus 2 a day late (up to +40)",
	"Deadline within 7 days: +60, minus 6 a day left",
	"Scheduled today: +40. Slipped in the last week: +30, last two weeks: +15, older: nothing. Scheduled later: -10 a day (up to -50)",
	"In progress +35, important +30, waiting in review -20, unsure -10, deprioritized -30",
	"Project active +10, planned -10, idea -20, paused -25, finished -40",
	"Unblocks other open tasks: +8 each (up to +24)",
	"Added in the last week: +5",
	"Left out: done, cancelled, suggested, someday, blocked, and not startable yet",
];

export function rankTasks(tasks: TaskNoteService, today = isoDay(new Date())): Ranked[] {
	const variants = tasks.variants();
	const closedChars = new Set(variants.filter((v) => v.completed).map((v) => v.character));
	const all = tasks.allTasks();
	const charOf = new Map(all.map((t) => [t.id, tasks.charOf(t.frontmatter)]));
	const out: Ranked[] = [];
	for (const t of all) {
		const fm = t.frontmatter;
		const c = charOf.get(t.id) ?? "";
		if (closedChars.has(c) || c === "+" || c === "s" || c === ">") continue;
		const notBefore = day(fm.notBefore);
		if (notBefore && notBefore > today) continue;
		const blocked = tasks.blockersOf(t.id).some((b) => !closedChars.has(b.char));
		if (blocked) continue;
		let score = 0;
		const reasons: string[] = [];
		const due = day(fm.completeBy) ?? day(fm.due);
		if (due) {
			const left = daysBetween(today, due);
			if (left < 0) {
				score += 100 + Math.min(40, -left * 2);
				reasons.push(`${-left}d past deadline`);
			} else if (left <= 7) {
				score += 60 - left * 6;
				reasons.push(left === 0 ? "Due today" : `Due in ${left}d`);
			}
		}
		const scheduled = day(fm.scheduled);
		if (scheduled) {
			const d = daysBetween(today, scheduled);
			if (d === 0) {
				score += 40;
				reasons.push("Scheduled today");
			} else if (d > 0) {
				score -= Math.min(50, d * 10);
				reasons.push(`Scheduled in ${d}d`);
			} else if (d >= -7) {
				score += 30;
				reasons.push(`Slipped ${-d}d`);
			} else if (d >= -14) {
				score += 15;
				reasons.push(`Slipped ${-d}d`);
			}
		}
		const sw = STATUS_WEIGHT[c];
		if (sw) {
			score += sw[0];
			reasons.push(sw[1]);
		}
		const project = tasks.resolveProject(fm.project, t.file.path);
		if (project) {
			const ps = String(tasks.projectFields(project).status ?? "active") || "active";
			const pw = PROJECT_WEIGHT[ps];
			if (pw) {
				score += pw[0];
				if (pw[0] < 0) reasons.push(pw[1]);
			}
		}
		const unblocks = tasks
			.blocking(t.id)
			.filter((b) => !closedChars.has(b.char)).length;
		if (unblocks) {
			score += Math.min(24, unblocks * 8);
			reasons.push(`Unblocks ${unblocks}`);
		}
		const created = day(fm.dateCreated);
		if (created && daysBetween(created, today) <= 7) {
			score += 5;
			reasons.push("New this week");
		}
		out.push({ task: t, score, reasons });
	}
	out.sort(
		(a, b) =>
			b.score - a.score ||
			String(a.task.frontmatter.dateCreated ?? "").localeCompare(
				String(b.task.frontmatter.dateCreated ?? ""),
			),
	);
	return out;
}
