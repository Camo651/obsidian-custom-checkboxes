import { type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

export const hideFrontmatter = StateEffect.define<boolean>();

function frontmatterEnd(state: EditorState): number | null {
	const doc = state.doc;
	if (doc.lines < 2 || doc.line(1).text.trimEnd() !== "---") return null;
	for (let n = 2; n <= doc.lines; n++) {
		const text = doc.line(n).text.trimEnd();
		if (text === "---" || text === "...") return doc.line(n).to;
	}
	return null;
}

function build(state: EditorState, hidden: boolean): DecorationSet {
	if (!hidden) return Decoration.none;
	const end = frontmatterEnd(state);
	if (end == null) return Decoration.none;
	return Decoration.set([Decoration.replace({ block: true }).range(0, end)]);
}

const field = StateField.define<{ hidden: boolean; deco: DecorationSet }>({
	create: () => ({ hidden: false, deco: Decoration.none }),
	update(value, tr) {
		let hidden = value.hidden;
		for (const e of tr.effects) if (e.is(hideFrontmatter)) hidden = e.value;
		if (hidden === value.hidden && !tr.docChanged) return value;
		return { hidden, deco: build(tr.state, hidden) };
	},
	provide: (f) => [
		EditorView.decorations.from(f, (v) => v.deco),
		EditorView.atomicRanges.from(f, (v) => () => v.deco),
	],
});

export function buildProjectFrontmatterExtension(): Extension {
	return field;
}

export function isFrontmatterHidden(view: EditorView): boolean {
	return view.state.field(field, false)?.hidden ?? false;
}
