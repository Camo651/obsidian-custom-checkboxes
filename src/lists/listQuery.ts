export type FieldType = "text" | "date" | "number";

export type FieldValue = string | number | null;

export interface FieldDef<T> {
	key: string;
	label: string;
	icon: string;
	type: FieldType;
	aliases?: string[];
	get(item: T): FieldValue;
	values?(item: T): string[];
	rank?(value: FieldValue): number;
	groupLabel?(value: FieldValue): string;
	options?(): string[];
	groupable?: boolean;
	sortable?: boolean;
}

export type Op =
	| "is"
	| "is not"
	| "contains"
	| "does not contain"
	| "on"
	| "before"
	| "after"
	| "on or before"
	| "on or after"
	| "is empty"
	| "is not empty";

export const TEXT_OPS: Op[] = [
	"is",
	"is not",
	"contains",
	"does not contain",
	"is empty",
	"is not empty",
];
export const DATE_OPS: Op[] = [
	"on",
	"before",
	"after",
	"on or before",
	"on or after",
	"is empty",
	"is not empty",
];
export const NUMBER_OPS: Op[] = [
	"is",
	"is not",
	"before",
	"after",
	"is empty",
	"is not empty",
];

export function opsFor(type: FieldType): Op[] {
	return type === "date" ? DATE_OPS : type === "number" ? NUMBER_OPS : TEXT_OPS;
}

export function isMultiOp(op: Op): boolean {
	return op === "contains" || op === "does not contain";
}

export function splitValues(value: string): string[] {
	return value
		.split(",")
		.map((v) => v.trim())
		.filter((v) => v !== "");
}

export function fieldChoices<T>(def: FieldDef<T>, items: T[]): string[] | null {
	if (def.type !== "text") return null;
	if (def.options) return def.options();
	if (def.groupable === false) return null;
	const seen = new Map<string, string>();
	for (const item of items) {
		const v = def.get(item);
		if (v == null || v === "") continue;
		const vals = def.values ? def.values(item) : [String(v)];
		for (const x of vals) if (x && !seen.has(norm(x))) seen.set(norm(x), x);
	}
	return Array.from(seen.values()).sort((a, b) =>
		a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
	);
}

export interface Filter {
	field: string;
	op: Op;
	value: string;
}

export interface SortKey {
	field: string;
	desc: boolean;
}

export interface ListQuery {
	filters: Filter[];
	sort: SortKey[];
	group: string | null;
	search: string;
	limit: number | null;
}

export const EMPTY_QUERY: ListQuery = {
	filters: [],
	sort: [],
	group: null,
	search: "",
	limit: null,
};

export interface QueryContext {
	today: string;
	noteDate: string | null;
}

export interface Group<T> {
	key: string;
	label: string;
	items: T[];
}

export interface QueryResult<T> {
	groups: Group<T>[];
	matched: T[];
	total: number;
}

function pad(n: number): string {
	return String(n).padStart(2, "0");
}

export function isoDay(d: Date): string {
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function shiftDay(day: string, by: number): string {
	const [y, m, d] = day.split("-").map(Number);
	return isoDay(new Date(y, m - 1, d + by));
}

export function resolveDate(value: string, ctx: QueryContext): string | null {
	const v = value.trim().toLowerCase();
	if (!v) return null;
	const rel = /^(today|note date|this note|note)\s*([+-])\s*(\d+)\s*d(?:ays?)?$/.exec(v);
	if (rel) {
		const base = resolveDate(rel[1], ctx);
		if (!base) return null;
		return shiftDay(base, (rel[2] === "-" ? -1 : 1) * Number(rel[3]));
	}
	if (v === "today") return ctx.today;
	if (v === "tomorrow") return shiftDay(ctx.today, 1);
	if (v === "yesterday") return shiftDay(ctx.today, -1);
	if (v === "note date" || v === "this note" || v === "note") {
		return ctx.noteDate ?? ctx.today;
	}
	const m = /^(\d{4}-\d{2}-\d{2})/.exec(v);
	return m ? m[1] : null;
}

export function queryDay(query: ListQuery, ctx: QueryContext): string | null {
	for (const f of query.filters) {
		if (f.field !== "scheduled" || f.op !== "on") continue;
		const day = resolveDate(f.value, ctx);
		if (day) return day;
	}
	return null;
}

function norm(v: string): string {
	return v.trim().toLowerCase().replace(/^\[\[|\]\]$/g, "").replace(/[-_]/g, " ");
}

function matches<T>(
	item: T,
	def: FieldDef<T>,
	f: Filter,
	ctx: QueryContext,
	choices: Set<string> | null,
): boolean {
	const raw = def.get(item);
	const empty = raw == null || raw === "";
	if (f.op === "is empty") return empty;
	if (f.op === "is not empty") return !empty;
	if (def.type === "date") {
		const want = resolveDate(f.value, ctx);
		if (!want) return true;
		if (empty) return false;
		const have = String(raw).slice(0, 10);
		switch (f.op) {
			case "on":
			case "is":
				return have === want;
			case "is not":
				return have !== want;
			case "before":
				return have < want;
			case "after":
				return have > want;
			case "on or before":
				return have <= want;
			case "on or after":
				return have >= want;
			default:
				return true;
		}
	}
	if (def.type === "number") {
		const want = Number(f.value);
		if (Number.isNaN(want)) return true;
		if (empty) return f.op === "is not";
		const have = Number(raw);
		switch (f.op) {
			case "is":
				return have === want;
			case "is not":
				return have !== want;
			case "before":
				return have < want;
			case "after":
				return have > want;
			default:
				return true;
		}
	}
	const haves = (def.values ? def.values(item) : empty ? [] : [String(raw)]).map(norm);
	const wants = splitValues(f.value).map(norm).filter((w) => w !== "");
	if (wants.length === 0) return true;
	const hit = (w: string) =>
		choices?.has(w) ? haves.includes(w) : haves.some((h) => h.includes(w));
	switch (f.op) {
		case "is":
			return wants.some((w) => haves.includes(w));
		case "is not":
			return !wants.some((w) => haves.includes(w));
		case "contains":
			return wants.some(hit);
		case "does not contain":
			return !wants.some(hit);
		default:
			return true;
	}
}

function compareValues<T>(def: FieldDef<T>, a: FieldValue, b: FieldValue): number {
	const ea = a == null || a === "";
	const eb = b == null || b === "";
	if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
	if (def.rank) return def.rank(a) - def.rank(b);
	if (def.type === "number") return Number(a) - Number(b);
	return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export function findField<T>(fields: FieldDef<T>[], name: string): FieldDef<T> | null {
	const n = norm(name);
	return (
		fields.find(
			(f) =>
				norm(f.key) === n ||
				norm(f.label) === n ||
				(f.aliases ?? []).some((a) => norm(a) === n),
		) ?? null
	);
}

export function runQuery<T>(
	items: T[],
	fields: FieldDef<T>[],
	query: ListQuery,
	ctx: QueryContext,
	searchText: (item: T) => string,
): QueryResult<T> {
	const filters = query.filters
		.map((f) => ({ f, def: findField(fields, f.field) }))
		.filter((x): x is { f: Filter; def: FieldDef<T> } => x.def != null)
		.map(({ f, def }) => {
			const list = isMultiOp(f.op) ? fieldChoices(def, items) : null;
			return { f, def, choices: list ? new Set(list.map(norm)) : null };
		});
	const words = query.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
	let matched = items.filter(
		(item) =>
			filters.every(({ f, def, choices }) => matches(item, def, f, ctx, choices)) &&
			(words.length === 0 ||
				words.every((w) => searchText(item).toLowerCase().includes(w))),
	);
	const sorts = query.sort
		.map((s) => ({ s, def: findField(fields, s.field) }))
		.filter((x): x is { s: SortKey; def: FieldDef<T> } => x.def != null);
	if (sorts.length) {
		const keyed = matched.map((item) => ({
			item,
			keys: sorts.map(({ def }) => def.get(item)),
		}));
		keyed.sort((a, b) => {
			for (let i = 0; i < sorts.length; i++) {
				const { s, def } = sorts[i];
				const c = compareValues(def, a.keys[i], b.keys[i]);
				if (c !== 0) {
					const empties =
						a.keys[i] == null || a.keys[i] === "" || b.keys[i] == null || b.keys[i] === "";
					return s.desc && !empties ? -c : c;
				}
			}
			return 0;
		});
		matched = keyed.map((k) => k.item);
	}
	const total = matched.length;
	if (query.limit != null && query.limit >= 0) matched = matched.slice(0, query.limit);
	const groupDef = query.group ? findField(fields, query.group) : null;
	if (!groupDef) {
		return { groups: [{ key: "", label: "", items: matched }], matched, total };
	}
	const map = new Map<string, { value: FieldValue; items: T[] }>();
	for (const item of matched) {
		const value = groupDef.get(item);
		const key = value == null ? "" : String(value);
		let g = map.get(key);
		if (!g) map.set(key, (g = { value, items: [] }));
		g.items.push(item);
	}
	const groups = Array.from(map.entries())
		.sort((a, b) => compareValues(groupDef, a[1].value, b[1].value))
		.map(([key, g]) => ({
			key,
			label: groupDef.groupLabel
				? groupDef.groupLabel(g.value)
				: key || `No ${groupDef.label.toLowerCase()}`,
			items: g.items,
		}));
	return { groups, matched, total };
}

const OPS_BY_LENGTH: Op[] = [
	...new Set<Op>([...TEXT_OPS, ...DATE_OPS, ...NUMBER_OPS]),
].sort((a, b) => b.length - a.length);

export interface ParsedQuery {
	query: ListQuery;
	errors: string[];
	options: Record<string, string>;
}

export function parseQuery<T>(text: string, fields: FieldDef<T>[]): ParsedQuery {
	const query: ListQuery = { filters: [], sort: [], group: null, search: "", limit: null };
	const errors: string[] = [];
	const options: Record<string, string> = {};
	for (const rawLine of text.split("\n")) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;
		const lower = line.toLowerCase();
		let m: RegExpExecArray | null;
		if ((m = /^sort(?:\s+by)?\s+(.+)$/i.exec(line))) {
			for (const part of m[1].split(",")) {
				const p = part.trim();
				const dm = /^(.*?)(?:\s+(asc|ascending|desc|descending|reverse))?$/i.exec(p);
				const name = (dm?.[1] ?? p).replace(/^-/, "").trim();
				const desc = /^-/.test(p) || /^desc|^reverse/i.test(dm?.[2] ?? "");
				const def = findField(fields, name);
				if (def) query.sort.push({ field: def.key, desc });
				else errors.push(`Unknown field to sort by: "${name}"`);
			}
			continue;
		}
		if ((m = /^group(?:\s+by)?\s+(.+)$/i.exec(line))) {
			const name = m[1].trim();
			if (/^(none|nothing)$/i.test(name)) query.group = null;
			else {
				const def = findField(fields, name);
				if (def) query.group = def.key;
				else errors.push(`Unknown field to group by: "${name}"`);
			}
			continue;
		}
		if ((m = /^limit\s+(\d+)$/i.exec(line))) {
			query.limit = Number(m[1]);
			continue;
		}
		if ((m = /^(?:search|text)\s+(.+)$/i.exec(line))) {
			query.search = m[1].trim();
			continue;
		}
		if ((m = /^(title|toolbar|hide|show|new)\s*:?\s*(.*)$/i.exec(line))) {
			options[m[1].toLowerCase()] = m[2].trim();
			continue;
		}
		let done = false;
		for (const op of OPS_BY_LENGTH) {
			const idx = lower.indexOf(` ${op}`);
			if (idx <= 0) continue;
			const after = lower.slice(idx + op.length + 1);
			if (after !== "" && !after.startsWith(" ")) continue;
			const name = line.slice(0, idx).trim();
			const def = findField(fields, name);
			if (!def) continue;
			query.filters.push({
				field: def.key,
				op,
				value: line.slice(idx + op.length + 1).trim(),
			});
			done = true;
			break;
		}
		if (!done) errors.push(`Couldn't read: "${line}"`);
	}
	return { query, errors, options };
}

export function serializeQuery<T>(query: ListQuery, fields: FieldDef<T>[]): string {
	const label = (key: string) => findField(fields, key)?.label.toLowerCase() ?? key;
	const lines: string[] = [];
	for (const f of query.filters) {
		lines.push(`${label(f.field)} ${f.op}${f.op.startsWith("is ") && f.op.endsWith("empty") ? "" : ` ${f.value}`}`);
	}
	if (query.sort.length) {
		lines.push(
			`sort by ${query.sort.map((s) => `${label(s.field)}${s.desc ? " desc" : ""}`).join(", ")}`,
		);
	}
	if (query.group) lines.push(`group by ${label(query.group)}`);
	if (query.search) lines.push(`search ${query.search}`);
	if (query.limit != null) lines.push(`limit ${query.limit}`);
	return lines.join("\n");
}
