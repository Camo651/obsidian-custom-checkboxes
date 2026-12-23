import type { PlanEvent } from "./plan";

type Listener = () => void;

export interface EventProvider {
	id: string;
	label: string;
	eventsFor(day: string): PlanEvent[];
	subscribe(listener: Listener): () => void;
}

export class CalendarEvents {
	private providers: EventProvider[] = [];
	private listeners = new Set<Listener>();
	private unsubs = new Map<string, () => void>();

	add(provider: EventProvider): () => void {
		this.providers.push(provider);
		this.unsubs.set(provider.id, provider.subscribe(() => this.notify()));
		this.notify();
		return () => {
			this.providers = this.providers.filter((p) => p !== provider);
			this.unsubs.get(provider.id)?.();
			this.unsubs.delete(provider.id);
			this.notify();
		};
	}

	connected(): EventProvider[] {
		return this.providers;
	}

	eventsFor(day: string): PlanEvent[] {
		return this.providers.flatMap((p) => p.eventsFor(day));
	}

	subscribe = (listener: Listener): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	private notify(): void {
		for (const l of this.listeners) l();
	}
}
