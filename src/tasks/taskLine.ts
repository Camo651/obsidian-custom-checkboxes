import type { CheckboxVariant } from "../types";
import { normalizeChar } from "../utils";

export const TASK_ID_PREFIX = "t-";

const TASK_PARTS_REGEX = /^(\s*[-*+]\s+(?:\[\d+\]\s+)?)\[(.)\](?:\s(.*))?$/;
const MARKER_REGEX = /(\s)\^(t-[a-z0-9]{4,})\s*$/;
const DATE_NAME_REGEX = /^(\d{4}-\d{2}-\d{2})$/;

export interface ParsedTaskLine {
	prefix: string;
	char: string;
	body: string;
	id: string | null;
	markerStart: number | null;
	markerEnd: number | null;
}

export function parseTaskLine(text: string): ParsedTaskLine | null {
	const m = TASK_PARTS_REGEX.exec(text);
	if (!m) return null;
	const prefix = m[1];
	const char = normalizeChar(m[2]);
	const rest = m[3] ?? "";
	const restStart = text.length - rest.length;
	const mm = MARKER_REGEX.exec(rest);
	if (!mm) {
		return {
			prefix,
			char,
			body: rest.trim(),
			id: null,
			markerStart: null,
			markerEnd: null,
		};
	}
	return {
		prefix,
		char,
		body: rest.slice(0, mm.index).trim(),
		id: mm[2],
		markerStart: restStart + mm.index,
		markerEnd: text.length,
	};
}

export function findMarker(
	text: string,
): { id: string; start: number; end: number } | null {
	const parsed = parseTaskLine(text);
	if (!parsed || parsed.id == null || parsed.markerStart == null) {
		return null;
	}
	return { id: parsed.id, start: parsed.markerStart, end: text.length };
}

export function withMarker(text: string, id: string): string {
	return text.replace(/\s+$/, "") + " ^" + id;
}

export function withBody(text: string, body: string): string {
	const parsed = parseTaskLine(text);
	if (!parsed) return text;
	const box = `[${parsed.char === "" ? " " : parsed.char}]`;
	const marker = parsed.id ? ` ^${parsed.id}` : "";
	return `${parsed.prefix}${box} ${body.trim()}${marker}`;
}

export function withChar(text: string, char: string): string {
	const parsed = parseTaskLine(text);
	if (!parsed) return text;
	const at = parsed.prefix.length + 1;
	const c = char === "" ? " " : char;
	return text.slice(0, at) + c + text.slice(at + 1);
}

export function makeTaskId(exists: (id: string) => boolean): string {
	for (;;) {
		const id =
			TASK_ID_PREFIX +
			Math.random().toString(36).slice(2, 8).padEnd(6, "0");
		if (!exists(id)) return id;
	}
}

export function plainTitle(body: string): string {
	return body
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
		.replace(/\[\[([^\]]*)\]\]/g, (_, target: string) =>
			target.split("#")[0].split("/").pop() ?? target,
		)
		.replace(/[*_`~=]{1,2}/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

export function titleToFilename(body: string, maxLength = 80): string {
	let name = plainTitle(body)
		.replace(/[\\/:*?"<>|#^[\]]/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^\.+/, "");
	if (name.length > maxLength) {
		const cut = name.slice(0, maxLength);
		const space = cut.lastIndexOf(" ");
		name = (space > maxLength / 2 ? cut.slice(0, space) : cut).trim();
	}
	return name || "Task";
}

export function dateFromNoteName(basename: string): string | null {
	const m = DATE_NAME_REGEX.exec(basename);
	return m ? m[1] : null;
}

function slug(name: string): string {
	return name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

const STATUS_ALIASES: Record<string, string> = {
	open: "",
	todo: "",
	none: "",
	"in-progress": "/",
	done: "x",
	completed: "x",
	cancelled: "-",
	canceled: "-",
};

export function statusForChar(
	char: string,
	variants: CheckboxVariant[],
): string {
	if (char === "") return "open";
	const v = variants.find((x) => x.character === char);
	const s = v ? slug(v.name) : "";
	return s || char;
}

export function charForStatus(
	status: string,
	variants: CheckboxVariant[],
): string | null {
	const s = slug(String(status ?? ""));
	for (const v of variants) {
		if (v.character !== "" && slug(v.name) === s) return v.character;
	}
	if (s in STATUS_ALIASES) return STATUS_ALIASES[s];
	const direct = variants.find((v) => v.character === status);
	return direct ? direct.character : null;
}

export function isCompletedChar(
	char: string,
	variants: CheckboxVariant[],
): boolean {
	return variants.find((v) => v.character === char)?.completed ?? false;
}
