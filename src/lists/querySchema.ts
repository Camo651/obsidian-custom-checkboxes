import {
	type FieldDef,
	type Filter,
	type ListQuery,
	type Op,
	type SortKey,
	isMultiOp,
	isoDay,
	opsFor,
} from "./listQuery";

export interface BlockOptions {
	title: string | null;
	toolbar: boolean;
	showLinked: boolean;
}

export interface SchemaResult {
	query: ListQuery;
	options: BlockOptions;
	errors: string[];
}

const TOP_KEYS = ["filters", "sort", "group", "search", "limit", "title", "toolbar", "show"];
const FILTER_KEYS = ["field", "op", "value"];
const SORT_KEYS = ["field", "dir"];
const DATE_WORDS = /^(today|tomorrow|yesterday|note date)(\s*[+-]\s*\d+\s*d)?$/;

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Date);
}

export function looksLikeSchema(parsed: unknown): boolean {
	return isPlainObject(parsed);
}

function scalar(v: unknown): string | null {
	if (v instanceof Date) return isoDay(new Date(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()));
	if (typeof v === "string") return v.trim();
	if (typeof v === "number" || typeof v === "boolean") return String(v);
	return null;
}

function fieldNames<T>(fields: FieldDef<T>[]): string {
	return fields.map((f) => f.key).join(", ");
}

function fieldByKey<T>(fields: FieldDef<T>[], key: string): FieldDef<T> | null {
	const k = key.trim().toLowerCase();
	return fields.find((f) => f.key.toLowerCase() === k) ?? null;
}

function unknownKeys(where: string, obj: Record<string, unknown>, allowed: string[], errors: string[]) {
	for (const k of Object.keys(obj)) {
		if (!allowed.includes(k)) {
			errors.push(`${where}: unknown key "${k}". Allowed: ${allowed.join(", ")}.`);
		}
	}
}

function checkValue<T>(
	where: string,
	def: FieldDef<T>,
	op: Op,
	raw: unknown,
	errors: string[],
): string | null {
	if (op === "is empty" || op === "is not empty") {
		if (raw !== undefined && raw !== null) errors.push(`${where}: "${op}" takes no value.`);
		return "";
	}
	if (raw === undefined || raw === null) {
		errors.push(`${where}: "${op}" needs a value.`);
		return null;
	}
	const multi = isMultiOp(op);
	if (Array.isArray(raw) && !multi) {
		errors.push(`${where}: "${op}" takes one value; use "contains" or "does not contain" for a list.`);
		return null;
	}
	const items = (Array.isArray(raw) ? raw : [raw]).map(scalar);
	if (items.some((x) => x == null || x === "")) {
		errors.push(`${where}: values must be plain text, numbers or dates.`);
		return null;
	}
	const values = items as string[];
	if (values.some((v) => v.includes(","))) {
		errors.push(`${where}: a value can't contain a comma; list several values as a YAML list.`);
		return null;
	}
	if (def.type === "date") {
		for (const v of values) {
			const low = v.toLowerCase();
			if (!DATE_WORDS.test(low) && !/^\d{4}-\d{2}-\d{2}$/.test(low)) {
				errors.push(
					`${where}: "${v}" isn't a date. Use YYYY-MM-DD, today, tomorrow, yesterday or note date, optionally with + 7d or - 7d.`,
				);
				return null;
			}
		}
	} else if (def.type === "number") {
		for (const v of values) {
			if (Number.isNaN(Number(v))) {
				errors.push(`${where}: "${v}" isn't a number.`);
				return null;
			}
		}
	} else if (def.options) {
		const allowed = def.options();
		const lower = allowed.map((a) => a.toLowerCase());
		for (const v of values) {
			if (!lower.includes(v.toLowerCase())) {
				errors.push(`${where}: "${v}" isn't a ${def.key} value. Allowed: ${allowed.join(", ")}.`);
				return null;
			}
		}
	}
	return values.join(", ");
}

export function parseSchema<T>(parsed: unknown, fields: FieldDef<T>[]): SchemaResult {
	const errors: string[] = [];
	const query: ListQuery = { filters: [], sort: [], group: null, search: "", limit: null };
	const options: BlockOptions = { title: null, toolbar: false, showLinked: false };
	if (parsed == null) return { query, options, errors };
	if (!isPlainObject(parsed)) {
		errors.push("The block must be a YAML mapping with keys like filters, sort and group.");
		return { query, options, errors };
	}
	unknownKeys("Block", parsed, TOP_KEYS, errors);

	const rawFilters = parsed.filters;
	if (rawFilters !== undefined && rawFilters !== null) {
		if (!Array.isArray(rawFilters)) {
			errors.push("filters: must be a list, one item per filter.");
		} else {
			rawFilters.forEach((rf, i) => {
				const where = `filters[${i + 1}]`;
				if (!isPlainObject(rf)) {
					errors.push(`${where}: must have field, op and value.`);
					return;
				}
				unknownKeys(where, rf, FILTER_KEYS, errors);
				const name = scalar(rf.field);
				const def = name ? fieldByKey(fields, name) : null;
				if (!def) {
					errors.push(`${where}: unknown field "${name ?? ""}". Fields: ${fieldNames(fields)}.`);
					return;
				}
				const opName = scalar(rf.op)?.toLowerCase() ?? "";
				const ops = opsFor(def.type);
				const op = ops.find((o) => o === opName);
				if (!op) {
					errors.push(`${where}: "${opName}" isn't an operator for ${def.key}. Use: ${ops.join(", ")}.`);
					return;
				}
				const value = checkValue(where, def, op, rf.value, errors);
				if (value != null) query.filters.push({ field: def.key, op, value });
			});
		}
	}

	const rawSort = parsed.sort;
	if (rawSort !== undefined && rawSort !== null) {
		const arr = Array.isArray(rawSort) ? rawSort : [rawSort];
		arr.forEach((rs, i) => {
			const where = `sort[${i + 1}]`;
			let name: string | null;
			let dir = "asc";
			if (isPlainObject(rs)) {
				unknownKeys(where, rs, SORT_KEYS, errors);
				name = scalar(rs.field);
				if (rs.dir !== undefined) dir = scalar(rs.dir)?.toLowerCase() ?? "";
			} else {
				name = scalar(rs);
			}
			const def = name ? fieldByKey(fields, name) : null;
			if (!def || def.sortable === false) {
				errors.push(`${where}: can't sort by "${name ?? ""}". Fields: ${fieldNames(fields.filter((f) => f.sortable !== false))}.`);
				return;
			}
			if (dir !== "asc" && dir !== "desc") {
				errors.push(`${where}: dir must be asc or desc.`);
				return;
			}
			query.sort.push({ field: def.key, desc: dir === "desc" });
		});
	}

	if (parsed.group !== undefined && parsed.group !== null) {
		const name = scalar(parsed.group);
		const def = name ? fieldByKey(fields, name) : null;
		if (name?.toLowerCase() === "hierarchy") query.group = "hierarchy";
		else if (!def || def.groupable === false) {
			errors.push(`group: can't group by "${name ?? ""}". Fields: ${fieldNames(fields.filter((f) => f.groupable !== false))}.`);
		} else query.group = def.key;
	}

	if (parsed.search !== undefined && parsed.search !== null) {
		const s = scalar(parsed.search);
		if (s == null) errors.push("search: must be text.");
		else query.search = s;
	}

	if (parsed.limit !== undefined && parsed.limit !== null) {
		if (typeof parsed.limit !== "number" || !Number.isInteger(parsed.limit) || parsed.limit < 0) {
			errors.push("limit: must be a whole number.");
		} else query.limit = parsed.limit;
	}

	if (parsed.title !== undefined && parsed.title !== null) {
		const t = scalar(parsed.title);
		if (t == null) errors.push("title: must be text.");
		else options.title = t;
	}

	if (parsed.toolbar !== undefined && parsed.toolbar !== null) {
		if (typeof parsed.toolbar !== "boolean") errors.push("toolbar: must be true or false.");
		else options.toolbar = parsed.toolbar;
	}

	if (parsed.show !== undefined && parsed.show !== null) {
		const s = scalar(parsed.show)?.toLowerCase();
		if (s !== "linked" && s !== "unlinked") errors.push("show: must be linked or unlinked.");
		else options.showLinked = s === "linked";
	}

	return { query, options, errors };
}

export function toSchemaYaml(query: ListQuery, options: Partial<BlockOptions> = {}): string {
	const q = (s: string) => (/^[\w][\w .+-]*$/.test(s) && !/^(true|false|null|yes|no)$/i.test(s) ? s : JSON.stringify(s));
	const lines: string[] = [];
	if (options.title) lines.push(`title: ${q(options.title)}`);
	if (query.filters.length) {
		lines.push("filters:");
		for (const f of query.filters) {
			lines.push(`  - field: ${f.field}`, `    op: ${f.op}`);
			if (f.op.endsWith("empty")) continue;
			const vals = f.value.split(",").map((v) => v.trim()).filter(Boolean);
			if (isMultiOp(f.op) || vals.length > 1) lines.push(`    value: [${vals.map(q).join(", ")}]`);
			else lines.push(`    value: ${q(vals[0] ?? "")}`);
		}
	}
	if (query.sort.length) {
		lines.push("sort:");
		for (const s of query.sort) {
			lines.push(s.desc ? `  - field: ${s.field}\n    dir: desc` : `  - field: ${s.field}`);
		}
	}
	if (query.group) lines.push(`group: ${query.group}`);
	if (query.search) lines.push(`search: ${q(query.search)}`);
	if (query.limit != null) lines.push(`limit: ${query.limit}`);
	if (options.toolbar) lines.push("toolbar: true");
	if (options.showLinked) lines.push("show: linked");
	return lines.join("\n");
}
