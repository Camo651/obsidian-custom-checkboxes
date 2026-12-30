import { type App, Modal } from "obsidian";
import { EMOJI_GROUPS } from "../tasks/emojiData";

interface EmojiItem {
	emoji: string;
	name: string;
}

const GROUPS = EMOJI_GROUPS.map((g) => ({
	name: g.name,
	icon: g.icon,
	items: g.items.split("\n").map((row): EmojiItem => {
		const [emoji, name] = row.split("\t");
		return { emoji, name };
	}),
}));

const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\u200d|\ufe0f|\p{Emoji_Modifier}|[\u20e3\u{e0020}-\u{e007f}])+$/u;

export function isEmoji(text: string): boolean {
	return EMOJI_ONLY.test(text.trim());
}

export class EmojiPickerModal extends Modal {
	private query = "";
	private group = 0;
	private gridEl!: HTMLElement;
	private tabsEl!: HTMLElement;

	constructor(
		app: App,
		private current: string,
		private onChoose: (emoji: string | null) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("ccb-emoji-modal");
		const { contentEl } = this;
		contentEl.empty();
		const head = contentEl.createDiv("ccb-emoji-head");
		const input = head.createEl("input", {
			type: "text",
			cls: "ccb-emoji-search",
			attr: { placeholder: "Search, or type any emoji", enterkeyhint: "done" },
		});
		if (this.current) {
			const remove = head.createEl("button", {
				cls: "ccb-emoji-remove",
				text: "Remove",
			});
			remove.onclick = () => this.choose(null);
		}
		input.addEventListener("input", () => {
			this.query = input.value;
			this.render();
		});
		input.addEventListener("keydown", (ev) => {
			if (ev.key !== "Enter") return;
			ev.preventDefault();
			const first = this.gridEl.querySelector<HTMLElement>(".ccb-emoji-cell");
			if (first?.dataset.emoji) this.choose(first.dataset.emoji);
		});
		this.tabsEl = contentEl.createDiv("ccb-emoji-tabs");
		GROUPS.forEach((g, i) => {
			const tab = this.tabsEl.createEl("button", {
				cls: "ccb-emoji-tab",
				text: g.icon,
				attr: { "aria-label": g.name, title: g.name },
			});
			tab.onclick = () => {
				this.group = i;
				this.query = "";
				input.value = "";
				this.render();
				this.gridEl.scrollTop = 0;
			};
		});
		this.gridEl = contentEl.createDiv("ccb-emoji-grid");
		this.render();
		window.setTimeout(() => input.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private choose(emoji: string | null): void {
		this.close();
		this.onChoose(emoji);
	}

	private matches(): EmojiItem[] {
		const q = this.query.trim().toLowerCase();
		if (!q) return GROUPS[this.group].items;
		const out: EmojiItem[] = [];
		if (isEmoji(q)) out.push({ emoji: this.query.trim(), name: "Use this" });
		const words = q.split(/\s+/);
		for (const g of GROUPS) {
			for (const item of g.items) {
				if (words.every((w) => item.name.includes(w))) out.push(item);
			}
		}
		return out.slice(0, 400);
	}

	private render(): void {
		const searching = this.query.trim() !== "";
		Array.from(this.tabsEl.children).forEach((el, i) =>
			el.toggleClass("is-active", !searching && i === this.group),
		);
		this.gridEl.empty();
		const items = this.matches();
		if (items.length === 0) {
			this.gridEl.createDiv({ cls: "ccb-emoji-empty", text: "No matches" });
			return;
		}
		for (const item of items) {
			const cell = this.gridEl.createEl("button", {
				cls: "ccb-emoji-cell",
				text: item.emoji,
				attr: { "aria-label": item.name, title: item.name },
			});
			cell.dataset.emoji = item.emoji;
			if (item.emoji === this.current) cell.addClass("is-current");
			cell.onclick = () => this.choose(item.emoji);
		}
	}
}
