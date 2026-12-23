const TICK_MS = 4;
const BUMP_MS = 8;
const TICK_GAP_MS = 35;

type CapHaptics = {
	selectionChanged?: () => Promise<void>;
	impact?: (o: { style: string }) => Promise<void>;
};

let lastTick = 0;

function capacitor(): CapHaptics | null {
	const cap = (window as unknown as { Capacitor?: { Plugins?: { Haptics?: CapHaptics } } }).Capacitor;
	return cap?.Plugins?.Haptics ?? null;
}

function buzz(ms: number, fallback: (h: CapHaptics) => void): void {
	if (typeof navigator.vibrate === "function") {
		navigator.vibrate(ms);
		return;
	}
	const h = capacitor();
	if (h) fallback(h);
}

export function tick(): void {
	const now = performance.now();
	if (now - lastTick < TICK_GAP_MS) return;
	lastTick = now;
	buzz(TICK_MS, (h) => void h.selectionChanged?.().catch(() => undefined));
}

export function bump(): void {
	lastTick = performance.now();
	buzz(BUMP_MS, (h) => void h.impact?.({ style: "LIGHT" }).catch(() => undefined));
}
