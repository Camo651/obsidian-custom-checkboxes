import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { setIcon } from "obsidian";
import { useApp, useTaskNotes } from "../contexts";

interface DatePickerProps {
	value: string;
	placeholder: string;
	tone?: "normal" | "warn";
	onChange: (next: string | null) => void;
}

function parseDate(s: string): Date | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
	if (!m) return null;
	return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function iso(d: Date): string {
	const p = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function sameDay(a: Date, b: Date): boolean {
	return (
		a.getFullYear() === b.getFullYear() &&
		a.getMonth() === b.getMonth() &&
		a.getDate() === b.getDate()
	);
}

export function formatDay(value: string): string {
	const d = parseDate(value);
	if (!d) return value;
	const today = new Date();
	const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
	const label = d.toLocaleDateString(undefined, {
		weekday: "short",
		month: "short",
		day: "numeric",
		...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
	});
	if (sameDay(d, today)) return `Today · ${label}`;
	if (sameDay(d, tomorrow)) return `Tomorrow · ${label}`;
	return label;
}

export function formatDayShort(value: string): string {
	const d = parseDate(value);
	if (!d) return value;
	const today = new Date();
	const offset = Math.round(
		(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
			new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) /
			86400000,
	);
	if (offset === 0) return "Today";
	if (offset === 1) return "Tomorrow";
	if (offset === -1) return "Yesterday";
	return d.toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
		...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
	});
}

export function isPast(value: string): boolean {
	const d = parseDate(value);
	if (!d) return false;
	const t = new Date();
	return d < new Date(t.getFullYear(), t.getMonth(), t.getDate());
}

function useFirstWeekday(): number {
	const app = useApp() as unknown as {
		plugins?: {
			getPlugin?: (id: string) => { settings?: { weekStart?: string } } | null;
		};
	};
	const setting =
		app.plugins?.getPlugin?.("daily-note-title-calendar")?.settings?.weekStart;
	if (setting === "sunday") return 0;
	if (setting === "monday") return 1;
	if (setting === "saturday") return 6;
	const m = (window as unknown as {
		moment?: { localeData(): { firstDayOfWeek(): number } };
	}).moment;
	return m ? m.localeData().firstDayOfWeek() : 0;
}

function Icon({ name }: { name: string }) {
	const ref = useRef<HTMLSpanElement | null>(null);
	useEffect(() => {
		if (ref.current) setIcon(ref.current, name);
	}, [name]);
	return <span ref={ref} className="ccb-icon" />;
}

export function CalendarBody({
	value,
	onPick,
}: {
	value: string;
	onPick: (d: string) => void;
}) {
	const tasks = useTaskNotes();
	const app = useApp();
	const firstWeekday = useFirstWeekday();
	const selected = parseDate(value);
	const [view, setView] = useState(() => {
		const base = selected ?? new Date();
		return new Date(base.getFullYear(), base.getMonth(), 1);
	});

	const days = useMemo(() => {
		const start = new Date(view);
		const offset = (start.getDay() - firstWeekday + 7) % 7;
		start.setDate(start.getDate() - offset);
		return Array.from({ length: 42 }, (_, i) => {
			const d = new Date(start);
			d.setDate(start.getDate() + i);
			return d;
		});
	}, [view, firstWeekday]);

	const weekdays = useMemo(() => {
		const base = new Date(2024, 0, 7);
		return Array.from({ length: 7 }, (_, i) => {
			const d = new Date(base);
			d.setDate(base.getDate() + ((firstWeekday + i) % 7));
			return d.toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2);
		});
	}, [firstWeekday]);

	const today = new Date();
	const hasNote = (d: Date) =>
		app.vault.getAbstractFileByPath(tasks.dailyNotePath(iso(d))) != null;

	return (
		<div className="ccb-cal">
			<div className="ccb-pop-header">
				<button
					className="ccb-pop-nav"
					onClick={() =>
						setView(new Date(view.getFullYear(), view.getMonth() - 1, 1))
					}
				>
					‹
				</button>
				<div className="ccb-pop-center">
					<div
						className="ccb-pop-title"
						onClick={() =>
							setView(new Date(today.getFullYear(), today.getMonth(), 1))
						}
					>
						{view.toLocaleDateString(undefined, {
							month: "long",
							year: "numeric",
						})}
					</div>
					<button
						className="ccb-pop-today"
						aria-label="Jump to today"
						onClick={() =>
							setView(new Date(today.getFullYear(), today.getMonth(), 1))
						}
					>
						<Icon name="calendar" />
					</button>
				</div>
				<button
					className="ccb-pop-nav"
					onClick={() =>
						setView(new Date(view.getFullYear(), view.getMonth() + 1, 1))
					}
				>
					›
				</button>
			</div>
			<div className="ccb-pop-weekdays">
				{weekdays.map((w, i) => (
					<div key={i} className="ccb-pop-weekday">
						{w}
					</div>
				))}
			</div>
			<div className="ccb-pop-grid">
				{days.map((d) => {
					const cls = ["ccb-pop-day"];
					if (d.getMonth() !== view.getMonth()) cls.push("is-outside");
					if (sameDay(d, today)) cls.push("is-today");
					if (selected && sameDay(d, selected)) cls.push("is-selected");
					if (hasNote(d)) cls.push("has-note");
					return (
						<div
							key={d.toISOString()}
							className={cls.join(" ")}
							data-ccb-release=""
							data-ccb-date={iso(d)}
							onClick={() => onPick(iso(d))}
						>
							{d.getDate()}
						</div>
					);
				})}
			</div>
		</div>
	);
}

function CalendarPopover({
	anchor,
	value,
	onPick,
	onClose,
}: {
	anchor: HTMLElement;
	value: string;
	onPick: (d: string | null) => void;
	onClose: () => void;
}) {
	const ref = useRef<HTMLDivElement | null>(null);
	const [pos, setPos] = useState({ top: 0, left: 0 });

	useLayoutEffect(() => {
		const place = () => {
			const r = anchor.getBoundingClientRect();
			const w = ref.current?.offsetWidth ?? 260;
			const h = ref.current?.offsetHeight ?? 300;
			let left = Math.round(r.left);
			if (left + w + 8 > window.innerWidth) {
				left = Math.max(8, window.innerWidth - w - 8);
			}
			let top = Math.round(r.bottom + 4);
			if (top + h + 8 > window.innerHeight) {
				top = Math.max(8, Math.round(r.top - h - 4));
			}
			setPos({ top, left });
		};
		place();
		window.addEventListener("resize", place, true);
		window.addEventListener("scroll", place, true);
		return () => {
			window.removeEventListener("resize", place, true);
			window.removeEventListener("scroll", place, true);
		};
	}, [anchor]);

	useEffect(() => {
		const down = (e: PointerEvent) => {
			const t = e.target as Node;
			if (ref.current?.contains(t) || anchor.contains(t)) return;
			onClose();
		};
		const key = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		const timer = window.setTimeout(
			() => document.addEventListener("pointerdown", down, true),
			0,
		);
		document.addEventListener("keydown", key, true);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("pointerdown", down, true);
			document.removeEventListener("keydown", key, true);
		};
	}, [anchor, onClose]);

	return createPortal(
		<div
			ref={ref}
			className="ccb-pop"
			style={{ position: "fixed", top: pos.top, left: pos.left }}
		>
			<CalendarBody
				value={value}
				onPick={(d) => {
					onPick(d);
					onClose();
				}}
			/>
			{value && (
				<div className="ccb-pop-footer">
					<button
						className="ccb-pop-clear"
						onClick={() => {
							onPick(null);
							onClose();
						}}
					>
						Clear date
					</button>
				</div>
			)}
		</div>,
		document.body,
	);
}

export function DatePicker({
	value,
	placeholder,
	tone = "normal",
	onChange,
}: DatePickerProps) {
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLSpanElement | null>(null);
	return (
		<>
			<span
				ref={ref}
				className={
					"ccb-date-chip" +
					(value ? "" : " is-empty") +
					(tone === "warn" ? " is-warn" : "")
				}
				onClick={() => setOpen((o) => !o)}
			>
				<Icon name="calendar" />
				<span>{value ? formatDay(value) : placeholder}</span>
			</span>
			{open && ref.current && (
				<CalendarPopover
					anchor={ref.current}
					value={value}
					onPick={onChange}
					onClose={() => setOpen(false)}
				/>
			)}
		</>
	);
}
