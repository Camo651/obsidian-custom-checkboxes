import { createElement, useEffect, useState } from "react";
import {
	type App,
	parseYaml,
	MarkdownRenderChild,
	type MarkdownPostProcessorContext,
	TFile,
} from "obsidian";
import type { AppServices } from "../react/contexts";
import { mountReact, type MountedRoot } from "../react/mountReact";
import { type FieldDef, type ListQuery, parseQuery } from "../lists/listQuery";
import { type SchemaResult, looksLikeSchema, parseSchema, toSchemaYaml } from "../lists/querySchema";
import { projectFields, taskFields } from "../lists/fields";
import { ProjectList, TaskList } from "../react/components/TaskLists";
import { dateFromNoteName } from "../tasks/taskLine";

class BlockChild extends MarkdownRenderChild {
	constructor(
		el: HTMLElement,
		private root: MountedRoot,
	) {
		super(el);
	}

	onunload(): void {
		this.root.unmount();
	}
}

function linkedFrom(app: App, path: string): Set<string> {
	return new Set(Object.keys(app.metadataCache.resolvedLinks[path] ?? {}));
}

function TaskBlock({
	app,
	path,
	initial,
	noteDate,
	toolbar,
	showLinked,
	project,
}: {
	app: App;
	path: string;
	initial: ListQuery;
	noteDate: string | null;
	toolbar: boolean;
	showLinked: boolean;
	project: TFile | null;
}) {
	const [query, setQuery] = useState(initial);
	const [exclude, setExclude] = useState(() =>
		showLinked ? new Set<string>() : linkedFrom(app, path),
	);
	useEffect(() => {
		if (showLinked) return;
		const ref = app.metadataCache.on("resolve", (f) => {
			if (f.path === path) setExclude(linkedFrom(app, path));
		});
		return () => app.metadataCache.offref(ref);
	}, [app, path, showLinked]);
	return createElement(TaskList, {
		query,
		onQueryChange: toolbar ? setQuery : undefined,
		noteDate,
		toolbar,
		exclude,
		newTask: { project, scheduled: noteDate },
	});
}

function truthy(v: string | undefined, fallback: boolean): boolean {
	if (v == null) return fallback;
	return !/^(no|off|false|hide|hidden)$/i.test(v.trim());
}

interface ReadBlock extends SchemaResult {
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

export function convertBlocksInText<T>(
	text: string,
	fieldsFor: (lang: string) => FieldDef<T>[],
): { text: string; converted: number; skipped: number } {
	let converted = 0;
	let skipped = 0;
	const out = text.replace(/^```(tasks|projects)[ \t]*\n([\s\S]*?)^```[ \t]*$/gm, (whole, lang: string, body: string) => {
		const read = readBlock(body, fieldsFor(lang));
		if (!read.legacy) return whole;
		if (read.errors.length) {
			skipped++;
			return whole;
		}
		converted++;
		const yaml = toSchemaYaml(read.query, read.options);
		return "```" + lang + "\n" + (yaml ? yaml + "\n" : "") + "```";
	});
	return { text: out, converted, skipped };
}

function renderHeader(el: HTMLElement, read: ReadBlock): boolean {
	if (read.options.title) el.createDiv({ cls: "ccb-query-title", text: read.options.title });
	if (read.legacy) {
		el.createDiv({
			cls: "ccb-query-legacy",
			text: "Old text format. Run \"Convert query blocks in this note to YAML\" to update it.",
		});
	}
	for (const e of read.errors) el.createDiv({ cls: "ccb-query-error", text: e });
	return read.legacy || read.errors.length === 0;
}

export function registerQueryBlocks(
	plugin: {
		app: App;
		registerMarkdownCodeBlockProcessor: (
			lang: string,
			handler: (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => void,
		) => unknown;
	},
	services: AppServices,
): void {
	const { app, tasks } = services;
	plugin.registerMarkdownCodeBlockProcessor("tasks", (source, el, ctx) => {
		const parsed = readBlock(source, taskFields(tasks));
		const file = app.vault.getAbstractFileByPath(ctx.sourcePath);
		const noteDate = file instanceof TFile ? dateFromNoteName(file.basename) : null;
		const project = file instanceof TFile && tasks.isProject(file) ? file : null;
		el.addClass("ccb-query-block");
		if (!renderHeader(el, parsed)) return;
		const host = el.createDiv();
		const root = mountReact(
			host,
			services,
			createElement(TaskBlock, {
				app,
				path: ctx.sourcePath,
				initial: parsed.query,
				noteDate,
				toolbar: parsed.options.toolbar,
				showLinked: parsed.options.showLinked,
				project,
			}),
		);
		ctx.addChild(new BlockChild(el, root));
	});
	plugin.registerMarkdownCodeBlockProcessor("projects", (source, el, ctx) => {
		const parsed = readBlock(source, projectFields(tasks));
		el.addClass("ccb-query-block");
		if (!renderHeader(el, parsed)) return;
		const host = el.createDiv();
		const root = mountReact(
			host,
			services,
			createElement(ProjectList, {
				query: parsed.query,
				toolbar: false,
				open: (f, newTab) => void app.workspace.getLeaf(newTab ? "tab" : false).openFile(f),
			}),
		);
		ctx.addChild(new BlockChild(el, root));
	});
}
