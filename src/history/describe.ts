import { type HistoryEvent, type Props, applyChange, changesState, orderEvents } from "./log";
import { formatEstimate, readEstimate } from "../tasks/estimate";
import { parseEntry } from "../tasks/recurrence";

export type Tone = "good" | "warn" | "bad";

export interface TimelineItem {
	icon: string;
	char?: string;
	text: string;
	tag?: string;
	tone?: Tone;
	reason?: string;
}

export interface TimelineEntry {
	key: string;
	at: number;
	by: string;
	items: TimelineItem[];
}

export interface TimelineComment {
	id: string;
	at: number;
	by: string;
	text: string;
	resolvedAt: number | null;
}

export interface Timeline {
	entries: TimelineEntry[];
	comments: TimelineComment[];
}

export interface DescribeOptions {
	now: number;
	hidden: Set<string>;
	charFor: (status: string) => string | null;
	labelFor: (char: string) => string | null;
	isClosed: (char: string) => boolean;
	describeRule: (rule: string) => string;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MARKER_TAGS = new Set(["task", "project", "recurring"]);
const LABELS: Record<string, [string, string]> = {
	completeBy: ["Deadline", "flag"],
	due: ["Deadline", "flag"],
	notBefore: ["Can't start before", "calendar-off"],
	notBeforeReason: ["Start reason", "message-square"],
	completeByReason: ["Deadline reason", "message-square"],
	estimate: ["Estimate", "timer"],
	focus: ["Focus", "circle-dot"],
	icon: ["Icon", "smile"],
	recurrenceMode: ["If missed", "repeat"],
};

export function dayOf(at: number): string {
	const d = new Date(at);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function dayDate(day: string, offset = 0): Date {
	const [y, m, d] = day.split("-").map(Number);
	return new Date(y, m - 1, d + offset);
}

export function dayLabel(day: string, now: number): string {
	const d = dayDate(day);
	return d.toLocaleDateString(undefined, {
		weekday: "short",
		month: "short",
		day: "numeric",
		...(d.getFullYear() !== new Date(now).getFullYear() ? { year: "numeric" } : {}),
	});
}

function humanize(text: string): string {
	const words = text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").trim().toLowerCase();
	return words.charAt(0).toUpperCase() + words.slice(1);
}

export function plainValue(value: unknown, now: number): string {
	if (Array.isArray(value)) return value.map((v) => plainValue(v, now)).join(", ");
	if (value && typeof value === "object") return shorten(JSON.stringify(value));
	const text = String(value ?? "");
	if (DAY_RE.test(text)) return dayLabel(text, now);
	return shorten(
		text
			.replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
			.replace(/\[\[([^\]]*)\]\]/g, (_, target: string) => target.split("#")[0].split("/").pop() || target)
			.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1"),
	);
}

function shorten(text: string): string {
	return text.length > 120 ? text.slice(0, 117).trimEnd() + "…" : text;
}

export function buildTimeline(all: HistoryEvent[], opts: DescribeOptions): Timeline {
	const events = orderEvents(all);
	const state: Props = new Map();
	const entries: TimelineEntry[] = [];
	const comments = new Map<string, TimelineComment>();
	let scheduledAt = 0;
	let missed = false;
	let started = false;

	const day = (value: unknown): string | null => {
		const text = String(value ?? "").slice(0, 10);
		return DAY_RE.test(text) ? text : null;
	};
	const isOpen = (): boolean => {
		const status = String(state.get("status") ?? "open");
		if (state.has("recurrence")) return status !== "paused" && status !== "ended";
		return !opts.isClosed(opts.charFor(status) ?? "");
	};
	const checkMissed = (until: number) => {
		const due = day(state.get("scheduled"));
		if (!due || missed || !state.has("taskId")) return;
		const end = dayDate(due, 1).getTime();
		if (end > until || scheduledAt >= end || !isOpen()) return;
		missed = true;
		entries.push({
			key: `missed-${due}-${scheduledAt}`,
			at: end,
			by: "",
			items: [{ icon: "calendar-x", text: `Missed ${dayLabel(due, opts.now)}`, tone: "bad" }],
		});
	};

	for (let i = 0; i < events.length; ) {
		const at = Date.parse(events[i].at);
		const group: HistoryEvent[] = [];
		while (i < events.length && Date.parse(events[i].at) === at) group.push(events[i++]);
		checkMissed(at);
		const wasOpen = isOpen();
		const plannedFor = day(state.get("scheduled"));
		const changes: HistoryEvent[] = [];
		for (const e of group) {
			if (e.do === "comment") {
				comments.set(e.id, { id: e.id, at, by: e.by, text: e.text ?? "", resolvedAt: null });
			} else if (e.do === "resolve" || e.do === "reopen") {
				const c = comments.get(e.of ?? "");
				if (c) c.resolvedAt = e.do === "resolve" ? at : null;
			} else if (changesState(state, e)) {
				if (e.do === "set") changes.push({ ...e, from: state.get(e.field as string) });
				else changes.push(e);
				applyChange(state, e);
				if (e.field === "scheduled") {
					scheduledAt = at;
					missed = false;
				}
			}
		}
		if (changes.some((e) => e.do === "start") && !started) {
			started = true;
			const created = Date.parse(String(state.get("dateCreated") ?? ""));
			const isNew = Math.abs(created - at) < 60_000;
			entries.push({
				key: `start-${at}`,
				at,
				by: group[0].by,
				items: [{ icon: isNew ? "plus" : "history", text: isNew ? "Created" : "Timeline started" }],
			});
		}
		const shown = changes.filter((e) => e.do !== "start" && e.auto !== "rename");
		const items = describeGroup(shown, { opts, at, wasOpen, plannedFor, day, state });
		if (items.length) {
			const by = shown.find((e) => !e.auto)?.by ?? "plugin";
			entries.push({ key: `${at}-${shown[0].id}`, at, by, items });
		}
	}
	checkMissed(opts.now);
	return { entries, comments: Array.from(comments.values()) };
}

function describeGroup(
	changes: HistoryEvent[],
	ctx: {
		opts: DescribeOptions;
		at: number;
		wasOpen: boolean;
		plannedFor: string | null;
		day: (value: unknown) => string | null;
		state: Props;
	},
): TimelineItem[] {
	const { opts, at, day } = ctx;
	const find = (field: string) => changes.find((e) => e.field === field && e.do === "set");
	const out: TimelineItem[] = [];
	const type = find("type");
	if (type?.to === "project") return [{ icon: "folder-kanban", text: "Turned into a project" }];
	const taskId = find("taskId");
	if (taskId && taskId.from === undefined) return [{ icon: "check-square", text: "Turned into a task" }];
	const recurrence = find("recurrence");
	const instances = changes.filter((e) => e.field === "instances");
	const closing = instances.filter((e) => e.do === "add").map((e) => parseEntry(e.value));

	for (const e of changes) {
		const field = e.field as string;
		if (opts.hidden.has(field)) continue;
		const item = describeChange(e);
		if (item) out.push(e.reason ? { ...item, reason: e.reason } : item);
	}
	return out;

	function describeChange(e: HistoryEvent): TimelineItem | null {
		const field = e.field as string;
		const text = (v: unknown) => plainValue(v, opts.now);
		const label = (d: string) => dayLabel(d, opts.now);
		if (field === "title") return { icon: "pencil", text: `Renamed to “${text(e.to)}”` };
		if (field === "status") {
			if (recurrence) return null;
			const status = String(e.to ?? "open");
			if (status === "active" && e.from === "paused") return { icon: "play", text: "Resumed" };
			if (status === "ended") return { icon: "flag", text: "Repeats finished" };
			const char = opts.charFor(status);
			const closed = char != null && opts.isClosed(char);
			const early = closed && status === "done" && ctx.wasOpen && ctx.plannedFor != null && ctx.plannedFor > dayOf(at);
			const name = char ? opts.labelFor(char) : null;
			const words = char === "" ? "Open" : name || humanize(status);
			return {
				icon: "circle",
				char: char ?? undefined,
				text: char === "" && e.from !== undefined && !ctx.wasOpen ? "Reopened" : `Marked ${words}`,
				...(early ? { tag: "Early", tone: "good" as const } : {}),
			};
		}
		if (field === "instances") {
			const entry = parseEntry(e.value);
			if (!entry) return null;
			if (e.do === "add") {
				return { icon: "circle", char: entry.char, text: `${opts.labelFor(entry.char) || entry.char} for ${label(entry.occurrence)}` };
			}
			if (closing.some((c) => c?.occurrence === entry.occurrence)) return null;
			return { icon: "circle", char: "", text: `Reopened ${label(entry.occurrence)}` };
		}
		if (field === "scheduled") {
			const from = day(e.from);
			const to = day(e.to);
			if (e.auto === "repeat") return to ? { icon: "repeat", text: `Next: ${label(to)}` } : null;
			if (!to) return { icon: "calendar-minus", text: "Unscheduled" };
			if (!from) return { icon: "calendar", text: `Scheduled for ${label(to)}` };
			const moved = `from ${label(from)} to ${label(to)}`;
			const today = dayOf(at);
			if (e.by === "user" && ctx.wasOpen && !ctx.state.has("recurrence")) {
				if (to < from) return { icon: "calendar-arrow-down", text: `Pulled ${moved}`, tone: "good" };
				if (from <= today && to > today) return { icon: "calendar-arrow-up", text: `Pushed ${moved}`, tone: "warn" };
			}
			return { icon: "calendar", text: `Rescheduled ${moved}` };
		}
		if (field === "project" || field === "projects") {
			if (e.do === "remove" || e.to === undefined && e.do === "set") return { icon: "folder", text: `Removed from ${text(e.do === "remove" ? e.value : e.from)}` };
			return { icon: "folder", text: `Moved to ${text(e.do === "add" ? e.value : e.to)}` };
		}
		if (field === "parent") {
			return e.to === undefined
				? { icon: "corner-left-up", text: `No longer under ${text(e.from)}` }
				: { icon: "corner-left-up", text: `Moved under ${text(e.to)}` };
		}
		if (field === "blockedBy" && e.do !== "set") {
			return e.do === "add"
				? { icon: "octagon", text: `Blocked by ${text(e.value)}` }
				: { icon: "octagon", text: `No longer blocked by ${text(e.value)}` };
		}
		if (field === "recurrence") {
			return e.to === undefined
				? { icon: "repeat", text: "Stopped repeating" }
				: { icon: "repeat", text: `Repeats: ${opts.describeRule(String(e.to))}` };
		}
		if (field === "tags" && MARKER_TAGS.has(String(e.value))) return null;
		const [name, icon] = LABELS[field] ?? [humanize(field), "sliders-horizontal"];
		if (e.do === "add") return { icon, text: `${name}: added ${text(e.value)}` };
		if (e.do === "remove") return { icon, text: `${name}: removed ${text(e.value)}` };
		if (e.to === undefined) return { icon, text: `${name} cleared` };
		const hours = field === "estimate" ? readEstimate(e.to) : null;
		return { icon, text: `${name} set to ${hours ? formatEstimate(hours) : text(e.to)}` };
	}
}
