import { Calendar, DatePicker as KitDatePicker, formatDay } from "obsidian-ui-kit";
import { useApp, useTaskNotes } from "../contexts";

const WEEK_STARTS: Record<string, number> = { sunday: 0, monday: 1, saturday: 6 };

/** Dots for days with a daily note, and the week start chosen in the calendar plugin. */
function useCalendarOptions() {
	const app = useApp();
	const tasks = useTaskNotes();
	const plugins = (app as unknown as {
		plugins?: { getPlugin?: (id: string) => { settings?: { weekStart?: string } } | null };
	}).plugins;
	const setting = plugins?.getPlugin?.("daily-note-title-calendar")?.settings?.weekStart;
	return {
		weekStart: WEEK_STARTS[setting ?? ""] as number | undefined,
		hasNote: (day: string) => app.vault.getAbstractFileByPath(tasks.dailyNotePath(day)) != null,
	};
}

export function CalendarBody(props: { value: string; onPick: (day: string) => void }) {
	return <Calendar {...props} {...useCalendarOptions()} />;
}

export function DatePicker(props: {
	value: string;
	placeholder: string;
	tone?: "normal" | "warn";
	onChange: (next: string | null) => void;
}) {
	return <KitDatePicker {...props} {...useCalendarOptions()} format={formatDay} />;
}
