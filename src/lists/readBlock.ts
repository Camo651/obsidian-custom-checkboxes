import { parseYaml } from "obsidian";
import type { TaskSnapshot } from "../tasks/TaskNoteService";
import { type FieldDef, parseQuery, queryDay, runQuery } from "./listQuery";
import { type SchemaResult, looksLikeSchema, parseSchema } from "./querySchema";

function truthy(v: string | undefined, fallback: boolean): boolean {
	if (v == null) return fallback;
	return !/^(no|off|false|hide|hidden)$/i.test(v.trim());
}

export interface ReadBlock extends SchemaResult {
	legacy: boolean;
}

function readYaml(source: string): { ok: true; value: unknown } | { ok: false; error: string } {
	try {
		return { ok: true, value: parseYaml(source) };
	} catch (e) {
		return { ok: false, error: e instanceof Error ? e.message.split("\n")[0] : String(e) };
	}
}

export function readBlock<T>(source: string, fields: FieldDef<T>[]): ReadBlock {
	const y = readYaml(source);
	if (y.ok && (y.value == null || looksLikeSchema(y.value))) {
		return { ...parseSchema(y.value, fields), legacy: false };
	}
	const lines = source.split("\n").filter((l) => l.trim() !== "");
	const yamlish = lines.some((l) => /^\s*(-\s|\w+:\s*$|\w+:\s)/.test(l) && !/^\s*(title|toolbar|show|hide|new)\s*:/i.test(l));
	if (!y.ok && yamlish) {
		return {
			query: { filters: [], sort: [], group: null, search: "", limit: null },
			options: { title: null, toolbar: false, showLinked: false },
			errors: [`YAML error: ${y.error}`],
			legacy: false,
		};
	}
	const old = parseQuery(source, fields);
	return {
		query: old.query,
		options: {
			title: old.options.title || null,
			toolbar: truthy(old.options.toolbar, false),
			showLinked: /linked/i.test(old.options.show ?? ""),
		},
		errors: old.errors,
		legacy: true,
	};
}

export function dayBlockShows(
	lines: string[],
	snap: TaskSnapshot,
	fields: FieldDef<TaskSnapshot>[],
	ctx: { today: string; noteDate: string },
): boolean {
	const blocks = lines.join("\n").matchAll(/^```tasks[ \t]*\n([\s\S]*?)^```[ \t]*$/gm);
	for (const [, body] of blocks) {
		const { query, errors, legacy } = readBlock(body, fields);
		if (errors.length && !legacy) continue;
		if (queryDay(query, ctx) !== ctx.noteDate) continue;
		const { matched } = runQuery([snap], fields, { ...query, search: "", limit: null }, ctx, () => "");
		if (matched.length) return true;
	}
	return false;
}
