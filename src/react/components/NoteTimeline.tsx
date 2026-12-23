import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { type Component, MarkdownRenderer, Notice, Scope, type TFile } from "obsidian";
import { buildTimeline, type TimelineComment, type TimelineEntry, type TimelineItem } from "../../history/describe";
import { parseLog, splitNoteParts } from "../../history/log";
import { describeRule } from "../../tasks/recurrence";
import { charForStatus, isCompletedChar } from "../../tasks/taskLine";
import { useApp, useTaskNotes } from "../contexts";
import { useSettings } from "../hooks/useSettings";
import { Icon } from "./Props";

const PAGE = 20;
const WHO: Record<string, [string, string]> = {
	user: ["You", "Made by you in Obsidian"],
	plugin: ["Auto", "Made by the plugin by itself"],
	outside: ["Agent", "Made outside Obsidian"],
	git: ["Git", "Recovered from git, so the time is approximate"],
	agent: ["Agent", "Written outside Obsidian"],
};

type Row =
	| { kind: "event"; key: string; at: number; by: string; item: TimelineItem }
	| { kind: "comment"; key: string; at: number; comment: TimelineComment };

function dayText(at: number, now: number): string {
	const d = new Date(at);
	return d.getFullYear() === new Date(now).getFullYear()
		? d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
		: d.toLocaleDateString(undefined, { year: "2-digit", month: "numeric", day: "numeric" });
}

function timeText(at: number): string {
	return new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function Author({ by }: { by: string }) {
	const [name, detail] = WHO[by] ?? [];
	return name ? (
		<span className="ccb-history-author" title={detail}>
			{name}
		</span>
	) : null;
}

function itemText(item: TimelineItem): string {
	return item.value ? `${item.text} ${item.value}` : item.text;
}

function toRows(entries: TimelineEntry[], comments: TimelineComment[]): Row[] {
	const rows: Row[] = entries.flatMap((e) =>
		e.items.map((item, i): Row => ({ kind: "event", key: `${e.key}-${i}`, at: e.at, by: e.by, item })),
	);
	for (const c of comments) rows.push({ kind: "comment", key: c.id, at: c.at, comment: c });
	return rows.sort((a, b) => a.at - b.at);
}

function EventRow({ row, day, linked }: { row: Extract<Row, { kind: "event" }>; day: string; linked: boolean }) {
	const { item } = row;
	const exact = row.key.startsWith("missed-") ? new Date(row.at).toLocaleDateString() : new Date(row.at).toLocaleString();
	return (
		<li className={"ccb-history-event" + (linked ? " is-linked" : "")} title={exact}>
			<span className="ccb-history-day">{day}</span>
			<span className="ccb-history-dot" aria-hidden />
			<span className="ccb-history-text">
				{item.text}
				{item.value && <span className="ccb-history-value"> {item.value}</span>}
				{item.reason && <span className="ccb-history-aside"> · {item.reason}</span>}
			</span>
			<Author by={row.by} />
		</li>
	);
}

function CommentText({ text, path, component }: { text: string; path: string; component: Component }) {
	const app = useApp();
	const ref = useRef<HTMLDivElement | null>(null);
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		el.empty();
		void MarkdownRenderer.render(app, text, el, path, component);
	}, [app, text, path, component]);
	return <div ref={ref} className="ccb-history-comment-text markdown-rendered" />;
}

function CommentCard({
	comment,
	file,
	now,
	component,
}: {
	comment: TimelineComment;
	file: TFile;
	now: number;
	component: Component;
}) {
	const { history } = useTaskNotes();
	const [open, setOpen] = useState(false);
	const resolved = comment.resolvedAt != null;
	if (resolved && !open) {
		return (
			<li className="ccb-history-comment is-resolved">
				<button className="ccb-history-resolved" onClick={() => setOpen(true)} aria-expanded={false}>
					<Icon name="check" />
					<span className="ccb-history-resolved-text">{comment.text.split("\n")[0]}</span>
					<Author by={comment.by} />
				</button>
			</li>
		);
	}
	const toggle = () =>
		void history.setResolved(file, comment.id, !resolved).then((ok) => {
			if (!ok) new Notice("Couldn't update the comment. The timeline in this note looks damaged.");
		});
	return (
		<li className="ccb-history-comment">
			<div className="ccb-history-comment-head">
				<span title={new Date(comment.at).toLocaleString()}>
					{dayText(comment.at, now)}, {timeText(comment.at)}
				</span>
				<Author by={comment.by} />
				<span className="ccb-history-comment-actions">
					{resolved && (
						<button className="clickable-icon" aria-label="Collapse" onClick={() => setOpen(false)}>
							<Icon name="chevron-up" />
						</button>
					)}
					<button className="clickable-icon" aria-label={resolved ? "Reopen comment" : "Resolve comment"} onClick={toggle}>
						<Icon name={resolved ? "undo-2" : "check"} />
					</button>
				</span>
			</div>
			<CommentText text={comment.text} path={file.path} component={component} />
		</li>
	);
}

function CommentBox({ file, slot }: { file: TFile; slot: string }) {
	const app = useApp();
	const { history } = useTaskNotes();
	const sendRef = useRef<() => void>(() => {});
	const scope = useRef<Scope | null>(null);
	const area = useRef<HTMLTextAreaElement | null>(null);
	const [text, setText] = useState(() => history.drafts.get(file.path) ?? "");
	const [busy, setBusy] = useState(false);

	useLayoutEffect(() => {
		const el = area.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${el.scrollHeight + 2}px`;
	}, [text]);

	useEffect(() => {
		const el = area.current;
		if (!el || history.draftFocus !== slot) return;
		const frame = window.requestAnimationFrame(() => {
			el.focus({ preventScroll: true });
			el.setSelectionRange(el.value.length, el.value.length);
		});
		return () => window.cancelAnimationFrame(frame);
	}, [history, slot]);

	const releaseKeys = () => {
		if (scope.current) app.keymap.popScope(scope.current);
		scope.current = null;
	};
	const holdKeys = () => {
		if (scope.current) return;
		const keys = new Scope(app.scope);
		keys.register(["Mod"], "Enter", () => {
			sendRef.current();
			return false;
		});
		scope.current = keys;
		app.keymap.pushScope(keys);
	};
	useEffect(() => releaseKeys, []);

	const change = (value: string) => {
		setText(value);
		if (value) history.drafts.set(file.path, value);
		else history.drafts.delete(file.path);
	};

	const send = async () => {
		const clean = text.trim();
		if (!clean || busy) return;
		setBusy(true);
		history.drafts.delete(file.path);
		history.draftFocus = null;
		const ok = await history.addComment(file, clean).catch(() => false);
		setBusy(false);
		if (ok) {
			setText("");
			return;
		}
		change(clean);
		new Notice("Couldn't add the comment. The timeline in this note looks damaged.");
	};

	sendRef.current = () => void send();

	return (
		<div className="ccb-history-add">
			<textarea
				ref={area}
				rows={1}
				value={text}
				placeholder="Add comment…"
				aria-label="Add a comment"
				onChange={(e) => change(e.target.value)}
				onFocus={() => {
					history.draftFocus = slot;
					holdKeys();
				}}
				onBlur={(e) => {
					releaseKeys();
					if (e.target.isConnected && history.draftFocus === slot) history.draftFocus = null;
				}}
				onKeyDown={(e) => e.stopPropagation()}
			/>
			{text.trim() && (
				<button className="mod-cta" disabled={busy} onClick={() => void send()}>
					Comment
				</button>
			)}
		</div>
	);
}

export function NoteTimeline({
	file,
	lines,
	component,
	slot,
}: {
	file: TFile;
	lines: string[];
	component: Component;
	slot: string;
}) {
	const tasks = useTaskNotes();
	const { history } = tasks;
	const settings = useSettings();
	const [, redraw] = useReducer((n: number) => n + 1, 0);
	const [limit, setLimit] = useState(PAGE);
	const now = Date.now();
	const open = history.expanded.has(file.path);

	useEffect(() => {
		const timer = window.setInterval(redraw, 60_000);
		return () => window.clearInterval(timer);
	}, []);

	const log = useMemo(() => parseLog(lines, history.parse), [lines, history]);
	const minute = Math.floor(now / 60_000);
	const { entries, comments } = useMemo(() => {
		const variants = settings.variants;
		const timeline = buildTimeline(log.events, {
			now: Date.now(),
			hidden: new Set(settings.historyHidden.split(",").map((s) => s.trim()).filter(Boolean)),
			charFor: (s) => charForStatus(s, variants),
			labelFor: (c) => variants.find((v) => v.character === c)?.name ?? null,
			isClosed: (c) => isCompletedChar(c, variants),
			describeRule,
		});
		return timeline;
	}, [log, settings.variants, settings.historyHidden, minute]);
	const unresolved = comments.filter((c) => c.resolvedAt == null).length;
	const latest = entries[entries.length - 1];
	const latestText = latest ? itemText(latest.items[latest.items.length - 1]) : "";
	const rows = useMemo(() => toRows(entries, comments), [entries, comments]);
	const newestFirst = settings.historyOrder === "newest";
	const visible = rows.slice(-limit);
	if (newestFirst) visible.reverse();
	const hiddenRows = rows.length - visible.length;
	const older = hiddenRows > 0 && (
		<button className="ccb-history-more" onClick={() => setLimit((n) => n + PAGE * 2)}>
			Show {Math.min(hiddenRows, PAGE * 2)} older
		</button>
	);
	const box = <CommentBox file={file} slot={slot} />;
	const days = visible.map((r) => dayText(r.at, now));

	return (
		<div className={"ccb-history" + (open ? " is-open" : "")}>
			<button
				className="ccb-history-head"
				aria-expanded={open}
				onClick={() => {
					if (open) history.expanded.delete(file.path);
					else history.expanded.add(file.path);
					redraw();
				}}
			>
				<Icon name="chevron-right" className="ccb-history-chevron" />
				<span className="ccb-history-title">Timeline</span>
				{!open && latest && (
					<span className="ccb-history-latest">
						{latestText} · {dayText(latest.at, now)}
					</span>
				)}
				{!open && unresolved > 0 && (
					<span className="ccb-history-count" aria-label={`${unresolved} open comment${unresolved === 1 ? "" : "s"}`}>
						<Icon name="message-square" />
						{unresolved}
					</span>
				)}
			</button>
			{open && (
				<div className="ccb-history-body">
					{log.bad > 0 && (
						<div className="ccb-history-bad">
							{log.bad === 1 ? "1 line" : `${log.bad} lines`} couldn't be read. {log.bad === 1 ? "It is" : "They are"} still in the note.
						</div>
					)}
					{newestFirst && box}
					{!newestFirst && older}
					<ul className="ccb-history-list">
						{visible.map((r, i) =>
							r.kind === "comment" ? (
								<CommentCard key={r.key} comment={r.comment} file={file} now={now} component={component} />
							) : (
								<EventRow
									key={r.key}
									row={r}
									day={days[i] === days[i - 1] && visible[i - 1].kind === "event" ? "" : days[i]}
									linked={visible[i + 1]?.kind === "event"}
								/>
							),
						)}
					</ul>
					{newestFirst && older}
					{!newestFirst && box}
				</div>
			)}
		</div>
	);
}

export function SidebarTimeline({ file, component }: { file: TFile; component: Component }) {
	const app = useApp();
	const [lines, setLines] = useState<string[] | null>(null);
	const settings = useSettings();

	useEffect(() => {
		let live = true;
		const read = () =>
			void app.vault.cachedRead(file).then((text) => {
				if (live) setLines(splitNoteParts(text).lines);
			});
		read();
		const ref = app.vault.on("modify", (f) => {
			if (f.path === file.path) read();
		});
		return () => {
			live = false;
			app.vault.offref(ref);
		};
	}, [app, file]);

	if (!settings.historyShow || !lines) return null;
	return <NoteTimeline key={file.path} file={file} lines={lines} component={component} slot={`side:${file.path}`} />;
}
