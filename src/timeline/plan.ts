export type Focus = "full" | "partial" | "background";

export interface PlanTask {
	id: string;
	title: string;
	estimate: number | null;
	focus: number;
	fixed?: { start: number; end: number };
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
	running: boolean;
	column: number;
	columns: number;
}

export interface LoggedSpan {
	id: string;
	title: string;
	start: number;
	end: number;
	guessed: boolean;
}

export interface LoggedBlock {
	kind: "logged";
	span: LoggedSpan;
	start: number;
	end: number;
	column: number;
	columns: number;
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

export type Block = TaskBlock | EventBlock | FreeBlock | LoggedBlock;
type Placed = TaskBlock | EventBlock | LoggedBlock;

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
export const FULL_FOCUS = 100;
const SLOT = 1 / 12;
const MIN_PIECE_SLOTS = 3;

function assignColumns(blocks: Placed[]): void {
	const sorted = [...blocks].sort((a, b) => a.start - b.start || b.end - a.end);
	let cluster: Placed[] = [];
	let clusterEnd = -Infinity;
	const flush = () => {
		const width = Math.max(1, ...cluster.map((b) => b.column + 1));
		for (const b of cluster) b.columns = width;
		cluster = [];
	};
	for (const b of sorted) {
		if (b.start >= clusterEnd - 1e-6 && cluster.length) {
			flush();
			clusterEnd = -Infinity;
		}
		const used = new Set(
			cluster.filter((o) => o.end > b.start + 1e-6).map((o) => o.column),
		);
		let col = 0;
		while (used.has(col)) col++;
		b.column = col;
		cluster.push(b);
		clusterEnd = Math.max(clusterEnd, b.end);
	}
	if (cluster.length) flush();
}

export function planDay({
	tasks,
	events,
	dayStart,
	dayEnd,
	from,
	logged = [],
}: {
	tasks: PlanTask[];
	events: PlanEvent[];
	logged?: LoggedSpan[];
	dayStart: number;
	dayEnd: number;
	from: number;
}): Plan {
	const slots = Math.max(0, Math.round((dayEnd - dayStart) / SLOT));
	const at = (i: number) => dayStart + i * SLOT;
	const load = new Array<number>(slots).fill(0);

	const eventBlocks: EventBlock[] = [];
	for (const e of events) {
		if (!(e.end > dayStart && e.start < dayEnd && e.end > e.start)) continue;
		const start = Math.max(e.start, dayStart);
		const end = Math.min(e.end, dayEnd);
		for (let i = Math.floor((start - dayStart) / SLOT); i < Math.ceil((end - dayStart) / SLOT) && i < slots; i++) {
			load[i] = FULL_FOCUS;
		}
		eventBlocks.push({ kind: "event", event: e, start, end, column: 0, columns: 1 });
	}

	const first = Math.min(slots, Math.max(0, Math.ceil((Math.max(from, dayStart) - dayStart) / SLOT - 1e-6)));
	const taskBlocks: TaskBlock[] = [];
	const overflow: Overflow[] = [];
	let earliest = first;
	for (const task of tasks.filter((t) => t.fixed)) {
		const fixed = task.fixed as { start: number; end: number };
		const focus = Math.min(FULL_FOCUS, Math.max(0, task.focus));
		const start = Math.max(fixed.start, dayStart);
		const end = Math.min(fixed.end, dayEnd);
		if (end <= start) continue;
		for (let i = Math.max(first, Math.floor((start - dayStart) / SLOT)); i < Math.ceil((end - dayStart) / SLOT - 1e-6) && i < slots; i++) {
			load[i] = Math.min(FULL_FOCUS, load[i] + focus);
		}
		taskBlocks.push({
			kind: "task",
			task,
			start,
			end,
			part: 1,
			parts: 1,
			assumed: false,
			running: true,
			column: 0,
			columns: 1,
		});
	}
	for (const task of tasks.filter((t) => !t.fixed)) {
		const need = Math.max(1, Math.round((task.estimate ?? DEFAULT_ESTIMATE) / SLOT));
		const focus = Math.min(FULL_FOCUS, Math.max(0, task.focus));
		const fits = (i: number) => load[i] + focus <= FULL_FOCUS + 1e-6;
		const taken: number[] = [];
		let i = earliest;
		while (taken.length < need && i < slots) {
			if (!fits(i)) {
				i++;
				continue;
			}
			let j = i;
			while (j < slots && fits(j) && taken.length + (j - i) < need) j++;
			const run = j - i;
			const finishes = taken.length + run >= need;
			if (run >= MIN_PIECE_SLOTS || finishes) {
				for (let k = i; k < j; k++) taken.push(k);
			}
			i = j;
		}
		for (const k of taken) load[k] += focus;
		const pieces: { start: number; end: number }[] = [];
		for (const k of taken) {
			const last = pieces[pieces.length - 1];
			if (last && Math.abs(last.end - at(k)) < 1e-6) last.end = at(k + 1);
			else pieces.push({ start: at(k), end: at(k + 1) });
		}
		pieces.forEach((p, n) =>
			taskBlocks.push({
				kind: "task",
				task,
				start: p.start,
				end: p.end,
				part: n + 1,
				parts: pieces.length,
				assumed: task.estimate == null,
				running: false,
				column: 0,
				columns: 1,
			}),
		);
		if (taken.length < need) {
			overflow.push({ task, hoursLeft: (need - taken.length) * SLOT, started: taken.length > 0 });
		}
		if (taken.length) earliest = Math.max(earliest, taken[0]);
	}

	const loggedBlocks: LoggedBlock[] = [];
	for (const span of logged) {
		const start = Math.max(span.start, dayStart);
		const end = Math.min(span.end, dayEnd);
		if (end - start < 1e-6) continue;
		loggedBlocks.push({ kind: "logged", span, start, end, column: 0, columns: 1 });
	}

	assignColumns([...eventBlocks, ...loggedBlocks, ...taskBlocks.filter((b) => b.task.focus > 0)]);

	const blocks: Block[] = [...eventBlocks, ...loggedBlocks, ...taskBlocks];
	let freeHours = 0;
	let runStart: number | null = null;
	for (let i = first; i <= slots; i++) {
		const free = i < slots && load[i] === 0;
		if (free && runStart == null) runStart = i;
		if (!free && runStart != null) {
			blocks.push({ kind: "free", start: at(runStart), end: at(i) });
			freeHours += (i - runStart) * SLOT;
			runStart = null;
		}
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
