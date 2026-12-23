import type { App, WorkspaceLeaf } from "obsidian";
import type { TaskNoteService } from "../tasks/TaskNoteService";

interface PixiDisplay {
	name?: string | null;
	destroyed?: boolean;
	parent?: PixiDisplay | null;
	children: PixiDisplay[];
	addChild(child: PixiDisplay): PixiDisplay;
	removeChild(child: PixiDisplay): PixiDisplay;
	destroy(options?: unknown): void;
	getLocalBounds(): PixiBounds;
	x: number;
	y: number;
}

interface PixiBounds {
	x: number;
	y: number;
	width: number;
	height: number;
}

interface PixiText extends PixiDisplay {
	text: string;
	eventMode: string;
	anchor: { set(x: number, y?: number): void };
	resolution: number;
}

interface GraphNode {
	id: string;
	circle?: PixiDisplay | null;
	render(): void;
	clearGraphics(): void;
}

interface GraphRenderer {
	nodes: GraphNode[];
	changed?: () => void;
}

const ICON_NAME = "ccb-project-icon";
const FONT_SIZE = 100;

export class GraphIcons {
	private icons: Map<string, string> | null = null;
	private restore: (() => void) | null = null;
	private unsubscribe: () => void;

	constructor(
		private app: App,
		private tasks: TaskNoteService,
	) {
		this.unsubscribe = tasks.subscribe(() => {
			const before = this.icons;
			this.icons = null;
			if (before && !sameIcons(before, this.iconMap())) this.redraw();
		});
	}

	private iconMap(): Map<string, string> {
		if (!this.icons) {
			const map = new Map<string, string>();
			for (const p of this.tasks.listProjects()) {
				const icon = this.tasks.projectIcon(p);
				if (icon) map.set(p.path, icon);
			}
			this.icons = map;
		}
		return this.icons;
	}

	private renderers(): GraphRenderer[] {
		const out: GraphRenderer[] = [];
		const collect = (leaf: WorkspaceLeaf) => {
			const renderer = (leaf.view as unknown as { renderer?: GraphRenderer }).renderer;
			if (renderer?.nodes) out.push(renderer);
		};
		this.app.workspace.getLeavesOfType("graph").forEach(collect);
		this.app.workspace.getLeavesOfType("localgraph").forEach(collect);
		return out;
	}

	private retry: number | null = null;
	private retries = 0;

	refresh(): void {
		if (!this.restore) {
			const renderers = this.renderers();
			const node = renderers
				.flatMap((r) => r.nodes)
				.find((n) => typeof n.render === "function");
			if (node) {
				this.patch(Object.getPrototypeOf(node) as GraphNode);
			} else if (renderers.length && this.retry == null && this.retries < 40) {
				this.retries++;
				this.retry = window.setTimeout(() => {
					this.retry = null;
					this.refresh();
				}, 250);
				return;
			}
		}
		this.retries = 0;
		this.redraw();
	}

	private redraw(): void {
		for (const r of this.renderers()) {
			for (const node of r.nodes) this.decorate(node);
			r.changed?.();
		}
	}

	private patch(proto: GraphNode): void {
		const render = proto.render;
		const clear = proto.clearGraphics;
		const self = this;
		proto.render = function (this: GraphNode) {
			render.call(this);
			self.decorate(this);
		};
		proto.clearGraphics = function (this: GraphNode) {
			self.strip(this);
			clear.call(this);
		};
		this.restore = () => {
			proto.render = render;
			proto.clearGraphics = clear;
		};
	}

	private findIcon(circle: PixiDisplay): PixiText | null {
		return (
			(circle.children.find((c) => c.name === ICON_NAME) as PixiText | undefined) ??
			null
		);
	}

	private decorate(node: GraphNode): void {
		const circle = node.circle;
		if (!circle || circle.destroyed) return;
		const icon = this.iconMap().get(node.id) ?? "";
		const existing = this.findIcon(circle);
		if (!icon) {
			if (existing) this.strip(node);
			return;
		}
		if (existing) {
			if (existing.text !== icon) existing.text = icon;
			return;
		}
		const PIXI = (window as unknown as {
			PIXI?: { Text: new (text: string, style: object) => PixiText };
		}).PIXI;
		if (!PIXI) return;
		const bounds = circle.getLocalBounds();
		const text = new PIXI.Text(icon, {
			fontSize: FONT_SIZE,
			fontFamily:
				'"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif',
			align: "center",
		});
		text.name = ICON_NAME;
		text.eventMode = "none";
		text.resolution = 2;
		text.anchor.set(0.5, 0.5);
		text.x = bounds.x + bounds.width / 2;
		text.y = bounds.y + bounds.height / 2;
		circle.addChild(text);
	}

	private strip(node: GraphNode): void {
		const circle = node.circle;
		if (!circle || circle.destroyed) return;
		const existing = this.findIcon(circle);
		if (!existing) return;
		circle.removeChild(existing);
		existing.destroy({ texture: true, baseTexture: true });
	}

	destroy(): void {
		this.unsubscribe();
		if (this.retry != null) window.clearTimeout(this.retry);
		for (const r of this.renderers()) {
			for (const node of r.nodes) this.strip(node);
			r.changed?.();
		}
		this.restore?.();
		this.restore = null;
	}
}

function sameIcons(a: Map<string, string>, b: Map<string, string>): boolean {
	if (a.size !== b.size) return false;
	for (const [k, v] of a) if (b.get(k) !== v) return false;
	return true;
}
