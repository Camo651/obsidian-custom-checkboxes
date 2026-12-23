import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { type Component, MarkdownRenderer, Notice, Scope, type TFile } from "obsidian";
import { buildTimeline, type TimelineComment, type TimelineEntry } from "../../history/describe";
import { parseLog, splitNoteParts } from "../../history/log";
import { describeRule } from "../../tasks/recurrence";
import { charForStatus, isCompletedChar } from "../../tasks/taskLine";
import { useApp, useTaskNotes } from "../contexts";
import { useSettings, useVariantMap } from "../hooks/useSettings";
import { CheckboxIcon } from "./CheckboxIcon";
import { Icon } from "./Props";

const PAGE = 20;
const WHO: Record<string, string> = {
	cambot: "Cambot",
	plugin: "automatic",
	outside: "outside Obsidian",
};

function when(at: number, now: number): string {
	const mins = Math.round((now - at) / 60000);
	if (mins < 1) return "just now";
	if (mins < 60) return `${mins}m ago`;
	const d = new Date(at);
	const today = new Date(now);
	const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
	if (d.toDateString() === today.toDateString()) return time;
	const day = d.toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
		...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
	});
	return `${day}, ${time}`;
}

function who(by: string): string {
	return by === "user" || !by ? "" : WHO[by] ?? by;
}

function summary(entry: TimelineEntry): string {
	const text = entry.items[0].text;
	return entry.items.length > 1 ? `${text} +${entry.items.length - 1}` : text;
}

function Entry({ entry, now }: { entry: TimelineEntry; now: number }) {
	const variants = useVariantMap();
	const by = who(entry.by);
	return (
		<li className="ccb-history-entry">
			<div className="ccb-history-items">
				{entry.items.map((item, i) => (
					<div key={i} className={"ccb-history-item" + (item.tone ? ` is-${item.tone}` : "")}>
						{item.char != null ? (
							<span className="ccb-history-icon">
								<CheckboxIcon char={item.char} variant={variants.get(item.char)} interactive={false} />
							</span>
						) : (
							<Icon name={item.icon} className="ccb-history-icon" />
						)}
						<div className="ccb-history-text">
							<span>{item.text}</span>
							{item.tag && <span className="ccb-history-tag">{item.tag}</span>}
							{item.reason && <div className="ccb-history-reason">{item.reason}</div>}
						</div>
					</div>
				))}
			</div>
			<span className="ccb-history-when" title={new Date(entry.at).toLocaleString()}>
				{entry.key.startsWith("missed-") ? "" : when(entry.at, now)}
				{by && <span className="ccb-history-by">{by}</span>}
			</span>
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
	const by = who(comment.by);
	if (resolved && !open) {
		return (
			<button className="ccb-history-resolved" onClick={() => setOpen(true)} aria-expanded={false}>
				<Icon name="check" />
				<span className="ccb-history-resolved-text">{comment.text.split("\n")[0]}</span>
				<span className="ccb-history-when">Resolved</span>
			</button>
		);
	}
	return (
		<div className={"ccb-history-comment" + (resolved ? " is-resolved" : "")}>
			<div className="ccb-history-comment-head">
				<span title={new Date(comment.at).toLocaleString()}>
					{by ? `${by}, ` : ""}
					{when(comment.at, now)}
				</span>
				<span className="ccb-history-comment-actions">
					{resolved && (
						<button className="clickable-icon" onClick={() => setOpen(false)}>
							Collapse
						</button>
					)}
					<button
						className="clickable-icon"
						onClick={() => void history.setResolved(file, comment.id, !resolved).then((ok) => {
							if (!ok) new Notice("Couldn't update the comment. The timeline in this note looks damaged.");
						})}
					>
						{resolved ? "Reopen" : "Resolve"}
					</button>
				</span>
			</div>
			<CommentText text={comment.text} path={file.path} component={component} />
		</div>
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
				placeholder="Add a comment"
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
		timeline.entries.reverse();
		return timeline;
	}, [log, settings.variants, settings.historyHidden, minute]);
	const unresolved = comments.filter((c) => c.resolvedAt == null).length;
	const latest = entries[0];
	const oldestFirst = settings.historyOrder === "oldest";
	const visible = entries.slice(0, limit);
	if (oldestFirst) visible.reverse();
	const older = entries.length > limit && (
		<button className="ccb-history-more" onClick={() => setLimit((n) => n + PAGE * 2)}>
			Show {Math.min(entries.length - limit, PAGE * 2)} older
		</button>
	);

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
				{!open && latest && <span className="ccb-history-latest">{summary(latest)}</span>}
				{unresolved > 0 && (
					<span className="ccb-history-count" aria-label={`${unresolved} open comment${unresolved === 1 ? "" : "s"}`}>
						<Icon name="message-square" />
						{unresolved}
					</span>
				)}
				{!open && latest && <span className="ccb-history-when">{when(latest.at, now)}</span>}
			</button>
			{open && (
				<div className="ccb-history-body">
					{log.bad > 0 && (
						<div className="ccb-history-bad">
							{log.bad === 1 ? "1 line" : `${log.bad} lines`} couldn't be read. {log.bad === 1 ? "It is" : "They are"} still in the note.
						</div>
					)}
					{entries.length === 0 && <div className="ccb-task-empty">No changes yet.</div>}
					{oldestFirst && older}
					<ul className="ccb-history-list">
						{visible.map((e) => (
							<Entry key={e.key} entry={e} now={now} />
						))}
					</ul>
					{!oldestFirst && older}
					{comments.length > 0 && (
						<div className="ccb-history-comments">
							{comments.map((c) => (
								<CommentCard key={c.id} comment={c} file={file} now={now} component={component} />
							))}
						</div>
					)}
					<CommentBox file={file} slot={slot} />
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
