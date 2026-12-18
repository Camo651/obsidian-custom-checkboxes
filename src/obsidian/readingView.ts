import { TFile, type MarkdownPostProcessorContext } from "obsidian";
import type { AppServices } from "../react/contexts";
import { TASK_LINE_REGEX } from "../types";
import { parseTaskLine, withMarker } from "../tasks/taskLine";
import { readReadingChar, swapInputForCheckbox } from "./swapCheckbox";

const IGNORED_CLICK_TARGETS =
	".ccb-checkbox, a, input, button, img, .list-collapse-indicator, .collapse-indicator";

/** Markdown post-processor that swaps every native task `<input>` for a React-rendered checkbox. */
export function processReadingView(
	services: AppServices,
	el: HTMLElement,
	ctx: MarkdownPostProcessorContext,
): void {
	const inputs = el.querySelectorAll<HTMLInputElement>(
		"input.task-list-item-checkbox",
	);
	inputs.forEach((input) => {
		const initialChar = readReadingChar(input);
		swapInputForCheckbox(input, services, initialChar, (host) => ({
			kind: "reading",
			ctx,
			el,
			targetEl: host,
		}));
	});
	attachTaskClicks(services, el, ctx);
}

function attachTaskClicks(
	services: AppServices,
	el: HTMLElement,
	ctx: MarkdownPostProcessorContext,
): void {
	el.querySelectorAll<HTMLElement>("li.task-list-item").forEach((li) => {
		if (li.dataset.ccbTaskClick) return;
		li.dataset.ccbTaskClick = "1";
		li.addEventListener("click", (ev) => {
			if (!services.settings.getState().enableTaskNotes) return;
			const target = ev.target;
			if (!(target instanceof Element)) return;
			if (target.closest("li.task-list-item") !== li) return;
			if (target.closest(IGNORED_CLICK_TARGETS)) return;
			const selection = window.getSelection();
			if (selection && !selection.isCollapsed) return;
			void openFromReading(services, el, ctx, li);
		});
	});
}

async function openFromReading(
	services: AppServices,
	el: HTMLElement,
	ctx: MarkdownPostProcessorContext,
	li: HTMLElement,
): Promise<void> {
	const { app, tasks, taskPanel } = services;
	const file = app.vault.getAbstractFileByPath(ctx.sourcePath);
	if (!(file instanceof TFile)) return;
	const section = ctx.getSectionInfo(el);
	if (!section) return;
	const all = Array.from(el.querySelectorAll<HTMLElement>("li.task-list-item"));
	const index = all.indexOf(li);
	if (index < 0) return;

	const content = await app.vault.read(file);
	const lines = content.split("\n");
	const taskLines: number[] = [];
	for (let i = section.lineStart; i <= section.lineEnd; i++) {
		if (TASK_LINE_REGEX.test(lines[i] ?? "")) taskLines.push(i);
	}
	const lineIndex = taskLines[index];
	if (lineIndex == null) return;
	const text = lines[lineIndex];
	const parsed = parseTaskLine(text);
	if (!parsed || !parsed.body) return;
	if (parsed.id) {
		taskPanel.show(parsed.id);
		return;
	}
	const id = await tasks.createNote(file, text, parsed.body, parsed.char);
	if (!id) return;
	await app.vault.process(file, (current) => {
		const ls = current.split("\n");
		const i = ls[lineIndex] === text ? lineIndex : ls.indexOf(text);
		if (i < 0) return current;
		ls[i] = withMarker(ls[i], id);
		return ls.join("\n");
	});
	taskPanel.show(id);
}
