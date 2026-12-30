import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Props";
import type { DragMenuEntry, DragMenuItem } from "./DragMenu";
import { swallowGesture } from "./outsideGesture";

const SUBMENU_DELAY_MS = 300;

type Path = number[];

function itemsOf(entries: DragMenuEntry[]): DragMenuItem[] {
	return entries.filter((e): e is DragMenuItem => e !== "separator");
}

function opens(item: DragMenuItem | null | undefined): boolean {
	return !!(item?.children?.length || item?.panel);
}

function itemAt(entries: DragMenuEntry[], path: Path): DragMenuItem | null {
	let list = entries;
	let item: DragMenuItem | null = null;
	for (const i of path) {
		item = itemsOf(list)[i] ?? null;
		if (!item) return null;
		list = item.children ?? [];
	}
	return item;
}

function samePrefix(a: Path, b: Path): boolean {
	return a.length <= b.length && a.every((v, i) => v === b[i]);
}

function Panel({
	entries,
	content,
	level,
	anchor,
	focus,
	open,
	onFocus,
	onPick,
	registerEl,
}: {
	entries: DragMenuEntry[];
	content?: ReactNode;
	level: number;
	anchor: { x: number; y: number; alignRight?: number };
	focus: Path;
	open: Path;
	onFocus: (p: Path) => void;
	onPick: (p: Path) => void;
	registerEl: (level: number, el: HTMLDivElement | null) => void;
}) {
	const ref = useRef<HTMLDivElement | null>(null);
	const [pos, setPos] = useState({ left: anchor.x, top: anchor.y, visible: false });
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const m = 6;
		const r = el.getBoundingClientRect();
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		let left = anchor.x;
		if (left + r.width + m > vw) {
			left = anchor.alignRight != null ? anchor.alignRight - r.width : vw - r.width - m;
		}
		left = Math.max(m, Math.min(left, vw - r.width - m));
		let top = anchor.y;
		if (top + r.height + m > vh) top = level === 0 ? anchor.y - r.height : vh - r.height - m;
		top = Math.max(m, top);
		setPos({ left, top, visible: true });
	}, [anchor.x, anchor.y, anchor.alignRight, level]);
	let idx = -1;
	const prefix = open.slice(0, level);
	return (
		<div
			ref={(el) => {
				ref.current = el;
				registerEl(level, el);
			}}
			role="menu"
			className="ccb-drag-menu"
			style={{ left: pos.left, top: pos.top, visibility: pos.visible ? "visible" : "hidden" }}
		>
			{content}
			{!content && entries.map((entry, i) => {
				if (entry === "separator") return <div key={`sep-${i}`} className="ccb-drag-sep" />;
				idx += 1;
				const path = [...prefix, idx];
				const focused = focus.length === path.length && samePrefix(path, focus);
				const expanded = open.length > level && open[level] === idx && samePrefix(prefix, open);
				return (
					<div
						key={entry.key}
						role="menuitem"
						data-ccb-drag-path={path.join(".")}
						className={
							"ccb-drag-item" +
							(focused || expanded ? " is-focused" : "") +
							(entry.danger ? " is-danger" : "") +
							(entry.active ? " is-active" : "")
						}
						onMouseMove={() => !focused && onFocus(path)}
						onClick={() => onPick(path)}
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
	);
}

export function CascadeMenu({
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
	const [focus, setFocus] = useState<Path>([]);
	const [open, setOpen] = useState<Path>([]);
	const panels = useRef<(HTMLDivElement | null)[]>([]);
	const root = useRef<HTMLDivElement | null>(null);
	const state = useRef({ entries, focus, open, onClose });
	state.current = { entries, focus, open, onClose };

	const intent = useRef<number | null>(null);
	useEffect(() => () => {
		if (intent.current != null) window.clearTimeout(intent.current);
	}, []);

	const focusPath = (p: Path, hover = false) => {
		setFocus(p);
		if (intent.current != null) {
			window.clearTimeout(intent.current);
			intent.current = null;
		}
		const item = itemAt(state.current.entries, p);
		const target = opens(item) ? p : p.slice(0, -1);
		const cur = state.current.open;
		if (target.join(".") === cur.join(".")) return;
		const leaving = hover && cur.length > 0 && p.length <= cur.length;
		if (leaving) {
			intent.current = window.setTimeout(() => {
				intent.current = null;
				setOpen(target);
			}, SUBMENU_DELAY_MS);
		} else {
			setOpen(target);
		}
	};

	const pick = (p: Path): boolean => {
		const item = itemAt(state.current.entries, p);
		if (!item) return false;
		if (opens(item)) {
			setOpen(p);
			setFocus(p);
			return false;
		}
		state.current.onClose();
		item.run?.();
		return true;
	};
	const pickRef = useRef(pick);
	pickRef.current = pick;
	const focusRef = useRef(focusPath);
	focusRef.current = focusPath;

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
		if (!dragMode) return;
		let finished = false;
		const hitAt = (cx: number, cy: number): Path | HTMLElement | null => {
			const el = document.elementFromPoint(cx, cy);
			if (!el || !root.current?.contains(el)) return null;
			const release = el.closest<HTMLElement>("[data-ccb-release]");
			if (release) return release;
			const item = el.closest<HTMLElement>("[data-ccb-drag-path]");
			if (!item) return null;
			return (item.dataset.ccbDragPath ?? "").split(".").map(Number);
		};
		const move = (cx: number, cy: number) => {
			const p = hitAt(cx, cy);
			if (Array.isArray(p)) focusRef.current(p, true);
		};
		const end = (cx: number, cy: number) => {
			if (finished) return;
			finished = true;
			detach();
			const p = hitAt(cx, cy);
			if (p instanceof HTMLElement) p.click();
			else if (p) pickRef.current(p);
		};
		const onPointerMove = (e: PointerEvent) => move(e.clientX, e.clientY);
		const onPointerUp = (e: PointerEvent) => {
			e.preventDefault();
			e.stopPropagation();
			end(e.clientX, e.clientY);
		};
		const detach = () => {
			document.removeEventListener("pointermove", onPointerMove, true);
			document.removeEventListener("pointerup", onPointerUp, true);
		};
		document.addEventListener("pointermove", onPointerMove, true);
		document.addEventListener("pointerup", onPointerUp, true);
		return detach;
	}, [dragMode]);

	useEffect(() => {
		const key = (e: KeyboardEvent) => {
			const { entries: all, focus: f, open: o } = state.current;
			const claim = () => {
				e.preventDefault();
				e.stopPropagation();
				e.stopImmediatePropagation();
			};
			const level = f.length ? f.length - 1 : 0;
			const parent = f.slice(0, level);
			const list = level === 0 ? all : (itemAt(all, parent)?.children ?? []);
			const n = itemsOf(list).length;
			const cur = f.length ? f[level] : -1;
			if (e.key === "Escape") {
				claim();
				if (o.length) {
					setOpen(o.slice(0, -1));
					setFocus(o);
				} else onClose();
			} else if (e.key === "ArrowDown") {
				claim();
				focusRef.current([...parent, (cur + 1) % n]);
			} else if (e.key === "ArrowUp") {
				claim();
				focusRef.current([...parent, cur <= 0 ? n - 1 : cur - 1]);
			} else if (e.key === "ArrowRight") {
				claim();
				const item = itemAt(all, f);
				if (opens(item)) {
					setOpen(f);
					setFocus([...f, 0]);
				}
			} else if (e.key === "ArrowLeft") {
				claim();
				if (f.length > 1) {
					setFocus(f.slice(0, -1));
					setOpen(f.slice(0, -2));
				}
			} else if (e.key === "Enter" && f.length) {
				claim();
				pickRef.current(f);
			}
		};
		document.addEventListener("keydown", key, true);
		return () => document.removeEventListener("keydown", key, true);
	}, [onClose]);

	const close = () => state.current.onClose();
	const levels: {
		entries: DragMenuEntry[];
		content?: ReactNode;
		anchor: { x: number; y: number; alignRight?: number };
	}[] = [{ entries, anchor: { x, y } }];
	for (let l = 0; l < open.length; l++) {
		const item = itemAt(entries, open.slice(0, l + 1));
		if (!item || !opens(item)) break;
		const parentEl = panels.current[l];
		const rowEl = parentEl?.querySelector<HTMLElement>(
			`[data-ccb-drag-path="${open.slice(0, l + 1).join(".")}"]`,
		);
		const pr = parentEl?.getBoundingClientRect();
		const rr = rowEl?.getBoundingClientRect();
		const narrow = window.innerWidth < 600;
		levels.push({
			entries: item.children ?? [],
			content: item.panel?.(close),
			anchor:
				pr && rr
					? narrow
						? { x: pr.left + 24, y: rr.bottom - 4 }
						: { x: pr.right - 4, y: rr.top - 5, alignRight: pr.left + 4 }
					: { x, y },
		});
	}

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
			{levels.map((lv, level) => (
				<Panel
					key={level === 0 ? "root" : open.slice(0, level).join(".")}
					entries={lv.entries}
					content={lv.content}
					level={level}
					anchor={lv.anchor}
					focus={focus}
					open={open}
					onFocus={(p: Path) => focusPath(p, true)}
					onPick={(p) => void pick(p)}
					registerEl={(l, el) => {
						panels.current[l] = el;
					}}
				/>
			))}
		</div>,
		document.body,
	);
}
