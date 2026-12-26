import { RRule, Frequency, type Options, type Weekday } from "rrule";

export type RecurrenceMode = "fixed" | "carry" | "rolling";
export type SeriesStatus = "active" | "paused" | "ended";

export const RECURRENCE_MODES: RecurrenceMode[] = ["fixed", "carry", "rolling"];

export interface InstanceEntry {
	occurrence: string;
	char: string;
	date: string;
}

export interface Pause {
	from: string;
	to: string;
}

export interface Series {
	rule: string;
	mode: RecurrenceMode;
	start: string;
	end: string | null;
	status: SeriesStatus;
	instances: InstanceEntry[];
	pauses: Pause[];
}

export type ClosedTest = (char: string) => boolean;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ENTRY_RE = /^(\d{4}-\d{2}-\d{2})\s+(\S)(?:\s+(\d{4}-\d{2}-\d{2}))?\s*$/;
const PAUSE_RE = /^(\d{4}-\d{2}-\d{2})\s+(?:to\s+)?(\d{4}-\d{2}-\d{2})$/;
const MAX_SCAN = 5000;

export function isDate(v: unknown): v is string {
	return typeof v === "string" && DATE_RE.test(v);
}

function dateValue(v: unknown): string | null {
	if (isDate(v)) return v;
	if (v instanceof Date && !isNaN(v.getTime())) return toIso(v);
	if (typeof v === "string" && DATE_RE.test(v.slice(0, 10))) return v.slice(0, 10);
	return null;
}

export function toUtc(date: string): Date {
	const [y, m, d] = date.split("-").map(Number);
	return new Date(Date.UTC(y, m - 1, d));
}

export function toIso(d: Date): string {
	return d.toISOString().slice(0, 10);
}

export function addDays(date: string, n: number): string {
	const d = toUtc(date);
	d.setUTCDate(d.getUTCDate() + n);
	return toIso(d);
}

export function addMonths(date: string, n: number): string {
	const [y, m, d] = date.split("-").map(Number);
	const total = y * 12 + (m - 1) + n;
	const ny = Math.floor(total / 12);
	const nm = total % 12;
	const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
	return toIso(new Date(Date.UTC(ny, nm, Math.min(d, last))));
}

export function parseEntry(raw: unknown): InstanceEntry | null {
	if (typeof raw !== "string") return null;
	const m = ENTRY_RE.exec(raw.trim());
	if (!m) return null;
	return { occurrence: m[1], char: m[2], date: m[3] ?? m[1] };
}

export function formatEntry(e: InstanceEntry): string {
	return `${e.occurrence} ${e.char} ${e.date}`;
}

export function parsePause(raw: unknown): Pause | null {
	const day = typeof raw === "string" ? raw.trim() : raw;
	const m = typeof day === "string" ? PAUSE_RE.exec(day) : null;
	if (m) return m[2] < m[1] ? { from: m[2], to: m[1] } : { from: m[1], to: m[2] };
	if (isDate(day) || day instanceof Date) {
		const date = dateValue(day);
		return date ? { from: date, to: date } : null;
	}
	return null;
}

export function formatPause(p: Pause): string {
	return `${p.from} to ${p.to}`;
}

export function readPauses(raw: unknown): Pause[] {
	const list = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
	return list
		.map(parsePause)
		.filter((p): p is Pause => p != null)
		.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

export function pauseOn(series: Series, day: string): Pause | null {
	return series.pauses.find((p) => p.from <= day && day <= p.to) ?? null;
}

export function resumeDay(series: Series, day: string): string {
	let out = day;
	for (let p = pauseOn(series, out); p; p = pauseOn(series, out)) out = addDays(p.to, 1);
	return out;
}

export function isRecurring(fm: Record<string, unknown> | null | undefined): boolean {
	return typeof fm?.recurrence === "string" && fm.recurrence.trim() !== "";
}

export function normalizeRule(rule: string): string {
	return rule
		.trim()
		.replace(/^RRULE:/i, "")
		.split(";")
		.map((p) => p.trim())
		.filter((p) => p && !/^DTSTART/i.test(p))
		.join(";")
		.toUpperCase();
}

export function parseSeries(fm: Record<string, unknown> | null | undefined): Series | null {
	if (!fm || !isRecurring(fm)) return null;
	const rule = normalizeRule(String(fm.recurrence));
	if (!ruleOptions(rule)) return null;
	const mode = RECURRENCE_MODES.includes(fm.recurrenceMode as RecurrenceMode)
		? (fm.recurrenceMode as RecurrenceMode)
		: "fixed";
	const start =
		dateValue(fm.recurrenceStart) ??
		dateValue(fm.dateCreated) ??
		dateValue(fm.scheduled) ??
		"1970-01-01";
	const end = dateValue(fm.recurrenceEnd);
	const status: SeriesStatus =
		fm.status === "paused" || fm.status === "ended" ? fm.status : "active";
	const list = Array.isArray(fm.instances) ? fm.instances : [];
	const instances = list
		.map(parseEntry)
		.filter((e): e is InstanceEntry => e != null);
	const pauses = readPauses(fm.recurrencePauses);
	return { rule, mode, start, end, status, instances, pauses };
}

export function ruleOptions(rule: string): Partial<Options> | null {
	try {
		const opts = RRule.parseString(normalizeRule(rule));
		if (opts.freq == null) return null;
		return opts;
	} catch {
		return null;
	}
}

function makeRule(series: Series): RRule | null {
	const opts = ruleOptions(series.rule);
	if (!opts) return null;
	return new RRule({ ...opts, dtstart: toUtc(series.start), tzid: undefined });
}

export function occurrencesBetween(series: Series, from: string, to: string): string[] {
	const rule = makeRule(series);
	if (!rule || to < from) return [];
	const hi = series.end && series.end < to ? series.end : to;
	if (hi < from) return [];
	return rule.between(toUtc(from), toUtc(hi), true).map(toIso);
}

export function isOccurrence(series: Series, date: string): boolean {
	return occurrencesBetween(series, date, date).length > 0;
}

export function firstOccurrenceAfter(
	series: Series,
	date: string,
	inclusive: boolean,
): string | null {
	const rule = makeRule(series);
	if (!rule) return null;
	const next = rule.after(toUtc(date), inclusive);
	if (!next) return null;
	const iso = toIso(next);
	if (series.end && iso > series.end) return null;
	return iso;
}

export function firstActiveAfter(
	series: Series,
	date: string,
	inclusive: boolean,
): string | null {
	let occ = firstOccurrenceAfter(series, date, inclusive);
	while (occ && pauseOn(series, occ)) {
		occ = firstOccurrenceAfter(series, resumeDay(series, occ), true);
	}
	return occ;
}

export function stepAfter(rule: string, date: string): string {
	const opts = ruleOptions(rule);
	const n = Math.max(1, opts?.interval ?? 1);
	switch (opts?.freq) {
		case Frequency.DAILY:
			return addDays(date, n);
		case Frequency.WEEKLY:
			return addDays(date, 7 * n);
		case Frequency.MONTHLY:
			return addMonths(date, n);
		case Frequency.YEARLY:
			return addMonths(date, 12 * n);
		default:
			return addDays(date, n);
	}
}

function resolved(series: Series, closed: ClosedTest): InstanceEntry[] {
	return series.instances.filter((e) => closed(e.char));
}

function countLimit(series: Series): number | null {
	const c = ruleOptions(series.rule)?.count;
	return typeof c === "number" && c > 0 ? c : null;
}

export function openOccurrence(series: Series, closed: ClosedTest): string | null {
	if (series.status !== "active") return null;
	const done = resolved(series, closed);
	if (series.mode === "fixed") return null;
	if (series.mode === "rolling") {
		const limit = countLimit(series);
		if (limit != null && done.length >= limit) return null;
		let next: string | null;
		if (done.length === 0) {
			next = firstOccurrenceAfter(series, series.start, true);
		} else {
			const last = done.reduce((a, e) => (e.date > a ? e.date : a), "");
			next = stepAfter(series.rule, last);
			if (next < series.start) next = series.start;
		}
		if (!next) return null;
		next = resumeDay(series, next);
		return series.end && next > series.end ? null : next;
	}
	if (done.length === 0) return firstActiveAfter(series, series.start, true);
	let mark = "";
	for (const e of done) {
		if (e.date > mark) mark = e.date;
		if (e.occurrence > mark) mark = e.occurrence;
	}
	return firstActiveAfter(series, mark, false);
}

export function entryFor(series: Series, occurrence: string): InstanceEntry | null {
	return series.instances.find((e) => e.occurrence === occurrence) ?? null;
}

export function lineOccurrence(
	series: Series,
	day: string,
	closed: ClosedTest,
): string | null {
	if (series.mode === "fixed") return day;
	const byDate = series.instances
		.filter((e) => e.date === day && closed(e.char))
		.sort((a, b) => (a.occurrence < b.occurrence ? 1 : -1))[0];
	if (byDate) return byDate.occurrence;
	const byOcc = series.instances.find(
		(e) => e.occurrence === day && closed(e.char),
	);
	if (byOcc) return byOcc.occurrence;
	return openOccurrence(series, closed);
}

export function lineChar(series: Series, day: string | null, today: string, closed: ClosedTest): string {
	const occ = day
		? lineOccurrence(series, day, closed)
		: currentOccurrence(series, today, closed);
	if (!occ) return series.status === "ended" ? "x" : "";
	const e = entryFor(series, occ);
	return e ? e.char : "";
}

export function currentOccurrence(
	series: Series,
	today: string,
	closed: ClosedTest,
): string | null {
	if (series.mode !== "fixed") return openOccurrence(series, closed);
	if (isOccurrence(series, today) && !pauseOn(series, today)) return today;
	return nextDue(series, today, closed);
}

export function nextDue(series: Series, today: string, closed: ClosedTest): string | null {
	if (series.status !== "active") return null;
	if (series.mode !== "fixed") {
		const open = openOccurrence(series, closed);
		if (!open || open > today) return open;
		const back = resumeDay(series, today);
		if (back === today) return open;
		return series.end && back > series.end ? null : back;
	}
	const done = new Set(resolved(series, closed).map((e) => e.occurrence));
	let from = today < series.start ? series.start : today;
	let inclusive = true;
	for (let i = 0; i < MAX_SCAN; i++) {
		const occ = firstActiveAfter(series, from, inclusive);
		if (!occ) return null;
		if (!done.has(occ)) return occ;
		from = occ;
		inclusive = false;
	}
	return null;
}

export function dueOn(
	series: Series,
	day: string,
	today: string,
	closed: ClosedTest,
): boolean {
	if (series.status !== "active") return false;
	if (day < series.start || pauseOn(series, day)) return false;
	if (series.mode === "fixed") {
		if (series.end && day > series.end) return false;
		return isOccurrence(series, day);
	}
	const open = openOccurrence(series, closed);
	if (!open) return false;
	if (day === today) return open <= today;
	if (day > today) return day === nextDue(series, today, closed);
	return false;
}

export interface TaskInstance {
	occurrence: string;
	char: string;
	planned: boolean;
}

export function instanceOn(
	series: Series,
	day: string,
	today: string,
	closed: ClosedTest,
): TaskInstance | null {
	const at = (occurrence: string, planned = false): TaskInstance => ({
		occurrence,
		char: planned ? "" : (entryFor(series, occurrence)?.char ?? ""),
		planned,
	});
	if (series.mode === "fixed") {
		if (entryFor(series, day)) return at(day);
		if (series.status !== "active" && day >= today) return null;
		if (pauseOn(series, day)) return null;
		return isOccurrence(series, day) ? at(day) : null;
	}
	const done = resolved(series, closed)
		.filter((e) => (e.date > e.occurrence ? e.date : e.occurrence) === day)
		.map((e) => e.occurrence)
		.sort()
		.pop();
	if (done) return at(done);
	const open = openOccurrence(series, closed);
	if (!open || day < today || pauseOn(series, day)) return null;
	if (day === today) return open <= today ? at(open) : null;
	if (day === nextDue(series, today, closed)) return at(open);
	return series.mode === "carry" && day > open && isOccurrence(series, day)
		? at(day, true)
		: null;
}

export function nextInstance(
	series: Series,
	today: string,
	closed: ClosedTest,
): TaskInstance | null {
	const due = nextDue(series, today, closed);
	if (!due) return null;
	const occurrence = series.mode === "fixed" ? due : (openOccurrence(series, closed) ?? due);
	return { occurrence, char: entryFor(series, occurrence)?.char ?? "", planned: false };
}

export function withEntry(
	series: Series,
	occurrence: string,
	char: string,
	date: string,
): InstanceEntry[] {
	const rest = series.instances.filter((e) => e.occurrence !== occurrence);
	if (char && char !== " ") rest.push({ occurrence, char, date });
	return rest.sort((a, b) => (a.occurrence < b.occurrence ? 1 : a.occurrence > b.occurrence ? -1 : 0));
}

export function isFinished(series: Series, today: string, closed: ClosedTest): boolean {
	if (series.status !== "active") return false;
	if (series.mode !== "fixed") {
		if (!series.end && countLimit(series) == null) return false;
		return openOccurrence(series, closed) == null;
	}
	const limitEnd = series.end;
	const count = countLimit(series);
	if (!limitEnd && count == null) return false;
	const after = firstOccurrenceAfter(series, today, false);
	if (after) return false;
	const all = occurrencesBetween(series, series.start, today);
	const done = new Set(resolved(series, closed).map((e) => e.occurrence));
	return all.every((o) => done.has(o) || pauseOn(series, o) != null);
}

export function streak(series: Series, closed: ClosedTest): number {
	const done = resolved(series, closed)
		.filter((e) => e.char !== "-")
		.map((e) => e.occurrence)
		.sort()
		.reverse();
	if (done.length === 0) return 0;
	if (series.mode !== "fixed") return done.length;
	const occs = occurrencesBetween(series, series.start, done[0]).reverse();
	const set = new Set(done);
	let n = 0;
	for (const o of occs) {
		if (set.has(o)) n++;
		else if (!pauseOn(series, o)) break;
	}
	return n;
}

const DAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
	"January", "February", "March", "April", "May", "June",
	"July", "August", "September", "October", "November", "December",
];

function ordinal(n: number): string {
	if (n === -1) return "last";
	const s = ["th", "st", "nd", "rd"];
	const v = n % 100;
	return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function weekdayList(days: (Weekday | number)[]): { idx: number; n?: number }[] {
	return days.map((d) =>
		typeof d === "number" ? { idx: d } : { idx: d.weekday, n: d.n ?? undefined },
	);
}

function asArray<T>(v: T | T[] | null | undefined): T[] {
	if (v == null) return [];
	return Array.isArray(v) ? v : [v];
}

export function describeRule(rule: string): string {
	const o = ruleOptions(rule);
	if (!o) return "Invalid repeat rule";
	const n = Math.max(1, o.interval ?? 1);
	const days = weekdayList(asArray(o.byweekday as Weekday | Weekday[] | null));
	const monthDays = asArray(o.bymonthday as number | number[] | null);
	const months = asArray(o.bymonth as number | number[] | null);
	let text: string;
	const every = (unit: string) => (n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`);
	switch (o.freq) {
		case Frequency.DAILY:
			text = every("day");
			break;
		case Frequency.WEEKLY: {
			const plain = days.filter((d) => d.n == null).map((d) => d.idx).sort();
			if (plain.join() === "0,1,2,3,4" && n === 1) text = "Every weekday";
			else if (plain.length === 1 && n === 1) text = `Every ${DAY_NAMES[plain[0]]}`;
			else if (plain.length) text = `${every("week")} on ${plain.map((i) => DAY_SHORT[i]).join(", ")}`;
			else text = every("week");
			break;
		}
		case Frequency.MONTHLY: {
			text = every("month");
			const nth = days.find((d) => d.n != null);
			if (nth) text += ` on the ${ordinal(nth.n as number)} ${DAY_NAMES[nth.idx]}`;
			else if (monthDays.length) {
				text += ` on the ${monthDays.map((d) => (d === -1 ? "last day" : ordinal(d))).join(", ")}`;
			}
			break;
		}
		case Frequency.YEARLY: {
			text = every("year");
			if (months.length && monthDays.length) {
				text += ` on ${MONTHS[months[0] - 1]} ${monthDays[0] === -1 ? "(last day)" : monthDays[0]}`;
			} else if (months.length) {
				text += ` in ${months.map((m) => MONTHS[m - 1]).join(", ")}`;
			}
			break;
		}
		default:
			text = "Custom repeat";
	}
	if (o.count) text += `, ${o.count} times`;
	return text;
}

export function describeMode(mode: RecurrenceMode): string {
	switch (mode) {
		case "carry":
			return "Carries to today until done";
		case "rolling":
			return "Next one counts from when it was done";
		default:
			return "Each one stays on its own day";
	}
}

export function weekdayCode(date: string): string {
	const d = toUtc(date).getUTCDay();
	return DAY_CODES[(d + 6) % 7];
}

export { DAY_CODES, DAY_SHORT, DAY_NAMES, MONTHS };
