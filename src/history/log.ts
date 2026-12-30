export const HISTORY_LANG = "history";
export const HISTORY_VERSION = 1;

export type HistoryKind =
	| "start"
	| "set"
	| "add"
	| "remove"
	| "comment"
	| "resolve"
	| "reopen";

export interface HistoryEvent {
	at: string;
	id: string;
	by: string;
	do: HistoryKind;
	auto?: string;
	field?: string;
	from?: unknown;
	to?: unknown;
	value?: unknown;
	of?: string;
	text?: string;
	reason?: string;
	claimed?: string;
}

export type Change = Pick<HistoryEvent, "do" | "field" | "from" | "to" | "value">;
export type Props = Map<string, unknown>;
export type ParseYaml = (source: string) => unknown;

export interface NoteParts {
	head: string;
	main: string;
	raw: string;
	lines: string[];
	blocks: number;
	damaged: boolean;
}

export interface ParsedLog {
	events: HistoryEvent[];
	bad: number;
}

interface Span {
	start: number;
	end: number;
}

interface Layout {
	lines: string[];
	bodyStart: number;
	spans: Span[];
	damagedAt: number | null;
	openHead: boolean;
}

export const AGENT = "agent";
export const GIT = "git";
const STAMPED = new Set(["user", "plugin", "outside"]);
const KINDS = new Set<string>(["start", "set", "add", "remove", "comment", "resolve", "reopen"]);
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const OPEN_RE = /^(`{3,}|~{3,})history\s*$/;
const ENTRY_RE = /^\s*-\s+(\{.*\})\s*$/;
const PLAIN_RE = /^(?:[A-Za-z_][A-Za-z0-9_.-]*|\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?)$/;
const RESERVED_RE = /^(?:true|false|null|yes|no|on|off|y|n)$/i;
const KEYS = ["at", "id", "by", "do", "auto", "field", "from", "to", "value", "of", "text", "reason"] as const;

function closes(line: string, marker: string): boolean {
	const m = FENCE_RE.exec(line);
	return !!m && m[2].trim() === "" && m[1][0] === marker[0] && m[1].length >= marker.length;
}

function isExample(lines: string[], from: number, span: Span): boolean {
	let outer: string | null = null;
	for (let i = from; i < span.start; i++) {
		if (outer) {
			if (closes(lines[i], outer)) outer = null;
			continue;
		}
		const m = FENCE_RE.exec(lines[i]);
		if (m && !(m[1][0] === "`" && m[2].includes("`"))) outer = m[1];
	}
	if (!outer || closes(lines[span.end], outer)) return false;
	for (let i = span.end + 1; i < lines.length; i++) {
		if (closes(lines[i], outer)) return true;
	}
	return false;
}

function layout(content: string): Layout {
	const lines = content.split("\n");
	let bodyStart = 0;
	let openHead = false;
	if (/^---\s*$/.test(lines[0])) {
		const end = lines.findIndex((l, i) => i > 0 && /^---\s*$/.test(l));
		if (end > 0) bodyStart = end + 1;
		else openHead = /^[\w-]+:/.test(lines[1] ?? "");
	}
	const spans: Span[] = [];
	let damagedAt: number | null = null;
	for (let i = bodyStart; i < lines.length; i++) {
		const m = OPEN_RE.exec(lines[i]);
		if (!m) continue;
		let end = -1;
		for (let j = i + 1; j < lines.length; j++) {
			if (closes(lines[j], m[1])) {
				end = j;
				break;
			}
			if (OPEN_RE.test(lines[j])) break;
		}
		if (end < 0) {
			damagedAt = i;
			break;
		}
		const span = { start: i, end };
		if (!isExample(lines, bodyStart, span)) spans.push(span);
		i = end;
	}
	return { lines, bodyStart, spans, damagedAt, openHead };
}

export function splitNoteParts(content: string): NoteParts {
	const { lines, bodyStart, spans, damagedAt, openHead } = layout(content);
	const main: string[] = [];
	const raw: string[] = [];
	const inner: string[] = [];
	const stop = damagedAt ?? lines.length;
	let next = 0;
	for (let i = bodyStart; i < stop; i++) {
		const span = spans[next];
		if (span && i === span.start) {
			raw.push(...lines.slice(span.start, span.end + 1));
			inner.push(...lines.slice(span.start + 1, span.end));
			i = span.end;
			next++;
			continue;
		}
		main.push(lines[i]);
	}
	return {
		head: lines.slice(0, bodyStart).join("\n"),
		main: main.join("\n"),
		raw: raw.join("\n"),
		lines: inner,
		blocks: spans.length,
		damaged: damagedAt != null || openHead,
	};
}

export function replaceMain(content: string, main: string): string | null {
	const parts = splitNoteParts(content);
	if (parts.damaged) return null;
	const pieces = [parts.head, main, parts.raw].filter((p) => p !== "");
	return pieces.length ? pieces.join("\n\n") + "\n" : "";
}

export function insertBeforeHistory(lines: string[], block: string[]): string[] {
	const { spans, damagedAt } = layout(lines.join("\n"));
	const at = spans[0]?.start ?? damagedAt;
	const before = at == null ? lines.slice() : lines.slice(0, at);
	const after = at == null ? [] : lines.slice(at);
	while (before.length && before[before.length - 1].trim() === "") before.pop();
	if (before.length) before.push("");
	return [...before, ...block, "", ...after];
}

export function clean(value: unknown): unknown {
	if (value == null || value === "") return undefined;
	if (value instanceof Date) return isNaN(value.getTime()) ? undefined : value.toISOString();
	if (typeof value === "number" && !Number.isFinite(value)) return String(value);
	if (Array.isArray(value)) {
		const items = value.map(clean).filter((v) => v !== undefined);
		return items.length ? items : undefined;
	}
	return value;
}

export function toProps(front: unknown, name: string): Props {
	const out: Props = new Map();
	if (front && typeof front === "object" && !Array.isArray(front)) {
		for (const [key, value] of Object.entries(front)) {
			if (key === "position") continue;
			const v = clean(value);
			if (v !== undefined) out.set(key, v);
		}
	}
	if (!out.has("title") && name) out.set("title", name);
	return out;
}

function keyOf(value: unknown): string {
	return JSON.stringify(value) ?? "";
}

export function sameValue(a: unknown, b: unknown): boolean {
	if (Array.isArray(a) && Array.isArray(b)) {
		return keyOf(a.map(keyOf).sort()) === keyOf(b.map(keyOf).sort());
	}
	return keyOf(a) === keyOf(b);
}

export function diffProps(before: Props, after: Props): Change[] {
	const out: Change[] = [];
	for (const field of new Set([...before.keys(), ...after.keys()])) {
		const from = before.get(field);
		const to = after.get(field);
		if (sameValue(from, to)) continue;
		const lists =
			(Array.isArray(from) || Array.isArray(to)) &&
			(from === undefined || Array.isArray(from)) &&
			(to === undefined || Array.isArray(to));
		if (!lists) {
			out.push({ do: "set", field, from, to });
			continue;
		}
		const left = ((from as unknown[]) ?? []).slice();
		const added: unknown[] = [];
		for (const item of (to as unknown[]) ?? []) {
			const i = left.findIndex((x) => keyOf(x) === keyOf(item));
			if (i >= 0) left.splice(i, 1);
			else added.push(item);
		}
		for (const value of left) out.push({ do: "remove", field, value });
		for (const value of added) out.push({ do: "add", field, value });
	}
	return out;
}

export function applyChange(state: Props, e: Change): void {
	if (!e.field) return;
	const current = state.get(e.field);
	const list = Array.isArray(current) ? current.slice() : current === undefined ? [] : [current];
	if (e.do === "start" || e.do === "set") {
		const to = clean(e.to);
		if (to === undefined) state.delete(e.field);
		else state.set(e.field, to);
	} else if (e.do === "add") {
		state.set(e.field, [...list, e.value]);
	} else if (e.do === "remove") {
		const i = list.findIndex((x) => keyOf(x) === keyOf(e.value));
		if (i < 0) return;
		list.splice(i, 1);
		if (list.length) state.set(e.field, list);
		else state.delete(e.field);
	}
}

export function changesState(state: Props, e: Change): boolean {
	if (!e.field) return false;
	const next = new Map(state);
	applyChange(next, e);
	if (e.do === "add") {
		const current = state.get(e.field);
		return !(Array.isArray(current) && current.some((x) => keyOf(x) === keyOf(e.value)));
	}
	return !sameValue(state.get(e.field), next.get(e.field));
}

export function orderEvents(events: HistoryEvent[]): HistoryEvent[] {
	const seen = new Set<string>();
	return events
		.filter((e) => {
			if (seen.has(e.id)) return false;
			seen.add(e.id);
			return true;
		})
		.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function replay(events: HistoryEvent[]): Props {
	const state: Props = new Map();
	for (const e of orderEvents(events)) applyChange(state, e);
	return state;
}

function readEvent(raw: unknown): HistoryEvent | null {
	if (!raw || typeof raw !== "object") return null;
	const e = raw as Record<string, unknown>;
	const at = e.at instanceof Date ? e.at.toISOString() : e.at;
	if (typeof at !== "string" || isNaN(Date.parse(at))) return null;
	if (e.id == null || typeof e.do !== "string" || !KINDS.has(e.do)) return null;
	if (["start", "set", "add", "remove"].includes(e.do) && typeof e.field !== "string") return null;
	if (e.do === "comment" && typeof e.text !== "string") return null;
	if ((e.do === "resolve" || e.do === "reopen") && e.of == null) return null;
	const event = {
		...e,
		at,
		id: String(e.id),
		by: String(e.by ?? ""),
		...(e.of != null ? { of: String(e.of) } : {}),
		...(e.reason != null ? { reason: String(e.reason) } : {}),
		...(e.auto != null ? { auto: String(e.auto) } : {}),
	} as HistoryEvent;
	if (STAMPED.has(event.by) && String(e.seal ?? "") === sealOf(event)) return event;
	return { ...event, by: event.by === GIT ? GIT : AGENT, claimed: event.by };
}

function isHeaderLine(line: string): boolean {
	return line.trim() === "" || /^(?:version:.*|events:\s*(?:\[\s*\])?\s*)$/.test(line);
}

function parseLine(line: string, parse: ParseYaml): HistoryEvent | null {
	const m = ENTRY_RE.exec(line);
	if (!m) return null;
	try {
		return readEvent(parse(m[1]));
	} catch {
		return null;
	}
}

export function parseLog(lines: string[], parse: ParseYaml): ParsedLog {
	const events: HistoryEvent[] = [];
	let bad = 0;
	for (const line of lines) {
		if (isHeaderLine(line)) continue;
		const e = parseLine(line, parse);
		if (e) events.push(e);
		else bad++;
	}
	if (!bad) return { events, bad };
	try {
		const whole = parse(lines.join("\n")) as { events?: unknown } | null;
		if (whole && Array.isArray(whole.events)) {
			const all = whole.events.map(readEvent);
			const good = all.filter((e): e is HistoryEvent => e != null);
			return { events: good, bad: all.length - good.length };
		}
	} catch {
		return { events, bad };
	}
	return { events, bad };
}

function writeValue(value: unknown): string {
	if (typeof value === "string" && PLAIN_RE.test(value) && !RESERVED_RE.test(value)) return value;
	return (JSON.stringify(value) ?? "null").replace(/[\u0085\u2028\u2029]/g, (c) =>
		"\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
	);
}

function eventFields(e: HistoryEvent): string {
	const parts: string[] = [];
	for (const key of KEYS) {
		if (e[key] !== undefined) parts.push(`${key}: ${writeValue(e[key])}`);
	}
	return parts.join(", ");
}

function sealOf(e: HistoryEvent): string {
	return "s" + stableEventId("ccb-seal-1", eventFields(e)).slice(1);
}

export function formatEvent(e: HistoryEvent): string {
	return `  - {${eventFields(e)}, seal: ${sealOf(e)}}`;
}

export function formatBlock(events: HistoryEvent[]): string {
	return [
		"```" + HISTORY_LANG,
		`version: ${HISTORY_VERSION}`,
		"events:",
		...events.map(formatEvent),
		"```",
	].join("\n");
}

export function insertEvents(content: string, events: HistoryEvent[], parse: ParseYaml): string {
	const { lines, spans } = layout(content);
	if (!spans.length) {
		const text = content.replace(/\s+$/, "");
		return (text ? text + "\n\n" : "") + formatBlock(events) + "\n";
	}
	const last = spans[spans.length - 1];
	const inner = lines.slice(last.start + 1, last.end);
	const moved = spans
		.slice(0, -1)
		.flatMap((s) => lines.slice(s.start + 1, s.end))
		.filter((l) => !isHeaderLine(l));
	const header = inner.findIndex((l) => /^events:/.test(l));
	if (header >= 0) inner[header] = inner[header].replace(/^events:\s*\[\s*\]\s*$/, "events:");
	else {
		const version = inner.findIndex((l) => /^version:/.test(l));
		if (version < 0) inner.unshift(`version: ${HISTORY_VERSION}`);
		inner.splice(Math.max(version, 0) + 1, 0, "events:");
	}
	const first = inner.findIndex((l) => /^events:/.test(l)) + 1;
	inner.splice(first, 0, ...moved);
	const times = inner.map((l) => {
		const e = parseLine(l, parse);
		return e ? Date.parse(e.at) : null;
	});
	for (const e of events) {
		const t = Date.parse(e.at);
		let at = inner.length;
		while (at > first && (inner[at - 1].trim() === "" || (times[at - 1] ?? -Infinity) > t)) at--;
		inner.splice(at, 0, formatEvent(e));
		times.splice(at, 0, t);
	}
	const out = lines.slice();
	out.splice(last.start + 1, last.end - last.start - 1, ...inner);
	for (const s of spans.slice(0, -1).reverse()) out.splice(s.start, s.end - s.start + 1);
	return out.join("\n");
}

export function makeEventId(): string {
	let s = "";
	while (s.length < 9) s += Math.random().toString(36).slice(2);
	return "h" + s.slice(0, 9);
}

export function stableEventId(...parts: unknown[]): string {
	const text = keyOf(parts);
	let a = 0x811c9dc5;
	let b = 0x1505;
	for (let i = 0; i < text.length; i++) {
		a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
		b = (Math.imul(b, 33) + text.charCodeAt(i)) >>> 0;
	}
	return "a" + a.toString(36) + b.toString(36);
}

export interface QueuedEvent extends Change {
	at: number;
	by: string;
	id: string;
	auto?: string;
	reason?: string;
}

export interface RecordInput {
	name: string;
	parse: ParseYaml;
	queued?: QueuedEvent[];
	before?: Props | null;
	at: number;
	by: string;
	gaps: boolean;
	create: boolean;
	autoFor?: (change: Change) => string | undefined;
	extra?: Pick<HistoryEvent, "do" | "text" | "of">[];
}

export function startEvents(props: Props, at: number, by: string): HistoryEvent[] {
	const iso = new Date(at).toISOString();
	return Array.from(props, ([field, to]) => ({
		at: iso,
		id: makeEventId(),
		by,
		do: "start" as const,
		field,
		to,
	}));
}

export function readProps(content: string, name: string, parse: ParseYaml): Props | null {
	const { head, damaged } = splitNoteParts(content);
	if (damaged) return null;
	if (!head) return toProps(null, name);
	try {
		const front = parse(head.split("\n").slice(1, -1).join("\n"));
		if (front != null && (typeof front !== "object" || Array.isArray(front))) return null;
		return toProps(front, name);
	} catch {
		return null;
	}
}

export function recordChanges(content: string, input: RecordInput): string | null {
	const parts = splitNoteParts(content);
	if (parts.damaged) return null;
	const props = readProps(content, input.name, input.parse);
	if (!props) return null;
	const log = parseLog(parts.lines, input.parse);
	if (log.bad && !log.events.length) return null;
	const fresh = !log.events.length;
	if (!parts.blocks && !input.create) return null;

	const out: HistoryEvent[] = [];
	if (fresh) {
		const first = Math.min(input.at, ...(input.queued ?? []).map((q) => q.at));
		out.push(...startEvents(input.before ?? props, first - 1, "plugin"));
	}
	const starts = out.length;
	const known = [...log.events, ...out];
	const ids = new Set(known.map((e) => e.id));
	const latest = new Map<string, number>();
	for (const e of known) {
		if (e.field) latest.set(e.field, Math.max(latest.get(e.field) ?? 0, Date.parse(e.at)));
	}
	const state = replay(known);
	const touched = new Set<string>();
	const add = (c: Change, at: number, by: string, id: string, auto?: string, reason?: string) => {
		const field = c.field as string;
		const isList = (kind: string) => kind === "add" || kind === "remove";
		const batch = out.slice(starts).some((e) => e.field === field && isList(e.do) && Date.parse(e.at) === at);
		const list = isList(c.do);
		const last = latest.get(field) ?? 0;
		const time = last < at || (list && batch) ? at : last + 1;
		latest.set(field, Math.max(last, time));
		ids.add(id);
		touched.add(field);
		applyChange(state, c);
		out.push({ ...c, at: new Date(time).toISOString(), id, by, auto, reason });
	};
	for (const q of input.queued ?? []) {
		if (ids.has(q.id) || !changesState(state, q)) continue;
		const { do: kind, field, from, to, value } = q;
		add({ do: kind, field, from, to, value }, q.at, q.by, q.id, q.auto, q.reason);
	}
	for (const c of diffProps(state, props)) {
		const auto = input.autoFor?.(c);
		if (!input.gaps && !auto && !touched.has(c.field as string)) continue;
		add(c, input.at, auto ? "plugin" : input.by, makeEventId(), auto);
	}
	const changes = out.slice(starts);
	if (!parts.blocks && !input.extra?.length && input.before && changes.every((e) => e.auto === "rename")) {
		return null;
	}
	for (const x of input.extra ?? []) {
		out.push({ ...x, at: new Date(input.at).toISOString(), id: makeEventId(), by: input.by });
	}
	if (!out.length && parts.blocks < 2) return null;
	const next = insertEvents(content, out, input.parse);
	const check = replay(parseLog(splitNoteParts(next).lines, input.parse).events);
	for (const field of input.gaps ? new Set([...check.keys(), ...props.keys()]) : touched) {
		if (!sameValue(check.get(field), props.get(field))) return null;
	}
	return next;
}
