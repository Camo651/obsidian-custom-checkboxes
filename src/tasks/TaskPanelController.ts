type Listener = () => void;

export type PanelTarget =
	| { kind: "task"; id: string }
	| { kind: "project"; path: string };

export interface TaskPanelHost {
	open(): void;
	isOpen(): boolean;
}

function same(a: PanelTarget | null, b: PanelTarget | null): boolean {
	if (a === b) return true;
	if (!a || !b || a.kind !== b.kind) return false;
	return a.kind === "task"
		? a.id === (b as { id: string }).id
		: a.path === (b as { path: string }).path;
}

export class TaskPanelController {
	private current: PanelTarget | null = null;
	private listeners = new Set<Listener>();
	private host: TaskPanelHost | null = null;

	getCurrent = (): PanelTarget | null => this.current;

	subscribe = (listener: Listener): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	setHost(host: TaskPanelHost | null): void {
		this.host = host;
	}

	show(id: string): void {
		this.set({ kind: "task", id });
		this.host?.open();
	}

	showProject(path: string): void {
		this.set({ kind: "project", path });
		this.host?.open();
	}

	follow(id: string): void {
		if (this.host?.isOpen()) this.set({ kind: "task", id });
	}

	followProject(path: string): void {
		if (this.host?.isOpen()) this.set({ kind: "project", path });
	}

	set(target: PanelTarget | null): void {
		if (same(this.current, target)) return;
		this.current = target;
		this.listeners.forEach((l) => l());
	}
}
