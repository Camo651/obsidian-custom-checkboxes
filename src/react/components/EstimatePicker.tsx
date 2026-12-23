import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { setIcon } from "obsidian";
import { ESTIMATE_PRESETS, formatEstimate, parseEstimate } from "../../tasks/estimate";

function Icon({ name }: { name: string }) {
	const ref = useRef<HTMLSpanElement | null>(null);
	useEffect(() => {
		if (ref.current) setIcon(ref.current, name);
	}, [name]);
	return <span ref={ref} className="ccb-icon" />;
}

function EstimatePopover({
	anchor,
	value,
	onPick,
	onClose,
}: {
	anchor: HTMLElement;
	value: number | null;
	onPick: (hours: number | null) => void;
	onClose: () => void;
}) {
	const ref = useRef<HTMLDivElement | null>(null);
	const [pos, setPos] = useState({ top: 0, left: 0 });
	const [text, setText] = useState(value != null ? formatEstimate(value) : "");
	const parsed = parseEstimate(text);

	useLayoutEffect(() => {
		const place = () => {
			const r = anchor.getBoundingClientRect();
			const w = ref.current?.offsetWidth ?? 240;
			const h = ref.current?.offsetHeight ?? 160;
			let left = Math.round(r.left);
			if (left + w + 8 > window.innerWidth) left = Math.max(8, window.innerWidth - w - 8);
			let top = Math.round(r.bottom + 4);
			if (top + h + 8 > window.innerHeight) top = Math.max(8, Math.round(r.top - h - 4));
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
		const timer = window.setTimeout(() => document.addEventListener("pointerdown", down, true), 0);
		document.addEventListener("keydown", key, true);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("pointerdown", down, true);
			document.removeEventListener("keydown", key, true);
		};
	}, [anchor, onClose]);

	const pick = (h: number | null) => {
		onPick(h);
		onClose();
	};

	return createPortal(
		<div
			ref={ref}
			className="ccb-pop ccb-estimate-pop"
			style={{ position: "fixed", top: pos.top, left: pos.left }}
			onClick={(e) => e.stopPropagation()}
			onPointerDown={(e) => e.stopPropagation()}
		>
			<div className="ccb-estimate-presets">
				{ESTIMATE_PRESETS.map((h) => (
					<button
						key={h}
						className={"ccb-estimate-preset" + (value === h ? " is-selected" : "")}
						onClick={() => pick(h)}
					>
						{formatEstimate(h)}
					</button>
				))}
			</div>
			<input
				type="text"
				className="ccb-estimate-input"
				placeholder="Custom, e.g. 20m or 2.5h"
				value={text}
				onChange={(e) => setText(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						e.stopPropagation();
						if (parsed != null) pick(parsed);
						else if (!text.trim()) pick(null);
					}
				}}
			/>
			<div className="ccb-estimate-foot">
				<span className="ccb-estimate-preview">
					{text.trim() ? (parsed != null ? `${parsed} h` : "Try 20m, 1.5h or 1h 30m") : "Saved in hours"}
				</span>
				{value != null && (
					<button className="ccb-pop-clear" onClick={() => pick(null)}>
						Clear
					</button>
				)}
			</div>
		</div>,
		document.body,
	);
}

export function EstimatePicker({
	value,
	placeholder,
	onChange,
}: {
	value: number | null;
	placeholder: string;
	onChange: (hours: number | null) => void;
}) {
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLSpanElement | null>(null);
	return (
		<>
			<span
				ref={ref}
				className={"ccb-date-chip" + (value != null ? "" : " is-empty")}
				onClick={() => setOpen((o) => !o)}
			>
				<Icon name="timer" />
				<span>{value != null ? formatEstimate(value) : placeholder}</span>
			</span>
			{open && ref.current && (
				<EstimatePopover
					anchor={ref.current}
					value={value}
					onPick={onChange}
					onClose={() => setOpen(false)}
				/>
			)}
		</>
	);
}
