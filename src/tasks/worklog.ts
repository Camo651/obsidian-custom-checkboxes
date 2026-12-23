import { readEstimate } from "./estimate";

export const WORKLOG_KEY = "worked";

export interface WorkEntry {
	date: string;
	start: number;
	end: number | null;
	guessed: boolean;
	unknownEnd: boolean;
	extra: number;
}

const ENTRY_RE =
	/^(\d{4}-\d{2}-\d{2}) (\d{1,2}):(\d{2})-(?:(\d{1,2}):(\d{2})(~?)|(\?))?(?:\s+\+(\d+)m)?$/;

function pad(n: number): string {
	return String(n).padStart(2, "0");
}

function clock(hours: number): string {
	const total = Math.round(hours * 60);
	return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

export function parseWorkEntry(raw: unknown): WorkEntry | null {
	if (typeof raw !== "string") return null;
	const m = ENTRY_RE.exec(raw.trim());
	if (!m) return null;
	return {
		date: m[1],
		start: Number(m[2]) + Number(m[3]) / 60,
		end: m[4] != null ? Number(m[4]) + Number(m[5]) / 60 : null,
		guessed: m[6] === "~",
		unknownEnd: m[7] === "?",
		extra: m[8] != null ? Number(m[8]) / 60 : 0,
	};
}

export function formatWorkEntry(e: WorkEntry): string {
	let s = `${e.date} ${clock(e.start)}-`;
	if (e.unknownEnd) s += "?";
	else if (e.end != null) s += clock(e.end) + (e.guessed ? "~" : "");
	if (e.end == null && !e.unknownEnd && e.extra > 0) s += ` +${Math.round(e.extra * 60)}m`;
	return s;
}

export function readWorkLog(fm: Record<string, unknown> | null | undefined): WorkEntry[] {
	const raw = fm?.[WORKLOG_KEY];
	const list = Array.isArray(raw) ? raw : raw != null ? [raw] : [];
	return list.map(parseWorkEntry).filter((e): e is WorkEntry => e != null);
}

export function isOpen(e: WorkEntry): boolean {
	return e.end == null && !e.unknownEnd;
}

export function openEntry(log: WorkEntry[]): WorkEntry | null {
	for (let i = log.length - 1; i >= 0; i--) if (isOpen(log[i])) return log[i];
	return null;
}

function hoursOf(d: Date): number {
	return d.getHours() + d.getMinutes() / 60;
}

function dayOf(d: Date): string {
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function plannedEnd(e: WorkEntry, estimate: number | null): number | null {
	if (estimate == null) return null;
	return Math.min(24, e.start + estimate + e.extra);
}

export function closeEntry(
	e: WorkEntry,
	estimate: number | null,
	graceMinutes: number,
	now: Date,
): WorkEntry {
	const today = dayOf(now);
	const nowHours = hoursOf(now);
	const target = plannedEnd(e, estimate);
	if (e.date === today) {
		const limit = target == null ? Infinity : target + graceMinutes / 60;
		if (nowHours <= limit) {
			return { ...e, end: Math.max(e.start, nowHours), guessed: false, extra: 0 };
		}
	}
	if (target == null) return { ...e, end: null, unknownEnd: true, extra: 0 };
	return { ...e, end: target, guessed: true, extra: 0 };
}

export function startEntry(now: Date): WorkEntry {
	return {
		date: dayOf(now),
		start: hoursOf(now),
		end: null,
		guessed: false,
		unknownEnd: false,
		extra: 0,
	};
}

export function applyStatusToLog(
	fm: Record<string, unknown>,
	inProgress: boolean,
	graceMinutes: number,
	now = new Date(),
): string[] | null {
	const log = readWorkLog(fm);
	const open = openEntry(log);
	const estimate = readEstimate(fm.estimate);
	if (inProgress) {
		if (open && open.date === dayOf(now)) return null;
		const next = log.map((e) => (e === open ? closeEntry(e, estimate, graceMinutes, now) : e));
		next.push(startEntry(now));
		return next.map(formatWorkEntry);
	}
	if (!open) return null;
	return log
		.map((e) => (e === open ? closeEntry(e, estimate, graceMinutes, now) : e))
		.map(formatWorkEntry);
}

export function extendOpen(fm: Record<string, unknown>, hours: number, now = new Date()): string[] | null {
	const log = readWorkLog(fm);
	const open = openEntry(log);
	if (!open) return null;
	const estimate = readEstimate(fm.estimate) ?? 0;
	const nowHours = open.date === dayOf(now) ? hoursOf(now) : open.start + estimate + open.extra;
	const base = Math.max(open.start + estimate + open.extra, nowHours);
	const extra = base + hours - open.start - estimate;
	return log
		.map((e) => (e === open ? { ...e, extra: Math.round(extra * 60) / 60 } : e))
		.map(formatWorkEntry);
}
