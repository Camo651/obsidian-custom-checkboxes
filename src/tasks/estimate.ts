export const ESTIMATE_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8];

function roundHours(h: number): number {
	return Math.round(h * 100) / 100;
}

export function readEstimate(value: unknown): number | null {
	if (value == null || value === "") return null;
	if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
	return parseEstimate(String(value));
}

export function parseEstimate(text: string): number | null {
	const s = text.trim().toLowerCase().replace(/,/g, ".");
	if (!s) return null;
	if (/^\d*\.?\d+$/.test(s)) {
		const n = Number(s);
		return n > 0 ? roundHours(n) : null;
	}
	const m = /^(?:(\d*\.?\d+)\s*(?:h|hr|hrs|hour|hours))?\s*(?:(\d*\.?\d+)\s*(?:m|min|mins|minute|minutes)?)?$/.exec(s);
	if (!m || (m[1] == null && m[2] == null)) return null;
	const total = Number(m[1] ?? 0) + Number(m[2] ?? 0) / 60;
	return total > 0 ? roundHours(total) : null;
}

export function formatEstimate(hours: number): string {
	if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
	const whole = Math.floor(hours);
	const minutes = Math.round((hours - whole) * 60);
	if (minutes === 0) return `${whole}h`;
	if (minutes === 60) return `${whole + 1}h`;
	if (minutes === 30) return `${whole}.5h`;
	return `${whole}h ${minutes}m`;
}

export function formatEstimateTotal(hours: number): string {
	return hours > 0 ? formatEstimate(roundHours(hours)) : "0h";
}
