import type { CheckboxVariant } from "../types";
import { normalizeChar } from "../utils";

export const TASK_ID_PREFIX = "t-";

const TASK_PARTS_REGEX = /^(\s*[-*+]\s+(?:\[\d+\]\s+)?)\[(.)\](?:\s(.*))?$/;
const MARKER_REGEX = /(^|\s)\^(t-[a-z0-9]{6})\s*$/;
const ANY_MARKER_SOURCE = "\\s?\\^(t-[a-z0-9]{6})";
const DATE_NAME_REGEX = /^(\d{4}-\d{2}-\d{2})$/;

export interface TaskLink {
	target: string;
	alias: string;
}

export interface ParsedTaskLine {
	prefix: string;
	char: string;
	body: string;
	id: string | null;
	markerStart: number | null;
	markerEnd: number | null;
	link: TaskLink | null;
	linked: boolean;
}

const LINKED_LINE_REGEX = /^(\s*[-*+]\s+)(\[\[[^\]\n]+\]\])\s*$/;

let statusResolver: (id: string, date: string | null) => string = () => "";
let lineDate: string | null = null;
let titleResolver: (id: string) => string = () => "";

export function setTaskTitleResolver(resolve: (id: string) => string): void {
	titleResolver = resolve;
}

export function setTaskStatusResolver(
	resolve: (id: string, date: string | null) => string,
): void {
	statusResolver = resolve;
}

export function withLineDate<T>(date: string | null, fn: () => T): T {
	const prev = lineDate;
	lineDate = date;
	try {
		return fn();
	} finally {
		lineDate = prev;
	}
}

const LINK_BODY_REGEX = /^\[\[([^\]|#\n]+)(?:\|([^\]\n]*))?\]\]$/;

let linkResolver: (target: string) => string | null = () => null;

export function setTaskLinkResolver(
	resolve: (target: string) => string | null,
): void {
	linkResolver = resolve;
}

export function linkBasename(target: string): string {
	return target.split("/").pop() ?? target;
}

export function aliasFor(title: string): string {
	return (
		plainTitle(title)
			.replace(/[[\]|]/g, "")
			.replace(/\s+/g, " ")
			.trim() || "Task"
	);
}

export function taskLinkFor(target: string): string {
	return `[[${target}]]`;
}

function parseLinkBody(rest: string): { link: TaskLink; id: string } | null {
	const m = LINK_BODY_REGEX.exec(rest.trim());
	if (!m) return null;
	const target = m[1].trim();
	const id = linkResolver(target);
	if (!id) return null;
	return { link: { target, alias: (m[2] ?? "").trim() || linkBasename(target) }, id };
}

function stripMarkers(text: string): string {
	return text
		.replace(new RegExp(ANY_MARKER_SOURCE, "g"), "")
		.replace(/\s+/g, " ")
		.trim();
}

function parseLinkedLine(text: string): ParsedTaskLine | null {
	const m = LINKED_LINE_REGEX.exec(text);
	if (!m) return null;
	const linked = parseLinkBody(m[2]);
	if (!linked) return null;
	return {
		prefix: m[1],
		char: statusResolver(linked.id, lineDate),
		body: plainTitle(titleResolver(linked.id)) || linked.link.alias,
		id: linked.id,
		markerStart: null,
		markerEnd: null,
		link: linked.link,
		linked: true,
	};
}

export function parseTaskLine(text: string): ParsedTaskLine | null {
	const m = TASK_PARTS_REGEX.exec(text);
	if (!m) return parseLinkedLine(text);
	const prefix = m[1];
	const char = normalizeChar(m[2]);
	const rest = m[3] ?? "";
	const restStart = text.length - rest.length;
	const mm = MARKER_REGEX.exec(rest);
	if (!mm) {
		const loose = new RegExp(ANY_MARKER_SOURCE).exec(rest);
		const linked = loose ? null : parseLinkBody(rest);
		if (linked) {
			return {
				prefix,
				char,
				body: linked.link.alias,
				id: linked.id,
				markerStart: null,
				markerEnd: null,
				link: linked.link,
				linked: false,
			};
		}
		return {
			prefix,
			char,
			body: stripMarkers(rest),
			id: loose ? loose[1] : null,
			markerStart: null,
			markerEnd: null,
			link: null,
			linked: false,
		};
	}
	return {
		prefix,
		char,
		body: stripMarkers(rest.slice(0, mm.index)),
		id: mm[2],
		markerStart: restStart + mm.index,
		markerEnd: text.length,
		link: null,
		linked: false,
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

export function markerTokens(
	text: string,
): { id: string; start: number; end: number }[] {
	const out: { id: string; start: number; end: number }[] = [];
	const re = new RegExp(ANY_MARKER_SOURCE, "g");
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) {
		out.push({ id: m[1], start: m.index, end: m.index + m[0].length });
	}
	return out;
}

export function cleanMarkers(text: string): string {
	const tokens = markerTokens(text);
	if (tokens.length === 0) return text;
	const parsed = parseTaskLine(text);
	const atEnd = parsed?.markerStart != null;
	if (parsed && atEnd && tokens.length === 1) {
		const at = parsed.markerStart ?? 0;
		return text[at] === "^" ? `${text.slice(0, at)} ${text.slice(at)}` : text;
	}
	let stripped = text;
	for (let i = tokens.length - 1; i >= 0; i--) {
		const t = tokens[i];
		stripped = stripped.slice(0, t.start) + stripped.slice(t.end);
	}
	stripped = stripped.replace(/\s+$/, "");
	if (!parsed || !parsed.body) {
		return /^\s*[-*+]$/.test(stripped) ? stripped + " " : stripped;
	}
	const keep = atEnd ? tokens[tokens.length - 1].id : tokens[0].id;
	return `${stripped} ^${keep}`;
}

export function withMarker(text: string, id: string): string {
	return text.replace(/\s+$/, "") + " ^" + id;
}

export function withTaskLink(text: string, target: string): string {
	const parsed = parseTaskLine(text);
	if (!parsed) return text;
	return `${parsed.prefix}${taskLinkFor(target)}`;
}

export function withBody(text: string, body: string): string {
	const parsed = parseTaskLine(text);
	if (!parsed) return text;
	if (parsed.link) return text;
	const box = `[${parsed.char === "" ? " " : parsed.char}]`;
	const marker = parsed.id ? ` ^${parsed.id}` : "";
	return `${parsed.prefix}${box} ${body.trim()}${marker}`;
}

export function withChar(text: string, char: string): string {
	const parsed = parseTaskLine(text);
	if (!parsed || parsed.linked) return text;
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
	return stripMarkers(body)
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

export function indentWidth(text: string): number {
	let w = 0;
	for (const c of text) {
		if (c === " ") w += 1;
		else if (c === "\t") w += 4;
		else break;
	}
	return w;
}

export function leadingWhitespace(text: string): string {
	return /^\s*/.exec(text)?.[0] ?? "";
}

export function childEnd(lines: string[], index: number): number {
	const base = indentWidth(lines[index]);
	let lastContent = index;
	for (let i = index + 1; i < lines.length; i++) {
		const line = lines[i];
		if (line.trim() === "") continue;
		if (indentWidth(line) <= base) break;
		lastContent = i;
	}
	return lastContent + 1;
}

export function dedent(lines: string[]): string[] {
	const content = lines.filter((l) => l.trim() !== "");
	if (content.length === 0) return [];
	let common = leadingWhitespace(content[0]);
	for (const l of content) {
		const ws = leadingWhitespace(l);
		let k = 0;
		while (k < common.length && k < ws.length && common[k] === ws[k]) k++;
		common = common.slice(0, k);
	}
	return lines.map((l) =>
		l.trim() === ""
			? ""
			: l.startsWith(common)
			? l.slice(common.length)
			: l.trimStart(),
	);
}

export function childrenText(lines: string[], index: number): string {
	const end = childEnd(lines, index);
	return dedent(lines.slice(index + 1, end)).join("\n");
}

export function childIndent(lines: string[], index: number): string {
	const end = childEnd(lines, index);
	for (let i = index + 1; i < end; i++) {
		if (lines[i].trim() !== "") return leadingWhitespace(lines[i]);
	}
	const own = leadingWhitespace(lines[index]);
	const unit = own.includes(" ") && !own.includes("\t") ? "    " : "\t";
	return own + unit;
}

export function indentBody(body: string, indent: string): string[] {
	const trimmed = body.replace(/^(\s*\n)+/, "").replace(/\s+$/, "");
	if (!trimmed) return [];
	return trimmed
		.split("\n")
		.map((l) => (l.trim() === "" ? "" : indent + l));
}

export function normalizeBody(body: string): string {
	return body
		.split("\n")
		.map((l) => l.replace(/\s+$/, ""))
		.join("\n")
		.replace(/^(\s*\n)+/, "")
		.replace(/\s+$/, "");
}

export function ancestorTaskLines(lines: string[], index: number): number[] {
	const out: number[] = [];
	if (lines[index] == null) return out;
	let width = lines[index].trim() === "" ? Infinity : indentWidth(lines[index]);
	if (width === Infinity) {
		for (let i = index - 1; i >= 0; i--) {
			if (lines[i].trim() !== "") {
				width = indentWidth(lines[i]) + 1;
				break;
			}
		}
	}
	for (let i = index - 1; i >= 0 && width > 0; i--) {
		const line = lines[i];
		if (line.trim() === "") continue;
		const w = indentWidth(line);
		if (w < width) {
			if (parseTaskLine(line)) out.push(i);
			width = w;
		}
	}
	return out;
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

export const DEFAULT_SORT_ORDER = "x-p/! ?>vs+";

export function statusRank(char: string, order: string): number {
	const c = char === "" ? " " : char;
	const i = order.indexOf(c);
	if (i >= 0) return i;
	const open = order.indexOf(" ");
	return open >= 0 ? open : order.length;
}

function isSiblingTask(line: string | undefined, width: number): boolean {
	if (line == null || line.trim() === "") return false;
	return parseTaskLine(line) != null && indentWidth(line) === width;
}

function isChildLine(line: string | undefined, width: number): boolean {
	if (line == null || line.trim() === "") return false;
	return indentWidth(line) > width;
}

export function taskBlockAround(
	lines: string[],
	index: number,
): { start: number; end: number; items: [number, number][] } | null {
	const width = indentWidth(lines[index] ?? "");
	if (!isSiblingTask(lines[index], width)) return null;
	let start = index;
	for (let i = index - 1; i >= 0; i--) {
		if (isSiblingTask(lines[i], width)) start = i;
		else if (!isChildLine(lines[i], width)) break;
	}
	const items: [number, number][] = [];
	let i = start;
	while (i < lines.length && isSiblingTask(lines[i], width)) {
		let j = i + 1;
		while (j < lines.length && isChildLine(lines[j], width)) j++;
		items.push([i, j]);
		i = j;
	}
	return { start, end: i, items };
}

export function sortTaskBlock(
	lines: string[],
	index: number,
	order: string = DEFAULT_SORT_ORDER,
): { start: number; end: number; lines: string[]; moved: number[] } | null {
	const block = taskBlockAround(lines, index);
	if (!block || block.items.length < 2) return null;
	const ranked = block.items.map((item, k) => ({
		item,
		k,
		rank: statusRank(parseTaskLine(lines[item[0]])?.char ?? "", order),
	}));
	const sorted = [...ranked].sort((a, b) => a.rank - b.rank || a.k - b.k);
	if (sorted.every((s, k) => s.k === k)) return null;
	const out: string[] = [];
	const moved: number[] = new Array(block.end - block.start);
	for (const s of sorted) {
		for (let l = s.item[0]; l < s.item[1]; l++) {
			moved[l - block.start] = block.start + out.length;
			out.push(lines[l]);
		}
	}
	return { start: block.start, end: block.end, lines: out, moved };
}
