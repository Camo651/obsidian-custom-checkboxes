import { type App, Component, type Editor } from "obsidian";

type EditorCtor = new (
	app: App,
	container: HTMLElement,
	owner: Record<string, unknown>,
) => EditorInstance;

interface EditorInstance {
	editor?: Editor;
	editorEl?: HTMLElement;
	containerEl?: HTMLElement;
	cm?: { state: { doc: { toString(): string } }; focus(): void };
	set(value: string, clear?: boolean): void;
	load(): void;
	unload(): void;
	destroy?(): void;
	onUpdate?(update: unknown, changed: boolean): void;
	buildLocalExtensions?(): unknown[];
}

let cached: EditorCtor | null | undefined;

function editorClass(app: App): EditorCtor | null {
	if (cached !== undefined) return cached;
	try {
		const registry = (
			app as unknown as {
				embedRegistry?: {
					embedByExtension?: Record<
						string,
						(ctx: unknown, file: unknown, sub: string) => unknown
					>;
				};
			}
		).embedRegistry;
		const make = registry?.embedByExtension?.md;
		if (!make) return (cached = null);
		const widget = make(
			{ app, containerEl: createDiv(), state: {} },
			null,
			"",
		) as {
			editable: boolean;
			showEditor(): void;
			unload(): void;
			editMode?: object;
		};
		widget.editable = true;
		widget.showEditor();
		const proto = widget.editMode
			? Object.getPrototypeOf(Object.getPrototypeOf(widget.editMode))
			: null;
		widget.unload();
		cached = (proto?.constructor as EditorCtor) ?? null;
	} catch {
		cached = null;
	}
	return cached;
}

export interface EmbeddedEditorHandle {
	value(): string;
	focus(): void;
	destroy(): void;
}

export function createEmbeddedEditor(
	app: App,
	container: HTMLElement,
	initial: string,
	onChange: (value: string) => void,
	onSubmit: () => void,
): EmbeddedEditorHandle | null {
	const Ctor = editorClass(app);
	if (!Ctor) return null;
	try {
		const scope = new Component();
		const owner: Record<string, unknown> = {
			app,
			onMarkdownScroll: () => {},
			getMode: () => "source",
			file: null,
		};
		const instance = new Ctor(app, container, owner);
		owner.editMode = instance;
		owner.editor = instance.editor;
		const baseUpdate = instance.onUpdate?.bind(instance);
		instance.onUpdate = (update, changed) => {
			baseUpdate?.(update, changed);
			if (changed) onChange(instance.cm?.state.doc.toString() ?? "");
		};
		instance.containerEl?.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) {
				ev.preventDefault();
				ev.stopPropagation();
				onSubmit();
			}
		});
		scope.addChild(instance as unknown as Component);
		scope.load();
		instance.set(initial, true);
		return {
			value: () => instance.cm?.state.doc.toString() ?? "",
			focus: () => instance.cm?.focus(),
			destroy: () => {
				scope.unload();
				instance.destroy?.();
				container.empty();
			},
		};
	} catch {
		container.empty();
		return null;
	}
}
