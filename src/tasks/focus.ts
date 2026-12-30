export type FocusLevel = "full" | "partial" | "background";

export const FOCUS_LEVELS: { level: FocusLevel; label: string; hint: string; icon: string }[] = [
	{ level: "full", label: "Full", hint: "All hands, all brain. Nothing else alongside.", icon: "circle" },
	{ level: "partial", label: "Partial", hint: "Can run alongside other partial tasks.", icon: "circle-dashed" },
	{ level: "background", label: "Background", hint: "Runs by itself, even through meetings.", icon: "circle-dot-dashed" },
];

export function readFocus(value: unknown): FocusLevel {
	const v = typeof value === "string" ? value.trim().toLowerCase() : "";
	return v === "partial" || v === "background" ? v : "full";
}

export function focusPercent(
	level: FocusLevel,
	settings: { focusPartial: number; focusBackground: number },
): number {
	if (level === "partial") return settings.focusPartial;
	if (level === "background") return settings.focusBackground;
	return 100;
}

export function focusLabel(level: FocusLevel): string {
	return FOCUS_LEVELS.find((f) => f.level === level)?.label ?? "Full";
}
