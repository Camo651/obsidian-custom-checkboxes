type Listener = () => void;

export interface PanelTarget {
	kind: "task";
	id: string;
}

export interface TaskPanelHost {
	open(): void;
	isOpen(): boolean;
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

	follow(id: string): void {
		if (this.host?.isOpen()) this.set({ kind: "task", id });
	}

	set(target: PanelTarget | null): void {
		if (this.current?.id === target?.id) return;
		this.current = target;
		this.listeners.forEach((l) => l());
	}
}
