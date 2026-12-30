import type { Tone } from "obsidian-ui-kit";

const TONES: Record<string, Tone> = {
	idea: "faint",
	planned: "blue",
	active: "green",
	paused: "orange",
	done: "purple",
	dropped: "red",
};

export function projectTone(status: string): Tone {
	return TONES[status] ?? "muted";
}
