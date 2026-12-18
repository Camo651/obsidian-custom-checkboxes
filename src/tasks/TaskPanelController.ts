type Listener = () => void;

export interface TaskPanelHost {
	open(id: string): void;
	isOpen(): boolean;
}

export class TaskPanelController {
	private current: string | null = null;
	private listeners = new Set<Listener>();
	private host: TaskPanelHost | null = null;

	getCurrent = (): string | null => this.current;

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
		this.set(id);
		this.host?.open(id);
	}

	follow(id: string): void {
		if (this.host?.isOpen()) this.set(id);
	}

	set(id: string | null): void {
		if (this.current === id) return;
		this.current = id;
		this.listeners.forEach((l) => l());
	}
}
