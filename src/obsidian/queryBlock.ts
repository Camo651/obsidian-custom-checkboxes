import { createElement, useEffect, useState } from "react";
import {
	type App,
	MarkdownRenderChild,
	type MarkdownPostProcessorContext,
	TFile,
} from "obsidian";
import type { AppServices } from "../react/contexts";
import { mountReact, type MountedRoot } from "../react/mountReact";
import { type ListQuery, parseQuery } from "../lists/listQuery";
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
		const parsed = parseQuery(source, taskFields(tasks));
		const file = app.vault.getAbstractFileByPath(ctx.sourcePath);
		const noteDate = file instanceof TFile ? dateFromNoteName(file.basename) : null;
		const project = file instanceof TFile && tasks.isProject(file) ? file : null;
		el.addClass("ccb-query-block");
		if (parsed.options.title) el.createDiv({ cls: "ccb-query-title", text: parsed.options.title });
		for (const e of parsed.errors) el.createDiv({ cls: "ccb-query-error", text: e });
		const host = el.createDiv();
		const root = mountReact(
			host,
			services,
			createElement(TaskBlock, {
				app,
				path: ctx.sourcePath,
				initial: parsed.query,
				noteDate,
				toolbar: truthy(parsed.options.toolbar, false),
				showLinked: /linked/i.test(parsed.options.show ?? ""),
				project,
			}),
		);
		ctx.addChild(new BlockChild(el, root));
	});
	plugin.registerMarkdownCodeBlockProcessor("projects", (source, el, ctx) => {
		const parsed = parseQuery(source, projectFields(tasks));
		el.addClass("ccb-query-block");
		if (parsed.options.title) el.createDiv({ cls: "ccb-query-title", text: parsed.options.title });
		for (const e of parsed.errors) el.createDiv({ cls: "ccb-query-error", text: e });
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
