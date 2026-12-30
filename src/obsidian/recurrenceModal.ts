import { type App, Modal, Setting } from "obsidian";
import { Frequency, type Weekday } from "rrule";
import type { RecurrenceSettings } from "../tasks/RecurrenceService";
import {
	DAY_CODES,
	DAY_SHORT,
	MONTHS,
	type Pause,
	type RecurrenceMode,
	RECURRENCE_MODES,
	describeMode,
	describeRule,
	isDate,
	addDays,
	addMonths,
	firstActiveAfter,
	readPauses,
	ruleOptions,
	toUtc,
	weekdayCode,
} from "../tasks/recurrence";
import { formatDay } from "../react/components/DatePicker";

type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
type MonthlyBy = "date" | "last" | "weekday";
type EndKind = "never" | "until" | "count";

interface Draft {
	freq: Freq;
	interval: number;
	days: string[];
	monthlyBy: MonthlyBy;
	mode: RecurrenceMode;
	start: string;
	endKind: EndKind;
	until: string;
	count: number;
	pauses: Pause[];
}

const FREQ_UNITS: Record<Freq, string> = {
	DAILY: "day",
	WEEKLY: "week",
	MONTHLY: "month",
	YEARLY: "year",
};

const MODE_LABELS: Record<RecurrenceMode, string> = {
	fixed: "Fixed",
	carry: "Carry until done",
	rolling: "Rolling from completion",
};

function freqName(f: Frequency | undefined): Freq {
	switch (f) {
		case Frequency.DAILY:
			return "DAILY";
		case Frequency.MONTHLY:
			return "MONTHLY";
		case Frequency.YEARLY:
			return "YEARLY";
		default:
			return "WEEKLY";
	}
}

function nthOfMonth(date: string): number {
	const n = Math.ceil(toUtc(date).getUTCDate() / 7);
	return n >= 5 ? -1 : n;
}

function ordinalWord(n: number): string {
	return n === -1 ? "last" : ["first", "second", "third", "fourth", "fifth"][n - 1] ?? `${n}th`;
}

export function draftFrom(
	fm: Record<string, unknown>,
	fallbackStart: string,
): Draft {
	const start = isDate(fm.recurrenceStart) ? fm.recurrenceStart : fallbackStart;
	const opts = typeof fm.recurrence === "string" ? ruleOptions(fm.recurrence) : null;
	const byday = opts?.byweekday;
	const dayList = (Array.isArray(byday) ? byday : byday != null ? [byday] : []) as (Weekday | number)[];
	const days = dayList
		.filter((d) => typeof d === "number" || d.n == null)
		.map((d) => DAY_CODES[typeof d === "number" ? d : d.weekday]);
	const nth = dayList.some((d) => typeof d !== "number" && d.n != null);
	const monthDay = opts?.bymonthday;
	const last = Array.isArray(monthDay) ? monthDay.includes(-1) : monthDay === -1;
	const until = isDate(fm.recurrenceEnd) ? fm.recurrenceEnd : "";
	return {
		freq: opts ? freqName(opts.freq) : "WEEKLY",
		interval: Math.max(1, opts?.interval ?? 1),
		days: days.length ? days : [weekdayCode(start)],
		monthlyBy: nth ? "weekday" : last ? "last" : "date",
		mode: RECURRENCE_MODES.includes(fm.recurrenceMode as RecurrenceMode)
			? (fm.recurrenceMode as RecurrenceMode)
			: "fixed",
		start,
		endKind: opts?.count ? "count" : until ? "until" : "never",
		until,
		count: opts?.count ?? 10,
		pauses: readPauses(fm.recurrencePauses),
	};
}

export function ruleFrom(d: Draft): string {
	const parts = [`FREQ=${d.freq}`];
	if (d.interval > 1) parts.push(`INTERVAL=${d.interval}`);
	const startDay = toUtc(d.start).getUTCDate();
	const month = toUtc(d.start).getUTCMonth() + 1;
	if (d.freq === "WEEKLY") {
		const days = DAY_CODES.filter((c) => d.days.includes(c));
		parts.push(`BYDAY=${(days.length ? days : [weekdayCode(d.start)]).join(",")}`);
	} else if (d.freq === "MONTHLY") {
		if (d.monthlyBy === "last") parts.push("BYMONTHDAY=-1");
		else if (d.monthlyBy === "weekday") {
			parts.push(`BYDAY=${nthOfMonth(d.start)}${weekdayCode(d.start)}`);
		} else parts.push(`BYMONTHDAY=${startDay}`);
	} else if (d.freq === "YEARLY") {
		parts.push(`BYMONTH=${month}`, `BYMONTHDAY=${startDay}`);
	}
	if (d.endKind === "count" && d.count > 0) parts.push(`COUNT=${d.count}`);
	return parts.join(";");
}

export class RecurrenceModal extends Modal {
	private draft: Draft;
	private preview!: HTMLElement;
	private body!: HTMLElement;
	private addedPause = false;

	constructor(
		app: App,
		private title: string,
		fm: Record<string, unknown>,
		private today: string,
		private recurring: boolean,
		private paused: boolean,
		private onSave: (s: RecurrenceSettings | null) => void,
		private onPause: (paused: boolean) => void,
	) {
		super(app);
		const fallback = isDate(fm.scheduled) ? fm.scheduled : today;
		this.draft = draftFrom(fm, fallback);
	}

	onOpen(): void {
		this.modalEl.addClass("ccb-recurrence-modal");
		this.titleEl.setText(`Repeat “${this.title}”`);
		this.body = this.contentEl.createDiv();
		this.preview = this.contentEl.createDiv({ cls: "ccb-recurrence-preview" });
		this.render();
		const buttons = new Setting(this.contentEl);
		if (this.recurring) {
			buttons.addButton((b) =>
				b
					.setButtonText("Stop repeating")
					.setWarning()
					.onClick(() => {
						this.onSave(null);
						this.close();
					}),
			);
			buttons.addButton((b) =>
				b.setButtonText(this.paused ? "Resume" : "Pause").onClick(() => {
					this.onPause(!this.paused);
					this.close();
				}),
			);
		}
		buttons.addButton((b) =>
			b
				.setButtonText("Save")
				.setCta()
				.onClick(() => {
					const d = this.draft;
					this.onSave({
						rule: ruleFrom(d),
						mode: d.mode,
						start: d.start,
						end: d.endKind === "until" && isDate(d.until) ? d.until : null,
						pauses: this.validPauses(),
						resume: this.addedPause && d.pauses.some((p) => this.isCurrent(p)),
					});
					this.close();
				}),
		);
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private validPauses(): Pause[] {
		return readPauses(
			this.draft.pauses
				.filter((p) => isDate(p.from) && isDate(p.to))
				.map((p) => `${p.from} to ${p.to}`),
		);
	}

	private isCurrent(p: Pause): boolean {
		return !(isDate(p.from) && isDate(p.to)) || p.from >= this.today || p.to >= this.today;
	}

	private setPause(i: number, patch: Partial<Pause>): void {
		const pauses = this.draft.pauses.map((p, j) => (j === i ? { ...p, ...patch } : p));
		this.draft = { ...this.draft, pauses };
		this.renderPreview();
	}

	private renderPauses(el: HTMLElement): void {
		const pauses = this.draft.pauses;
		const head = new Setting(el)
			.setName("Paused dates")
			.setDesc(
				this.paused && this.addedPause
					? "Saving replaces the open-ended pause with these dates."
					: "Nothing is due on these days, first and last included.",
			);
		head.addButton((b) =>
			b.setButtonText("Add dates").onClick(() => {
				this.addedPause = true;
				this.update({
					pauses: [...pauses, { from: this.today, to: addDays(this.today, 6) }],
				});
			}),
		);
		pauses.forEach((p, i) => {
			if (!this.isCurrent(p)) return;
			const row = new Setting(el).setClass("ccb-recurrence-pause");
			row.addText((t) => {
				t.inputEl.type = "date";
				t.inputEl.setAttr("aria-label", "Paused from");
				t.setValue(p.from).onChange((v) => this.setPause(i, { from: v }));
			});
			row.controlEl.createSpan({ cls: "ccb-task-muted", text: "to" });
			row.addText((t) => {
				t.inputEl.type = "date";
				t.inputEl.setAttr("aria-label", "Paused to");
				t.setValue(p.to).onChange((v) => this.setPause(i, { to: v }));
			});
			row.addExtraButton((b) =>
				b
					.setIcon("x")
					.setTooltip("Remove this pause")
					.onClick(() => this.update({ pauses: pauses.filter((_, j) => j !== i) })),
			);
		});
	}

	private update(patch: Partial<Draft>): void {
		this.draft = { ...this.draft, ...patch };
		this.render();
	}

	private render(): void {
		const d = this.draft;
		const el = this.body;
		el.empty();

		new Setting(el).setName("Repeats").addDropdown((dd) =>
			dd
				.addOptions({ DAILY: "Daily", WEEKLY: "Weekly", MONTHLY: "Monthly", YEARLY: "Yearly" })
				.setValue(d.freq)
				.onChange((v) => this.update({ freq: v as Freq })),
		);

		new Setting(el)
			.setName("Every")
			.setDesc(d.interval === 1 ? FREQ_UNITS[d.freq] : `${FREQ_UNITS[d.freq]}s`)
			.addText((t) => {
				t.inputEl.type = "number";
				t.inputEl.min = "1";
				t.inputEl.addClass("ccb-recurrence-num");
				t.setValue(String(d.interval)).onChange((v) => {
					const n = Math.max(1, parseInt(v, 10) || 1);
					this.draft = { ...this.draft, interval: n };
					this.renderPreview();
				});
			});

		if (d.freq === "WEEKLY") {
			const s = new Setting(el).setName("On");
			const row = s.controlEl.createDiv({ cls: "ccb-recurrence-days" });
			DAY_CODES.forEach((code, i) => {
				const on = d.days.includes(code);
				const b = row.createEl("button", {
					text: DAY_SHORT[i],
					cls: on ? "mod-cta" : "",
				});
				b.onclick = () => {
					const days = on ? d.days.filter((x) => x !== code) : [...d.days, code];
					this.update({ days: days.length ? days : d.days });
				};
			});
		}

		if (d.freq === "MONTHLY") {
			const startDay = toUtc(d.start).getUTCDate();
			const nth = nthOfMonth(d.start);
			const dayName = DAY_SHORT[DAY_CODES.indexOf(weekdayCode(d.start))];
			new Setting(el).setName("On").addDropdown((dd) =>
				dd
					.addOptions({
						date: `Day ${startDay}`,
						weekday: `The ${ordinalWord(nth)} ${dayName}`,
						last: "The last day",
					})
					.setValue(d.monthlyBy)
					.onChange((v) => this.update({ monthlyBy: v as MonthlyBy })),
			);
		}

		if (d.freq === "YEARLY") {
			const date = toUtc(d.start);
			new Setting(el)
				.setName("On")
				.setDesc(`${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()} (from the start date)`);
		}

		new Setting(el)
			.setName("Starts")
			.addText((t) => {
				t.inputEl.type = "date";
				t.setValue(d.start).onChange((v) => {
					if (isDate(v)) this.update({ start: v });
				});
			});

		const ends = new Setting(el).setName("Ends").addDropdown((dd) =>
			dd
				.addOptions({ never: "Never", until: "On a date", count: "After a number of times" })
				.setValue(d.endKind)
				.onChange((v) => this.update({ endKind: v as EndKind })),
		);
		if (d.endKind === "until") {
			ends.addText((t) => {
				t.inputEl.type = "date";
				t.setValue(d.until).onChange((v) => {
					this.draft = { ...this.draft, until: v };
					this.renderPreview();
				});
			});
		}
		if (d.endKind === "count") {
			ends.addText((t) => {
				t.inputEl.type = "number";
				t.inputEl.min = "1";
				t.inputEl.addClass("ccb-recurrence-num");
				t.setValue(String(d.count)).onChange((v) => {
					this.draft = { ...this.draft, count: Math.max(1, parseInt(v, 10) || 1) };
					this.renderPreview();
				});
			});
		}

		new Setting(el)
			.setName("If missed")
			.setDesc(describeMode(d.mode))
			.addDropdown((dd) => {
				for (const m of RECURRENCE_MODES) dd.addOption(m, MODE_LABELS[m]);
				dd.setValue(d.mode).onChange((v) => this.update({ mode: v as RecurrenceMode }));
			});

		this.renderPauses(el);

		this.renderPreview();
	}

	private renderPreview(): void {
		const d = this.draft;
		const rule = ruleFrom(d);
		const series = {
			rule,
			mode: d.mode,
			start: d.start,
			end: d.endKind === "until" && isDate(d.until) ? d.until : null,
			status: "active" as const,
			instances: [],
			pauses: this.validPauses(),
		};
		const from = d.start > this.today ? d.start : this.today;
		const until = addMonths(from, 24);
		const next: string[] = [];
		let occ = firstActiveAfter(series, from, true);
		while (occ && occ <= until && next.length < 4) {
			next.push(occ);
			occ = firstActiveAfter(series, occ, false);
		}
		this.preview.empty();
		this.preview.createDiv({ cls: "ccb-recurrence-summary", text: describeRule(rule) });
		this.preview.createDiv({
			cls: "ccb-task-muted",
			text: next.length
				? `Next: ${next.map((x) => formatDay(x)).join(", ")}`
				: "No upcoming dates",
		});
	}
}
