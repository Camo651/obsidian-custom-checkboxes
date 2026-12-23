import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Props";
import { useSettings } from "../hooks/useSettings";
import { bump, tick } from "./haptics";
import { swallowGesture } from "./outsideGesture";

const NARROW_PX = 600;
const FINGER_GAP = 16;
const FLICK_WINDOW_MS = 120;
const FLICK_MIN_PX = 28;
const FLICK_MIN_SPEED = 0.45;
const FLICK_COOLDOWN_MS = 250;
const ARM_PX = 12;
const CALENDAR_BACK_MIN_PX = 80;
const CALENDAR_BACK_MIN_SPEED = 1.5;
const RESUME_HOLD_MS = 200;
const RESUME_SLOP_PX = 8;
const ALIGN_SLIDE_MS = 140;
const REBOUND_MIN_MS = 250;
const REBOUND_MAX_MS = 900;
const REST_SPEED = 0.1;
const REST_GAP_MS = 100;
const OPPOSITE_WINDOW_MS = 1000;
const OPPOSITE_MIN_PX = 45;
const FLICK_FOLLOW_MS = 150;

function dayLabel(iso: string | undefined): string {
	if (!iso) return "";
	const [y, m, d] = iso.split("-").map(Number);
	return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

export interface DragMenuItem {
	key: string;
	label: string;
	icon?: string;
	iconNode?: ReactNode;
	hint?: string;
	danger?: boolean;
	active?: boolean;
	run?: () => void;
	children?: DragMenuEntry[];
	panel?: (close: () => void) => ReactNode;
}

export type DragMenuEntry = DragMenuItem | "separator";

type Path = number[];

const BACK = -1;

function itemsOf(entries: DragMenuEntry[]): DragMenuItem[] {
	return entries.filter((e): e is DragMenuItem => e !== "separator");
}

function opens(item: DragMenuItem | undefined): boolean {
	return !!(item?.children?.length || item?.panel);
}

function nodeAt(entries: DragMenuEntry[], path: Path): { list: DragMenuEntry[]; item: DragMenuItem | null } {
	let list = entries;
	let item: DragMenuItem | null = null;
	for (const i of path) {
		const next = itemsOf(list)[i];
		if (!opens(next)) break;
		item = next;
		list = next.children ?? [];
	}
	return { list, item };
}

export function DragMenu({
	x,
	y,
	entries,
	dragMode,
	onClose,
}: {
	x: number;
	y: number;
	entries: DragMenuEntry[];
	dragMode: boolean;
	onClose: () => void;
}) {
	const [path, setPath] = useState<Path>([]);
	const [focus, setFocus] = useState<number | null>(null);
	const [drag, setDrag] = useState(dragMode ? 1 : 0);
	const dragging = useRef(dragMode);
	const pressed = useRef<EventTarget | null>(null);
	const root = useRef<HTMLDivElement | null>(null);
	const panel = useRef<HTMLDivElement | null>(null);
	const [pos, setPos] = useState<{ left: number; top: number; visible: boolean }>({
		left: x,
		top: y,
		visible: false,
	});
	const anchor = useRef<{ left: number; top: number } | null>(null);
	const align = useRef<{ idx: number; y: number } | null>(null);
	const [sliding, setSliding] = useState(false);
	const [readout, setReadout] = useState("");
	const { lineUpAfterFlickBack } = useSettings();
	const alignOn = useRef(lineUpAfterFlickBack);
	alignOn.current = lineUpAfterFlickBack;

	const node = nodeAt(entries, path);
	const list = node.list;
	const items = itemsOf(list);
	const state = useRef({ entries, path, focus, items, onClose });
	state.current = { entries, path, focus, items, onClose };

	useLayoutEffect(() => {
		const el = panel.current;
		if (!el) return;
		const m = 6;
		const r = el.getBoundingClientRect();
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		if (anchor.current) {
			const want = align.current;
			align.current = null;
			const row = want ? el.querySelector<HTMLElement>(`[data-ccb-drag-idx="${want.idx}"]`) : null;
			if (want && row) {
				const rr = row.getBoundingClientRect();
				const top = r.top + want.y - (rr.top + rr.height / 2);
				anchor.current = { left: anchor.current.left, top: Math.max(m, Math.min(top, vh - r.height - m)) };
				setSliding(true);
			}
			const top = Math.max(m, Math.min(anchor.current.top, vh - r.height - m));
			setPos({ left: anchor.current.left, top, visible: true });
			return;
		}
		let left: number;
		let top: number;
		if (vw < NARROW_PX) {
			left = Math.max(m, Math.min(x - r.width / 2, vw - r.width - m));
			top = y - FINGER_GAP - r.height;
			if (top < m) top = Math.min(y + FINGER_GAP * 2, vh - r.height - m);
		} else {
			left = x + 2;
			if (left + r.width + m > vw) left = x - r.width - 2;
			top = y + 2;
			if (top + r.height + m > vh) top = y - r.height - 2;
		}
		left = Math.max(m, Math.min(left, vw - r.width - m));
		top = Math.max(m, top);
		anchor.current = { left, top };
		setPos({ left, top, visible: true });
	}, [x, y, path.length]);

	useEffect(() => {
		if (!sliding) return;
		const id = window.setTimeout(() => setSliding(false), ALIGN_SLIDE_MS);
		return () => window.clearTimeout(id);
	}, [sliding]);

	const drill = (i: number) => {
		setPath([...state.current.path, i]);
		setFocus(null);
	};
	const back = () => {
		setPath(state.current.path.slice(0, -1));
		setFocus(null);
	};

	const pick = (i: number) => {
		if (i === BACK) {
			back();
			return;
		}
		const item = state.current.items[i];
		if (!item) return;
		if (opens(item)) {
			drill(i);
			return;
		}
		state.current.onClose();
		item.run?.();
	};
	const pickRef = useRef(pick);
	pickRef.current = pick;

	useEffect(() => {
		const down = (e: Event) => {
			if (e.target instanceof Node && root.current?.contains(e.target)) return;
			swallowGesture();
			e.stopPropagation();
			e.stopImmediatePropagation();
			if (e.cancelable) e.preventDefault();
			onClose();
		};
		const id = window.setTimeout(() => {
			document.addEventListener("pointerdown", down, true);
			document.addEventListener("mousedown", down, true);
			document.addEventListener("touchstart", down, { capture: true, passive: false });
		}, 0);
		const scroll = (e: Event) => {
			if (e.target instanceof Node && root.current?.contains(e.target)) return;
			onClose();
		};
		window.addEventListener("blur", onClose);
		window.addEventListener("resize", onClose);
		window.addEventListener("scroll", scroll, true);
		return () => {
			window.clearTimeout(id);
			document.removeEventListener("pointerdown", down, true);
			document.removeEventListener("mousedown", down, true);
			document.removeEventListener("touchstart", down, true);
			window.removeEventListener("blur", onClose);
			window.removeEventListener("resize", onClose);
			window.removeEventListener("scroll", scroll, true);
		};
	}, [onClose]);

	useEffect(() => {
		if (!drag) return;
		dragging.current = true;
		const resumed = drag > 1;
		let finished = false;
		let moved = false;
		let origin: { x: number; y: number } | null = null;
		let samples: { t: number; x: number; y: number; hit: number | null; cal: boolean }[] = [];
		let cooldownUntil = 0;
		let rebound: { dir: number; at: number } | null = null;
		let lastFlick: { dir: number; at: number } | null = null;
		let armedFrom: { x: number; y: number } | null = null;
		let sticky: { idx: number; y: number } | null = null;
		const rowHalf = () =>
			(root.current?.querySelector("[data-ccb-drag-idx]")?.getBoundingClientRect().height ?? 36) / 2;
		let hot: HTMLElement | null = null;
		const releaseAt = (cx: number, cy: number): HTMLElement | null => {
			const el = document.elementFromPoint(cx, cy);
			const target = el?.closest<HTMLElement>("[data-ccb-release]") ?? null;
			return target && root.current?.contains(target) ? target : null;
		};
		const markHot = (el: HTMLElement | null) => {
			if (hot === el) return;
			hot?.classList.remove("is-focused");
			hot = el;
			hot?.classList.add("is-focused");
			setReadout(dayLabel(hot?.dataset.ccbDate));
			if (hot) tick();
		};
		let ticked: string | null = null;
		const show = (i: number | null) => {
			setFocus(i);
			const key = i == null ? null : `${state.current.path.join(".")}:${i}`;
			if (key != null && key !== ticked) tick();
			ticked = key;
		};
		const hitAt = (cx: number, cy: number): number | null => {
			const el = document.elementFromPoint(cx, cy);
			const item = el?.closest<HTMLElement>("[data-ccb-drag-idx]");
			if (!item || !root.current?.contains(item)) return null;
			const n = Number(item.dataset.ccbDragIdx);
			return Number.isNaN(n) ? null : n;
		};
		const flick = (cx: number, cy: number, now: number): boolean => {
			const prev = samples[samples.length - 1];
			const sample = { t: now, x: cx, y: cy, hit: hitAt(cx, cy), cal: !!releaseAt(cx, cy) };
			samples.push(sample);
			samples = samples.filter((s) => now - s.t <= FLICK_WINDOW_MS);
			if (rebound && now - rebound.at >= REBOUND_MIN_MS) {
				const gap = prev ? now - prev.t : Infinity;
				const speed = prev ? Math.hypot(cx - prev.x, cy - prev.y) / Math.max(1, gap) : 0;
				if (gap >= REST_GAP_MS || speed < REST_SPEED || now - rebound.at >= REBOUND_MAX_MS) {
					rebound = null;
					samples = [sample];
				}
			}
			if (now < cooldownUntil || samples.length < 2) return false;
			const against = rebound?.dir;
			const onCalendar = samples.some((s) => s.cal);
			const first = samples.find((s) => {
				const dx = cx - s.x;
				const dt = Math.max(1, now - s.t);
				const strict = onCalendar && dx < 0;
				if (against != null && Math.sign(dx) === against) return false;
				const opposite =
					lastFlick != null && Math.sign(dx) !== lastFlick.dir && now - lastFlick.at < OPPOSITE_WINDOW_MS;
				const minPx = strict ? CALENDAR_BACK_MIN_PX : opposite ? OPPOSITE_MIN_PX : FLICK_MIN_PX;
				return (
					Math.abs(dx) >= minPx &&
					Math.abs(dx) / dt >= (strict ? CALENDAR_BACK_MIN_SPEED : FLICK_MIN_SPEED) &&
					Math.abs(cy - s.y) <= Math.abs(dx) * 0.6
				);
			});
			if (!first) return false;
			const dx = cx - first.x;
			const { items: list, path: p } = state.current;
			if (dx > 0) {
				const i = sticky ? sticky.idx : first.hit;
				if (i == null || i === BACK || !opens(list[i])) return false;
				sticky = null;
				if (alignOn.current) align.current = { idx: BACK, y: cy };
				drill(i);
			} else {
				if (!p.length) return false;
				const from = p[p.length - 1];
				if (alignOn.current) {
					align.current = { idx: from, y: cy };
					sticky = { idx: from, y: cy };
				}
				back();
				if (alignOn.current) setFocus(from);
			}
			bump();
			rebound = { dir: dx > 0 ? -1 : 1, at: now };
			lastFlick = { dir: dx > 0 ? 1 : -1, at: now };
			samples = [];
			cooldownUntil = now + FLICK_COOLDOWN_MS;
			armedFrom = { x: cx, y: cy };
			return true;
		};
		const move = (cx: number, cy: number, touch: boolean) => {
			if (!origin) origin = { x: cx, y: cy };
			else if (Math.hypot(cx - origin.x, cy - origin.y) > 6) moved = true;
			if (touch && flick(cx, cy, performance.now())) return;
			if (armedFrom != null && lastFlick && performance.now() - lastFlick.at < FLICK_FOLLOW_MS) {
				armedFrom = { x: cx, y: cy };
				return;
			}
			if (armedFrom != null) {
				const dist = releaseAt(cx, cy)
					? Math.hypot(cx - armedFrom.x, cy - armedFrom.y)
					: Math.abs(cy - armedFrom.y);
				if (dist < ARM_PX) return;
				armedFrom = null;
			}
			if (sticky) {
				if (Math.abs(cy - sticky.y) < rowHalf()) {
					show(sticky.idx);
					return;
				}
				sticky = null;
			}
			show(hitAt(cx, cy));
			markHot(releaseAt(cx, cy));
		};
		const end = (cx: number, cy: number, keepTouchEnd: boolean) => {
			if (finished) return;
			finished = true;
			dragging.current = false;
			detach(keepTouchEnd);
			markHot(null);
			const live = moved && armedFrom == null;
			const release = live ? releaseAt(cx, cy) : null;
			const i = live && !release ? (sticky ? sticky.idx : hitAt(cx, cy)) : null;
			if (release) release.click();
			else if (i != null) pickRef.current(i);
			else setFocus(null);
		};
		const onPointerMove = (e: PointerEvent) => {
			if (e.pointerType === "mouse") move(e.clientX, e.clientY, false);
		};
		const onPointerUp = (e: PointerEvent) => {
			e.preventDefault();
			e.stopPropagation();
			end(e.clientX, e.clientY, e.pointerType !== "mouse");
		};
		const onPointerCancel = (e: PointerEvent) => {
			if (e.pointerType === "mouse") end(e.clientX, e.clientY, false);
		};
		const seen = new WeakSet<Event>();
		const onTouchMove = (e: TouchEvent) => {
			if (seen.has(e)) return;
			seen.add(e);
			const t = e.touches[0];
			if (!t) return;
			if (e.cancelable) e.preventDefault();
			move(t.clientX, t.clientY, true);
		};
		const onTouchEnd = (e: TouchEvent) => {
			if (seen.has(e)) return;
			seen.add(e);
			const t = e.changedTouches[0];
			if (!t) return;
			if (e.cancelable && (moved || !resumed)) e.preventDefault();
			end(t.clientX, t.clientY, false);
			detach(false);
		};
		const detach = (keepTouchEnd = false) => {
			document.removeEventListener("pointermove", onPointerMove, true);
			document.removeEventListener("pointerup", onPointerUp, true);
			document.removeEventListener("pointercancel", onPointerCancel, true);
			document.removeEventListener("touchmove", onTouchMove, true);
			target?.removeEventListener("touchmove", onTouchMove);
			if (keepTouchEnd) return;
			document.removeEventListener("touchend", onTouchEnd, true);
			document.removeEventListener("touchcancel", onTouchEnd, true);
			target?.removeEventListener("touchend", onTouchEnd);
			target?.removeEventListener("touchcancel", onTouchEnd);
		};
		document.addEventListener("pointermove", onPointerMove, true);
		document.addEventListener("pointerup", onPointerUp, true);
		document.addEventListener("pointercancel", onPointerCancel, true);
		document.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
		document.addEventListener("touchend", onTouchEnd, { capture: true, passive: false });
		document.addEventListener("touchcancel", onTouchEnd, { capture: true, passive: false });
		const target = resumed ? pressed.current : null;
		target?.addEventListener("touchmove", onTouchMove, { passive: false });
		target?.addEventListener("touchend", onTouchEnd, { passive: false });
		target?.addEventListener("touchcancel", onTouchEnd, { passive: false });
		return () => detach(false);
	}, [drag]);

	useEffect(() => {
		const el = root.current;
		if (!el) return;
		let timer: number | null = null;
		let start: { x: number; y: number } | null = null;
		const cancel = () => {
			if (timer != null) window.clearTimeout(timer);
			timer = null;
			start = null;
		};
		const down = (e: TouchEvent) => {
			cancel();
			const t = e.touches[0];
			if (dragging.current || e.touches.length !== 1 || !t) return;
			if (e.target instanceof HTMLElement && e.target.closest("input, textarea, button.ccb-pop-nav")) return;
			start = { x: t.clientX, y: t.clientY };
			pressed.current = e.target;
			timer = window.setTimeout(() => {
				timer = null;
				if (!start || dragging.current) return;
				bump();
				setDrag((d) => Math.max(2, d + 1));
			}, RESUME_HOLD_MS);
		};
		const moveCheck = (e: TouchEvent) => {
			const t = e.touches[0];
			if (!start || !t) return;
			if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > RESUME_SLOP_PX) cancel();
		};
		el.addEventListener("touchstart", down, { passive: true });
		el.addEventListener("touchmove", moveCheck, { passive: true });
		el.addEventListener("touchend", cancel);
		el.addEventListener("touchcancel", cancel);
		return () => {
			cancel();
			el.removeEventListener("touchstart", down);
			el.removeEventListener("touchmove", moveCheck);
			el.removeEventListener("touchend", cancel);
			el.removeEventListener("touchcancel", cancel);
		};
	}, []);

	useEffect(() => {
		const key = (e: KeyboardEvent) => {
			const { path: p, focus: f, items: all } = state.current;
			const claim = () => {
				e.preventDefault();
				e.stopPropagation();
				e.stopImmediatePropagation();
			};
			const first = p.length ? BACK : 0;
			const last = all.length - 1;
			if (e.key === "Escape") {
				claim();
				if (p.length) back();
				else onClose();
			} else if (e.key === "ArrowDown") {
				claim();
				setFocus(f == null || f >= last ? first : f + 1);
			} else if (e.key === "ArrowUp") {
				claim();
				setFocus(f == null || f <= first ? last : f - 1);
			} else if (e.key === "ArrowRight" && f != null && f !== BACK) {
				claim();
				if (opens(all[f])) drill(f);
			} else if (e.key === "ArrowLeft" && p.length) {
				claim();
				back();
			} else if (e.key === "Enter" && f != null) {
				claim();
				pickRef.current(f);
			}
		};
		document.addEventListener("keydown", key, true);
		return () => document.removeEventListener("keydown", key, true);
	}, [onClose]);

	const title = node.item?.label ?? "";
	const content = node.item?.panel?.(() => state.current.onClose());
	let idx = -1;
	return createPortal(
		<div
			ref={root}
			className="ccb-drag-root"
			onClick={(e) => e.stopPropagation()}
			onPointerDown={(e) => e.stopPropagation()}
			onContextMenu={(e) => {
				e.preventDefault();
				e.stopPropagation();
			}}
			onDoubleClick={(e) => e.stopPropagation()}
		>
			<div
				ref={panel}
				role="menu"
				className={"ccb-drag-menu" + (path.length ? " is-drilled" : "") + (sliding ? " is-sliding" : "")}
				style={{ left: pos.left, top: pos.top, visibility: pos.visible ? "visible" : "hidden" }}
			>
				{path.length > 0 && (
					<>
						<div
							role="menuitem"
							data-ccb-drag-idx={BACK}
							className={"ccb-drag-item ccb-drag-back" + (focus === BACK ? " is-focused" : "")}
							onMouseMove={() => focus !== BACK && setFocus(BACK)}
							onClick={() => pick(BACK)}
						>
							<span className="ccb-drag-icon">
								<Icon name="chevron-left" />
							</span>
							<span className="ccb-drag-label">{title}</span>
							{content && <span className="ccb-drag-readout">{readout}</span>}
						</div>
						<div className="ccb-drag-sep" />
					</>
				)}
				{content}
				{!content && list.map((entry, i) => {
					if (entry === "separator") return <div key={`sep-${i}`} className="ccb-drag-sep" />;
					idx += 1;
					const n = idx;
					return (
						<div
							key={entry.key}
							role="menuitem"
							data-ccb-drag-idx={n}
							className={
								"ccb-drag-item" +
								(focus === n ? " is-focused" : "") +
								(entry.danger ? " is-danger" : "") +
								(entry.active ? " is-active" : "")
							}
							onMouseMove={() => focus !== n && setFocus(n)}
							onClick={() => pick(n)}
						>
							<span className="ccb-drag-icon">
								{entry.iconNode ?? (entry.icon ? <Icon name={entry.icon} /> : null)}
							</span>
							<span className="ccb-drag-label">{entry.label}</span>
							{entry.hint && <span className="ccb-drag-hint">{entry.hint}</span>}
							{(entry.children || entry.panel) && (
								<span className="ccb-drag-chevron">
									<Icon name="chevron-right" />
								</span>
							)}
						</div>
					);
				})}
			</div>
		</div>,
		document.body,
	);
}
