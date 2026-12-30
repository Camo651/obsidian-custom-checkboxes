const STARTS = ["pointerdown", "mousedown", "touchstart"];
const ENDS = ["pointerup", "touchend", "pointercancel", "touchcancel"];
const FOLLOWERS = ["mouseup", "click", "dblclick", "auxclick", "contextmenu", "pointermove", "touchmove"];
const SETTLE_MS = 400;
const MAX_MS = 4000;

let active: (() => void) | null = null;

export function swallowGesture(): void {
	if (active) return;
	let ended = false;
	let settle: number | null = null;
	const swallow = (e: Event) => {
		e.stopPropagation();
		e.stopImmediatePropagation();
		if (e.cancelable) e.preventDefault();
	};
	const onStart = (e: Event) => {
		if (ended) {
			stop();
			return;
		}
		swallow(e);
	};
	const onEnd = (e: Event) => {
		swallow(e);
		if (ended) return;
		ended = true;
		settle = window.setTimeout(stop, SETTLE_MS);
	};
	const opts = { capture: true, passive: false } as const;
	const limit = window.setTimeout(() => stop(), MAX_MS);
	const stop = () => {
		if (active !== stop) return;
		active = null;
		window.clearTimeout(limit);
		if (settle != null) window.clearTimeout(settle);
		for (const t of STARTS) document.removeEventListener(t, onStart, opts);
		for (const t of ENDS) document.removeEventListener(t, onEnd, opts);
		for (const t of FOLLOWERS) document.removeEventListener(t, swallow, opts);
	};
	for (const t of STARTS) document.addEventListener(t, onStart, opts);
	for (const t of ENDS) document.addEventListener(t, onEnd, opts);
	for (const t of FOLLOWERS) document.addEventListener(t, swallow, opts);
	active = stop;
}
