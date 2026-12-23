export interface PlanTask {
	id: string;
	title: string;
	estimate: number | null;
}

export interface PlanEvent {
	id: string;
	title: string;
	calendar: string;
	start: number;
	end: number;
}

export interface TaskBlock {
	kind: "task";
	task: PlanTask;
	start: number;
	end: number;
	part: number;
	parts: number;
	assumed: boolean;
}

export interface EventBlock {
	kind: "event";
	event: PlanEvent;
	start: number;
	end: number;
	column: number;
	columns: number;
}

export interface FreeBlock {
	kind: "free";
	start: number;
	end: number;
}

export type Block = TaskBlock | EventBlock | FreeBlock;

export interface Overflow {
	task: PlanTask;
	hoursLeft: number;
	started: boolean;
}

export interface Plan {
	blocks: Block[];
	overflow: Overflow[];
	plannedHours: number;
	freeHours: number;
	missingEstimates: number;
}

export const DEFAULT_ESTIMATE = 0.5;
const EPS = 1 / 120;
const MIN_PIECE = 0.25;

export function planDay({
	tasks,
	events,
	dayStart,
	dayEnd,
	from,
}: {
	tasks: PlanTask[];
	events: PlanEvent[];
	dayStart: number;
	dayEnd: number;
	from: number;
}): Plan {
	const inDay = events
		.filter((e) => e.end > dayStart && e.start < dayEnd && e.end > e.start)
		.sort((a, b) => a.start - b.start || b.end - a.end);
	const busyUntil = (t: number): number | null => {
		let until: number | null = null;
		for (const e of inDay) {
			if (e.start <= t + EPS && e.end > t + EPS) until = Math.max(until ?? 0, e.end);
		}
		return until;
	};
	const nextStart = (t: number): number => {
		for (const e of inDay) if (e.start > t + EPS) return e.start;
		return dayEnd;
	};

	const blocks: Block[] = [];
	const overflow: Overflow[] = [];
	let t = Math.max(dayStart, from);
	for (const task of tasks) {
		let left = task.estimate ?? DEFAULT_ESTIMATE;
		const pieces: { start: number; end: number }[] = [];
		while (left > EPS && t < dayEnd - EPS) {
			const busy = busyUntil(t);
			if (busy != null) {
				t = busy;
				continue;
			}
			const stop = Math.min(nextStart(t), dayEnd);
			const take = Math.min(left, stop - t);
			if (take < left - EPS && stop - t < MIN_PIECE) {
				t = stop;
				continue;
			}
			if (take <= EPS) {
				t = stop;
				continue;
			}
			pieces.push({ start: t, end: t + take });
			t += take;
			left -= take;
		}
		pieces.forEach((p, i) =>
			blocks.push({
				kind: "task",
				task,
				start: p.start,
				end: p.end,
				part: i + 1,
				parts: pieces.length,
				assumed: task.estimate == null,
			}),
		);
		if (left > EPS) overflow.push({ task, hoursLeft: left, started: pieces.length > 0 });
	}

	const placed: EventBlock[] = [];
	for (const e of inDay) {
		const start = Math.max(e.start, dayStart);
		const end = Math.min(e.end, dayEnd);
		const clash = placed.filter((p) => p.start < end && start < p.end);
		const used = new Set(clash.map((p) => p.column));
		let column = 0;
		while (used.has(column)) column++;
		const block: EventBlock = { kind: "event", event: e, start, end, column, columns: 1 };
		placed.push(block);
		for (const p of clash) {
			p.columns = Math.max(p.columns, column + 1, clash.length + 1);
			block.columns = Math.max(block.columns, p.columns);
		}
	}
	blocks.push(...placed);

	const firstFree = Math.max(dayStart, from);
	const taken = blocks
		.map((b) => [Math.max(b.start, firstFree), b.end] as const)
		.filter(([s, e]) => e > s)
		.sort((a, b) => a[0] - b[0]);
	let cursor = firstFree;
	let freeHours = 0;
	for (const [s, e] of taken) {
		if (s - cursor > EPS) {
			blocks.push({ kind: "free", start: cursor, end: s });
			freeHours += s - cursor;
		}
		cursor = Math.max(cursor, e);
	}
	if (dayEnd - cursor > EPS) {
		blocks.push({ kind: "free", start: cursor, end: dayEnd });
		freeHours += dayEnd - cursor;
	}

	blocks.sort((a, b) => a.start - b.start);
	return {
		blocks,
		overflow,
		plannedHours: tasks.reduce((sum, x) => sum + (x.estimate ?? DEFAULT_ESTIMATE), 0),
		freeHours,
		missingEstimates: tasks.filter((x) => x.estimate == null).length,
	};
}

export function parseClock(value: string, fallback: number): number {
	const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
	if (!m) return fallback;
	const h = Number(m[1]);
	const min = Number(m[2]);
	if (h > 24 || min > 59) return fallback;
	return h + min / 60;
}

export function formatClock(hours: number): string {
	const total = Math.round(hours * 60);
	const h = Math.floor(total / 60) % 24;
	const m = total % 60;
	const suffix = h >= 12 ? "pm" : "am";
	const h12 = ((h + 11) % 12) + 1;
	return m === 0 ? `${h12}${suffix}` : `${h12}:${String(m).padStart(2, "0")}${suffix}`;
}
