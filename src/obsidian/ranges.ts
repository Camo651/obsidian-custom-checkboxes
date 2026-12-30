import type { EditorView } from "@codemirror/view";

const FULL_DOC_LIMIT = 500_000;

export function decoratedRanges(
	view: EditorView,
): readonly { from: number; to: number }[] {
	const length = view.state.doc.length;
	if (length > FULL_DOC_LIMIT) return [view.viewport];
	return [{ from: 0, to: length }];
}
